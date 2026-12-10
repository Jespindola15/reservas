import { DateTime } from "luxon";
import { calendarDayRange, wallTimeToInstant } from "@/modules/booking/time";
import type { DemoBooking, DemoDataset } from "../types";
import { windowsOn } from "./availability";
import { buildActivityIntervals, overlapMs } from "./court-activity";
import { paidTotals } from "./finance";
import { delta, type Range } from "./periods";
import { periodBounds } from "./reports";
import { indexOf } from "./view-index";

/**
 * Estadísticas sobre el estado local. Port puro de `computeStats` (src/modules/dashboard/stats.ts).
 * Reglas reales respetadas: la ocupación usa estados que ocupan turno (PENDING/CONFIRMED/COMPLETED/NO_SHOW), la capacidad es el
 * horario semanal + excepciones (feriados/horarios especiales) de cada cancha, restringido a sus períodos de actividad. Los BLOQUEOS
 * administrativos NO reducen la capacidad (así lo hace el producto real). Las canchas archivadas se incluyen (no se borra su historia).
 */
const OCCUPYING = new Set(["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]);
const BILLABLE = new Set(["CONFIRMED", "COMPLETED"]);

export type StatsFilters = { courtId?: string | null; sport?: string | null };

export type CourtStat = { courtId: string; name: string; sport: string; archived: boolean; bookings: number; minutes: number; bookedMinutes: number; revenue: number; openMinutes: number; occupancy: number | null; unreliable: boolean };

export type StatsResult = {
  range: Range;
  collected: number; projected: number; withoutPrice: number; pendingCollection: number; noShowUnpaid: number;
  bookings: number; total: number; noShow: number; cancelled: number; decided: number; cancellationRate: number;
  occupancy: number | null; usedMinutes: number; openMinutes: number;
  customers: { total: number; new: number; returning: number };
  byHour: { hour: number; count: number }[];
  byWeekday: { weekday: number; count: number }[];
  courts: CourtStat[];
  limitations: string[];
};

function passes(view: DemoDataset, b: DemoBooking, f: StatsFilters): boolean {
  if (f.courtId && b.courtId !== f.courtId) return false;
  if (f.sport && indexOf(view).courtsById.get(b.courtId)?.sport !== f.sport) return false;
  return true;
}

/** Minutos abiertos de una cancha en [from, to] (fechas locales) restringidos a sus intervalos de actividad. */
function openMinutesFor(view: DemoDataset, courtId: string, range: Range, now: Date): { open: number; unreliable: boolean } {
  const tz = view.tenant.timezone;
  const court = indexOf(view).courtsById.get(courtId)!;
  const hist = Date.parse(view.meta.historyStart + "T00:00:00Z") - 86_400_000;
  const { intervals, reliable } = buildActivityIntervals(court, now.getTime(), hist);
  let total = 0;
  for (let d = DateTime.fromISO(range.from, { zone: tz }); d <= DateTime.fromISO(range.to, { zone: tz }); d = d.plus({ days: 1 })) {
    const iso = d.toISODate()!;
    for (const w of windowsOn(view, court, iso)) {
      const a = wallTimeToInstant(iso, w.openMinute, tz)?.toMillis();
      const b = wallTimeToInstant(iso, w.closeMinute, tz)?.toMillis();
      if (a === undefined || b === undefined) continue;
      if (!reliable) { total += (b - a) / 60_000; continue; }
      for (const it of intervals) total += overlapMs(a, b, it.from, it.to) / 60_000;
    }
  }
  return { open: Math.round(total), unreliable: !reliable };
}

export function computeStats(view: DemoDataset, range: Range, f: StatsFilters, now: Date): StatsResult {
  const tz = view.tenant.timezone;
  const ix = indexOf(view);
  const nowMs = now.getTime();
  const bounds = periodBounds(range, tz);
  // Reservas del período por FECHA DEL TURNO.
  const inRange: DemoBooking[] = [];
  for (let d = DateTime.fromISO(range.from, { zone: tz }); d <= DateTime.fromISO(range.to, { zone: tz }); d = d.plus({ days: 1 })) {
    for (const b of ix.bookingsByDate.get(d.toISODate()!) ?? []) if (passes(view, b, f)) inRange.push(b);
  }
  let projected = 0, withoutPrice = 0, pendingCollection = 0, noShowUnpaid = 0, cancelled = 0, decided = 0, noShow = 0, total = 0;
  const usedByCourt = new Map<string, { minutes: number; count: number; booked: number; revenue: number }>();
  const byHour = new Map<number, number>(); const byWeekday = new Map<number, number>();
  let bookings = 0;
  for (const b of inRange) {
    const net = paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    if (b.status === "CANCELLED") cancelled += 1;
    if (b.status !== "EXPIRED" && b.status !== "REJECTED") decided += 1;
    if (b.status === "NO_SHOW") noShow += 1;
    total += 1;
    if (BILLABLE.has(b.status) && b.priceAmount !== null) pendingCollection += Math.max(b.priceAmount - net, 0);
    if (!OCCUPYING.has(b.status)) continue;
    bookings += 1;
    if (b.status !== "NO_SHOW") { if (b.priceAmount === null) withoutPrice += 1; else { projected += b.priceAmount; } }
    if (b.status === "NO_SHOW" && b.priceAmount !== null) noShowUnpaid += Math.max(b.priceAmount - net, 0);
    const u = usedByCourt.get(b.courtId) ?? { minutes: 0, count: 0, booked: 0, revenue: 0 };
    u.booked += b.durationMinutes; u.revenue += b.priceAmount ?? 0;
    const hist = Date.parse(view.meta.historyStart + "T00:00:00Z") - 86_400_000;
    const { intervals, reliable } = buildActivityIntervals(ix.courtsById.get(b.courtId)!, nowMs, hist);
    const s = Date.parse(b.startsAt), e = Date.parse(b.endsAt);
    const mins = reliable ? intervals.reduce((a, it) => a + overlapMs(s, e, it.from, it.to), 0) / 60_000 : (e - s) / 60_000;
    u.minutes += mins; u.count += 1; usedByCourt.set(b.courtId, u);
    const local = DateTime.fromMillis(s, { zone: tz });
    byHour.set(local.hour, (byHour.get(local.hour) ?? 0) + 1);
    const wd = local.weekday - 1; byWeekday.set(wd, (byWeekday.get(wd) ?? 0) + 1);
  }
  // Cobrado: pagos con paidAt en el período, netos de devoluciones.
  let collected = 0;
  for (const p of view.payments) {
    const t = Date.parse(p.paidAt);
    if (t < bounds.from || t >= bounds.to) continue;
    const b = ix.bookingsById.get(p.bookingId);
    if (!b || !passes(view, b, f) || b.currency !== view.tenant.currency) continue;
    collected += p.kind === "REFUND" ? -p.amount : p.amount;
  }
  // Capacidad por cancha (todas, activas o archivadas).
  const courts: CourtStat[] = [];
  let openTotal = 0, usedTotal = 0;
  const limitations: string[] = [];
  for (const c of view.courts) {
    if (f.courtId && c.id !== f.courtId) continue;
    if (f.sport && c.sport !== f.sport) continue;
    const { open, unreliable } = openMinutesFor(view, c.id, range, now);
    const used = usedByCourt.get(c.id);
    if (open === 0 && !used) continue;
    const minutes = Math.round(used?.minutes ?? 0); // minutos usados dentro de los períodos de actividad
    openTotal += open; usedTotal += minutes;
    courts.push({ courtId: c.id, name: c.name, sport: c.sport, archived: !c.isActive, bookings: used?.count ?? 0, minutes, openMinutes: open, occupancy: open > 0 ? Math.round((minutes / open) * 100) : null, bookedMinutes: used?.booked ?? 0, revenue: used?.revenue ?? 0, unreliable: unreliable && !!used });
    if (unreliable && used) limitations.push(`${c.name}: no hay registro de cuándo dejó de estar activa; se usa todo el período como capacidad.`);
  }
  courts.sort((a, b) => b.bookedMinutes - a.bookedMinutes || a.name.localeCompare(b.name, "es"));
  // Clientes del período (nuevo = primera reserva del complejo dentro del período).
  const ids = new Set(inRange.filter((b) => OCCUPYING.has(b.status)).map((b) => b.customerId));
  let isNew = 0;
  for (const id of ids) {
    const first = (ix.bookingsByCustomer.get(id) ?? []).find((b) => OCCUPYING.has(b.status));
    if (first && Date.parse(first.startsAt) >= bounds.from) isNew += 1;
  }
  const hours = [...byHour.keys()];
  const h0 = Math.min(hours.length ? Math.min(...hours) : 8, 8), h1 = Math.max(hours.length ? Math.max(...hours) : 22, 22);
  return {
    range, collected, projected, withoutPrice, pendingCollection, noShowUnpaid, bookings, total, noShow, cancelled, decided,
    cancellationRate: decided ? Math.round((cancelled / decided) * 1000) / 10 : 0,
    occupancy: openTotal > 0 ? Math.round((usedTotal / openTotal) * 100) : null, usedMinutes: usedTotal, openMinutes: openTotal,
    customers: { total: ids.size, new: isNew, returning: ids.size - isNew },
    byHour: Array.from({ length: h1 - h0 + 1 }, (_, i) => ({ hour: h0 + i, count: byHour.get(h0 + i) ?? 0 })),
    byWeekday: Array.from({ length: 7 }, (_, i) => ({ weekday: i, count: byWeekday.get(i) ?? 0 })),
    courts, limitations,
  };
}

export { delta, calendarDayRange };
