import { DateTime } from "luxon";
import { z } from "zod";
import { withTenantOr, type TenantContext, type Tx } from "@/lib/db/tenant-context";
import { localMidnight, todayIn } from "@/modules/booking/time";

/**
 * Actividad económica según la FECHA DEL TURNO (V2 etapa C).
 *
 * Responde "¿cuánto generaron los turnos de este día?", independientemente de cuándo se pagaron.
 * Todo sale de UNA agregación en PostgreSQL sobre todas las reservas del período (sin límite de filas):
 *  - Proyectado: precio de los turnos confirmados o jugados (los que se facturan).
 *  - Finalizado: precio de esos turnos cuya hora de fin ya pasó. Se deriva del reloj: no hace falta
 *    ninguna tarea programada ni que alguien tenga el panel abierto, y no cambia ningún estado.
 *  - Abonado: neto registrado (señas + pagos − devoluciones) de esos mismos turnos, cobrado en
 *    cualquier fecha. Una seña del lunes para un turno del viernes cuenta acá en el viernes y en
 *    "Cobros por fecha de pago" el lunes: son dos perspectivas distintas, nunca se suman entre sí.
 *  - Saldo exigible: precio − abonado (≥ 0) de los turnos que se facturan.
 *  - Inasistencias: se informan aparte; lo cobrado se muestra, el resto NO es deuda (no hay
 *    política de cargo). Cancelaciones, rechazos y vencidas: solo cuántas y lo que quedó cobrado.
 *  - Un turno que cruza la medianoche pertenece al día en que EMPIEZA, en la zona del complejo.
 * El paso del tiempo nunca registra dinero: "finalizado" no significa "cobrado".
 */

export const PERIOD_PRESETS = ["hoy", "ayer", "semana", "semana-anterior", "mes", "mes-anterior", "anio", "rango"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  hoy: "Hoy", ayer: "Ayer", semana: "Esta semana", "semana-anterior": "Semana anterior",
  mes: "Este mes", "mes-anterior": "Mes anterior", anio: "Este año", rango: "Rango",
};
export const MAX_RANGE_DAYS = 366;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type Period = { preset: PeriodPreset; from: string; to: string; days: number; error?: string };

/** Período local inclusivo [from, to] a partir de un atajo o de un rango personalizado. */
export function resolvePeriod(input: { periodo?: string; desde?: string; hasta?: string }, tz: string, now: Date = new Date()): Period {
  const today = DateTime.fromISO(todayIn(tz, now), { zone: tz });
  const preset = (PERIOD_PRESETS as readonly string[]).includes(input.periodo ?? "") ? (input.periodo as PeriodPreset)
    : input.desde || input.hasta ? "rango" : "hoy";
  const iso = (d: DateTime) => d.toISODate()!;
  let from: DateTime, to: DateTime, error: string | undefined;
  switch (preset) {
    case "ayer": from = to = today.minus({ days: 1 }); break;
    case "semana": from = today.startOf("week"); to = from.plus({ days: 6 }); break;
    case "semana-anterior": from = today.startOf("week").minus({ weeks: 1 }); to = from.plus({ days: 6 }); break;
    case "mes": from = today.startOf("month"); to = today.endOf("month").startOf("day"); break;
    case "mes-anterior": from = today.minus({ months: 1 }).startOf("month"); to = from.endOf("month").startOf("day"); break;
    case "anio": from = today.startOf("year"); to = today.endOf("year").startOf("day"); break;
    case "rango": {
      const ok = (s?: string) => (s && DATE_RE.test(s) && localMidnight(s, tz) ? DateTime.fromISO(s, { zone: tz }) : null);
      from = ok(input.desde) ?? today;
      to = ok(input.hasta) ?? from;
      if (from > to) [from, to] = [to, from];
      if (to.diff(from, "days").days + 1 > MAX_RANGE_DAYS) {
        to = from.plus({ days: MAX_RANGE_DAYS - 1 });
        error = `El rango máximo es de ${MAX_RANGE_DAYS} días: se muestra hasta el ${to.toFormat("dd/LL/yyyy")}.`;
      }
      break;
    }
    default: from = to = today;
  }
  return { preset, from: iso(from), to: iso(to), days: Math.round(to.diff(from, "days").days) + 1, error };
}

export const activityFiltersSchema = z.object({
  courtId: z.uuid().optional(),
  sport: z.string().regex(/^[A-Z_0-9]{3,20}$/).optional(),
});
export type ActivityFilters = z.infer<typeof activityFiltersSchema>;

export type DayActivity = {
  day: string;
  billable: number; projected: number; withoutPrice: number;
  finished: number; finishedValue: number; finishedDue: number; finishedPaidFull: number;
  inProgress: number; paid: number; due: number;
  pending: number; pendingValue: number;
  closed: number; closedPaid: number;
  noShow: number; noShowValue: number; noShowPaid: number;
};

const EMPTY = (day: string): DayActivity => ({
  day, billable: 0, projected: 0, withoutPrice: 0, finished: 0, finishedValue: 0, finishedDue: 0, finishedPaidFull: 0,
  inProgress: 0, paid: 0, due: 0, pending: 0, pendingValue: 0, closed: 0, closedPaid: 0, noShow: 0, noShowValue: 0, noShowPaid: 0,
});

function sumDays(days: DayActivity[]): Omit<DayActivity, "day"> {
  const t = EMPTY("total");
  for (const d of days) for (const k of Object.keys(t) as (keyof DayActivity)[]) if (k !== "day") (t[k] as number) += d[k] as number;
  const { day: _day, ...rest } = t;
  return rest;
}

export async function getActivity(ctx: TenantContext, tz: string, period: { from: string; to: string }, filters: ActivityFilters = {}, now: Date = new Date(), tx0?: Tx) {
  const f = activityFiltersSchema.parse(filters);
  const start = localMidnight(period.from, tz)!.toJSDate();
  const end = localMidnight(period.to, tz)!.plus({ days: 1 }).toJSDate();
  const courtId = f.courtId ?? null;
  const sport = f.sport ?? null;
  return withTenantOr(ctx, tx0, async (tx) => {
    const rows = await tx.$queryRaw<Record<string, string | bigint | null>[]>`
      WITH paid AS (
        SELECT booking_id, sum(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS net
        FROM booking_payments WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY booking_id
      ), b AS (
        SELECT b.status::text AS status, b.price_amount AS price, b.starts_at, b.ends_at, b.expires_at,
          to_char((b.starts_at AT TIME ZONE ${tz})::date, 'YYYY-MM-DD') AS day,
          coalesce(p.net, 0) AS net
        FROM bookings b
        JOIN courts c ON c.tenant_id = b.tenant_id AND c.id = b.court_id
        LEFT JOIN paid p ON p.booking_id = b.id
        WHERE b.tenant_id = ${ctx.tenantId}::uuid AND b.starts_at >= ${start} AND b.starts_at < ${end}
          AND (${courtId}::uuid IS NULL OR b.court_id = ${courtId}::uuid)
          AND (${sport}::text IS NULL OR c.sport::text = ${sport}::text)
      )
      SELECT day,
        count(*) FILTER (WHERE status IN ('CONFIRMED','COMPLETED')) AS billable,
        coalesce(sum(price) FILTER (WHERE status IN ('CONFIRMED','COMPLETED')), 0) AS projected,
        count(*) FILTER (WHERE status IN ('CONFIRMED','COMPLETED') AND price IS NULL) AS without_price,
        count(*) FILTER (WHERE status IN ('CONFIRMED','COMPLETED') AND ends_at <= ${now}) AS finished,
        coalesce(sum(price) FILTER (WHERE status IN ('CONFIRMED','COMPLETED') AND ends_at <= ${now}), 0) AS finished_value,
        coalesce(sum(GREATEST(price - net, 0)) FILTER (WHERE status IN ('CONFIRMED','COMPLETED') AND ends_at <= ${now}), 0) AS finished_due,
        count(*) FILTER (WHERE status IN ('CONFIRMED','COMPLETED') AND ends_at <= ${now} AND price IS NOT NULL AND net >= price) AS finished_paid_full,
        count(*) FILTER (WHERE status = 'CONFIRMED' AND starts_at <= ${now} AND ends_at > ${now}) AS in_progress,
        coalesce(sum(net) FILTER (WHERE status IN ('CONFIRMED','COMPLETED')), 0) AS paid,
        coalesce(sum(GREATEST(price - net, 0)) FILTER (WHERE status IN ('CONFIRMED','COMPLETED')), 0) AS due,
        count(*) FILTER (WHERE status = 'PENDING' AND (expires_at IS NULL OR expires_at > ${now})) AS pending,
        coalesce(sum(price) FILTER (WHERE status = 'PENDING' AND (expires_at IS NULL OR expires_at > ${now})), 0) AS pending_value,
        count(*) FILTER (WHERE status IN ('CANCELLED','REJECTED','EXPIRED') OR (status = 'PENDING' AND expires_at <= ${now})) AS closed,
        coalesce(sum(net) FILTER (WHERE status IN ('CANCELLED','REJECTED','EXPIRED') OR (status = 'PENDING' AND expires_at <= ${now})), 0) AS closed_paid,
        count(*) FILTER (WHERE status = 'NO_SHOW') AS no_show,
        coalesce(sum(price) FILTER (WHERE status = 'NO_SHOW'), 0) AS no_show_value,
        coalesce(sum(net) FILTER (WHERE status = 'NO_SHOW'), 0) AS no_show_paid
      FROM b GROUP BY day ORDER BY day`;

    const n = (v: string | bigint | null | undefined) => Number(v ?? 0);
    const byDayMap = new Map<string, DayActivity>(rows.map((r) => [String(r.day), {
      day: String(r.day), billable: n(r.billable), projected: n(r.projected), withoutPrice: n(r.without_price),
      finished: n(r.finished), finishedValue: n(r.finished_value), finishedDue: n(r.finished_due), finishedPaidFull: n(r.finished_paid_full),
      inProgress: n(r.in_progress), paid: n(r.paid), due: n(r.due), pending: n(r.pending), pendingValue: n(r.pending_value),
      closed: n(r.closed), closedPaid: n(r.closed_paid), noShow: n(r.no_show), noShowValue: n(r.no_show_value), noShowPaid: n(r.no_show_paid),
    }]));
    // Un día sin turnos también es un día: aparece en cero (no se "reinicia" ni desaparece).
    const days: DayActivity[] = [];
    for (let d = DateTime.fromISO(period.from, { zone: tz }); d.toISODate()! <= period.to; d = d.plus({ days: 1 })) {
      days.push(byDayMap.get(d.toISODate()!) ?? EMPTY(d.toISODate()!));
    }
    return { from: period.from, to: period.to, totals: sumDays(days), days };
  });
}

/** Agrupa los días por mes (para períodos largos). */
export function groupByMonth(days: DayActivity[]): DayActivity[] {
  const m = new Map<string, DayActivity[]>();
  for (const d of days) m.set(d.day.slice(0, 7), [...(m.get(d.day.slice(0, 7)) ?? []), d]);
  return [...m.entries()].map(([month, list]) => ({ day: month, ...sumDays(list) }));
}

/**
 * Turnos ya terminados (confirmados o jugados) con saldo exigible sin registrar.
 * Es un recordatorio: no asume que el cliente no pagó, solo que nadie lo registró todavía.
 * El total y la cantidad se calculan sobre TODAS las filas; el listado trae las primeras `limit`.
 */
export async function listFinishedWithBalance(
  ctx: TenantContext,
  tz: string,
  range: { from?: string; to?: string; sinceDays?: number },
  filters: ActivityFilters = {},
  now: Date = new Date(),
  limit = 20,
  tx0?: Tx,
) {
  const f = activityFiltersSchema.parse(filters);
  const start = range.from ? localMidnight(range.from, tz)!.toJSDate() : new Date(now.getTime() - (range.sinceDays ?? 30) * 86_400_000);
  const end = range.to ? localMidnight(range.to, tz)!.plus({ days: 1 }).toJSDate() : now;
  const courtId = f.courtId ?? null;
  const sport = f.sport ?? null;
  return withTenantOr(ctx, tx0, async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; code: string; customer_name: string; customer_phone: string | null; court_name: string; starts_at: Date; ends_at: Date; price: number; net: bigint; due: bigint; total_count: bigint; total_due: bigint }[]>`
      WITH paid AS (
        SELECT booking_id, sum(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS net
        FROM booking_payments WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY booking_id
      ), x AS (
        SELECT b.id, b.code, b.customer_name, b.customer_phone, c.name AS court_name, b.starts_at, b.ends_at, b.price_amount AS price,
          coalesce(p.net, 0) AS net, (b.price_amount - coalesce(p.net, 0)) AS due
        FROM bookings b
        JOIN courts c ON c.tenant_id = b.tenant_id AND c.id = b.court_id
        LEFT JOIN paid p ON p.booking_id = b.id
        WHERE b.tenant_id = ${ctx.tenantId}::uuid AND b.status IN ('CONFIRMED','COMPLETED')
          AND b.price_amount IS NOT NULL AND b.ends_at <= ${now}
          AND b.starts_at >= ${start} AND b.starts_at < ${end}
          AND b.price_amount > coalesce(p.net, 0)
          AND (${courtId}::uuid IS NULL OR b.court_id = ${courtId}::uuid)
          AND (${sport}::text IS NULL OR c.sport::text = ${sport}::text)
      )
      SELECT x.*, count(*) OVER () AS total_count, sum(x.due) OVER () AS total_due
      FROM x ORDER BY x.starts_at DESC LIMIT ${limit}`;
    return {
      count: Number(rows[0]?.total_count ?? 0),
      amount: Number(rows[0]?.total_due ?? 0),
      rows: rows.map((r) => ({
        id: r.id, code: r.code, customerName: r.customer_name, customerPhone: r.customer_phone, courtName: r.court_name,
        startsAt: r.starts_at, endsAt: r.ends_at, price: Number(r.price), paid: Number(r.net), due: Number(r.due),
      })),
    };
  });
}
