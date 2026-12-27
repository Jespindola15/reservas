import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { fixedClock } from "@/demo/store/clock";
import { DemoStore } from "@/demo/store/store";
import * as A from "@/demo/domain/mutations";
import { DemoError } from "@/demo/domain/errors";
import { EXPORT_KINDS } from "@/demo/exports/datasets";
import { generateDemoExport } from "@/demo/exports/service";
import { isValidCbu } from "@/demo/domain/settings";
import { FakeStorage, fakeLocks } from "./helpers";

/** Entrega 5 §10 y §11: datos ficticios seguros, entradas hostiles, fórmulas en exportaciones, estado local manipulado. */
const NOW = "2026-12-09T15:00:00Z";
const mk = (st: FakeStorage | null = new FakeStorage()) => new DemoStore({ storage: st, clock: fixedClock(NOW), locks: fakeLocks(), writerId: "w" });
const ctx = { now: new Date(NOW) };
const PAYLOADS = ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "=HYPERLINK(\"http://evil\",\"x\")", "+SUM(1+1)", "-2+3", "@SUM(A1)", "\t=cmd|' /C calc'!A0", "javascript:alert(1)", "\"><svg/onload=alert(1)>"];

describe("§10 datos ficticios", () => {
  const s = mk(); const snap = s.init(); const ds = snap.dataset;
  it("el CBU/alias de cobro es ficticio (todo ceros, titular «DEMO», banco ficticio) y no hay enlaces ni QR", () => {
    const p = ds.paymentSettings;
    expect(p.cbuCvu).toMatch(/^0{22}$/); expect(p.alias).toMatch(/demo/i); expect(p.holderName).toMatch(/DEMO/); expect(p.bankName).toMatch(/Ficticio/i);
    expect(isValidCbu("2850590940090418135201")).toBe(true); // control: el validador funciona con un CBU de formato real, que NO usamos
    expect(JSON.stringify(ds)).not.toMatch(/https?:\/\/|wa\.me|mercadopago\.com|\bqr\b/i);
  });
  it("clientes y personal: solo example.com y teléfonos «DEMO nnnn» (no operativos)", () => {
    for (const c of ds.customers) { expect(c.phone).toMatch(/^DEMO \d{4}$/); if (c.email) expect(c.email).toMatch(/@example\.(com|org|net)$/); }
    for (const t of ds.staff) expect(t.email).toMatch(/@example\.com$/);
    expect(JSON.stringify(ds)).not.toMatch(/\b(54|\+54)\s?9?\s?\d{2}\s?\d{4}\s?\d{4}\b/);
  });
});

describe("§11 entradas hostiles: se guardan como TEXTO y no rompen exportaciones", () => {
  it("XSS/HTML/fórmulas en nombre, observaciones y notas: validación o texto inerte; XLSX sin <f>; CSV sin celdas ejecutables", async () => {
    const s = mk(); s.init();
    let n = 0;
    for (const p of PAYLOADS) {
      await s.commit((ov, view) => {
        try { A.createCustomer(ov, view, ctx, { name: `Ana ${p}`.slice(0, 80), phone: `DEMO 9${String(n++).padStart(3, "0")}`, email: null, notes: p }); } catch (e) { expect(e).toBeInstanceOf(DemoError); }
      });
    }
    const view = s.getSnapshot().dataset;
    const hostile = view.customers.filter((c) => c.name.startsWith("Ana "));
    expect(hostile.length).toBeGreaterThan(0);
    const now = ctx.now;
    for (const kind of EXPORT_KINDS) {
      const x = generateDemoExport(kind, view, { periodo: kind === "clientes" || kind === "reservas" ? "historial" : "mes", formato: "xlsx" }, now);
      const files = unzipSync(x.bytes);
      for (const [name, data] of Object.entries(files)) if (name.startsWith("xl/worksheets/")) expect(strFromU8(data), `${kind} ${name}`).not.toMatch(/<f[ >]/);
      const csv = strFromU8(generateDemoExport(kind, view, { periodo: kind === "clientes" || kind === "reservas" ? "historial" : "mes", formato: "csv" }, now).bytes);
      for (const line of csv.split(/\r?\n/)) for (const cell of line.split(",")) { const c = cell.replace(/^"/, ""); expect(c, `${kind}: ${c}`).not.toMatch(/^[=+\-@\t\r]/); }
    }
  });
  it("importes: negativo, cero, decimal, NaN, Infinity y gigantesco se rechazan; no hay cobro doble por reenvío; reembolso > cobrado se rechaza", async () => {
    const s = mk(); s.init();
    const b = s.getSnapshot().dataset.bookings.find((x) => x.status === "CONFIRMED" && x.priceAmount && x.startsAt > NOW)!;
    for (const amount of [-1, 0, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 1e15]) {
      let err: unknown = null;
      await s.commit((ov, v) => { try { A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount, method: "CASH" }); } catch (e) { err = e; } });
      expect(err, String(amount)).toBeInstanceOf(DemoError);
    }
    const before = s.getSnapshot().dataset.payments.filter((p) => p.bookingId === b.id).length;
    await s.commit((ov, v) => { A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount: 1000, method: "CASH", idempotencyKey: "k1" }); });
    await s.commit((ov, v) => { expect(A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount: 1000, method: "CASH", idempotencyKey: "k1" })).toBeNull(); });
    expect(s.getSnapshot().dataset.payments.filter((p) => p.bookingId === b.id).length).toBe(before + 1);
    let e2: unknown = null;
    await s.commit((ov, v) => { try { A.recordPayment(ov, v, ctx, b.id, { kind: "REFUND", amount: 9_999_999_99, method: "CASH" }); } catch (e) { e2 = e; } });
    expect(e2).toBeInstanceOf(DemoError);
  });
  it("fechas inválidas, ids inexistentes y superposición se rechazan sin modificar el estado", async () => {
    const s = mk(); s.init();
    const v0 = s.getSnapshot().dataset; const court = v0.courts.find((c) => c.isActive)!;
    const rev0 = s.getSnapshot().persisted.rev;
    const attempt = async (f: (ov: never, v: never) => unknown) => { let e: unknown = null; await s.commit((ov, v) => { try { (f as (a: unknown, b: unknown) => unknown)(ov, v); } catch (x) { e = x; } }); return e; };
    expect(await attempt((ov, v) => A.createManualBooking(ov, v, ctx, { courtId: court.id, startsAt: "no-es-fecha", durationMinutes: 60, customer: { name: "X Y", phone: "DEMO 0001" } } as never))).toBeTruthy();
    expect(await attempt((ov, v) => A.createManualBooking(ov, v, ctx, { courtId: "no-existe", startsAt: "2026-12-20T13:00:00Z", durationMinutes: 60, customer: { name: "X Y", phone: "DEMO 0001" } } as never))).toBeInstanceOf(DemoError);
    expect(await attempt((ov, v) => A.changeBookingStatus(ov, v, ctx, "bk-fantasma", "CANCELLED"))).toBeInstanceOf(DemoError);
    expect(await attempt((ov, v) => A.recordPayment(ov, v, ctx, "bk-fantasma", { kind: "PAYMENT", amount: 100, method: "CASH" }))).toBeInstanceOf(DemoError);
    expect(s.getSnapshot().persisted.rev).toBeGreaterThanOrEqual(rev0);
    expect(s.getSnapshot().dataset.bookings.length).toBe(v0.bookings.length);
    // superposición: mismo turno dos veces
    const first = v0.bookings.find((b) => b.status === "CONFIRMED" && b.startsAt > NOW)!;
    const e = await attempt((ov, v) => A.createManualBooking(ov, v, ctx, { courtId: first.courtId, startsAt: first.startsAt, durationMinutes: first.durationMinutes, customer: { name: "Pepe Test", phone: "DEMO 0002" } } as never));
    expect(e).toBeInstanceOf(DemoError);
  });
});

describe("§11 localStorage manipulado: nunca se usa como autorización y no rompe la demo", () => {
  const evil = [
    "{\"schemaVersion\":3,\"overlay\":{\"bookings\":{\"x\":{\"id\":\"x\",\"__proto__\":{\"polluted\":true}}}}}",
    "{\"schemaVersion\":3,\"role\":\"admin\",\"isAdmin\":true,\"overlay\":null}",
    "{\"__proto__\":{\"polluted\":true}}", "[]", "null", "\"<script>alert(1)</script>\"", "{\"schemaVersion\":3}", "\u0000\u0001", "9".repeat(100_000),
  ];
  for (const raw of evil) {
    it(`estado hostil ${JSON.stringify(raw.slice(0, 40))}: arranca limpio o recuperado, sin contaminar prototipos`, () => {
      const st = new FakeStorage(); st.data.set("turnup-demo:v1", raw);
      const snap = mk(st).init();
      expect(snap.dataset.bookings.length).toBeGreaterThan(0);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(st.clearCalls).toBe(0);
    });
  }
});
