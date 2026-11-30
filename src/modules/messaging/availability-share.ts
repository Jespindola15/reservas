import { DateTime } from "luxon";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { directionsUrl } from "@/lib/geo";
import { publicTenantUrl } from "@/lib/public-url";
import { parseOrThrow } from "@/lib/validation";
import { getDayAvailability } from "@/modules/booking/availability";
import { ALLOWED_DURATIONS, SPORTS, SPORT_LABEL } from "@/modules/courts/service";
import { DEFAULT_TEMPLATES } from "./templates";
import type { ShareData } from "./availability-message";

export const shareInputSchema = z.object({
  date: z.iso.date(),
  duration: z.coerce.number().int().refine((n) => (ALLOWED_DURATIONS as readonly number[]).includes(n)).optional(),
  sport: z.enum(SPORTS).optional(),
  courtId: z.uuid().optional(),
  from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/).optional(),
}).strict();

/**
 * Horarios LIBRES reales para compartir (V2 etapa G): reutiliza la disponibilidad pública
 * (horarios, anticipación, reservas, bloqueos, feriados y tarifas). Solo lectura: no reserva ni
 * bloquea nada. No incluye quién ocupa los turnos ni datos de clientes.
 */
export async function prepareAvailabilityShare(
  ctx: TenantContext,
  tenant: { slug: string; name: string; timezone: string; currency?: string | null },
  raw: unknown,
  now: Date = new Date(),
) {
  const q = parseOrThrow(shareInputSchema, raw);
  const t = await withTenant(ctx, (tx) => tx.tenant.findFirstOrThrow({
    where: { id: ctx.tenantId },
    select: { address: true, city: true, province: true, latitude: true, longitude: true, courts: { where: { isActive: true }, select: { id: true, name: true, sport: true, allowedDurations: true }, orderBy: { sortOrder: "asc" } } },
  }));
  const tpl = await withTenant(ctx, (tx) => tx.messageTemplate.findFirst({ where: { tenantId: ctx.tenantId, kind: "disponibilidad" }, select: { body: true } }));
  const courtsInScope = t.courts.filter((c) => (!q.sport || c.sport === q.sport) && (!q.courtId || c.id === q.courtId));
  // Duración: la pedida, o la propia de cada cancha (60 min si la admite; si no, la más corta).
  const durationOf = (c: { allowedDurations: number[] }) => q.duration ?? (c.allowedDurations.includes(60) ? 60 : [...c.allowedDurations].sort((a, b) => a - b)[0] ?? 60);
  const byDuration = new Map<number, Set<string>>();
  for (const c of courtsInScope) {
    if (!c.allowedDurations.includes(durationOf(c))) continue; // la cancha no admite esa duración
    byDuration.set(durationOf(c), (byDuration.get(durationOf(c)) ?? new Set()).add(c.id));
  }
  const minute = (hhmm?: string) => (hhmm ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) : null);
  if (q.from && q.to && minute(q.from)! >= minute(q.to)!) throw new AppError("VALIDATION_ERROR");
  const from = minute(q.from);
  const to = minute(q.to);
  const days = await Promise.all([...byDuration].map(async ([duration, ids]) => {
    const day = await getDayAvailability(ctx, { operatingDate: q.date, durationMinutes: duration, courtId: ids.size === 1 ? [...ids][0] : undefined }, { now });
    return { day, courts: day.courts.filter((c) => ids.has(c.id)) };
  }));
  const timezone = days[0]?.day.timezone ?? tenant.timezone;
  const currency = days[0]?.day.currency ?? tenant.currency ?? "ARS";
  const order = new Map(t.courts.map((c, i) => [c.id, i]));
  const courts = days.flatMap((d) => d.courts)
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((c) => ({
      id: c.id,
      name: c.name,
      sport: c.sport,
      slots: c.slots
        .filter((s) => s.available)
        .map((s) => {
          const local = DateTime.fromISO(s.startsAt).setZone(timezone);
          // Minutos desde la medianoche del día operativo (un turno de madrugada cuenta después de las 24:00).
          return { startsAt: s.startsAt, time: local.toFormat("HH:mm"), minute: (local.toISODate() === q.date ? 0 : 1440) + local.hour * 60 + local.minute, priceAmount: s.priceAmount };
        })
        .filter((s) => (from === null || s.minute >= from) && (to === null || s.minute < to))
        .map(({ startsAt, time, priceAmount }) => ({ startsAt, time, priceAmount })),
    }));
  const durations = new Set(byDuration.keys());
  const duration = durations.size === 1 ? [...durations][0]! : null;
  const n = DateTime.fromJSDate(now).setZone(timezone);
  const d = DateTime.fromISO(q.date, { zone: timezone }).setLocale("es-AR");
  const dateLabel = d.toISODate() === n.toISODate() ? "Hoy" : d.toISODate() === n.plus({ days: 1 }).toISODate() ? "Mañana" : (() => { const x = d.toFormat("cccc d/LL"); return x.charAt(0).toUpperCase() + x.slice(1); })();
  const data: ShareData = {
    complexName: tenant.name,
    currency,
    dateLabel,
    durationMinutes: duration,
    courts,
    publicUrl: publicTenantUrl(tenant.slug),
    address: [t.address, t.city].filter(Boolean).join(", ") || null,
    locationUrl: directionsUrl(t),
    template: tpl?.body ?? DEFAULT_TEMPLATES.disponibilidad,
  };
  return {
    data,
    options: {
      sports: [...new Set(t.courts.map((c) => c.sport))].map((s) => ({ value: s, label: SPORT_LABEL[s] })),
      courts: t.courts.map((c) => ({ value: c.id, label: c.name, sport: c.sport })),
      durations: [...new Set(t.courts.flatMap((c) => c.allowedDurations))].sort((a, b) => a - b),
    },
  };
}
