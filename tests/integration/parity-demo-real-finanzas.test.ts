import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { recordPayment, settleBalance, voidPayment } from "@/modules/booking/payments";
import { getActivity, listFinishedWithBalance, resolvePeriod as realResolvePeriod } from "@/modules/dashboard/activity";
import { getFinance } from "@/modules/dashboard/finance";
import { getBaseDataset } from "@/demo/store/store";
import { emptyOverlay, materialize } from "@/demo/store/overlay";
import { recordPayment as dRecord, settleBalance as dSettle, voidPayment as dVoid } from "@/demo/domain/mutations";
import { activityReport, financeReport, finishedWithBalanceReport } from "@/demo/domain/reports";
import { resolvePeriod as demoResolvePeriod } from "@/demo/domain/periods";
import type { DemoBooking, DemoCourt, DemoDataset, DemoPayment, DemoPaymentKind, DemoPaymentMethod, DemoBookingStatus } from "@/demo/types";
import { TZ, appRole, makeTenant, makeUser, owner, resetDb, type Fixture } from "../support/fixtures";

/**
 * PARIDAD FINANCIERA producto real ↔ demo (Entrega 5 §5).
 * Mismo escenario, dos implementaciones:
 *   REAL = getActivity / getFinance / listFinishedWithBalance contra PostgreSQL (aislada, local, efímera);
 *   DEMO = activityReport / financeReport / finishedWithBalanceReport sobre el estado local (sin base).
 * Cada caso compara TODAS las métricas y además fija el resultado esperado calculado a mano (columna "Esperado").
 * Escribe la tabla a evidence-e5/parity/financiera.{json,md}.
 */

const P = 100;
const D = "2026-12-09";
const DAY_ISO = (h: number, m = 0, day = D) => `${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-03:00`;
const T = (h: number, m = 0, day = D) => new Date(DAY_ISO(h, m, day));

type Pay = { kind: DemoPaymentKind; method: DemoPaymentMethod; amount: number; paidAt: string };
type B = {
  k: string; court?: 0 | 1; start: string; mins?: number; status: DemoBookingStatus; price: number | null; currency?: string;
  paymentStatus?: DemoBooking["paymentStatus"]; amountDue?: number | null; expiresAt?: string | null; pays?: Pay[];
};
type Inc = { k: string; status: "OPEN" | "RESOLVED" };
type Op =
  | { t: "settle"; k: string; method: DemoPaymentMethod; at: Date }
  | { t: "pay"; k: string; kind: DemoPaymentKind; method: DemoPaymentMethod; amount: number; at: Date }
  | { t: "void"; k: string; idx: number };

const base0 = getBaseDataset(20260101, D);
const rows: Record<string, unknown>[] = [];
let f: Fixture;
let actor: { type: "USER"; userId: string };

async function fresh() {
  await resetDb();
  f = await makeTenant(`par-${randomUUID().slice(0, 8)}`);
  const u = await makeUser(`dueno-${randomUUID().slice(0, 6)}@par.test`, { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
}
beforeEach(fresh);
afterAll(async () => {
  const dir = "evidence-e5/parity";
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/financiera.json`, JSON.stringify(rows, null, 2));
  const md = ["| # | Caso | Resultado esperado | Producto real | Demo | Diferencia | Estado |", "|---|---|---|---|---|---|---|",
    ...rows.map((r, i) => `| ${i + 1} | ${r.caso} | ${r.esperado} | ${r.real} | ${r.demo} | ${r.diferencia} | ${r.estado} |`)].join("\n");
  writeFileSync(`${dir}/financiera.md`, md + "\n");
  await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect();
});

async function seedReal(bs: B[], incs: Inc[]) {
  const courts = [f.court.id, f.court2.id];
  await owner.court.update({ where: { id: courts[1]! }, data: { sport: "FOOTBALL_5" } });
  const cust = await owner.customer.create({ data: { tenantId: f.tenant.id, contactKey: "tel:1155550000", name: "Cliente Paridad", phone: "1155550000", email: null } });
  const ids = new Map<string, string>();
  let i = 0;
  for (const b of bs) {
    i += 1;
    const id = randomUUID();
    ids.set(b.k, id);
    const start = new Date(b.start);
    await owner.booking.create({ data: {
      id, tenantId: f.tenant.id, courtId: courts[b.court ?? 0]!, customerId: cust.id, code: `PARID${String(i).padStart(3, "0")}`, status: b.status, source: "MANUAL",
      startsAt: start, endsAt: new Date(start.getTime() + (b.mins ?? 60) * 60_000), durationMinutes: b.mins ?? 60, priceAmount: b.price, currency: b.currency ?? "ARS",
      customerName: "Cliente Paridad", paymentStatus: b.paymentStatus ?? null, amountDue: b.amountDue ?? null, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
    } });
    for (const p of b.pays ?? []) await owner.bookingPayment.create({ data: { tenantId: f.tenant.id, bookingId: id, kind: p.kind, method: p.method, amount: p.amount, paidAt: new Date(p.paidAt) } });
  }
  for (const n of incs) await owner.paymentIncident.create({ data: { tenantId: f.tenant.id, bookingId: ids.get(n.k)!, kind: "OTHER", status: n.status } });
  return ids;
}

function seedDemo(bs: B[], incs: Inc[]): DemoDataset {
  const mk = (c: DemoCourt, id: string, sport: DemoCourt["sport"]): DemoCourt => ({ ...c, id, sport, isActive: true, archivedAt: null });
  const courts = [mk(base0.courts[0]!, f.court.id, "PADEL"), mk(base0.courts[1]!, f.court2.id, "FOOTBALL_5")];
  const cust = base0.customers[0]!;
  const bookings: DemoBooking[] = [];
  const payments: DemoPayment[] = [];
  let i = 0;
  for (const b of bs) {
    i += 1;
    const end = new Date(Date.parse(b.start) + (b.mins ?? 60) * 60_000).toISOString();
    bookings.push({
      id: `pb-${b.k}`, code: `PARID${String(i).padStart(3, "0")}`, courtId: courts[b.court ?? 0]!.id, customerId: cust.id, status: b.status, source: "MANUAL", origin: null,
      startsAt: new Date(b.start).toISOString(), endsAt: end, operatingDate: b.start.slice(0, 10), durationMinutes: b.mins ?? 60, priceAmount: b.price, currency: b.currency ?? "ARS",
      customerName: "Cliente Paridad", customerPhone: "1155550000", customerEmail: "", notes: null, internalNotes: null, expiresAt: b.expiresAt ? new Date(b.expiresAt).toISOString() : null,
      confirmedAt: null, cancelledAt: null, cancelReason: null, seriesId: null, paymentStatus: b.paymentStatus ?? null, amountDue: b.amountDue ?? null,
      transferPayerName: null, transferReference: null, transferReportedAt: null, paymentVerifiedAt: null, paymentReceivedAmount: null,
      createdAt: DAY_ISO(7), updatedAt: DAY_ISO(7), version: 1,
    });
    (b.pays ?? []).forEach((p, j) => payments.push({ id: `pp-${b.k}-${j}`, bookingId: `pb-${b.k}`, kind: p.kind, method: p.method, amount: p.amount, note: null, paidAt: new Date(p.paidAt).toISOString(), recordedBy: null }));
  }
  return {
    ...base0, courts, customers: [cust], bookings, payments, series: [], exceptions: [], blocks: [], reviews: [], messages: [], messageEvents: [],
    incidents: incs.map((n, j) => ({ id: `pi-${j}`, bookingId: `pb-${n.k}`, kind: "OTHER", status: n.status, amount: null, notes: null, resolution: null, createdAt: DAY_ISO(8), resolvedAt: null })),
  };
}

type Snap = { act: Record<string, number>; fin: Record<string, unknown>; fwb: { count: number; amount: number } };
const sortM = (a: { method: string }, b: { method: string }) => a.method.localeCompare(b.method);

async function realSnap(now: Date, p: { from: string; to: string }, flt: { courtId?: string; sport?: string } = {}): Promise<Snap> {
  const act = (await getActivity(f.ctx, TZ, p, flt, now)).totals;
  const fin = await getFinance(f.ctx, TZ, { from: p.from, to: p.to }, now, "ARS", flt);
  const fwb = await listFinishedWithBalance(f.ctx, TZ, { from: p.from, to: p.to }, flt, now);
  return {
    act: { ...act },
    fin: {
      total: fin.total, deposits: fin.deposits, refunds: fin.refunds, movements: fin.movements,
      byMethod: fin.byMethod.map((m) => ({ method: m.method, amount: m.amount })).sort(sortM),
      otherCurrencies: fin.otherCurrencies.map((c) => ({ currency: c.currency, total: c.total, deposits: c.deposits, refunds: c.refunds })).sort((a, b) => a.currency.localeCompare(b.currency)),
      pendingReview: { count: fin.pendingReview.count, amount: fin.pendingReview.amount }, openIncidents: fin.openIncidents, totalRows: fin.totalRows,
    },
    fwb: { count: fwb.count, amount: fwb.amount },
  };
}
function demoSnap(v: DemoDataset, now: Date, p: { from: string; to: string }, flt: { courtId?: string; sport?: string } = {}): Snap {
  const per = demoResolvePeriod({ periodo: "rango", desde: p.from, hasta: p.to }, TZ, now);
  const act = activityReport(v, per, flt, now).total;
  const fin = financeReport(v, per, flt);
  const fwb = finishedWithBalanceReport(v, per, flt, now);
  return {
    act: { ...act },
    fin: {
      total: fin.total, deposits: fin.deposits, refunds: fin.refunds, movements: fin.movements,
      byMethod: fin.byMethod.map((m) => ({ method: m.method, amount: m.amount })).sort(sortM),
      otherCurrencies: fin.otherCurrencies.map((c) => ({ currency: c.currency, total: c.collected, deposits: c.deposits, refunds: c.refunds })).sort((a, b) => a.currency.localeCompare(b.currency)),
      pendingReview: { count: fin.pendingReviewCount, amount: fin.pendingReviewAmount }, openIncidents: fin.openIncidents, totalRows: fin.totalRows,
    },
    fwb: { count: fwb.count, amount: fwb.amount },
  };
}

/** Ejecuta un caso en ambos lados, compara y registra una fila por métrica clave. */
async function run(name: string, o: { bs: B[]; incs?: Inc[]; ops?: Op[]; now: Date; period?: { from: string; to: string }; filter?: { courtKey?: 0 | 1; sport?: string }; inactive?: (0 | 1)[]; expect: Partial<Record<string, number>>; expectFin?: Partial<Record<string, number>> }) {
  await fresh();
  const incs = o.incs ?? [];
  const ids = await seedReal(o.bs, incs);
  for (const c of o.inactive ?? []) await owner.court.update({ where: { id: c === 0 ? f.court.id : f.court2.id }, data: { isActive: false } });
  let view = seedDemo(o.bs, incs);
  if (o.inactive?.length) view = { ...view, courts: view.courts.map((c, i) => (o.inactive!.includes(i as 0 | 1) ? { ...c, isActive: false, archivedAt: DAY_ISO(6) } : c)) };
  const base = view;
  const ov = emptyOverlay();
  for (const op of o.ops ?? []) {
    const rid = ids.get(op.k)!;
    if (op.t === "settle") {
      const bal = (await owner.booking.findUniqueOrThrow({ where: { id: rid } })).priceAmount! - (await owner.bookingPayment.findMany({ where: { bookingId: rid } })).reduce((a, p) => a + (p.kind === "REFUND" ? -p.amount : p.amount), 0);
      const r = await settleBalance(f.ctx, { bookingId: rid, method: op.method, expectedDue: bal, idempotencyKey: `s-${randomUUID()}` }, actor);
      await owner.bookingPayment.updateMany({ where: { bookingId: rid, kind: "PAYMENT", amount: r.amount }, data: { paidAt: op.at } });
      dSettle(ov, materialize(base, ov), { now: op.at }, `pb-${op.k}`, op.method);
    } else if (op.t === "pay") {
      await recordPayment(f.ctx, { bookingId: rid, kind: op.kind, method: op.method, amount: String(op.amount / P), idempotencyKey: `p-${randomUUID()}` }, actor);
      await owner.bookingPayment.updateMany({ where: { bookingId: rid, paidAt: { gt: new Date("2026-12-10T00:00:00Z") } }, data: { paidAt: op.at } });
      dRecord(ov, materialize(base, ov), { now: op.at }, `pb-${op.k}`, { kind: op.kind, amount: op.amount, method: op.method });
    } else {
      const ps = await owner.bookingPayment.findMany({ where: { bookingId: rid }, orderBy: [{ paidAt: "asc" }, { id: "asc" }] });
      await voidPayment(f.ctx, ps[op.idx]!.id, actor);
      const dp = materialize(base, ov).payments.filter((x) => x.bookingId === `pb-${op.k}`).sort((a, b) => (a.paidAt === b.paidAt ? (a.id < b.id ? -1 : 1) : a.paidAt < b.paidAt ? -1 : 1));
      dVoid(ov, materialize(base, ov), { now: o.now }, `pb-${op.k}`, dp[op.idx]!.id);
    }
    view = materialize(base, ov);
  }
  const period = o.period ?? { from: D, to: D };
  const fl = o.filter ? { ...(o.filter.courtKey !== undefined ? { courtId: o.filter.courtKey === 0 ? f.court.id : f.court2.id } : {}), ...(o.filter.sport ? { sport: o.filter.sport } : {}) } : {};
  const R = await realSnap(o.now, period, fl);
  const Dm = demoSnap(view, o.now, period, fl);
  const exp = o.expect;
  const metrics = Object.keys(exp);
  const pick = (s: Snap) => ({ ...Object.fromEntries(metrics.map((m) => [m, s.act[m] ?? (s.fin as Record<string, unknown>)[m] ?? (s.fwb as Record<string, number>)[m]])) });
  const diffs: string[] = [];
  const full = (s: Snap) => JSON.stringify({ act: s.act, fin: s.fin, fwb: s.fwb });
  if (full(R) !== full(Dm)) diffs.push("el JSON completo difiere");
  const pr = pick(R), pd = pick(Dm);
  const mismatchExp = metrics.filter((m) => pr[m] !== exp[m] || pd[m] !== exp[m]);
  const fmt = (o2: Record<string, unknown>) => metrics.map((m) => `${m}=${o2[m]}`).join(", ");
  rows.push({
    caso: name, esperado: fmt(exp), real: fmt(pr), demo: fmt(pd),
    diferencia: diffs.length || mismatchExp.length ? `${diffs.join("; ")}${mismatchExp.length ? ` ≠esperado: ${mismatchExp.join(",")}` : ""}` : "0",
    estado: diffs.length || mismatchExp.length ? "DIFIERE" : "IGUAL",
  });
  expect(Dm, name).toEqual(JSON.parse(JSON.stringify(Dm)));
  expect(JSON.parse(full(Dm)), `${name}: demo vs real`).toEqual(JSON.parse(full(R)));
  expect(pr, `${name}: real vs esperado`).toEqual(exp);
  expect(pd, `${name}: demo vs esperado`).toEqual(exp);
  return { R, Dm };
}

const six = (extra: Partial<B> = {}, pays: (i: number) => Pay[] = (_i) => [{ kind: "DEPOSIT", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(8) }]): B[] =>
  [0, 1, 2, 3, 4, 5].map((i) => ({ k: `s${i}`, start: DAY_ISO(13 + i), status: "CONFIRMED" as const, price: 40_000 * P, pays: pays(i), ...extra }));

describe("paridad financiera real ↔ demo", () => {
  it("1. fixture 6×$40.000, señas $10.000, antes del primer turno", async () => {
    await run("6×$40.000 con seña $10.000 — antes del 1.º turno", { bs: six(), now: T(12), expect: { billable: 6, projected: 24_000_000, finished: 0, finishedValue: 0, paid: 6_000_000, due: 18_000_000, total: 6_000_000, deposits: 6_000_000, movements: 6 } });
  });
  it("2. terminó el primer turno", async () => {
    await run("6×$40.000 — terminó el 1.º turno", { bs: six(), now: T(14), expect: { finished: 1, finishedValue: 4_000_000, paid: 6_000_000, due: 18_000_000, total: 6_000_000, count: 1, amount: 3_000_000 } });
  });
  it("3. registrar el saldo del primero NO duplica la seña", async () => {
    const { R } = await run("6×$40.000 — se registra el saldo $30.000 del 1.º", { bs: six(), now: T(14), ops: [{ t: "settle", k: "s0", method: "CASH", at: T(14) }], expect: { finished: 1, finishedValue: 4_000_000, paid: 9_000_000, due: 15_000_000, total: 9_000_000, deposits: 6_000_000, movements: 7, finishedPaidFull: 1 } });
    expect(R.act.paid).toBe(9_000_000);
  });
  it("4. todos los saldos cobrados", async () => {
    await run("6×$40.000 — todos los saldos cobrados", { bs: six(), now: T(20), ops: [0, 1, 2, 3, 4, 5].map((i) => ({ t: "settle" as const, k: `s${i}`, method: "TRANSFER" as const, at: T(14 + i) })), expect: { finished: 6, finishedValue: 24_000_000, paid: 24_000_000, due: 0, total: 24_000_000, finishedPaidFull: 6, count: 0, amount: 0 } });
  });
  it("5. pagos parciales y devolución", async () => {
    await run("pagos parciales + devolución", { bs: six(), now: T(20), ops: [{ t: "pay", k: "s0", kind: "PAYMENT", method: "CASH", amount: 10_000 * P, at: T(15) }, { t: "pay", k: "s0", kind: "REFUND", method: "CASH", amount: 5_000 * P, at: T(16) }], expect: { paid: 6_000_000 + 500_000, due: 18_000_000 - 500_000, total: 6_500_000, refunds: 500_000, movements: 8 } });
  });
  it("6. anulación de un pago", async () => {
    await run("anulación de la seña del 6.º turno", { bs: six(), now: T(20), ops: [{ t: "void", k: "s5", idx: 0 }], expect: { paid: 5_000_000, due: 19_000_000, total: 5_000_000, movements: 5 } });
  });
  it("7. cancelaciones con seña retenida y con devolución", async () => {
    await run("cancelada con seña retenida / cancelada con devolución total", {
      bs: [
        { k: "c1", start: DAY_ISO(10), status: "CANCELLED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(8) }] },
        { k: "c2", start: DAY_ISO(11), status: "CANCELLED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(8) }, { kind: "REFUND", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(9) }] },
      ], now: T(20), expect: { billable: 0, projected: 0, closed: 2, closedPaid: 1_000_000, total: 1_000_000, refunds: 1_000_000, deposits: 2_000_000, movements: 3 },
    });
  });
  it("8. transferencia informada pendiente y rechazada", async () => {
    await run("transferencia pendiente de verificar (no suma) + rechazada", {
      bs: [
        { k: "t1", start: DAY_ISO(16), status: "PENDING", price: 40_000 * P, paymentStatus: "TRANSFER_REPORTED", amountDue: 10_000 * P, expiresAt: DAY_ISO(22) },
        { k: "t2", start: DAY_ISO(17), status: "REJECTED", price: 40_000 * P, paymentStatus: "TRANSFER_REPORTED", amountDue: 10_000 * P },
      ], now: T(12), expect: { pending: 1, pendingValue: 4_000_000, closed: 1, total: 0, movements: 0 }, expectFin: {},
    });
  });
  it("9. no se presentó con seña", async () => {
    await run("NO_SHOW con seña", { bs: [{ k: "n1", start: DAY_ISO(10), status: "NO_SHOW", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "CASH", amount: 10_000 * P, paidAt: DAY_ISO(8) }] }], now: T(20), expect: { noShow: 1, noShowValue: 4_000_000, noShowPaid: 1_000_000, billable: 0, total: 1_000_000 } });
  });
  it("10. incidencias abiertas y resueltas", async () => {
    await run("incidencias de pago: 2 abiertas, 1 resuelta", {
      bs: six(), incs: [{ k: "s0", status: "OPEN" }, { k: "s1", status: "OPEN" }, { k: "s2", status: "RESOLVED" }], now: T(12), expect: { openIncidents: 2, total: 6_000_000 },
    });
  });
  it("11. medios de pago mezclados", async () => {
    await run("medios: efectivo, transferencia, tarjeta, MP manual, otro", {
      bs: ["CASH", "TRANSFER", "CARD", "MERCADOPAGO_MANUAL", "OTHER"].map((m, i) => ({ k: `m${i}`, start: DAY_ISO(10 + i), status: "CONFIRMED" as const, price: 10_000 * P, pays: [{ kind: "PAYMENT" as const, method: m as DemoPaymentMethod, amount: (i + 1) * 1_000 * P, paidAt: DAY_ISO(9) }] })),
      now: T(20), expect: { total: 15_000 * P, movements: 5 },
    });
  });
  it("12. fecha de turno ≠ fecha de pago (actividad vs cobranza)", async () => {
    const prev = "2026-12-08", next = "2026-12-10";
    await run("turno del 9/12, seña del 8/12 y saldo del 10/12 (período = 9/12)", {
      bs: [{ k: "d1", start: DAY_ISO(15), status: "CONFIRMED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(20, 0, prev) }, { kind: "PAYMENT", method: "CASH", amount: 30_000 * P, paidAt: DAY_ISO(10, 0, next) }] }],
      now: T(12, 0, next), expect: { projected: 4_000_000, paid: 4_000_000, due: 0, total: 0, movements: 0 },
    });
    await run("mismo caso, período 8/12–10/12", {
      bs: [{ k: "d1", start: DAY_ISO(15), status: "CONFIRMED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(20, 0, prev) }, { kind: "PAYMENT", method: "CASH", amount: 30_000 * P, paidAt: DAY_ISO(10, 0, next) }] }],
      period: { from: prev, to: next }, now: T(12, 0, next), expect: { projected: 4_000_000, paid: 4_000_000, total: 4_000_000, deposits: 1_000_000, movements: 2 },
    });
  });
  it("13. moneda distinta a la del complejo", async () => {
    await run("reserva en USD en complejo ARS (no se mezcla)", {
      bs: [{ k: "u1", start: DAY_ISO(10), status: "CONFIRMED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "TRANSFER", amount: 10_000 * P, paidAt: DAY_ISO(8) }] },
        { k: "u2", start: DAY_ISO(12), status: "CONFIRMED", price: 5_000, currency: "USD", pays: [{ kind: "DEPOSIT", method: "CASH", amount: 1_000, paidAt: DAY_ISO(8) }] }],
      now: T(20), expect: { total: 1_000_000, movements: 1 },
    });
  });
  it("14. canchas desactivadas y filtros por cancha/deporte", async () => {
    const bs: B[] = [
      { k: "f1", court: 0, start: DAY_ISO(10), status: "CONFIRMED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "CASH", amount: 10_000 * P, paidAt: DAY_ISO(8) }] },
      { k: "f2", court: 1, start: DAY_ISO(10), status: "CONFIRMED", price: 60_000 * P, pays: [{ kind: "DEPOSIT", method: "CASH", amount: 20_000 * P, paidAt: DAY_ISO(8) }] },
    ];
    await run("filtro por cancha 2", { bs, now: T(20), filter: { courtKey: 1 }, expect: { projected: 6_000_000, total: 2_000_000 } });
    await run("filtro por deporte PADEL", { bs, now: T(20), filter: { sport: "PADEL" }, expect: { projected: 4_000_000, total: 1_000_000 } });
    // Cancha desactivada/archivada: sus turnos y cobros siguen contando (histórico), igual en ambos lados.
    await run("cancha 2 desactivada: su historial sigue contando", { bs, now: T(20), inactive: [1], expect: { projected: 10_000_000, total: 3_000_000, movements: 2 } });
  });
  it("15. reserva sin precio y pendiente vencido y sobrepago", async () => {
    await run("sin precio (a confirmar) / pendiente vencido / sobrepago", {
      bs: [
        { k: "x1", start: DAY_ISO(10), status: "CONFIRMED", price: null },
        { k: "x2", start: DAY_ISO(11), status: "PENDING", price: 40_000 * P, expiresAt: DAY_ISO(9) },
        { k: "x3", start: DAY_ISO(12), status: "CONFIRMED", price: 10_000 * P, pays: [{ kind: "PAYMENT", method: "CASH", amount: 15_000 * P, paidAt: DAY_ISO(8) }] },
      ], now: T(20), expect: { billable: 2, withoutPrice: 1, closed: 1, projected: 1_000_000, paid: 1_500_000, due: 0, total: 1_500_000, finishedPaidFull: 1 },
    });
  });
  it("16. bordes de día local (medianoche de Buenos Aires)", async () => {
    await run("pago 23:59:59 del 9/12 vs 00:00:00 del 10/12; turno 23:30–00:30", {
      bs: [{ k: "e1", start: DAY_ISO(23, 30), mins: 60, status: "CONFIRMED", price: 40_000 * P, pays: [{ kind: "DEPOSIT", method: "CASH", amount: 1_000 * P, paidAt: "2026-12-09T23:59:59-03:00" }, { kind: "PAYMENT", method: "CASH", amount: 2_000 * P, paidAt: "2026-12-10T00:00:00-03:00" }] }],
      now: T(12, 0, "2026-12-10"), expect: { billable: 1, projected: 4_000_000, finished: 1, paid: 300_000, total: 100_000, movements: 1 },
    });
  });
  it("17. turno en curso", async () => {
    await run("turno en curso", { bs: [{ k: "i1", start: DAY_ISO(10), status: "CONFIRMED", price: 40_000 * P }], now: T(10, 30), expect: { inProgress: 1, finished: 0, billable: 1 } });
  });

  it("períodos: resolvePeriod real ≡ demo para atajos y rangos (incl. inválidos e invertidos)", () => {
    const nows = [T(12), new Date("2026-12-31T23:30:00-03:00"), new Date("2027-01-01T00:00:00-03:00"), new Date("2026-03-01T02:00:00Z"), new Date("2028-02-29T12:00:00-03:00")];
    const inputs = [{ periodo: "hoy" }, { periodo: "ayer" }, { periodo: "semana" }, { periodo: "semana-anterior" }, { periodo: "mes" }, { periodo: "mes-anterior" }, { periodo: "anio" },
      { desde: "2026-12-05", hasta: "2026-12-01" }, { periodo: "rango", desde: "xx", hasta: "2026-13-45" }, { desde: "2026-01-01", hasta: "2027-12-31" }, { desde: "2026-02-30" }, {}];
    let n = 0;
    for (const now of nows) for (const i of inputs) { expect(demoResolvePeriod(i, TZ, now), JSON.stringify(i)).toEqual(realResolvePeriod(i, TZ, now)); n += 1; }
    rows.push({ caso: `resolvePeriod (${n} combinaciones: atajos, rangos inválidos/invertidos/>366 días, cambio de año, bisiesto)`, esperado: "idéntico", real: "—", demo: "idéntico", diferencia: "0", estado: "IGUAL" });
  });
});
