import { findSlot, generateSlots, localMidnight, weekdayOf, windowsForDate, type ScheduleExceptionInput, type Slot } from "@/modules/booking/time";
import type { DemoBlock, DemoBooking, DemoCourt, DemoDataset } from "../types";
import { DemoError } from "./errors";
import { priceFor } from "./rules";
import { indexOf } from "./view-index";

/** ¿La reserva bloquea el turno? Una solicitud pendiente VENCIDA lo libera (igual que el motor real). */
export function blocks(b: Pick<DemoBooking, "status" | "expiresAt">, now: Date): boolean {
  if (b.status === "PENDING") return !b.expiresAt || Date.parse(b.expiresAt) > now.getTime();
  return b.status === "CONFIRMED" || b.status === "COMPLETED" || b.status === "NO_SHOW";
}

/** Feriados y días especiales que rigen para una cancha (los de todo el complejo + los propios). */
export function exceptionsFor(view: DemoDataset, courtId: string): ScheduleExceptionInput[] {
  return view.exceptions.filter((e) => e.courtId === null || e.courtId === courtId).map((e) => ({ date: e.date, kind: e.kind, openMinute: e.openMinute, closeMinute: e.closeMinute }));
}

/** Franjas efectivas de una cancha un día operativo (horario semanal + feriados/horarios especiales). */
export function windowsOn(view: DemoDataset, court: DemoCourt, date: string): { openMinute: number; closeMinute: number }[] {
  const wd = weekdayOf(date, view.tenant.timezone);
  return wd ? windowsForDate(date, wd, court.schedule, exceptionsFor(view, court.id)) : [];
}

/** Primer bloqueo administrativo que se superpone con [start, end) en la cancha. */
export function findBlock(view: DemoDataset, courtId: string, startMs: number, endMs: number): DemoBlock | null {
  for (const b of indexOf(view).blocksByCourt.get(courtId) ?? []) {
    const s = Date.parse(b.startsAt);
    if (s >= endMs) break;
    if (Date.parse(b.endsAt) > startMs) return b;
  }
  return null;
}

/** Primera reserva que se superpone con [start, end) en la cancha (excluyendo una reserva y sumando las "extra" no guardadas aún). */
export function findConflict(view: DemoDataset, courtId: string, startMs: number, endMs: number, now: Date, opts: { exclude?: string; extra?: readonly DemoBooking[] } = {}): DemoBooking | DemoBlock | null {
  const list = indexOf(view).occupyingByCourt.get(courtId) ?? [];
  // `list` está ordenada por inicio: se puede cortar apenas un inicio supera el fin buscado.
  for (const b of list) {
    const s = Date.parse(b.startsAt);
    if (s >= endMs) break;
    if (b.id === opts.exclude || !blocks(b, now)) continue;
    if (Date.parse(b.endsAt) > startMs) return b;
  }
  for (const b of opts.extra ?? []) {
    if (b.courtId === courtId && b.id !== opts.exclude && blocks(b, now) && Date.parse(b.startsAt) < endMs && Date.parse(b.endsAt) > startMs) return b;
  }
  // En el producto real un bloqueo ocupa la cancha igual que una reserva (misma restricción de superposición).
  return findBlock(view, courtId, startMs, endMs);
}

/**
 * Valida horario de funcionamiento, duración permitida y que no haya pasado (mismas reglas que `validateSlot` del motor real).
 * Devuelve el turno exacto de la cancha.
 */
export function validateSlot(court: DemoCourt, tz: string, startsAt: Date, durationMinutes: number, now: Date, minLeadMinutes = 0, exceptions: readonly ScheduleExceptionInput[] = []): Slot {
  if (!court.isActive) throw new DemoError("COURT_NOT_FOUND");
  if (!court.allowedDurations.includes(durationMinutes)) throw new DemoError("INVALID_DURATION");
  if (Number.isNaN(startsAt.getTime())) throw new DemoError("INVALID_SLOT");
  const slot = findSlot({ startsAt, durationMinutes, tz, rules: court.schedule, stepMinutes: court.slotStepMinutes, exceptions });
  if (!slot) throw new DemoError("INVALID_SLOT");
  if (slot.startsAt.getTime() < now.getTime() + minLeadMinutes * 60_000) throw new DemoError("SLOT_IN_PAST");
  return slot;
}

export type DaySlot = Slot & { price: number | null; booking: DemoBooking | null; block: DemoBlock | null; past: boolean };

/** Turnos de una cancha en un día operativo, con su precio y la reserva que los ocupa (si hay). Un turno por duración permitida. */
export function daySlots(view: DemoDataset, court: DemoCourt, date: string, now: Date, durationMinutes?: number): DaySlot[] {
  const tz = view.tenant.timezone;
  const duration = durationMinutes ?? court.allowedDurations[0]!;
  const slots = generateSlots({ operatingDate: date, tz, rules: court.schedule, stepMinutes: court.slotStepMinutes, durationMinutes: duration, exceptions: exceptionsFor(view, court.id) });
  const bookings = indexOf(view).bookingsByDate.get(date) ?? [];
  // Un turno que cruza la medianoche pertenece al día operativo en que empieza; las reservas se indexan por ese día.
  const mine = bookings.filter((b) => b.courtId === court.id && blocks(b, now));
  return slots.map((s) => {
    const sm = s.startsAt.getTime(), em = s.endsAt.getTime();
    const booking = mine.find((b) => Date.parse(b.startsAt) < em && Date.parse(b.endsAt) > sm) ?? null;
    return { ...s, price: priceFor(court, s, duration), booking, block: booking ? null : findBlock(view, court.id, sm, em), past: sm < now.getTime() };
  });
}
