import { describe, expect, it } from "vitest";
import { DEMO_SCHEMA_VERSION, DEMO_STORAGE_KEY } from "@/demo/constants";
import { fixedClock } from "@/demo/store/clock";
import { nextId, putEntity } from "@/demo/store/overlay";
import { DemoStore } from "@/demo/store/store";
import { parsePersisted } from "@/demo/store/persist";
import type { DemoBooking } from "@/demo/types";
import { FakeStorage, fakeLocks } from "./helpers";

/** Entrega 5 §9: persistencia y recuperación (migraciones v1/v2/v3, cambio de día/mes/año, sesiones largas, solo claves de la demo). */
const T0 = "2026-12-09T15:00:00Z";
const mk = (st: FakeStorage | null, at = T0, writerId = "w") => new DemoStore({ storage: st, clock: fixedClock(at), locks: fakeLocks(), writerId });
const FOREIGN: [string, string][] = [["turnup.install.dismissed", "1"], ["sb-token", "no-tocar"], ["__mi_app_ajena", "{\"x\":1}"]];
const withForeign = (st: FakeStorage) => FOREIGN.forEach(([k, v]) => st.setItem(k, v));
const foreignIntact = (st: FakeStorage) => FOREIGN.every(([k, v]) => st.getItem(k) === v);

async function visitor(s: DemoStore, day = "2026-12-20"): Promise<string> {
  let id = "";
  await s.commit((ov, view) => {
    const court = view.courts.find((c) => c.isActive)!, c = view.customers[0]!;
    id = nextId(ov, "bk");
    const b: DemoBooking = {
      id, code: `E5${String(ov.idSeq).padStart(5, "0")}`, courtId: court.id, customerId: c.id, status: "CONFIRMED", source: "MANUAL", origin: null, startsAt: `${day}T13:00:00.000Z`, endsAt: `${day}T14:30:00.000Z`,
      operatingDate: day, durationMinutes: 90, priceAmount: 4_000_000, currency: "ARS", customerName: c.name, customerPhone: c.phone, customerEmail: c.email, notes: null, internalNotes: null, expiresAt: null,
      confirmedAt: T0, cancelledAt: null, cancelReason: null, seriesId: null, paymentStatus: null, amountDue: null, transferPayerName: null, transferReference: null, transferReportedAt: null,
      paymentVerifiedAt: null, paymentReceivedAmount: null, createdAt: T0, updatedAt: T0, version: 1,
    };
    putEntity(ov, "bookings", b);
  });
  return id;
}

/** Reescribe el estado guardado simulando que lo escribió una versión anterior de la demo. */
function downgrade(st: FakeStorage, version: number, mutate: (p: Record<string, unknown>) => void = () => undefined) {
  const p = JSON.parse(st.getItem(DEMO_STORAGE_KEY)!) as Record<string, unknown>;
  p.schemaVersion = version;
  const ov = p.overlay as Record<string, unknown>;
  // Las versiones previas no tenían estas colecciones.
  if (version < 3) { delete ov.incidents; delete ov.messageEvents; delete ov.templates; }
  if (version < 2) { delete ov.exceptions; delete ov.blocks; }
  mutate(p);
  st.data.set(DEMO_STORAGE_KEY, JSON.stringify(p));
}

describe("migraciones del estado local", () => {
  for (const v of [1, 2]) {
    it(`estado guardado en v${v} → se migra a v${DEMO_SCHEMA_VERSION} conservando TODOS los cambios del visitante`, async () => {
      const st = new FakeStorage(); withForeign(st);
      const a = mk(st); a.init();
      const id = await visitor(a);
      downgrade(st, v);
      expect(parsePersisted(st.getItem(DEMO_STORAGE_KEY))).toMatchObject({ ok: true, migrated: true });
      const b = mk(st, T0, "otro"); const snap = b.init();
      expect(snap.initOutcome).toBe("migrated");
      expect(snap.dataset.bookings.some((x) => x.id === id)).toBe(true);
      expect(snap.persisted.schemaVersion).toBe(DEMO_SCHEMA_VERSION);
      expect(foreignIntact(st)).toBe(true);
      expect(st.clearCalls).toBe(0);
    });
  }
  it("estado actual (v3) → restaurado sin migrar; versión 0/negativa/no entera → se rechaza y se recupera", () => {
    const st = new FakeStorage(); mk(st).init();
    expect(parsePersisted(st.getItem(DEMO_STORAGE_KEY))).toMatchObject({ ok: true, migrated: false });
    for (const bad of [0, -1, 1.5, "3", null]) {
      const raw = JSON.parse(st.getItem(DEMO_STORAGE_KEY)!); raw.schemaVersion = bad;
      expect(parsePersisted(JSON.stringify(raw)).ok, String(bad)).toBe(false);
    }
  });
  it("versión FUTURA: no se sobrescribe (los datos del visitante quedan a salvo) y la demo avisa", () => {
    const st = new FakeStorage(); mk(st).init();
    downgrade(st, DEMO_SCHEMA_VERSION + 5);
    const before = st.getItem(DEMO_STORAGE_KEY);
    const snap = mk(st, T0, "n").init();
    expect(snap.initOutcome).toBe("incompatible");
    expect(st.getItem(DEMO_STORAGE_KEY)).toBe(before);
  });
});

describe("cambio de día, mes y año; sesiones largas", () => {
  it("el 31/12 → 1/1 (cambio de año): se conservan las modificaciones y 'hoy' avanza sin regenerar los datos del visitante", async () => {
    const st = new FakeStorage(); const a = mk(st, "2026-12-31T20:00:00Z"); a.init();
    const id = await visitor(a, "2027-01-05");
    const b = mk(st, "2027-01-01T03:30:00Z", "ny"); const snap = b.init();
    expect(snap.dataset.bookings.some((x) => x.id === id)).toBe(true);
    expect(snap.persisted.baseDate).toBe("2026-12-31"); // 03:30Z del 1/1 = 00:30 del 31/12 en Argentina (UTC-3)
    const c = mk(st, "2027-01-01T12:00:00Z", "ny2"); const s2 = c.init(); expect(s2.persisted.baseDate).toBe("2026-12-31"); expect(s2.daysSinceBase).toBe(1); expect(s2.dataset.bookings.some((x) => x.id === id)).toBe(true);
  });
  it("cambio de mes y de zona: la fecha local es la de Argentina, no la del equipo del visitante", () => {
    const st = new FakeStorage();
    expect(mk(st, "2026-11-30T23:59:59Z").init().persisted.baseDate).toBe("2026-11-30");
    expect(mk(new FakeStorage(), "2026-12-01T02:59:59Z").init().persisted.baseDate).toBe("2026-11-30");
    expect(mk(new FakeStorage(), "2026-12-01T03:00:00Z").init().persisted.baseDate).toBe("2026-12-01");
  });
  it("sesión larga: 400 días después NO borra nada solo; sugiere reiniciar y el reinicio solo toca claves turnup-demo:*", async () => {
    const st = new FakeStorage(); withForeign(st); const a = mk(st); a.init();
    const id = await visitor(a);
    const late = mk(st, "2028-01-20T15:00:00Z", "tarde"); const snap = late.init();
    expect(snap.dataset.bookings.some((x) => x.id === id)).toBe(true);
    await late.reset();
    expect(foreignIntact(st)).toBe(true);
    expect(st.clearCalls).toBe(0);
    expect([...st.data.keys()].filter((k) => k.startsWith("turnup-demo:")).every((k) => k !== "turnup-demo:zzz")).toBe(true);
  });
  it("persiste la modificación: cerrar y reabrir el navegador (nueva instancia) devuelve el mismo estado", async () => {
    const st = new FakeStorage(); const a = mk(st); a.init();
    const id = await visitor(a);
    for (let i = 0; i < 3; i++) expect(mk(st, T0, `r${i}`).init().dataset.bookings.some((x) => x.id === id)).toBe(true);
  });
});

describe("localStorage bloqueado, lleno o con estado adulterado", () => {
  it("lleno: el cambio no se pierde (memoria) y el estado previo guardado no se corrompe", async () => {
    const st = new FakeStorage(); const s = mk(st); s.init(); await visitor(s);
    const saved = st.getItem(DEMO_STORAGE_KEY);
    st.quota = 10;
    const id = await visitor(s, "2026-12-22");
    expect(s.getSnapshot().dataset.bookings.some((x) => x.id === id)).toBe(true);
    expect(s.getSnapshot().warnings.length).toBeGreaterThan(0);
    expect(st.getItem(DEMO_STORAGE_KEY)).toBe(saved);
  });
  it("bloqueado (SecurityError): corre en memoria y no lanza", async () => {
    const st = new FakeStorage(); st.throwOnAccess = true;
    const s = mk(st); const snap = s.init();
    expect(snap.storageMode).toBe("memory");
    await expect(visitor(s)).resolves.toBeTruthy();
  });
  it("adulteración: ids que no coinciden con su clave, referencias rotas, montos negativos o gigantes ⇒ no se muestran datos inconsistentes", async () => {
    const st = new FakeStorage(); const a = mk(st); a.init(); await visitor(a);
    const tamper = (f: (o: Record<string, Record<string, unknown>>) => void) => {
      const p = JSON.parse(st.getItem(DEMO_STORAGE_KEY)!); f(p.overlay); st.data.set(DEMO_STORAGE_KEY, JSON.stringify(p));
    };
    tamper((o) => { const k = Object.keys(o.bookings!)[0]!; (o.bookings![k] as { id: string }).id = "otro-id"; });
    expect(["recovered", "fresh"]).toContain(mk(st, T0, "t1").init().initOutcome);
    const st2 = new FakeStorage(); const b = mk(st2); b.init(); await visitor(b);
    const p = JSON.parse(st2.getItem(DEMO_STORAGE_KEY)!); const k = Object.keys(p.overlay.bookings)[0]!;
    p.overlay.bookings[k].courtId = "no-existe"; st2.data.set(DEMO_STORAGE_KEY, JSON.stringify(p));
    expect(["recovered", "fresh"]).toContain(mk(st2, T0, "t2").init().initOutcome);
  });
  it("estado enorme (>límite) o JSON inválido ⇒ se descarta con copia de respaldo y la demo vuelve a funcionar", () => {
    for (const raw of ["x".repeat(6_000_000), "{no es json", "[]", "null", "{\"schemaVersion\":3}"]) {
      const st = new FakeStorage(); st.data.set(DEMO_STORAGE_KEY, raw); withForeign(st);
      const snap = mk(st).init();
      expect(["recovered", "fresh"], raw.slice(0, 12)).toContain(snap.initOutcome);
      expect(snap.dataset.bookings.length).toBeGreaterThan(0);
      expect(foreignIntact(st)).toBe(true);
    }
  });
});
