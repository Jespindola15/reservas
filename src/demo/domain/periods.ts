import { DateTime } from "luxon";
import { localMidnight, todayIn } from "@/modules/booking/time";

/**
 * Períodos de Finanzas y Estadísticas. Copia PURA (sin base de datos) de las funciones del producto real:
 *  - `resolvePeriod`  ← src/modules/dashboard/activity.ts
 *  - `resolveRange`, `delta` ← src/modules/dashboard/stats.ts
 * Esos módulos importan el contexto de base de datos y no pueden cargarse en la demo; la paridad se VERIFICA EJECUTANDO ambas implementaciones
 * contra la misma entrada: tests/integration/parity-demo-real-{finanzas,estadisticas,exportaciones}.test.ts (base PostgreSQL aislada, solo en CI/local de pruebas),
 * además de tests/demo/finance-fixture.test.ts, stats-incidents.test.ts y parity-fixes.test.ts (sin base de datos).
 */

export const PERIOD_PRESETS = ["hoy", "ayer", "semana", "semana-anterior", "mes", "mes-anterior", "anio", "rango"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  hoy: "Hoy", ayer: "Ayer", semana: "Esta semana", "semana-anterior": "Semana anterior",
  mes: "Este mes", "mes-anterior": "Mes anterior", anio: "Este año", rango: "Rango",
};
export const FINANCE_MAX_RANGE_DAYS = 366;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type Period = { preset: PeriodPreset; from: string; to: string; days: number; error?: string };

/** Período local inclusivo [from, to] a partir de un atajo o de un rango personalizado (Finanzas). */
export function resolvePeriod(input: { periodo?: string; desde?: string; hasta?: string }, tz: string, now: Date): Period {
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
      if (to.diff(from, "days").days + 1 > FINANCE_MAX_RANGE_DAYS) {
        to = from.plus({ days: FINANCE_MAX_RANGE_DAYS - 1 });
        error = `El rango máximo es de ${FINANCE_MAX_RANGE_DAYS} días: se muestra hasta el ${to.toFormat("dd/LL/yyyy")}.`;
      }
      break;
    }
    default: from = to = today;
  }
  return { preset, from: iso(from), to: iso(to), days: Math.round(to.diff(from, "days").days) + 1, error };
}

/* ───────────── Estadísticas ───────────── */

export const STATS_MAX_RANGE_DAYS = 92;
export const STATS_PERIODS = ["day", "week", "month", "custom"] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];
export const STATS_PERIOD_LABEL: Record<StatsPeriod, string> = { day: "Día", week: "Semana", month: "Mes", custom: "Personalizado" };
export type Range = { from: string; to: string; days: number };

/** Período pedido → rango de fechas locales y período anterior equivalente. */
export function resolveRange(input: { period?: string; from?: string; to?: string; date?: string }, tz: string, now: Date) {
  const period = (STATS_PERIODS as readonly string[]).includes(input.period ?? "") ? (input.period as StatsPeriod) : "month";
  const anchorStr = input.date && DATE_RE.test(input.date) ? input.date : todayIn(tz, now);
  let anchor = DateTime.fromISO(anchorStr, { zone: tz });
  if (!anchor.isValid) anchor = DateTime.fromISO(todayIn(tz, now), { zone: tz });
  let error: string | null = null;
  let from: DateTime;
  let to: DateTime;
  if (period === "day") { from = anchor; to = anchor; }
  else if (period === "week") { from = anchor.startOf("week"); to = from.plus({ days: 6 }); }
  else if (period === "month") { from = anchor.startOf("month"); to = anchor.endOf("month").startOf("day"); }
  else {
    const f = input.from && DATE_RE.test(input.from) ? DateTime.fromISO(input.from, { zone: tz }) : null;
    const t = input.to && DATE_RE.test(input.to) ? DateTime.fromISO(input.to, { zone: tz }) : null;
    if (!f?.isValid || !t?.isValid || t < f) { error = "Elegí un rango de fechas válido. Se muestra el día de hoy."; from = anchor; to = anchor; }
    else { from = f; to = t; }
  }
  let days = Math.round(to.diff(from, "days").days) + 1;
  if (days > STATS_MAX_RANGE_DAYS) {
    error = `El rango máximo es de ${STATS_MAX_RANGE_DAYS} días; se recortó.`;
    to = from.plus({ days: STATS_MAX_RANGE_DAYS - 1 });
    days = STATS_MAX_RANGE_DAYS;
  }
  const prevTo = from.minus({ days: 1 });
  const prevFrom = prevTo.minus({ days: days - 1 });
  const iso = (d: DateTime) => d.toISODate()!;
  return {
    period, error,
    current: { from: iso(from), to: iso(to), days } satisfies Range,
    previous: { from: iso(prevFrom), to: iso(prevTo), days } satisfies Range,
  };
}

/** Variación porcentual entre períodos; null si el anterior es 0. */
export function delta(curr: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}
