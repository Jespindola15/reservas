import { DateTime } from "luxon";
import { calendarDayRange } from "@/modules/booking/time";
import type { DemoBooking, DemoDataset, DemoPayment, DemoPaymentMethod, DemoPaymentKind } from "../types";
import { paidTotals } from "./finance";
import type { Period } from "./periods";
import { indexOf } from "./view-index";

/**
 * Reportes financieros SOBRE EL ESTADO LOCAL. Son la contraparte pura (sin SQL) de:
 *  - `getActivity` / `listFinishedWithBalance`  (src/modules/dashboard/activity.ts)  → "Actividad según fecha del turno"
 *  - `getFinance`                                 (src/modules/dashboard/finance.ts)   → "Cobros según fecha de pago"
 * Dos perspectivas que NO se suman entre sí: una usa la fecha del turno, la otra la fecha de pago.
 * Dinero: centavos enteros. Un cobro pendiente de verificar o rechazado nunca es un pago registrado.
 */

export const BILLABLE = new Set(["CONFIRMED", "COMPLETED"]);
const CLOSED = new Set(["CANCELLED", "REJECTED", "EXPIRED"]);

export type ReportFilters = { courtId?: string | null; sport?: string | null };

export const METHOD_LABEL: Record<DemoPaymentMethod, string> = { CASH: "Efectivo", TRANSFER: "Transferencia", CARD: "Tarjeta", MERCADOPAGO_MANUAL: "Mercado Pago (manual)", OTHER: "Otro" };
export const KIND_LABEL: Record<DemoPaymentKind, string> = { DEPOSIT: "Seña", PAYMENT: "Pago", REFUND: "Devolución" };

/** Instante UTC [inicio, fin) del rango de días locales inclusivo. */
export function periodBounds(p: { from: string; to: string }, tz: string): { from: number; to: number } {
  const a = calendarDayRange(p.from, tz);
  const b = calendarDayRange(p.to, tz);
  return { from: (a?.from ?? new Date(0)).getTime(), to: (b?.to ?? new Date(0)).getTime() };
}

function passes(view: DemoDataset, b: DemoBooking, f: ReportFilters): boolean {
  if (f.courtId && b.courtId !== f.courtId) return false;
  if (f.sport) { const c = indexOf(view).courtsById.get(b.courtId); if (!c || c.sport !== f.sport) return false; }
  return true;
}

export type ActivityTotals = {
  billable: number; projected: number; withoutPrice: number;
  finished: number; finishedValue: number; finishedDue: number; finishedPaidFull: number;
  inProgress: number; paid: number; due: number;
  pending: number; pendingValue: number;
  closed: number; closedPaid: number;
  noShow: number; noShowValue: number; noShowPaid: number;
};
const zero = (): ActivityTotals => ({ billable: 0, projected: 0, withoutPrice: 0, finished: 0, finishedValue: 0, finishedDue: 0, finishedPaidFull: 0, inProgress: 0, paid: 0, due: 0, pending: 0, pendingValue: 0, closed: 0, closedPaid: 0, noShow: 0, noShowValue: 0, noShowPaid: 0 });
export type ActivityRow = ActivityTotals & { key: string; label: string; from: string; to: string };

/** Agrupa por día (≤62 días) o por mes. Los días sin reservas aparecen en cero. */
export function activityReport(view: DemoDataset, period: Period, f: ReportFilters, now: Date) {
  const tz = view.tenant.timezone;
  const ix = indexOf(view);
  const nowMs = now.getTime();
  const byMonth = period.days > 62;
  const rows = new Map<string, ActivityRow>();
  const total = zero();
  let d = DateTime.fromISO(period.from, { zone: tz });
  const end = DateTime.fromISO(period.to, { zone: tz });
  while (d <= end) {
    const iso = d.toISODate()!;
    const key = byMonth ? iso.slice(0, 7) : iso;
    if (!rows.has(key)) rows.set(key, { ...zero(), key, label: byMonth ? d.setLocale("es").toFormat("LLLL yyyy") : iso, from: iso, to: iso });
    rows.get(key)!.to = iso;
    d = d.plus({ days: 1 });
  }
  for (let day = DateTime.fromISO(period.from, { zone: tz }); day <= end; day = day.plus({ days: 1 })) {
    const iso = day.toISODate()!;
    const row = rows.get(byMonth ? iso.slice(0, 7) : iso)!;
    for (const b of ix.bookingsByDate.get(iso) ?? []) {
      if (!passes(view, b, f)) continue;
      const net = paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
      const ended = Date.parse(b.endsAt) <= nowMs;
      const price = b.priceAmount;
      const owed = price === null ? 0 : Math.max(price - net, 0);
      for (const t of [row, total]) {
        if (BILLABLE.has(b.status)) {
          t.billable += 1; t.projected += price ?? 0; if (price === null) t.withoutPrice += 1;
          t.paid += net; t.due += owed;
          if (ended) { t.finished += 1; t.finishedValue += price ?? 0; t.finishedDue += owed; if (price !== null && net >= price) t.finishedPaidFull += 1; }
          else if (b.status === "CONFIRMED" && Date.parse(b.startsAt) <= nowMs) t.inProgress += 1;
        }
        const expiredPending = b.status === "PENDING" && !!b.expiresAt && Date.parse(b.expiresAt) <= nowMs;
        if (b.status === "PENDING" && !expiredPending) { t.pending += 1; t.pendingValue += price ?? 0; }
        if (CLOSED.has(b.status) || expiredPending) { t.closed += 1; t.closedPaid += net; }
        if (b.status === "NO_SHOW") { t.noShow += 1; t.noShowValue += price ?? 0; t.noShowPaid += net; }
      }
    }
  }
  return { total, rows: [...rows.values()], grouped: byMonth ? ("month" as const) : ("day" as const) };
}

/** Turnos terminados con saldo sin registrar (CONFIRMED/COMPLETED, con precio, ya terminados). */
export function finishedWithBalanceReport(view: DemoDataset, period: Period, f: ReportFilters, now: Date, limit = 10) {
  const tz = view.tenant.timezone;
  const ix = indexOf(view);
  const bounds = periodBounds(period, tz);
  const rows: { booking: DemoBooking; due: number }[] = [];
  let count = 0, amount = 0;
  for (let i = ix.sorted.length - 1; i >= 0; i--) {
    const b = ix.sorted[i]!;
    const s = Date.parse(b.startsAt);
    if (s >= bounds.to) continue;
    if (s < bounds.from) break;
    if (!BILLABLE.has(b.status) || b.priceAmount === null || Date.parse(b.endsAt) > now.getTime() || !passes(view, b, f)) continue;
    const due = b.priceAmount - paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    if (due <= 0) continue;
    count += 1; amount += due;
    if (rows.length < limit) rows.push({ booking: b, due });
  }
  return { count, amount, rows };
}

export const FINANCE_PAGE_SIZE = 50;

export type MovementRow = { payment: DemoPayment; booking: DemoBooking; courtName: string };

/** Movimientos dentro del período por FECHA DE PAGO, orden paidAt desc, id desc. */
export function movementsInPeriod(view: DemoDataset, period: Period, f: ReportFilters): MovementRow[] {
  const ix = indexOf(view);
  const bounds = periodBounds(period, view.tenant.timezone);
  const out: MovementRow[] = [];
  for (const p of view.payments) {
    const t = Date.parse(p.paidAt);
    if (t < bounds.from || t >= bounds.to) continue;
    const b = ix.bookingsById.get(p.bookingId);
    if (!b || !passes(view, b, f)) continue;
    out.push({ payment: p, booking: b, courtName: ix.courtsById.get(b.courtId)?.name ?? "Cancha" });
  }
  out.sort((a, b) => (a.payment.paidAt === b.payment.paidAt ? (a.payment.id < b.payment.id ? 1 : -1) : a.payment.paidAt < b.payment.paidAt ? 1 : -1));
  return out;
}

export function financeReport(view: DemoDataset, period: Period, f: ReportFilters, page = 1) {
  const currency = view.tenant.currency;
  const all = movementsInPeriod(view, period, f);
  const totalsByCurrency = new Map<string, { collected: number; deposits: number; refunds: number; count: number }>();
  let mainCount = 0;
  const byMethod = new Map<DemoPaymentMethod, number>();
  for (const m of all) {
    const cur = m.booking.currency;
    const t = totalsByCurrency.get(cur) ?? { collected: 0, deposits: 0, refunds: 0, count: 0 };
    t.count += 1;
    const a = m.payment.amount;
    if (m.payment.kind === "REFUND") { t.collected -= a; t.refunds += a; } else t.collected += a;
    if (m.payment.kind === "DEPOSIT") t.deposits += a;
    totalsByCurrency.set(cur, t);
    if (cur === currency) byMethod.set(m.payment.method, (byMethod.get(m.payment.method) ?? 0) + (m.payment.kind === "REFUND" ? -a : a));
  }
  const main = totalsByCurrency.get(currency) ?? { collected: 0, deposits: 0, refunds: 0, count: 0 };
  mainCount = main.count;
  const otherCurrencies = [...totalsByCurrency.entries()].filter(([c]) => c !== currency).map(([c, t]) => ({ currency: c, collected: t.collected, deposits: t.deposits, refunds: t.refunds }));
  const pages = Math.max(1, Math.ceil(all.length / FINANCE_PAGE_SIZE));
  const cur = Math.min(Math.max(1, page), pages);
  // "Sin verificar (no contabilizado)": transferencia informada de reserva PENDING; NO es un cobro.
  let pendingReviewCount = 0, pendingReviewAmount = 0;
  for (const b of view.bookings) {
    if (b.status === "PENDING" && b.paymentStatus === "TRANSFER_REPORTED" && b.currency === currency && passes(view, b, f)) { pendingReviewCount += 1; pendingReviewAmount += b.amountDue ?? 0; }
  }
  const openIncidents = view.incidents.filter((i) => i.status === "OPEN").length;
  return {
    currency, total: main.collected, deposits: main.deposits, refunds: main.refunds,
    /** Igual que el producto real: `movements` cuenta solo la moneda del complejo; `totalRows` todas (base del paginado y del límite de filas). */
    movements: mainCount, totalRows: all.length,
    byMethod: [...byMethod.entries()].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
    otherCurrencies, page: cur, pages, pageSize: FINANCE_PAGE_SIZE,
    items: all.slice((cur - 1) * FINANCE_PAGE_SIZE, cur * FINANCE_PAGE_SIZE),
    pendingReviewCount, pendingReviewAmount, openIncidents,
  };
}
