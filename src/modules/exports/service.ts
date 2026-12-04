import type { ZodType } from "zod";
import { audit, type Actor } from "@/lib/audit";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { buildBookingsExport, exportBookingsSchema } from "./bookings-dataset";
import type { BuiltExport, TenantInfo } from "./common";
import { toCsvTable } from "./csv-table";
import { buildCustomersExport, exportCustomersSchema } from "./customers-dataset";
import { buildFinanceExport, exportFinanceSchema } from "./finance-dataset";
import { ExportBudget } from "./limits";
import { buildStatsExport, exportStatsSchema } from "./stats-dataset";
import { buildTransfersExport, exportTransfersSchema } from "./transfers-dataset";
import { buildXlsx } from "./xlsx";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CSV_MIME = "text/csv; charset=utf-8";

export const EXPORT_KINDS = ["reservas", "finanzas", "clientes", "estadisticas", "transferencias"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
type Opts = { now?: Date; onlyCount?: boolean; cap?: number };
type Def = { schema: ZodType<{ formato: "xlsx" | "csv" }>; build: (ctx: TenantContext, t: TenantInfo, input: never, o: Opts) => Promise<BuiltExport> };

const REGISTRY: Record<ExportKind, Def> = {
  reservas: {
    schema: exportBookingsSchema as never,
    build: async (ctx, t, input, o) => {
      const e = await buildBookingsExport(ctx, t, input, o);
      const p = exportBookingsSchema.parse(input);
      return {
        workbook: e.workbook, primary: e.bookings, total: e.total, range: { from: e.range.from, to: e.range.to, label: e.range.label },
        filenameExtra: p.criterio === "creacion" ? "-por-creacion" : "",
        auditFilters: { periodo: p.periodo, desde: p.desde ?? null, hasta: p.hasta ?? null, criterio: p.criterio, courtId: p.courtId ?? null, sport: p.sport ?? null, status: p.status ?? null, pago: p.pago ?? null, origen: p.origen ?? null, notasInternas: p.notasInternas },
      };
    },
  },
  finanzas: { schema: exportFinanceSchema as never, build: buildFinanceExport as never },
  clientes: { schema: exportCustomersSchema as never, build: buildCustomersExport as never },
  estadisticas: { schema: exportStatsSchema as never, build: buildStatsExport as never },
  transferencias: { schema: exportTransfersSchema as never, build: buildTransfersExport as never },
};

export const isExportKind = (v: string | null | undefined): v is ExportKind => EXPORT_KINDS.includes(v as ExportKind);

/** Registro de auditoría de la exportación: actor, complejo, filtros, formato, cantidad, tamaño, tiempo y resultado. Sin datos personales. */
export async function auditExport(ctx: TenantContext, actor: Actor, meta: { kind: string; format?: string; filters: Record<string, unknown>; rows?: number; bytes?: number; ms?: number; result: "ok" | "error"; error?: string }) {
  await withTenant(ctx, (tx) => audit(tx, {
    tenantId: ctx.tenantId, actor, action: "data.exported", entityType: "export", entityId: null,
    metadata: { kind: meta.kind, format: meta.format ?? null, filters: meta.filters as never, rows: meta.rows ?? 0, bytes: meta.bytes ?? 0, ms: meta.ms ?? 0, result: meta.result, error: meta.error ?? null },
  }));
}

/** Nombre de archivo: módulo, período y formato; nunca datos personales. */
export function exportFilename(tenant: { slug?: string }, kind: string, range: { from: string | null; to: string | null }, extra: string, format: string, now: Date) {
  const span = range.from && range.to ? (range.from === range.to ? range.from : `${range.from}_a_${range.to}`) : `historial-${now.toISOString().slice(0, 10)}`;
  return `turnup-${tenant.slug ?? "complejo"}-${kind}-${span}${extra}.${format}`;
}

export async function runExport(kind: ExportKind, ctx: TenantContext, tenant: TenantInfo, input: unknown, actor: Actor, now = new Date()) {
  const def = REGISTRY[kind];
  const parsed = def.schema.safeParse(input);
  if (!parsed.success) {
    await auditExport(ctx, actor, { kind, filters: {}, result: "error", error: "VALIDATION_ERROR" }).catch(() => undefined);
    throw new AppError("VALIDATION_ERROR", { fields: [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "_"))] });
  }
  const format = parsed.data.formato;
  const budget = new ExportBudget();
  let built: BuiltExport | null = null;
  try {
    built = await def.build(ctx, tenant, parsed.data as never, { now });
    budget.check(built.total);
    const bytes = format === "xlsx"
      ? buildXlsx(built.workbook, { title: `${kind} ${tenant.name}`, created: now })
      : new TextEncoder().encode(toCsvTable(built.primary));
    budget.checkBytes(bytes.byteLength); // tamaño REAL del archivo, además del límite de filas
    const ms = Math.round(performance.now() - budget.startedAt);
    await auditExport(ctx, actor, { kind, format, filters: built.auditFilters, rows: built.total, bytes: bytes.byteLength, ms, result: "ok" });
    return { bytes, total: built.total, mime: format === "xlsx" ? XLSX_MIME : CSV_MIME, filename: exportFilename(tenant, kind, built.range, built.filenameExtra ?? "", format, now), ms };
  } catch (e) {
    await auditExport(ctx, actor, { kind, format, filters: built?.auditFilters ?? {}, ms: Math.round(performance.now() - budget.startedAt), result: "error", error: e instanceof AppError ? `${e.code}${e.details?.reason ? `:${String(e.details.reason)}` : ""}` : "INTERNAL" }).catch(() => undefined);
    throw e;
  }
}

/** Cantidad de registros que exportaría el filtro actual (sin generar el archivo). */
export async function countExport(kind: ExportKind, ctx: TenantContext, tenant: TenantInfo, input: unknown, now = new Date()) {
  const def = REGISTRY[kind];
  const parsed = def.schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", { fields: [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "_"))] });
  const r = await def.build(ctx, tenant, parsed.data as never, { now, onlyCount: true });
  return { count: r.total, range: r.range };
}

// Compatibilidad con la primera etapa (Reservas).
export const runBookingsExport = (ctx: TenantContext, tenant: TenantInfo, input: unknown, actor: Actor, now?: Date) => runExport("reservas", ctx, tenant, input, actor, now);
export const countBookings = (ctx: TenantContext, tenant: TenantInfo, input: unknown, now?: Date) => countExport("reservas", ctx, tenant, input, now);
