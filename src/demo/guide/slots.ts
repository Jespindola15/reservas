import { DateTime } from "luxon";
import { publicCourts, publicDayAvailability } from "../domain/public";
import type { DemoDataset } from "../types";
import type { GuideRefs } from "./types";

/**
 * Busca un turno libre que respete la grilla REAL de la cancha (`slotStepMinutes` desde la apertura) y la anticipación mínima.
 * No depende de fechas ni horarios fijos: recorre los próximos días desde "hoy" en la hora del complejo.
 * Se limita a turnos que empiezan y terminan el mismo día calendario entre las 08:00 y las 21:59 para que la celda exista en cualquier vista.
 */
export function pickGuidedSlot(view: DemoDataset, now: Date, maxDays = 21): NonNullable<GuideRefs["slot"]> | null {
  const tz = view.tenant.timezone;
  const today = DateTime.fromJSDate(now, { zone: tz }).startOf("day");
  const courts = publicCourts(view);
  for (let d = 0; d <= maxDays; d++) {
    const date = today.plus({ days: d }).toISODate()!;
    for (const court of courts) {
      const duration = court.allowedDurations.includes(90) ? 90 : court.allowedDurations[0]!;
      const slots = publicDayAvailability(view, court.id, date, duration, now);
      for (const s of slots) {
        if (!s.available) continue;
        const start = DateTime.fromJSDate(s.startsAt, { zone: tz });
        const end = start.plus({ minutes: duration });
        if (start.toISODate() !== date || end.toISODate() !== date) continue;
        if (start.hour < 8 || start.hour > 21) continue;
        return { courtId: court.id, courtName: court.name, date, time: start.toFormat("HH:mm") };
      }
    }
  }
  return null;
}
