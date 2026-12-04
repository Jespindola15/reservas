import { DateTime } from "luxon";
import { z } from "zod";
import type { LocalDate, Table, Workbook } from "./types";

export type TenantInfo = { slug?: string; name: string; timezone: string; currency: string };

/** Resultado común de todas las exportaciones: el libro completo (XLSX) y la tabla principal (CSV). */
export type BuiltExport = {
  workbook: Workbook;
  primary: Table;
  total: number;
  range: { from: string | null; to: string | null; label: string };
  /** Filtros sin datos personales, para la auditoría. */
  auditFilters: Record<string, unknown>;
  /** Texto extra para el nombre del archivo (p. ej. el criterio de fecha). */
  filenameExtra?: string;
};

export const cents = (n: number | bigint | null | undefined): number | null => (n === null || n === undefined ? null : Number(n) / 100);
export function localDate(d: Date | null | undefined, tz: string): LocalDate | null {
  if (!d) return null;
  const t = DateTime.fromJSDate(d, { zone: tz });
  return { y: t.year, m: t.month, d: t.day, hh: t.hour, mm: t.minute, ss: 0 };
}
export const yesNo = (v: boolean) => (v ? "Sí" : "No");

export const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const bool = z.union([z.boolean(), z.enum(["1", "true", "0", "false"]).transform((v) => v === "1" || v === "true")]).default(false);
export const FORMAT = z.enum(["xlsx", "csv"]).default("xlsx");
export const SPORT = z.enum(["FOOTBALL_5", "FOOTBALL_7", "FOOTBALL_11", "PADEL"]);
