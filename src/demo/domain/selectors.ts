import { localMidnight, todayIn, weekdayOf, windowsForDate } from "@/modules/booking/time";
import type { DemoBooking, DemoCourt, DemoCustomer, DemoDataset } from "../types";
import { blocks } from "./availability";
import { balanceFor, bookingFinancial, bookingOperational } from "./finance-view";
import { paidTotals } from "./finance";
import { indexOf } from "./view-index";

const OCC = new Set(["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]);
const BILL = new Set(["CONFIRMED", "COMPLETED"]);

export type DayActivity = {
  billable: number; projected: number; withoutPrice: number; finished: number; finishedValue: number; finishedDue: number;
  inProgress: number; paid: number; due: number; closed: number; closedPaid: number; noShow: number; noShowPaid: number;
};

/** "Plata de hoy": misma definición que `getActivity` de producción, sobre el estado local. */
export function activityForDay(view: DemoDataset, day: string, now: Date): DayActivity {
  const t: DayActivity = { billable: 0, projected: 0, withoutPrice: 0, finished: 0, finishedValue: 0, finishedDue: 0, inProgress: 0, paid: 0, due: 0, closed: 0, closedPaid: 0, noShow: 0, noShowPaid: 0 };
  const ix = indexOf(view);
  for (const b of ix.bookingsByDate.get(day) ?? []) {
    const net = paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    const ended = Date.parse(b.endsAt) <= now.getTime();
    if (BILL.has(b.status)) {
      t.billable += 1;
      t.projected += b.priceAmount ?? 0;
      if (b.priceAmount === null) t.withoutPrice += 1;
      const owed = b.priceAmount === null ? 0 : Math.max(b.priceAmount - net, 0);
      if (ended) { t.finished += 1; t.finishedValue += b.priceAmount ?? 0; t.finishedDue += owed; }
      t.paid += net; t.due += owed;
    }
    if (b.status === "CONFIRMED" && Date.parse(b.startsAt) <= now.getTime() && !ended) t.inProgress += 1;
    if (b.status === "CANCELLED" || b.status === "REJECTED" || b.status === "EXPIRED" || (b.status === "PENDING" && b.expiresAt && Date.parse(b.expiresAt) <= now.getTime())) { t.closed += 1; t.closedPaid += net; }
    if (b.status === "NO_SHOW") { t.noShow += 1; t.noShowPaid += net; }
  }
  return t;
}

/** Turnos terminados (confirmados o jugados) con saldo sin registrar en los últimos `sinceDays` días. */
export function finishedWithBalance(view: DemoDataset, now: Date, sinceDays = 30, limit = 5) {
  const start = now.getTime() - sinceDays * 86_400_000;
  const ix = indexOf(view);
  const rows: { booking: DemoBooking; due: number }[] = [];
  let count = 0, amount = 0;
  for (let i = ix.sorted.length - 1; i >= 0; i--) {
    const b = ix.sorted[i]!;
    const s = Date.parse(b.startsAt);
    if (s >= now.getTime()) continue;
    if (s < start) break;
    if (!BILL.has(b.status) || b.priceAmount === null || Date.parse(b.endsAt) > now.getTime()) continue;
    const due = b.priceAmount - paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    if (due <= 0) continue;
    count += 1; amount += due;
    if (rows.length < limit) rows.push({ booking: b, due });
  }
  return { count, amount, rows };
}

export function getDashboardView(view: DemoDataset, now: Date) {
  const tz = view.tenant.timezone;
  const today = todayIn(tz, now);
  const midnight = localMidnight(today, tz)!;
  const from = midnight.toMillis();
  const weekday = weekdayOf(today, tz)!;
  const ix = indexOf(view);
  const nowMs = now.getTime();
  const nowMinute = Math.round((nowMs - from) / 60_000);
  const todays = (ix.bookingsByDate.get(today) ?? []);
  const courts = view.courts.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const occupancy = courts.map((c) => {
    const windows = windowsForDate(today, weekday, c.schedule, []);
    const openMinutes = windows.reduce((a, w) => a + (w.closeMinute - w.openMinute), 0);
    const mine = todays.filter((b) => b.courtId === c.id && ["PENDING", "CONFIRMED", "COMPLETED"].includes(b.status));
    const current = mine.find((b) => Date.parse(b.startsAt) <= nowMs && Date.parse(b.endsAt) > nowMs) ?? null;
    const next = mine.find((b) => Date.parse(b.startsAt) > nowMs) ?? null;
    const booked = todays.filter((b) => b.courtId === c.id && OCC.has(b.status)).reduce((a, b) => a + b.durationMinutes, 0);
    return {
      id: c.id, name: c.name, openMinutes, bookedMinutes: booked, pct: openMinutes ? Math.min(100, Math.round((booked / openMinutes) * 100)) : null,
      now: { current, next, openNow: windows.some((w) => w.openMinute <= nowMinute && w.closeMinute > nowMinute), opensLaterMinute: windows.find((w) => w.openMinute > nowMinute)?.openMinute ?? null },
    };
  });
  const active = (b: DemoBooking) => b.status === "PENDING" || b.status === "CONFIRMED";
  const pendingList = ix.sorted.filter((b) => b.status === "PENDING" && Date.parse(b.startsAt) >= nowMs && b.expiresAt && Date.parse(b.expiresAt) > nowMs);
  const count = (s: string) => todays.filter((b) => b.status === s).length;
  const end = midnight.plus({ days: 1 }).toMillis();
  const upcoming: DemoBooking[] = [];
  for (const b of ix.sorted) { if (upcoming.length >= 16) break; if (active(b) && Date.parse(b.startsAt) >= end && blocks(b, now)) upcoming.push(b); }
  return {
    today,
    totals: {
      today: todays.filter((b) => OCC.has(b.status)).length,
      confirmedToday: count("CONFIRMED") + count("COMPLETED"),
      inProgressToday: todays.filter((b) => b.status === "CONFIRMED" && Date.parse(b.startsAt) <= nowMs && Date.parse(b.endsAt) > nowMs).length,
      finishedToday: todays.filter((b) => (b.status === "CONFIRMED" || b.status === "COMPLETED") && Date.parse(b.endsAt) <= nowMs).length,
      pendingToday: count("PENDING"),
      cancelledToday: count("CANCELLED") + count("REJECTED"),
      pendingUpcoming: pendingList.length,
      expired7d: view.bookings.filter((b) => b.status === "EXPIRED" && Date.parse(b.updatedAt) >= nowMs - 7 * 86_400_000).length,
    },
    occupancy,
    agenda: todays.filter((b) => OCC.has(b.status)).map((b) => ({ booking: b, state: bookingOperational(b, now), money: bookingFinancial(b, ix.paymentsByBooking.get(b.id)) })),
    upcoming,
    attention: [...pendingList].sort((a, b) => Date.parse(a.expiresAt!) - Date.parse(b.expiresAt!)).slice(0, 5),
    activity: activityForDay(view, today, now),
    owed: finishedWithBalance(view, now),
    recent: [...view.bookings].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 10),
  };
}

/* ───────────── Reservas ───────────── */
export const FINANCE_FILTER_LABEL = { "sin-pagos": "Sin pagos", sena: "Seña abonada", parcial: "Pago parcial", pagada: "Totalmente pagada", "con-saldo": "Con saldo pendiente" } as const;
export type FinanceFilter = keyof typeof FINANCE_FILTER_LABEL;
export const BOOKINGS_PAGE_SIZE = 25;
export type BookingFilters = { q?: string; status?: string; court?: string; from?: string; to?: string; finanzas?: string; cuando?: string; page?: number };

/** Mismos filtros, orden y paginación que `listBookings` de producción (sobre el estado local). */
export function listBookingsView(view: DemoDataset, f: BookingFilters, now: Date) {
  const ix = indexOf(view);
  const q = (f.q ?? "").replace(/[%_\\]/g, "").trim();
  const qUp = q.toUpperCase(), qLow = q.toLowerCase();
  const nowMs = now.getTime();
  const rows = ix.sorted.filter((b) => {
    if (f.status && b.status !== f.status) return false;
    if (f.court && b.courtId !== f.court) return false;
    if (f.from && b.operatingDate < f.from) return false;
    if (f.to && b.operatingDate > f.to) return false;
    if (f.cuando === "proximas" && Date.parse(b.endsAt) <= nowMs) return false;
    if (f.cuando === "anteriores" && Date.parse(b.endsAt) > nowMs) return false;
    if (q && !(b.customerName.toLowerCase().includes(qLow) || b.customerPhone.includes(q) || b.code === qUp)) return false;
    if (f.finanzas) {
      const t = paidTotals(ix.paymentsByBooking.get(b.id) ?? []);
      const price = b.priceAmount;
      switch (f.finanzas as FinanceFilter) {
        case "sin-pagos": if (t.net > 0) return false; break;
        case "sena": if (!(t.deposits > 0 && t.payments === 0 && (price === null || t.net < price))) return false; break;
        case "parcial": if (!(t.payments > 0 && price !== null && t.net < price)) return false; break;
        case "pagada": if (!(price !== null && t.net >= price && t.net > 0)) return false; break;
        case "con-saldo": if (!(BILL.has(b.status) && price !== null && t.net < price)) return false; break;
      }
    }
    return true;
  });
  const asc = f.status === "PENDING" || f.cuando === "proximas";
  if (!asc) rows.reverse();
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / BOOKINGS_PAGE_SIZE));
  const page = Math.min(Math.max(1, f.page ?? 1), pages);
  const slice = rows.slice((page - 1) * BOOKINGS_PAGE_SIZE, page * BOOKINGS_PAGE_SIZE);
  return {
    total, page, pages,
    rows: slice.map((b) => ({ booking: b, state: bookingOperational(b, now), money: bookingFinancial(b, ix.paymentsByBooking.get(b.id)) })),
  };
}

/* ───────────── Clientes ───────────── */
export const CUSTOMERS_PAGE_SIZE = 30;
const FREQUENT_WINDOW_DAYS = 90, FREQUENT_MIN_VISITS = 4, INACTIVE_DAYS = 60;
export type CustomerRow = { customer: DemoCustomer; bookings: number; cancellations: number; visits: number; lastVisitAt: string | null; lastBookingAt: string | null; totalPaid: number; noShows: number; recentVisits: number };

/** Misma definición que `listCustomers` de producción (visitas = confirmadas/jugadas pasadas; abonado = pagos netos). */
export function customerStats(view: DemoDataset, now: Date): Map<string, CustomerRow> {
  const ix = indexOf(view);
  const nowMs = now.getTime(), since = nowMs - FREQUENT_WINDOW_DAYS * 86_400_000;
  const m = new Map<string, CustomerRow>();
  for (const c of view.customers) {
    const r: CustomerRow = { customer: c, bookings: 0, cancellations: 0, visits: 0, lastVisitAt: null, lastBookingAt: null, totalPaid: 0, noShows: 0, recentVisits: 0 };
    for (const b of ix.bookingsByCustomer.get(c.id) ?? []) {
      r.bookings += 1;
      if (b.status === "CANCELLED" || b.status === "NO_SHOW") r.cancellations += 1;
      if (b.status === "NO_SHOW") r.noShows += 1;
      const s = Date.parse(b.startsAt);
      if (!r.lastBookingAt || b.startsAt > r.lastBookingAt) r.lastBookingAt = b.startsAt;
      if (BILL.has(b.status) && s < nowMs) {
        r.visits += 1;
        if (!r.lastVisitAt || b.startsAt > r.lastVisitAt) r.lastVisitAt = b.startsAt;
        if (s >= since) r.recentVisits += 1;
      }
      r.totalPaid += paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    }
    m.set(c.id, r);
  }
  return m;
}

export type CustomerFilters = { q?: string; filtro?: string; page?: number };

export function listCustomersView(view: DemoDataset, f: CustomerFilters, now: Date) {
  const q = (f.q ?? "").replace(/[%_\\]/g, "").trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const inactiveSince = now.getTime() - INACTIVE_DAYS * 86_400_000;
  const rows = [...customerStats(view, now).values()].filter((r) => {
    const c = r.customer;
    if (q && !(c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || (digits.length >= 3 && c.phone.replace(/\D/g, "").includes(digits)))) return false;
    switch (f.filtro) {
      case "frequent": return r.recentVisits >= FREQUENT_MIN_VISITS;
      case "inactive": return !r.lastBookingAt || Date.parse(r.lastBookingAt) < inactiveSince;
      case "noshow": return r.noShows > 0;
      default: return true;
    }
  });
  rows.sort((a, b) => (b.lastBookingAt ?? b.customer.createdAt).localeCompare(a.lastBookingAt ?? a.customer.createdAt) || a.customer.name.localeCompare(b.customer.name));
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / CUSTOMERS_PAGE_SIZE));
  const page = Math.min(Math.max(1, f.page ?? 1), pages);
  return { total, page, pages, rows: rows.slice((page - 1) * CUSTOMERS_PAGE_SIZE, page * CUSTOMERS_PAGE_SIZE) };
}

/** Posibles duplicados: comparten teléfono (solo dígitos) o email. */
export function findDuplicates(view: DemoDataset): { reason: "phone" | "email"; customers: DemoCustomer[] }[] {
  const out: { reason: "phone" | "email"; customers: DemoCustomer[] }[] = [];
  for (const reason of ["phone", "email"] as const) {
    const g = new Map<string, DemoCustomer[]>();
    for (const c of view.customers) {
      const k = reason === "phone" ? c.phone.replace(/\D/g, "") : c.email.trim().toLowerCase();
      if (!k) continue;
      g.set(k, [...(g.get(k) ?? []), c]);
    }
    for (const list of g.values()) if (list.length > 1) out.push({ reason, customers: list });
  }
  return out;
}

export function customerDetailView(view: DemoDataset, id: string, now: Date) {
  const ix = indexOf(view);
  const customer = ix.customersById.get(id);
  if (!customer) return null;
  const stats = customerStats(view, now).get(id)!;
  const all = [...(ix.bookingsByCustomer.get(id) ?? [])];
  const withMoney = (b: DemoBooking) => ({ booking: b, state: bookingOperational(b, now), money: bookingFinancial(b, ix.paymentsByBooking.get(b.id)) });
  const upcoming = all.filter((b) => Date.parse(b.endsAt) > now.getTime() && (b.status === "PENDING" || b.status === "CONFIRMED")).sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1)).slice(0, 20);
  const ids = new Set(upcoming.map((b) => b.id));
  const history = all.filter((b) => !ids.has(b.id)).sort((a, b) => (a.startsAt < b.startsAt ? 1 : -1)).slice(0, 100);
  const count = (st: string[]) => all.filter((b) => st.includes(b.status)).length;
  return {
    customer, stats: { total: all.length, visits: stats.visits, lastVisitAt: stats.lastVisitAt, totalPaid: stats.totalPaid, cancelled: count(["CANCELLED"]), noShow: count(["NO_SHOW"]) },
    upcoming: upcoming.map(withMoney), history: history.map(withMoney),
  };
}

export function courtLabel(c: DemoCourt | undefined): string { return c?.name ?? "Cancha"; }
export { balanceFor };
