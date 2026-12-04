import { DateTime } from "luxon";
import { z } from "zod";
import { withTenantSnapshot, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { SPORT_LABEL } from "@/modules/courts/service";
import { getStats, MAX_RANGE_DAYS } from "@/modules/dashboard/stats";
import { todayIn } from "@/modules/booking/time";
import { bool, DATE, FORMAT, localDate, yesNo, type BuiltExport, type TenantInfo } from "./common";
import type { Column, KeyValue } from "./types";

/**
 * Exportación de ESTADÍSTICAS: usa getStats (la misma lógica del panel) dentro de una lectura consistente.
 * Preserva la capacidad histórica de las canchas archivadas y reactivadas y exporta `capacityReliable` tal cual:
 * si la capacidad de una cancha no es confiable (historial de archivado incompleto) se marca y NO se oculta ni se recorta.
 * El deporte se agrega sumando capacidad y uso en minutos de sus canchas (misma fórmula que la ocupación global).
 */
export const STATS_PERIODS = ["hoy", "semana", "mes", "mes-anterior", "rango"] as const;
export const exportStatsSchema = z.object({
  periodo: z.enum(STATS_PERIODS).default("mes"),
  desde: DATE.optional(),
  hasta: DATE.optional(),
  formato: FORMAT,
  notasInternas: bool, // no aplica
});
export type ExportStatsInput = z.input<typeof exportStatsSchema>;

const hours = (min: number) => Math.round((min / 60) * 100) / 100;
const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

const OCC: Column[] = [
  { key: "name", header: "Cancha", type: "text", width: 24 },
  { key: "sport", header: "Deporte", type: "text" },
  { key: "archived", header: "Archivada", type: "text" },
  { key: "bookings", header: "Reservas", type: "int" },
  { key: "bookedHours", header: "Horas reservadas", type: "money" },
  { key: "revenue", header: "Ingresos proyectados", type: "money" },
  { key: "open", header: "Capacidad disponible (horas)", type: "money" },
  { key: "used", header: "Capacidad utilizada (horas)", type: "money" },
  { key: "pct", header: "Ocupación (%)", type: "int" },
  { key: "reliable", header: "Capacidad confiable", type: "text" },
];

export async function buildStatsExport(
  ctx: TenantContext, tenant: TenantInfo, input: ExportStatsInput, opts: { now?: Date; onlyCount?: boolean; cap?: number } = {},
): Promise<BuiltExport> {
  const p = parseOrThrow(exportStatsSchema, input);
  const now = opts.now ?? new Date();
  const tz = tenant.timezone;
  const today = DateTime.fromISO(todayIn(tz, now), { zone: tz });
  let q: { period: string; from?: string; to?: string; date?: string };
  if (p.periodo === "hoy") q = { period: "day" };
  else if (p.periodo === "semana") q = { period: "week" };
  else if (p.periodo === "mes") q = { period: "month" };
  else if (p.periodo === "mes-anterior") q = { period: "month", date: today.minus({ months: 1 }).startOf("month").toISODate()! };
  else {
    if (!p.desde || !p.hasta || p.desde > p.hasta) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"] });
    const days = Math.round(DateTime.fromISO(p.hasta).diff(DateTime.fromISO(p.desde), "days").days) + 1;
    if (days > MAX_RANGE_DAYS) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"], reason: "too_long", max: MAX_RANGE_DAYS });
    q = { period: "custom", from: p.desde, to: p.hasta };
  }
  return withTenantSnapshot(ctx, async (tx) => {
    const res = await getStats(ctx, tz, q, now, tx);
    const s = res.stats;
    const label = res.current.from === res.current.to ? res.current.from : `${res.current.from} a ${res.current.to}`;
    const courtRows = s.courts.map((c) => [c.name, c.sport ? SPORT_LABEL[c.sport as keyof typeof SPORT_LABEL] ?? c.sport : null, yesNo(c.archived), c.bookings, hours(c.minutes), c.revenue / 100, hours(c.openMinutes), hours(c.usedMinutes), c.occupancyPct, c.capacityReliable ? "Sí" : "No (estimada)"]);
    const sports = new Map<string, { bookings: number; minutes: number; revenue: number; open: number; used: number; reliable: boolean }>();
    for (const c of s.courts) {
      const k = c.sport ?? "—";
      const a = sports.get(k) ?? { bookings: 0, minutes: 0, revenue: 0, open: 0, used: 0, reliable: true };
      a.bookings += c.bookings; a.minutes += c.minutes; a.revenue += c.revenue; a.open += c.openMinutes; a.used += c.usedMinutes; a.reliable &&= c.capacityReliable;
      sports.set(k, a);
    }
    const sportRows = [...sports.entries()].map(([k, a]) => [SPORT_LABEL[k as keyof typeof SPORT_LABEL] ?? k, null, null, a.bookings, hours(a.minutes), a.revenue / 100, hours(a.open), hours(a.used), a.open ? Math.round((a.used / a.open) * 100) : null, a.reliable ? "Sí" : "No (estimada)"]);
    const unreliable = s.courts.filter((c) => !c.capacityReliable).map((c) => c.name);
    const rows: KeyValue[] = [
      { label: "Complejo", value: tenant.name },
      { label: "Período", value: label },
      { label: "Zona horaria", value: tz },
      { label: "Generado", value: localDate(now, tz), type: "datetime" },
      { label: "", value: undefined },
      { label: "RESERVAS (por fecha del turno)", value: "", bold: true },
      { label: "Reservas", value: s.bookings.total, type: "int" },
      { label: "Activas (pendientes, confirmadas, jugadas o ausentes)", value: s.bookings.active, type: "int" },
      { label: "Canceladas", value: s.bookings.cancelled, type: "int" },
      { label: "Inasistencias", value: s.bookings.noShow, type: "int" },
      { label: "Sin precio definido", value: s.bookings.withoutPrice, type: "int" },
      { label: "Tasa de cancelación (%)", value: s.cancellationRate },
      { label: "", value: undefined },
      { label: `DINERO — en ${tenant.currency}`, value: "", bold: true },
      { label: "Cobrado (pagos con fecha en el período, netos)", value: s.money.collected / 100, type: "money" },
      { label: "Proyectado", value: s.money.projected / 100, type: "money" },
      { label: "Pendiente de cobro", value: s.money.pendingCollection / 100, type: "money" },
      { label: "Inasistencias sin cobrar (no es deuda)", value: s.money.noShowUnpaid / 100, type: "money" },
      { label: "", value: undefined },
      { label: "OCUPACIÓN", value: "", bold: true },
      { label: "Capacidad disponible (horas)", value: hours(s.occupancy.openMinutes), type: "money" },
      { label: "Capacidad utilizada (horas)", value: hours(s.occupancy.bookedMinutes), type: "money" },
      { label: "Ocupación (%)", value: s.occupancy.pct },
      { label: "Canchas con capacidad no confiable", value: unreliable.length ? unreliable.join(", ") : "Ninguna" },
      { label: "", value: undefined },
      { label: "CLIENTES", value: "", bold: true },
      { label: "Clientes con reservas", value: s.customers.total, type: "int" },
      { label: "Nuevos", value: s.customers.new, type: "int" },
      { label: "Recurrentes", value: s.customers.returning, type: "int" },
      { label: "", value: undefined },
      { label: "Visitas al perfil público", value: s.marketplace.profileViews, type: "int" },
      { label: "Reservas online desde TURNUP", value: s.marketplace.onlineFromMarketplace, type: "int" },
      { label: "Reservas online por enlace directo", value: s.marketplace.onlineDirect, type: "int" },
      { label: "", value: undefined },
      { label: "La ocupación no se recorta: si superara 100 %, sería una inconsistencia visible que hay que revisar, no ocultar.", value: "" },
      { label: "Una cancha archivada conserva su capacidad mientras estuvo activa; si su historial es incompleto se marca «No (estimada)».", value: "" },
    ];
    const hoursTable = { name: "Por horario", columns: [{ key: "h", header: "Hora de inicio", type: "text" as const }, { key: "n", header: "Reservas", type: "int" as const }], rows: s.byHour.map((n, h) => [`${String(h).padStart(2, "0")}:00`, n]) };
    const primary = { name: "Por cancha", columns: OCC, rows: courtRows };
    return {
      workbook: { summary: { title: `Estadísticas — ${tenant.name}`, rows }, tables: [
        primary,
        { name: "Por deporte", columns: OCC.map((c) => (c.key === "name" ? { ...c, header: "Deporte" } : c)), rows: sportRows },
        hoursTable,
        { name: "Por día de la semana", columns: [{ key: "d", header: "Día", type: "text" as const }, { key: "n", header: "Reservas", type: "int" as const }], rows: s.byWeekday.map((n, i) => [WEEKDAYS[i]!, n]) },
      ] },
      primary, total: courtRows.length, range: { from: res.current.from, to: res.current.to, label },
      auditFilters: { periodo: p.periodo, desde: p.desde ?? null, hasta: p.hasta ?? null },
    };
  });
}
