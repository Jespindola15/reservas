import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { DateTime } from "luxon";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { buildBookingsExport } from "@/modules/exports/bookings-dataset";
import { buildFinanceExport } from "@/modules/exports/finance-dataset";
import { buildCustomersExport } from "@/modules/exports/customers-dataset";
import { buildStatsExport } from "@/modules/exports/stats-dataset";
import { buildTransfersExport } from "@/modules/exports/transfers-dataset";
import type { BuiltExport } from "@/modules/exports/common";
import { BUILDERS } from "@/demo/exports/datasets";
import { getBaseDataset } from "@/demo/store/store";
import type { DemoBooking, DemoCourt, DemoDataset, DemoPayment } from "@/demo/types";
import { appRole, owner, resetDb } from "../support/fixtures";

/**
 * PARIDAD DE EXPORTACIONES real ↔ demo (Entrega 5 §5 y §12): se arma el MISMO escenario en PostgreSQL aislada y en el estado local,
 * se generan los 5 libros (Reservas, Finanzas, Clientes, Estadísticas, Transferencias) con los constructores reales y los de la demo,
 * y se comparan hoja por hoja, columna por columna y celda por celda. Resultado: evidence-e5/parity/exportaciones.{json,md}.
 */
const TZ = "America/Argentina/Buenos_Aires";
const L = (date: string, hhmm: string) => DateTime.fromISO(`${date}T${hhmm}`, { zone: TZ });
const base0 = getBaseDataset(20260101, "2026-12-09");
const NOW = L("2026-12-20", "12:00").toJSDate();
const tenantInfo = { slug: "paridad", name: "Complejo Paridad", timezone: TZ, currency: "ARS" };

afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });

type Spec = { resched?: number; by?: boolean; k: string; court: 0 | 1; cust: number; day: string; hh: string; mins?: number; status: DemoBooking["status"]; price: number | null; source: "ONLINE" | "MANUAL"; paymentStatus?: DemoBooking["paymentStatus"]; amountDue?: number; expires?: string; reported?: string; verified?: string; pays?: { kind: DemoPayment["kind"]; method: DemoPayment["method"]; amount: number; at: string }[]; cancelledAt?: string; reason?: string };
const specs: Spec[] = [
  { k: "a", court: 0, cust: 0, day: "2026-12-07", hh: "18:00", status: "COMPLETED", price: 800_000, source: "MANUAL", pays: [{ kind: "DEPOSIT", method: "CASH", amount: 200_000, at: "2026-12-05T10:00" }, { kind: "PAYMENT", method: "TRANSFER", amount: 600_000, at: "2026-12-07T19:30" }] },
  { k: "b", court: 0, cust: 1, day: "2026-12-08", hh: "20:00", mins: 90, status: "CONFIRMED", price: 1_200_000, source: "ONLINE", paymentStatus: "VERIFIED", amountDue: 300_000, reported: "2026-12-06T09:00", verified: "2026-12-06T11:00", pays: [{ kind: "DEPOSIT", method: "TRANSFER", amount: 300_000, at: "2026-12-06T11:00" }] },
  { k: "c", court: 1, cust: 2, day: "2026-12-09", hh: "21:00", status: "CANCELLED", price: 900_000, source: "MANUAL", cancelledAt: "2026-12-08T10:00", reason: "Lluvia", pays: [{ kind: "DEPOSIT", method: "CASH", amount: 100_000, at: "2026-12-08T09:00" }, { kind: "REFUND", method: "CASH", amount: 100_000, at: "2026-12-08T10:00" }] },
  { k: "d", court: 1, cust: 0, day: "2026-12-10", hh: "19:00", status: "NO_SHOW", price: 900_000, source: "MANUAL", pays: [{ kind: "DEPOSIT", method: "CARD", amount: 100_000, at: "2026-12-09T10:00" }] },
  { k: "e", court: 0, cust: 3, day: "2026-12-11", hh: "23:00", status: "CONFIRMED", price: null, source: "MANUAL" },
  { k: "f", court: 0, cust: 4, day: "2026-12-30", hh: "10:00", status: "PENDING", price: 700_000, source: "ONLINE", paymentStatus: "TRANSFER_REPORTED", amountDue: 200_000, expires: "2026-12-28T10:00", reported: "2026-12-19T09:00" },
  { k: "g", court: 0, cust: 5, day: "2026-12-31", hh: "10:00", status: "PENDING", price: 700_000, source: "ONLINE", paymentStatus: "AWAITING_TRANSFER", amountDue: 200_000, expires: "2026-12-28T10:00" },
  { k: "h", court: 1, cust: 6, day: "2026-12-13", hh: "12:00", status: "EXPIRED", price: 700_000, source: "ONLINE", paymentStatus: "AWAITING_TRANSFER", amountDue: 200_000 },
  { k: "i", court: 1, cust: 7, day: "2026-12-14", hh: "14:00", status: "REJECTED", price: 700_000, source: "ONLINE", paymentStatus: "TRANSFER_REPORTED", amountDue: 200_000, reported: "2026-12-12T09:00", cancelledAt: "2026-12-12T15:00", reason: "No se acreditó" },
  { k: "j", resched: 2, by: true, court: 0, cust: 0, day: "2026-12-15", hh: "18:00", status: "CONFIRMED", price: 800_000, source: "MANUAL", pays: [{ kind: "DEPOSIT", method: "MERCADOPAGO_MANUAL", amount: 250_000, at: "2026-12-14T10:00" }, { kind: "PAYMENT", method: "OTHER", amount: 150_000, at: "2026-12-15T12:00" }] },
];

/** Las filas de aviso «ficticio» del resumen de la demo son intencionales (no existen en producción): se excluyen de la comparación y se informan aparte. */
const FICTITIOUS = /ficticio|demostraci[oó]n|\bDEMO\b|foto del|datos personales|copia operativa/i;
const nz = (v: unknown) => (v === "" || v === undefined ? null : v);
function diffTables(real: BuiltExport, demoRaw: BuiltExport) {
  const KNOWN_LIMITS = /^Visitas al perfil público/;
  const demo: BuiltExport = { ...demoRaw, workbook: { ...demoRaw.workbook, summary: { ...demoRaw.workbook.summary, rows: demoRaw.workbook.summary.rows.filter((r) => !FICTITIOUS.test(r.label) || /^Complejo$/.test(r.label)) } } };
  real = { ...real, workbook: { ...real.workbook, summary: { ...real.workbook.summary, rows: real.workbook.summary.rows.filter((r) => !/foto del|datos personales|copia operativa/i.test(r.label)) } } };
  const out: string[] = [];
  const rs = real.workbook.tables, ds = demo.workbook.tables;
  if (JSON.stringify(rs.map((t) => t.name)) !== JSON.stringify(ds.map((t) => t.name))) out.push(`hojas: real=${rs.map((t) => t.name).join("|")} demo=${ds.map((t) => t.name).join("|")}`);
  for (const rt of rs) {
    const dt = ds.find((t) => t.name === rt.name);
    if (!dt) continue;
    if (JSON.stringify(rt.columns) !== JSON.stringify(dt.columns)) out.push(`[${rt.name}] columnas difieren`);
    if (rt.rows.length !== dt.rows.length) out.push(`[${rt.name}] filas: real=${rt.rows.length} demo=${dt.rows.length}`);
    const n = Math.min(rt.rows.length, dt.rows.length);
    for (let i = 0; i < n; i++) rt.columns.forEach((c, j) => {
      const a = JSON.stringify(nz(rt.rows[i]![j])), b = JSON.stringify(nz(dt.rows[i]![j]));
      if (a !== b) out.push(`[${rt.name}] fila ${i + 1} «${c.header}»: real=${a} demo=${b}`);
    });
    if ((rt.note ?? "") !== (dt.note ?? "")) out.push(`[${rt.name}] nota al pie difiere`);
  }
  const rsum = JSON.stringify(real.workbook.summary.rows.map((r) => [r.label, nz(r.value), r.type ?? null]));
  const dsum = JSON.stringify(demo.workbook.summary.rows.map((r) => [r.label, nz(r.value), r.type ?? null]));
  if (rsum !== dsum) {
    const ra = real.workbook.summary.rows, da = demo.workbook.summary.rows;
    for (let i = 0; i < Math.max(ra.length, da.length); i++) if (!KNOWN_LIMITS.test(String(ra[i]?.label)) && JSON.stringify([ra[i]?.label, nz(ra[i]?.value)]) !== JSON.stringify([da[i]?.label, nz(da[i]?.value)])) out.push(`[Resumen] ${i + 1}: real=${JSON.stringify([ra[i]?.label, ra[i]?.value ?? null])} demo=${JSON.stringify([da[i]?.label, da[i]?.value ?? null])}`);
  }
  if (real.total !== demo.total) out.push(`total: real=${real.total} demo=${demo.total}`);
  return out;
}

describe("paridad de exportaciones real ↔ demo", () => {
  it("los 5 libros (hojas, columnas, filas, celdas y resumen) coinciden", async () => {
    await resetDb();
    const t = await owner.tenant.create({ data: { slug: "paridad", name: "Complejo Paridad", timezone: TZ }, select: { id: true } });
    const ctx = { tenantId: t.id, userId: null };
    const cids: string[] = [];
    const courtDefs = [{ name: "Pádel 1", sport: "PADEL" as const, active: true }, { name: "Fútbol 5 Norte", sport: "FOOTBALL_5" as const, active: false }];
    for (const c of courtDefs) {
      const r = await owner.court.create({ data: { tenantId: t.id, name: c.name, sport: c.sport, isActive: c.active, createdAt: new Date("2026-01-01T00:00:00Z") }, select: { id: true } });
      cids.push(r.id);
      await owner.courtScheduleRule.createMany({ data: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tenantId: t.id, courtId: r.id, weekday, openMinute: 540, closeMinute: 1380 })) });
    }
    await owner.auditLog.create({ data: { tenantId: t.id, actorType: "USER", action: "court.deactivated", entityType: "court", entityId: cids[1]!, createdAt: new Date("2026-12-16T00:00:00Z") } });
    const staffUser = await owner.user.create({ data: { email: "valeria@example.com", name: "Valeria Demo" }, select: { id: true } });
    const custIds: string[] = [];
    const phones = ["+54 11 5555-0100", "011 5555-0101", "11 5555 0102", null, "011 5555-0104", "011 5555-0105", "011 5555-0106", "011 5555-0107"];
    const names = ["Jugador Ficticio 1", "Jugador Ficticio 2", "Jugador Ficticio 3", "Jugador Ficticio 4", "Jugador Ficticio 5", "Jugador Ficticio 6", "Jugador Ficticio 7", '=HYPERLINK("http://x.invalid","Cliente")'];
    for (let i = 0; i < names.length; i++) custIds.push((await owner.customer.create({ data: { tenantId: t.id, contactKey: `k${i}`, name: names[i]!, phone: phones[i] ?? null, email: i === 1 ? "j2@example.com" : null, createdAt: new Date("2026-11-01T00:00:00Z") }, select: { id: true } })).id);
    const dB: DemoBooking[] = [], dP: DemoPayment[] = [];
    let n = 0;
    for (const s of specs) {
      n += 1;
      const id = randomUUID();
      const st = L(s.day, s.hh), en = st.plus({ minutes: s.mins ?? 60 });
      const code = `PARID${String(n).padStart(3, "0")}`;
      const D = (x?: string) => (x ? L(x.slice(0, 10), x.slice(11)).toJSDate() : null);
      await owner.booking.create({ data: {
        id, tenantId: t.id, courtId: cids[s.court]!, customerId: custIds[s.cust]!, code, status: s.status, source: s.source, origin: s.source === "ONLINE" ? "DIRECT" : null, startsAt: st.toJSDate(), endsAt: en.toJSDate(), durationMinutes: s.mins ?? 60,
        priceAmount: s.price, currency: "ARS", customerName: names[s.cust]!, customerPhone: phones[s.cust] ?? null, customerEmail: s.cust === 1 ? "j2@example.com" : null, expiresAt: D(s.expires),
        paymentStatus: s.paymentStatus ?? null, amountDue: s.amountDue ?? null, transferReportedAt: D(s.reported), paymentVerifiedAt: D(s.verified), cancelledAt: D(s.cancelledAt), cancelReason: s.reason ?? null,
        createdAt: st.minus({ days: 3 }).toJSDate(), updatedAt: st.minus({ days: 3 }).toJSDate(), createdByUserId: s.by ? staffUser.id : null,
      } });
      for (let r = 0; r < (s.resched ?? 0); r++) await owner.auditLog.create({ data: { tenantId: t.id, actorType: "USER", action: "booking.rescheduled", entityType: "booking", entityId: id, createdAt: L("2026-12-14", r === 0 ? "08:00" : "09:00").toJSDate() } });
      for (const p of s.pays ?? []) await owner.bookingPayment.create({ data: { tenantId: t.id, bookingId: id, kind: p.kind, method: p.method, amount: p.amount, paidAt: D(p.at)!, recordedByUserId: s.by ? staffUser.id : null } });
      dB.push({
        id, code, courtId: cids[s.court]!, customerId: custIds[s.cust]!, status: s.status, source: s.source, origin: s.source === "ONLINE" ? "DIRECT" : null, startsAt: st.toUTC().toISO()!, endsAt: en.toUTC().toISO()!, operatingDate: s.day,
        durationMinutes: s.mins ?? 60, priceAmount: s.price, currency: "ARS", customerName: names[s.cust]!, customerPhone: phones[s.cust] ?? "", customerEmail: s.cust === 1 ? "j2@example.com" : "", notes: null, internalNotes: null,
        expiresAt: D(s.expires)?.toISOString() ?? null, confirmedAt: null, cancelledAt: D(s.cancelledAt)?.toISOString() ?? null, cancelReason: s.reason ?? null, seriesId: null, paymentStatus: s.paymentStatus ?? null,
        amountDue: s.amountDue ?? null, transferPayerName: null, transferReference: null, transferReportedAt: D(s.reported)?.toISOString() ?? null, paymentVerifiedAt: D(s.verified)?.toISOString() ?? null,
        paymentReceivedAmount: null, createdAt: st.minus({ days: 3 }).toUTC().toISO()!, updatedAt: st.minus({ days: 3 }).toUTC().toISO()!, version: 1,
        ...(s.by ? { createdBy: "st-duenio" } : {}), ...(s.resched ? { reschedules: s.resched, lastRescheduledAt: L("2026-12-14", "09:00").toUTC().toISO()! } : {}),
      });
      (s.pays ?? []).forEach((p, j) => dP.push({ id: `${id}-${j}`, bookingId: id, kind: p.kind, method: p.method, amount: p.amount, note: null, paidAt: D(p.at)!.toISOString(), recordedBy: s.by ? "st-duenio" : null }));
    }
    const proto = base0.courts[0]!;
    const dC: DemoCourt[] = courtDefs.map((c, i) => ({ ...proto, id: cids[i]!, name: c.name, sport: c.sport, isActive: c.active, archivedAt: c.active ? null : "2026-12-16T00:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z", activityLog: c.active ? [] : [{ action: "court.deactivated", at: "2026-12-16T00:00:00.000Z" }], schedule: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, openMinute: 540, closeMinute: 1380 })), priceRules: [] }));
    const view: DemoDataset = {
      ...base0, tenant: { ...base0.tenant, name: tenantInfo.name, slug: tenantInfo.slug, timezone: TZ }, courts: dC, bookings: dB, payments: dP, series: [], exceptions: [], blocks: [], incidents: [], reviews: [], messages: [], messageEvents: [],
      customers: custIds.map((id, i) => ({ id, contactKey: `k${i}`, name: names[i]!, phone: phones[i] ?? "", email: i === 1 ? "j2@example.com" : "", notes: null, createdAt: "2026-11-01T00:00:00.000Z" })),
    };
    const rango = { periodo: "rango", desde: "2026-12-01", hasta: "2026-12-31" };
    const cases: { kind: string; real: () => Promise<BuiltExport>; demo: () => BuiltExport }[] = [
      { kind: "reservas", real: () => buildBookingsExport(ctx, tenantInfo, { ...rango, formato: "xlsx" } as never, { now: NOW }) as never, demo: () => BUILDERS.reservas(view, tenantInfo, { ...rango, formato: "xlsx" }, NOW) },
      { kind: "finanzas", real: () => buildFinanceExport(ctx, tenantInfo, { ...rango, formato: "xlsx" } as never, { now: NOW }), demo: () => BUILDERS.finanzas(view, tenantInfo, { ...rango, formato: "xlsx" }, NOW) },
      { kind: "clientes", real: () => buildCustomersExport(ctx, tenantInfo, { formato: "xlsx" } as never, { now: NOW }), demo: () => BUILDERS.clientes(view, tenantInfo, { formato: "xlsx" }, NOW) },
      { kind: "estadisticas", real: () => buildStatsExport(ctx, tenantInfo, { ...rango, formato: "xlsx" } as never, { now: NOW }), demo: () => BUILDERS.estadisticas(view, tenantInfo, { ...rango, formato: "xlsx" }, NOW) },
      { kind: "transferencias", real: () => buildTransfersExport(ctx, tenantInfo, { ...rango, formato: "xlsx" } as never, { now: NOW }), demo: () => BUILDERS.transferencias(view, tenantInfo, { ...rango, formato: "xlsx" }, NOW) },
    ];
    const report: Record<string, string[]> = {};
    for (const c of cases) {
      const r = await c.real();
      const d = c.demo();
      report[c.kind] = diffTables(r, d);
    }
    mkdirSync("evidence-e5/parity", { recursive: true });
    writeFileSync("evidence-e5/parity/exportaciones.json", JSON.stringify(report, null, 2));
    writeFileSync("evidence-e5/parity/exportaciones.md", ["| Exportación | Diferencias real ↔ demo | Estado |", "|---|---|---|", ...Object.entries(report).map(([k, v]) => `| ${k} | ${v.length ? v.slice(0, 12).join("<br>") + (v.length > 12 ? `<br>… (+${v.length - 12})` : "") : "0"} | ${v.length ? "DIFIERE" : "IGUAL"} |`)].join("\n") + "\n");
    expect(report).toEqual({ reservas: [], finanzas: [], clientes: [], estadisticas: [], transferencias: [] });
  });
});
