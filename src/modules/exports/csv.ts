import { neutralizeFormula } from "./safe";
import { DateTime } from "luxon";
import type { BookingStatus, Prisma } from "@/generated/prisma/client";
import { audit, type Actor } from "@/lib/audit";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { bookingFiltersSchema, type BookingFilters } from "@/modules/booking/admin-queries";
import { localMidnight } from "@/modules/booking/time";

/** Máximo de filas por exportación: evita respuestas gigantes en funciones serverless. */
export const EXPORT_MAX_ROWS = 10_000;

/**
 * Celda CSV segura:
 *  - comillas dobles escapadas y la celda siempre entre comillas;
 *  - protección contra inyección de fórmulas (CSV injection): si empieza con = + - @ TAB o CR,
 *    se antepone un apóstrofo para que Excel / Sheets lo traten como texto.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let s = value instanceof Date ? value.toISOString() : String(value);
  s = neutralizeFormula(s); // mismas reglas que las exportaciones nuevas: espacios y caracteres de control iniciales, anchos completos, etc.
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // BOM para que Excel detecte UTF-8 (acentos y ñ). Separador coma, fin de línea CRLF (RFC 4180).
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const STATUS_ES: Record<string, string> = {
  PENDING: "Pendiente", CONFIRMED: "Confirmada", CANCELLED: "Cancelada", REJECTED: "Rechazada",
  COMPLETED: "Jugada", NO_SHOW: "No se presentó", EXPIRED: "Vencida",
};

export async function exportBookingsCsv(ctx: TenantContext, timezone: string, filters: BookingFilters, actor: Actor) {
  const f = parseOrThrow(bookingFiltersSchema, filters);
  const where: Prisma.BookingWhereInput = { tenantId: ctx.tenantId };
  if (f.status) where.status = f.status as BookingStatus;
  if (f.courtId) where.courtId = f.courtId;
  const startsAt: Prisma.DateTimeFilter = {};
  if (f.from) startsAt.gte = localMidnight(f.from, timezone)?.toJSDate();
  if (f.to) startsAt.lt = localMidnight(f.to, timezone)?.plus({ days: 1 }).toJSDate();
  if (startsAt.gte || startsAt.lt) where.startsAt = startsAt;

  return withTenant(ctx, async (tx) => {
    const count = await tx.booking.count({ where });
    if (count > EXPORT_MAX_ROWS) throw new AppError("LIMIT_REACHED", { resource: "export", max: EXPORT_MAX_ROWS, count });
    const rows = await tx.booking.findMany({
      where,
      orderBy: { startsAt: "asc" },
      select: {
        code: true, status: true, source: true, startsAt: true, endsAt: true, durationMinutes: true,
        priceAmount: true, currency: true, customerName: true, customerPhone: true, customerEmail: true,
        court: { select: { name: true } }, createdAt: true,
      },
    });
    await audit(tx, {
      tenantId: ctx.tenantId, actor, action: "data.exported", entityType: "booking", entityId: null,
      metadata: { kind: "bookings", rows: rows.length, filters: { status: f.status, courtId: f.courtId, from: f.from, to: f.to } },
    });
    const local = (d: Date) => DateTime.fromJSDate(d, { zone: timezone }).toFormat("yyyy-MM-dd HH:mm");
    return toCsv(
      ["Código", "Estado", "Origen", "Cancha", "Inicio (hora local)", "Fin (hora local)", "Minutos", "Precio", "Moneda", "Cliente", "Teléfono", "Email", "Creada (UTC)"],
      rows.map((r) => [
        r.code, STATUS_ES[r.status] ?? r.status, r.source, r.court.name, local(r.startsAt), local(r.endsAt), r.durationMinutes,
        r.priceAmount ?? "", r.currency, r.customerName, r.customerPhone, r.customerEmail ?? "", r.createdAt,
      ]),
    );
  });
}

/** Ruta CSV antigua de clientes. Mismas reglas de privacidad que la exportación nueva: las notas internas NO se exportan salvo pedido explícito. */
export async function exportCustomersCsv(ctx: TenantContext, actor: Actor, opts: { notasInternas?: boolean } = {}) {
  const withNotes = opts.notasInternas === true;
  return withTenant(ctx, async (tx) => {
    const count = await tx.customer.count({ where: { tenantId: ctx.tenantId } });
    if (count > EXPORT_MAX_ROWS) throw new AppError("LIMIT_REACHED", { resource: "export", max: EXPORT_MAX_ROWS, count });
    const rows = await tx.customer.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true, email: true, ...(withNotes ? { notes: true } : {}), createdAt: true, _count: { select: { bookings: true } } },
    });
    const now = new Date();
    const stats = await tx.$queryRaw<{ customer_id: string; visits: bigint; cancels: bigint; noshows: bigint; last_visit: Date | null; paid: bigint }[]>`
      SELECT b.customer_id,
        count(*) FILTER (WHERE b.status IN ('CONFIRMED','COMPLETED') AND b.starts_at < ${now}) AS visits,
        count(*) FILTER (WHERE b.status = 'CANCELLED') AS cancels,
        count(*) FILTER (WHERE b.status = 'NO_SHOW') AS noshows,
        max(b.starts_at) FILTER (WHERE b.status IN ('CONFIRMED','COMPLETED') AND b.starts_at < ${now}) AS last_visit,
        coalesce((SELECT sum(CASE WHEN p.kind = 'REFUND' THEN -p.amount ELSE p.amount END)
                  FROM booking_payments p JOIN bookings b2 ON b2.tenant_id = p.tenant_id AND b2.id = p.booking_id
                  WHERE p.tenant_id = ${ctx.tenantId}::uuid AND b2.customer_id = b.customer_id), 0)::bigint AS paid
      FROM bookings b WHERE b.tenant_id = ${ctx.tenantId}::uuid GROUP BY b.customer_id`;
    const by = new Map(stats.map((s) => [s.customer_id, s]));
    await audit(tx, { tenantId: ctx.tenantId, actor, action: "data.exported", entityType: "customer", entityId: null, metadata: { kind: "customers", rows: rows.length, internalNotes: withNotes } });
    return toCsv(
      ["Nombre", "Teléfono", "Email", "Reservas", ...(withNotes ? ["Notas internas"] : []), "Alta (UTC)", "Visitas", "Cancelaciones", "Ausencias", "Última visita (UTC)", "Total abonado"],
      rows.map((r) => {
        const s = by.get(r.id);
        return [
          r.name, r.phone ?? "", r.email ?? "", r._count.bookings, ...(withNotes ? [(r as { notes?: string | null }).notes ?? ""] : []), r.createdAt,
          Number(s?.visits ?? 0), Number(s?.cancels ?? 0), Number(s?.noshows ?? 0), s?.last_visit ?? "",
          (Number(s?.paid ?? 0) / 100).toFixed(2),
        ];
      }),
    );
  });
}

const KIND_ES: Record<string, string> = { DEPOSIT: "Seña", PAYMENT: "Pago", REFUND: "Devolución" };
const METHOD_ES: Record<string, string> = { CASH: "Efectivo", TRANSFER: "Transferencia", CARD: "Tarjeta", MERCADOPAGO_MANUAL: "Mercado Pago (manual)", OTHER: "Otro" };
const pesos = (cents: number) => (cents / 100).toFixed(2);

/** Cobros según FECHA DE PAGO (V2 etapa C). Mismos filtros que Finanzas. Importes en pesos. */
export async function exportPaymentsCsv(
  ctx: TenantContext, timezone: string, period: { from: string; to: string }, filters: { courtId?: string; sport?: string }, actor: Actor,
) {
  const start = localMidnight(period.from, timezone)?.toJSDate();
  const end = localMidnight(period.to, timezone)?.plus({ days: 1 }).toJSDate();
  if (!start || !end) throw new AppError("VALIDATION_ERROR");
  const booking: Prisma.BookingWhereInput = {
    ...(filters.courtId ? { courtId: filters.courtId } : {}),
    ...(filters.sport ? { court: { sport: filters.sport as never } } : {}),
  };
  const where: Prisma.BookingPaymentWhereInput = { tenantId: ctx.tenantId, paidAt: { gte: start, lt: end }, ...(Object.keys(booking).length ? { booking } : {}) };
  return withTenant(ctx, async (tx) => {
    const count = await tx.bookingPayment.count({ where });
    if (count > EXPORT_MAX_ROWS) throw new AppError("LIMIT_REACHED", { resource: "export", max: EXPORT_MAX_ROWS, count });
    const rows = await tx.bookingPayment.findMany({
      where,
      orderBy: [{ paidAt: "asc" }, { id: "asc" }],
      select: { kind: true, method: true, amount: true, paidAt: true, note: true, booking: { select: { code: true, customerName: true, startsAt: true, currency: true, court: { select: { name: true } } } } },
    });
    await audit(tx, { tenantId: ctx.tenantId, actor, action: "data.exported", entityType: "booking", entityId: null, metadata: { kind: "payments", rows: rows.length, period, filters } });
    const local = (d: Date) => DateTime.fromJSDate(d, { zone: timezone }).toFormat("yyyy-MM-dd HH:mm");
    return toCsv(
      ["Fecha de pago (hora local)", "Tipo", "Medio", "Importe", "Moneda", "Reserva", "Cliente", "Cancha", "Turno (hora local)", "Nota"],
      rows.map((r) => [
        local(r.paidAt), KIND_ES[r.kind] ?? r.kind, METHOD_ES[r.method] ?? r.method,
        (r.kind === "REFUND" ? "-" : "") + pesos(r.amount), r.booking.currency, r.booking.code, r.booking.customerName, r.booking.court.name, local(r.booking.startsAt), r.note ?? "",
      ]),
    );
  });
}

/** Actividad según FECHA DEL TURNO, un renglón por día (V2 etapa C). Importes en pesos. */
export async function exportActivityCsv(
  ctx: TenantContext, timezone: string, period: { from: string; to: string }, filters: { courtId?: string; sport?: string }, actor: Actor,
) {
  const { getActivity } = await import("@/modules/dashboard/activity");
  const a = await getActivity(ctx, timezone, period, filters);
  await withTenant(ctx, (tx) => audit(tx, { tenantId: ctx.tenantId, actor, action: "data.exported", entityType: "booking", entityId: null, metadata: { kind: "activity", rows: a.days.length, period, filters } }));
  return toCsv(
    ["Día", "Turnos facturables", "Proyectado", "Turnos finalizados", "Valor finalizado", "Abonado", "Saldo exigible", "Saldo de finalizados", "Pendientes de confirmar", "Canceladas/rechazadas/vencidas", "Cobrado en cancelaciones", "Inasistencias", "Cobrado en inasistencias", "Sin precio"],
    a.days.map((d) => [
      d.day, d.billable, pesos(d.projected), d.finished, pesos(d.finishedValue), pesos(d.paid), pesos(d.due), pesos(d.finishedDue),
      d.pending, d.closed, pesos(d.closedPaid), d.noShow, pesos(d.noShowPaid), d.withoutPrice,
    ]),
  );
}
