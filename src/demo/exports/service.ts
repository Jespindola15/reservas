import { buildXlsx } from "@/modules/exports/xlsx";
import { toCsvTable } from "@/modules/exports/csv-table";
import type { DemoDataset } from "../types";
import { BUILDERS, type ExportKind, type ExportParams } from "./datasets";
import { EXPORT_MAX_BYTES, ExportError, LIMIT_MESSAGE } from "./limits";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CSV_MIME = "text/csv; charset=utf-8";

/** Nombre de archivo: módulo, período y formato; nunca datos personales. Lleva «demo» para que no se confunda con un archivo real. */
export function exportFilename(slug: string, kind: string, range: { from: string | null; to: string | null }, extra: string, format: string, now: Date) {
  const span = range.from && range.to ? (range.from === range.to ? range.from : `${range.from}_a_${range.to}`) : `historial-${now.toISOString().slice(0, 10)}`;
  return `turnup-demo-${slug}-${kind}-${span}${extra}.${format}`;
}

export function countDemoExport(kind: ExportKind, view: DemoDataset, params: ExportParams, now: Date) {
  const b = BUILDERS[kind](view, { name: view.tenant.name, timezone: view.tenant.timezone, currency: view.tenant.currency, slug: view.tenant.slug }, params, now);
  return { count: b.total, range: b.range };
}

/** Genera el archivo EN EL NAVEGADOR a partir del estado local. No hay red, servidor ni base de datos. */
export function generateDemoExport(kind: ExportKind, view: DemoDataset, params: ExportParams, now: Date) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const format = params.formato === "csv" ? "csv" : "xlsx";
  const tenant = { name: view.tenant.name, timezone: view.tenant.timezone, currency: view.tenant.currency, slug: view.tenant.slug };
  const built = BUILDERS[kind](view, tenant, params, now);
  const bytes = format === "xlsx" ? buildXlsx(built.workbook, { title: `${kind} ${tenant.name} (datos ficticios)`, creator: "TURNUP Demo (datos ficticios)", created: now }) : new TextEncoder().encode(toCsvTable(built.primary));
  if (bytes.byteLength > EXPORT_MAX_BYTES) throw new ExportError("EXPORT_TOO_LARGE", LIMIT_MESSAGE.size, "size");
  const ms = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
  return { bytes, total: built.total, mime: format === "xlsx" ? XLSX_MIME : CSV_MIME, filename: exportFilename(view.tenant.slug, kind, built.range, built.filenameExtra ?? "", format, now), ms, format };
}
