import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { DateTime } from "luxon";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getStats, resolveRange as realResolveRange } from "@/modules/dashboard/stats";
import { getBaseDataset } from "@/demo/store/store";
import { computeStats as demoStats } from "@/demo/domain/stats";
import { resolveRange as demoResolveRange } from "@/demo/domain/periods";
import type { DemoBooking, DemoCourt, DemoDataset, DemoPayment } from "@/demo/types";
import { appRole, owner, resetDb } from "../support/fixtures";

/**
 * PARIDAD ESTADÍSTICA producto real ↔ demo (Entrega 5 §6): getStats (PostgreSQL aislada) vs computeStats (estado local).
 * Se comparan reservas, cancelaciones, ausencias, ingresos, ocupación, capacidad por cancha, horas pico, días, clientes nuevos/recurrentes.
 * Resultado: evidence-e5/parity/estadisticas.{json,md}.
 */
const base0 = getBaseDataset(20260101, "2026-12-09");
const TZ0 = "America/Argentina/Buenos_Aires";
const rows: Record<string, unknown>[] = [];

type CourtSpec = { name: string; sport?: "PADEL" | "FOOTBALL_5"; createdAt: string; isActive: boolean; rules: { wd: number; open: number; close: number }[]; events?: { action: "court.activated" | "court.deactivated"; at: string }[] };
type BSpec = { court: number; cust?: number; start: string; mins?: number; status: DemoBooking["status"]; price: number | null; currency?: string; pays?: { kind: "DEPOSIT" | "PAYMENT" | "REFUND"; amount: number; at: string; currency?: string }[] };
type Spec = {
  tz?: string; courts: CourtSpec[]; bookings: BSpec[];
  exceptions?: { court: number | null; date: string; kind: "CLOSED" | "SPECIAL_HOURS"; open?: number; close?: number }[];
  blocks?: { court: number; start: string; end: string }[];
};

const week = (open: number, close: number, days = [1, 2, 3, 4, 5, 6, 7]) => days.map((wd) => ({ wd, open, close }));
afterAll(async () => {
  const dir = "evidence-e5/parity";
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/estadisticas.json`, JSON.stringify(rows, null, 2));
  writeFileSync(`${dir}/estadisticas.md`, ["| # | Caso | Período | Resultado esperado | Producto real | Demo | Diferencia | Estado |", "|---|---|---|---|---|---|---|---|",
    ...rows.map((r, i) => `| ${i + 1} | ${r.caso} | ${r.periodo} | ${r.esperado} | ${r.real} | ${r.demo} | ${r.diferencia} | ${r.estado} |`)].join("\n") + "\n");
  await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect();
});
beforeEach(resetDb);

type Norm = ReturnType<typeof normReal>;
function normReal(s: Awaited<ReturnType<typeof getStats>>["stats"], ids: string[]) {
  const c = (id: string) => s.courts.find((x) => x.id === id);
  return {
    total: s.bookings.total, active: s.bookings.active, cancelled: s.bookings.cancelled, noShow: s.bookings.noShow, withoutPrice: s.bookings.withoutPrice,
    collected: s.money.collected, projected: s.money.projected, pendingCollection: s.money.pendingCollection, noShowUnpaid: s.money.noShowUnpaid,
    openMinutes: s.occupancy.openMinutes, usedMinutes: Math.round(s.courts.reduce((a, x) => a + x.usedMinutes, 0)), occupancyPct: s.occupancy.pct, cancellationRate: s.cancellationRate,
    customers: s.customers, byHour: s.byHour, byWeekday: s.byWeekday,
    courts: ids.map((id) => { const x = c(id); return x ? { bookings: x.bookings, bookedMinutes: x.minutes, revenue: x.revenue, openMinutes: x.openMinutes, usedMinutes: x.usedMinutes, occupancyPct: x.occupancyPct, reliable: x.capacityReliable } : null; }),
  };
}
function normDemo(s: ReturnType<typeof demoStats>, ids: string[]) {
  const byHour = Array.from({ length: 24 }, (_, h) => s.byHour.find((x) => x.hour === h)?.count ?? 0);
  return {
    total: s.total, active: s.bookings, cancelled: s.cancelled, noShow: s.noShow, withoutPrice: s.withoutPrice,
    collected: s.collected, projected: s.projected, pendingCollection: s.pendingCollection, noShowUnpaid: s.noShowUnpaid,
    openMinutes: s.openMinutes, usedMinutes: s.usedMinutes, occupancyPct: s.occupancy, cancellationRate: s.cancellationRate,
    customers: s.customers, byHour, byWeekday: s.byWeekday.map((x) => x.count),
    courts: ids.map((id) => { const x = s.courts.find((y) => y.courtId === id); return x ? { bookings: x.bookings, bookedMinutes: x.bookedMinutes, revenue: x.revenue, openMinutes: x.openMinutes, usedMinutes: x.minutes, occupancyPct: x.occupancy, reliable: !x.unreliable } : null; }),
  };
}

let seq = 0;
async function compare(name: string, spec: Spec, input: { period: string; from?: string; to?: string; date?: string }, now: Date, expectNote = "", known: string[] = []) {
  const tz = spec.tz ?? TZ0;
  const t = await owner.tenant.create({ data: { slug: `pe-${randomUUID().slice(0, 8)}`, name: "Paridad", timezone: tz }, select: { id: true } });
  const ctx = { tenantId: t.id, userId: null };
  const courtIds: string[] = [];
  for (const c of spec.courts) {
    const row = await owner.court.create({ data: { tenantId: t.id, name: c.name, sport: c.sport ?? "PADEL", slotStepMinutes: 60, allowedDurations: [60, 90, 120], isActive: c.isActive, createdAt: new Date(c.createdAt) }, select: { id: true } });
    courtIds.push(row.id);
    await owner.courtScheduleRule.createMany({ data: c.rules.map((r) => ({ tenantId: t.id, courtId: row.id, weekday: r.wd, openMinute: r.open, closeMinute: r.close })) });
    for (const e of c.events ?? []) await owner.auditLog.create({ data: { tenantId: t.id, actorType: "USER", action: e.action, entityType: "court", entityId: row.id, createdAt: new Date(e.at) } });
  }
  for (const e of spec.exceptions ?? []) await owner.scheduleException.create({ data: { tenantId: t.id, courtId: e.court === null ? null : courtIds[e.court]!, date: new Date(`${e.date}T00:00:00Z`), kind: e.kind, openMinute: e.open ?? null, closeMinute: e.close ?? null, reason: "paridad" } });
  for (const b of spec.blocks ?? []) await owner.availabilityBlock.create({ data: { tenantId: t.id, courtId: courtIds[b.court]!, startsAt: new Date(b.start), endsAt: new Date(b.end), reason: "paridad" } });
  const custs: string[] = [];
  const nCust = Math.max(1, ...spec.bookings.map((b) => (b.cust ?? 0) + 1));
  for (let i = 0; i < nCust; i++) custs.push((await owner.customer.create({ data: { tenantId: t.id, contactKey: `tel:11${i}`, name: `Cliente ${i}`, phone: `11${i}` }, select: { id: true } })).id);
  const dBookings: DemoBooking[] = [];
  const dPayments: DemoPayment[] = [];
  for (const b of spec.bookings) {
    seq += 1;
    const id = randomUUID();
    const start = new Date(b.start);
    const mins = b.mins ?? 60;
    const end = new Date(start.getTime() + mins * 60_000);
    const cust = custs[b.cust ?? 0]!;
    await owner.booking.create({ data: { id, tenantId: t.id, courtId: courtIds[b.court]!, customerId: cust, code: `STP${String(seq).padStart(5, "0")}`, status: b.status, source: "MANUAL", startsAt: start, endsAt: end, durationMinutes: mins, priceAmount: b.price, currency: b.currency ?? "ARS", customerName: "C", expiresAt: b.status === "PENDING" ? new Date("2099-01-01T00:00:00Z") : null } });
    for (const p of b.pays ?? []) await owner.bookingPayment.create({ data: { tenantId: t.id, bookingId: id, kind: p.kind, method: "CASH", amount: p.amount, paidAt: new Date(p.at) } });
    dBookings.push({
      id, code: `STP${seq}`, courtId: courtIds[b.court]!, customerId: cust, status: b.status, source: "MANUAL", origin: null, startsAt: start.toISOString(), endsAt: end.toISOString(),
      operatingDate: DateTime.fromJSDate(start, { zone: tz }).toISODate()!, durationMinutes: mins, priceAmount: b.price, currency: b.currency ?? "ARS", customerName: "C", customerPhone: "", customerEmail: "",
      notes: null, internalNotes: null, expiresAt: b.status === "PENDING" ? "2099-01-01T00:00:00.000Z" : null, confirmedAt: null, cancelledAt: null, cancelReason: null, seriesId: null, paymentStatus: null, amountDue: null, transferPayerName: null,
      transferReference: null, transferReportedAt: null, paymentVerifiedAt: null, paymentReceivedAmount: null, createdAt: start.toISOString(), updatedAt: start.toISOString(), version: 1,
    });
    (b.pays ?? []).forEach((p, j) => dPayments.push({ id: `${id}-${j}`, bookingId: id, kind: p.kind, method: "CASH", amount: p.amount, note: null, paidAt: new Date(p.at).toISOString(), recordedBy: null }));
  }
  const proto = base0.courts[0]!;
  const dCourts: DemoCourt[] = spec.courts.map((c, i) => ({
    ...proto, id: courtIds[i]!, name: c.name, sport: c.sport ?? "PADEL", isActive: c.isActive, archivedAt: null, createdAt: new Date(c.createdAt).toISOString(),
    activityLog: (c.events ?? []).map((e) => ({ action: e.action, at: new Date(e.at).toISOString() })), schedule: c.rules.map((r) => ({ weekday: r.wd, openMinute: r.open, closeMinute: r.close })), priceRules: [],
  }));
  const view: DemoDataset = {
    ...base0, tenant: { ...base0.tenant, timezone: tz }, courts: dCourts, customers: custs.map((id, i) => ({ id, contactKey: `tel:11${i}`, name: `Cliente ${i}`, phone: `11${i}`, email: "", notes: null, createdAt: "2020-01-01T00:00:00.000Z" })),
    bookings: dBookings, payments: dPayments, series: [], blocks: (spec.blocks ?? []).map((b, i) => ({ id: `bl${i}`, courtId: courtIds[b.court]!, startsAt: new Date(b.start).toISOString(), endsAt: new Date(b.end).toISOString(), reason: "x", createdAt: "2020-01-01T00:00:00.000Z" })),
    exceptions: (spec.exceptions ?? []).map((e, i) => ({ id: `ex${i}`, courtId: e.court === null ? null : courtIds[e.court]!, date: e.date, kind: e.kind, openMinute: e.open ?? null, closeMinute: e.close ?? null, reason: "x" })),
    incidents: [], reviews: [], messages: [], messageEvents: [],
  };
  const real = await getStats(ctx, tz, input, now);
  const rr = demoResolveRange(input, tz, now);
  expect(rr.current, `${name}: rango actual`).toEqual(real.current);
  expect(rr.previous, `${name}: rango previo`).toEqual(real.previous);
  const out: Record<string, unknown> = {};
  for (const which of ["current", "previous"] as const) {
    const r: Norm = normReal(which === "current" ? real.stats : real.prev, courtIds);
    const d = normDemo(demoStats(view, rr[which], {}, now), courtIds);
    const keys = Object.keys(r) as (keyof Norm)[];
    const all = keys.filter((k) => JSON.stringify(r[k]) !== JSON.stringify(d[k]));
    const diffs = all.filter((k) => !known.includes(String(k)));
    const knownHit = all.filter((k) => known.includes(String(k)));
    out[which] = { real: r, demo: d, diffs };
    rows.push({
      caso: name, periodo: `${which === "current" ? "actual" : "anterior"} ${rr[which].from}→${rr[which].to}`, esperado: expectNote || "igual al producto real",
      real: `reservas=${r.active}, ingresos=${r.projected}, cobrado=${r.collected}, capacidad=${r.openMinutes}min, ocupación=${r.occupancyPct}%`,
      demo: `reservas=${d.active}, ingresos=${d.projected}, cobrado=${d.collected}, capacidad=${d.openMinutes}min, ocupación=${d.occupancyPct}%`,
      diferencia: all.length ? all.map((k) => `${String(k)}: real=${JSON.stringify(r[k])} demo=${JSON.stringify(d[k])}`).join(" | ") : "0",
      estado: diffs.length ? "DIFIERE" : knownHit.length ? "DIFERENCIA CONOCIDA (comportamiento del producto real, ver informe)" : "IGUAL",
    });
    for (const k of known) { delete (r as Record<string, unknown>)[k]; delete (d as Record<string, unknown>)[k]; }
    expect(d, `${name} (${which})`).toEqual(r);
  }
  return out;
}

const L = (date: string, hhmm: string, tz = TZ0) => DateTime.fromISO(`${date}T${hhmm}`, { zone: tz }).toISO()!;
const NOWX = new Date("2026-12-20T15:00:00Z");
const std: CourtSpec[] = [
  { name: "Cancha 1", createdAt: "2026-01-01T00:00:00Z", isActive: true, rules: week(540, 1380) },
  { name: "Cancha 2", sport: "FOOTBALL_5", createdAt: "2026-01-01T00:00:00Z", isActive: true, rules: week(600, 1320, [1, 2, 3, 4, 5, 6]) },
];
const mixed: BSpec[] = [
  { court: 0, cust: 0, start: L("2026-12-07", "18:00"), status: "COMPLETED", price: 800_000, pays: [{ kind: "DEPOSIT", amount: 200_000, at: L("2026-12-05", "10:00") }, { kind: "PAYMENT", amount: 600_000, at: L("2026-12-07", "19:00") }] },
  { court: 0, cust: 1, start: L("2026-12-08", "20:00"), mins: 90, status: "CONFIRMED", price: 1_200_000, pays: [{ kind: "DEPOSIT", amount: 300_000, at: L("2026-12-06", "10:00") }] },
  { court: 1, cust: 2, start: L("2026-12-09", "21:00"), status: "CANCELLED", price: 900_000, pays: [{ kind: "DEPOSIT", amount: 100_000, at: L("2026-12-08", "10:00") }] },
  { court: 1, cust: 0, start: L("2026-12-10", "19:00"), status: "NO_SHOW", price: 900_000, pays: [{ kind: "DEPOSIT", amount: 100_000, at: L("2026-12-09", "10:00") }] },
  { court: 0, cust: 3, start: L("2026-12-11", "23:00"), status: "CONFIRMED", price: null },
  { court: 0, cust: 1, start: L("2026-12-12", "10:00"), status: "PENDING", price: 700_000 },
  { court: 1, cust: 4, start: L("2026-12-13", "12:00"), status: "EXPIRED", price: 700_000 },
  { court: 1, cust: 4, start: L("2026-12-13", "14:00"), status: "REJECTED", price: 700_000 },
  // semana anterior (30/11–6/12) y cliente que ya había jugado antes del período
  { court: 0, cust: 0, start: L("2026-11-30", "18:00"), status: "COMPLETED", price: 800_000, pays: [{ kind: "PAYMENT", amount: 800_000, at: L("2026-11-30", "19:00") }] },
  { court: 1, cust: 1, start: L("2026-12-03", "20:00"), status: "COMPLETED", price: 900_000 },
  { court: 0, cust: 2, start: L("2026-12-05", "09:00"), status: "COMPLETED", price: 800_000 },
];

describe("paridad estadística real ↔ demo", () => {
  it("1. semana con estados mezclados, cobros y clientes nuevos/recurrentes", async () => {
    await compare("estados mezclados (confirmada, completada, cancelada, ausente, vencida, rechazada, sin precio)", { courts: std, bookings: mixed }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("2. mes completo", async () => {
    await compare("mes completo", { courts: std, bookings: mixed }, { period: "month", date: "2026-12-09" }, NOWX);
  });
  it("3. feriado (cierre) y horario especial", async () => {
    await compare("cierre por feriado en todo el complejo + horario especial en cancha 2", {
      courts: std, bookings: mixed,
      exceptions: [{ court: null, date: "2026-12-08", kind: "CLOSED" }, { court: 1, date: "2026-12-10", kind: "SPECIAL_HOURS", open: 900, close: 1200 }],
    }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("4. bloqueos administrativos no reducen la capacidad", async () => {
    await compare("bloqueo de mantenimiento de 6 h", { courts: std, bookings: mixed, blocks: [{ court: 0, start: L("2026-12-09", "09:00"), end: L("2026-12-09", "15:00") }] }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("5. cancha desactivada a mitad de período", async () => {
    const c = std.map((x, i) => (i === 1 ? { ...x, isActive: false, events: [{ action: "court.deactivated" as const, at: L("2026-12-09", "12:00") }] } : x));
    await compare("cancha 2 desactivada el miércoles 12:00", { courts: c, bookings: mixed }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("6. cancha desactivada y restaurada (varios ciclos)", async () => {
    const c = std.map((x, i) => (i === 1 ? { ...x, isActive: true, events: [
      { action: "court.deactivated" as const, at: L("2026-12-07", "12:00") }, { action: "court.activated" as const, at: L("2026-12-09", "12:00") },
      { action: "court.deactivated" as const, at: L("2026-12-11", "12:00") }, { action: "court.activated" as const, at: L("2026-12-12", "12:00") }] } : x));
    await compare("cancha 2: dos ciclos de baja/alta", { courts: c, bookings: mixed }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("7. cancha archivada sin registro de auditoría (historial insuficiente)", async () => {
    const c = std.map((x, i) => (i === 1 ? { ...x, isActive: false, events: [] } : x));
    await compare("cancha 2 archivada sin auditoría, con reservas en el período", { courts: c, bookings: mixed }, { period: "week", date: "2026-12-09" }, NOWX);
    await compare("cancha 2 archivada sin auditoría, SIN reservas en el período", { courts: c, bookings: mixed.filter((b) => b.court === 0) }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("8. cancha creada a mitad del período y período sin historia", async () => {
    const c = std.map((x, i) => (i === 1 ? { ...x, createdAt: L("2026-12-09", "00:00") } : x));
    await compare("cancha 2 creada el miércoles", { courts: c, bookings: mixed }, { period: "week", date: "2026-12-09" }, NOWX);
    await compare("sin ninguna reserva (historial insuficiente)", { courts: std, bookings: [] }, { period: "week", date: "2026-12-09" }, NOWX);
    await compare("período anterior al alta de las canchas", { courts: std, bookings: [] }, { period: "custom", from: "2025-06-01", to: "2025-06-30" }, NOWX);
  });
  it("9. cancha archivada ANTES del período, con y sin reservas canceladas", async () => {
    const c = std.map((x, i) => (i === 1 ? { ...x, isActive: false, events: [{ action: "court.deactivated" as const, at: L("2026-11-01", "12:00") }] } : x));
    await compare("cancha 2 archivada en noviembre, sin reservas en diciembre", { courts: c, bookings: mixed.filter((b) => b.court === 0) }, { period: "week", date: "2026-12-09" }, NOWX);
    await compare("cancha 2 archivada en noviembre con solo una reserva cancelada en diciembre", { courts: c, bookings: [...mixed.filter((b) => b.court === 0), { court: 1, start: L("2026-12-09", "20:00"), status: "CANCELLED", price: 500_000 }] }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("10. cambio de día / medianoche local", async () => {
    await compare("turnos 23:30–00:30 y 00:00–01:00 (hora local)", { courts: std, bookings: [
      { court: 0, start: L("2026-12-09", "23:30"), status: "CONFIRMED", price: 500_000 }, { court: 0, start: L("2026-12-10", "00:30"), status: "CONFIRMED", price: 500_000 },
      { court: 0, start: L("2026-12-06", "23:30"), status: "CONFIRMED", price: 500_000 }, { court: 0, start: L("2026-12-07", "00:30"), status: "CONFIRMED", price: 500_000 },
    ] }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("11. otra zona horaria con cambio de hora (DST)", async () => {
    const tz = "America/New_York";
    await compare("New York, semana del fin del horario de verano (1/11/2026)", {
      tz, courts: std.map((c) => ({ ...c })), bookings: [
        { court: 0, start: L("2026-10-31", "20:00", tz), status: "CONFIRMED", price: 500_000 }, { court: 0, start: L("2026-11-01", "20:00", tz), status: "CONFIRMED", price: 500_000 },
        { court: 0, start: L("2026-11-02", "09:00", tz), status: "COMPLETED", price: 500_000 },
      ],
    }, { period: "custom", from: "2026-10-26", to: "2026-11-08" }, new Date("2026-11-20T15:00:00Z"));
  });
  it("12. cobros en otra moneda y filtros de fecha de pago", async () => {
    const pagos: BSpec[] = [{ court: 0, start: L("2026-12-09", "18:00"), status: "CONFIRMED", price: 500_000, pays: [{ kind: "DEPOSIT", amount: 100_000, at: L("2026-12-01", "10:00") }, { kind: "PAYMENT", amount: 400_000, at: L("2026-12-09", "20:00") }] }];
    await compare("pagos dentro y fuera del período (cobrado = por fecha de pago)", { courts: std, bookings: pagos }, { period: "week", date: "2026-12-09" }, NOWX);
    // Diferencia conocida: el producto real SUMA en "cobrado" los pagos de todas las monedas (no filtra por moneda); la demo opera en una sola moneda.
    await compare("reserva en USD en complejo ARS (solo producto real mezcla monedas en 'cobrado')", { courts: std, bookings: [...pagos, { court: 0, start: L("2026-12-10", "18:00"), status: "CONFIRMED", price: 5_000, currency: "USD", pays: [{ kind: "DEPOSIT", amount: 1_000, at: L("2026-12-09", "09:00") }] }] }, { period: "week", date: "2026-12-09" }, NOWX, "", ["collected"]);
  });
  it("13. devoluciones y sobrepago", async () => {
    await compare("devolución parcial y pago mayor al precio", { courts: std, bookings: [
      { court: 0, start: L("2026-12-09", "18:00"), status: "CONFIRMED", price: 500_000, pays: [{ kind: "PAYMENT", amount: 600_000, at: L("2026-12-09", "09:00") }, { kind: "REFUND", amount: 50_000, at: L("2026-12-09", "10:00") }] },
      { court: 0, start: L("2026-12-10", "18:00"), status: "NO_SHOW", price: 500_000, pays: [{ kind: "DEPOSIT", amount: 100_000, at: L("2026-12-09", "09:00") }] },
    ] }, { period: "week", date: "2026-12-09" }, NOWX);
  });
  it("14. rangos: resolveRange real ≡ demo (atajos, inválidos, >92 días, cambio de año)", () => {
    const nows = [NOWX, new Date("2026-12-31T23:30:00-03:00"), new Date("2027-01-01T00:00:00-03:00"), new Date("2028-02-29T12:00:00-03:00")];
    const inputs = [{ period: "day" }, { period: "week" }, { period: "month" }, { period: "month", date: "2026-02-15" }, { period: "custom", from: "2026-12-01", to: "2026-12-10" },
      { period: "custom", from: "2026-12-10", to: "2026-12-01" }, { period: "custom", from: "2026-01-01", to: "2026-12-31" }, { period: "custom" }, { period: "xx", date: "zz" }, {}];
    let n = 0;
    for (const now of nows) for (const i of inputs) { expect(demoResolveRange(i, TZ0, now), JSON.stringify(i)).toEqual(realResolveRange(i, TZ0, now)); n += 1; }
    rows.push({ caso: `resolveRange (${n} combinaciones)`, periodo: "—", esperado: "idéntico", real: "—", demo: "idéntico", diferencia: "0", estado: "IGUAL" });
  });
});
