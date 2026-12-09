import { DateTime } from "luxon";
import { wallTimeToInstant } from "@/modules/booking/time";

export function addDays(date: string, n: number, tz: string): string {
  return DateTime.fromISO(date, { zone: tz }).plus({ days: n }).toISODate() ?? date;
}

/** Diferencia en días de calendario entre dos fechas YYYY-MM-DD (aritmética UTC: sin costo de zona horaria). */
export function diffDays(from: string, to: string, _tz?: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function instantAt(date: string, minute: number, tz: string): Date {
  const dt = wallTimeToInstant(date, minute, tz);
  if (!dt) throw new Error(`Hora local inexistente: ${date} ${minute}`);
  return dt.toJSDate();
}

export const iso = (d: Date): string => d.toISOString();
export const plusMinutes = (d: Date, m: number): Date => new Date(d.getTime() + m * 60_000);
