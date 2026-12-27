import { z } from "zod";
import type { PaymentKind } from "@/generated/prisma/client";
import { audit, type Actor } from "@/lib/audit";
import { withTenant, type TenantContext, type Tx } from "@/lib/db/tenant-context";
import type { PaidTotals } from "./states";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";

/**
 * Pagos y señas registrados A MANO (efectivo, transferencia, posnet...). No hay cobro
 * online ni se guardan datos de tarjetas. Los registros no se editan: se anulan (borrado
 * auditado) y se cargan de nuevo, para que la historia sea trazable.
 *
 * Integridad (V2 etapa B):
 *  - Cada operación lleva una clave de idempotencia PERSISTENTE (índice único por complejo):
 *    repetir la misma operación devuelve el pago ya registrado en lugar de duplicarlo.
 *  - La fila de la reserva se bloquea (SELECT … FOR UPDATE) durante el registro o la anulación,
 *    así dos cobros simultáneos se calculan uno después del otro.
 *  - Una seña o pago nunca puede superar el saldo pendiente calculado por el SERVIDOR.
 */
export const PAYMENT_METHODS = ["CASH", "TRANSFER", "CARD", "MERCADOPAGO_MANUAL", "OTHER"] as const;
export const METHOD_LABEL: Record<(typeof PAYMENT_METHODS)[number], string> = {
  CASH: "Efectivo", TRANSFER: "Transferencia", CARD: "Tarjeta (posnet)", MERCADOPAGO_MANUAL: "Mercado Pago (manual)", OTHER: "Otro",
};
export const KIND_LABEL: Record<PaymentKind, string> = { DEPOSIT: "Seña", PAYMENT: "Pago", REFUND: "Devolución" };

export const paymentSchema = z.object({
  bookingId: z.uuid(),
  kind: z.enum(["DEPOSIT", "PAYMENT", "REFUND"]),
  method: z.enum(PAYMENT_METHODS),
  /** En pesos (con hasta 2 decimales); se guarda en centavos. */
  amount: z.coerce.number().positive().max(1_000_000).transform((v) => Math.round(v * 100)),
  note: z.string().trim().max(300).optional().transform((v) => v || null),
  /** Clave única de la operación (la genera el formulario). Opcional solo por compatibilidad. */
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,80}$/).optional(),
  /** Cobrar sobre una reserva CANCELADA exige confirmarlo (p. ej. cargo por cancelación): evita cobros por error. */
  confirmClosed: z.boolean().optional(),
});

/**
 * total = precio congelado de la reserva; paid = neto abonado (pagos − devoluciones);
 * due = lo que falta para el total. enforceable = si ese saldo es exigible: las inasistencias
 * no lo son mientras TURNUP no tenga una política de cargo por inasistencia (no se inventa deuda).
 */
export type Balance = { total: number | null; paid: number; due: number | null; enforceable: boolean };

export function computeBalance(priceAmount: number | null, payments: { kind: PaymentKind; amount: number }[], status?: string): Balance {
  const paid = payments.reduce((a, p) => a + (p.kind === "REFUND" ? -p.amount : p.amount), 0);
  return { total: priceAmount, paid, due: priceAmount === null ? null : Math.max(0, priceAmount - paid), enforceable: status !== "NO_SHOW" };
}

/** Bloquea la fila de la reserva hasta el fin de la transacción (serializa cobros simultáneos). */
async function lockBooking(tx: Tx, tenantId: string, bookingId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM bookings WHERE tenant_id = ${tenantId}::uuid AND id = ${bookingId}::uuid FOR UPDATE`;
  if (!rows.length) throw new AppError("BOOKING_NOT_FOUND");
}

export async function getBookingPayments(ctx: TenantContext, bookingId: string) {
  parseOrThrow(z.uuid(), bookingId);
  return withTenant(ctx, async (tx) => {
    const booking = await tx.booking.findFirst({ where: { id: bookingId, tenantId: ctx.tenantId }, select: { priceAmount: true, currency: true, status: true } });
    if (!booking) throw new AppError("BOOKING_NOT_FOUND");
    const payments = await tx.bookingPayment.findMany({
      where: { tenantId: ctx.tenantId, bookingId },
      orderBy: { paidAt: "asc" },
      select: { id: true, kind: true, method: true, amount: true, note: true, paidAt: true },
    });
    return { payments, currency: booking.currency, balance: computeBalance(booking.priceAmount, payments, booking.status) };
  });
}

export async function recordPayment(ctx: TenantContext, raw: z.input<typeof paymentSchema>, actor: Actor) {
  const data = parseOrThrow(paymentSchema, raw);
  return registerPayment(ctx, data, actor, null);
}

export const settleSchema = z.object({
  bookingId: z.uuid(),
  method: z.enum(PAYMENT_METHODS),
  /** Saldo que vio la persona al confirmar (centavos). Si cambió, no se registra nada. */
  expectedDue: z.coerce.number().int().min(1).max(100_000_000),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,80}$/),
});

/**
 * "Marcar como totalmente pagado": registra como PAGO exactamente el saldo pendiente que calcula
 * el SERVIDOR en este momento (con la reserva bloqueada). Usa el mismo registro, la misma
 * idempotencia, el mismo bloqueo y la misma auditoría que cualquier otro pago: no es un sistema aparte.
 *  - Solo para turnos confirmados o jugados con precio definido (inasistencias y reservas
 *    cerradas no tienen saldo exigible).
 *  - Si el saldo cambió desde que se mostró (otro pago entretanto), no registra nada.
 *  - Si ya está pagada, no registra nada.
 */
export async function settleBalance(ctx: TenantContext, raw: z.input<typeof settleSchema>, actor: Actor) {
  const d = parseOrThrow(settleSchema, raw);
  return registerPayment(
    ctx,
    { bookingId: d.bookingId, kind: "PAYMENT", method: d.method, amount: 0, note: "Saldo total", idempotencyKey: d.idempotencyKey },
    actor,
    { expectedDue: d.expectedDue },
  );
}

type PaymentData = z.output<typeof paymentSchema>;

async function registerPayment(ctx: TenantContext, data: PaymentData, actor: Actor, settle: { expectedDue: number } | null) {
  const run = () => withTenant(ctx, async (tx) => {
    await lockBooking(tx, ctx.tenantId, data.bookingId);
    const booking = await tx.booking.findFirst({ where: { id: data.bookingId, tenantId: ctx.tenantId }, select: { id: true, priceAmount: true, status: true } });
    if (!booking) throw new AppError("BOOKING_NOT_FOUND");
    const previous = await tx.bookingPayment.findMany({ where: { tenantId: ctx.tenantId, bookingId: booking.id }, select: { id: true, kind: true, method: true, amount: true, idempotencyKey: true } });

    // Reintento de la MISMA operación: se devuelve el pago ya registrado, sin duplicar.
    if (data.idempotencyKey) {
      const same = await tx.bookingPayment.findFirst({
        where: { tenantId: ctx.tenantId, idempotencyKey: data.idempotencyKey },
        select: { id: true, bookingId: true, kind: true, method: true, amount: true },
      });
      if (same) {
        const sameAmount = settle ? true : same.amount === data.amount;
        if (same.bookingId !== booking.id || same.kind !== data.kind || same.method !== data.method || !sameAmount) {
          throw new AppError("IDEMPOTENCY_MISMATCH");
        }
        return { id: same.id, replayed: true, amount: same.amount, balance: computeBalance(booking.priceAmount, previous, booking.status) };
      }
    }

    const before = computeBalance(booking.priceAmount, previous, booking.status);
    let amount = data.amount;
    if (settle) {
      if (!["CONFIRMED", "COMPLETED"].includes(booking.status) || before.due === null) throw new AppError("SETTLE_NOT_ALLOWED");
      if (before.due === 0) throw new AppError("BOOKING_ALREADY_PAID");
      if (before.due !== settle.expectedDue) throw new AppError("BALANCE_CHANGED", { due: before.due });
      amount = before.due;
    }
    if (data.kind === "REFUND" && amount > before.paid) throw new AppError("VALIDATION_ERROR", { field: "amount", reason: "refund_exceeds_paid" });
    if (data.kind !== "REFUND" && ["REJECTED", "EXPIRED"].includes(booking.status)) throw new AppError("VALIDATION_ERROR", { reason: "booking_not_active" });
    if (data.kind !== "REFUND" && booking.status === "CANCELLED" && !data.confirmClosed) throw new AppError("PAYMENT_ON_CANCELLED_CONFIRM");
    // Tope: lo cobrado nunca supera el precio de la reserva (si el precio está definido).
    if (data.kind !== "REFUND" && before.due !== null && amount > before.due) {
      throw new AppError("PAYMENT_EXCEEDS_BALANCE", { due: before.due, amount });
    }
    const p = await tx.bookingPayment.create({
      data: {
        tenantId: ctx.tenantId, bookingId: booking.id, kind: data.kind, method: data.method, amount, note: data.note,
        recordedByUserId: actor.type === "USER" ? actor.userId : null, idempotencyKey: data.idempotencyKey ?? null,
      },
      select: { id: true },
    });
    await audit(tx, {
      tenantId: ctx.tenantId, actor, action: settle ? "booking.payment.settled" : "booking.payment.recorded", entityType: "booking", entityId: booking.id,
      metadata: { paymentId: p.id, kind: data.kind, method: data.method, amount, dueBefore: before.due },
    });
    return { id: p.id, replayed: false, amount, balance: computeBalance(booking.priceAmount, [...previous, { kind: data.kind, amount }], booking.status) };
  });
  try {
    return await run();
  } catch (e) {
    // Dos envíos simultáneos con la misma clave: el segundo choca con el índice único.
    // Se reintenta una vez y el reintento encuentra el pago ya registrado.
    if (data.idempotencyKey && isUniqueViolation(e)) return run();
    throw e;
  }
}

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; meta?: { code?: string }; cause?: { code?: string } } | null;
  return err?.code === "P2002" || err?.code === "23505" || err?.meta?.code === "23505" || err?.cause?.code === "23505";
}

/** Anula un pago cargado por error (solo dueño/administrador). Queda en la auditoría con su importe. */
export async function voidPayment(ctx: TenantContext, paymentId: string, actor: Actor) {
  parseOrThrow(z.uuid(), paymentId);
  return withTenant(ctx, async (tx) => {
    const p = await tx.bookingPayment.findFirst({ where: { id: paymentId, tenantId: ctx.tenantId }, select: { id: true, bookingId: true, kind: true, method: true, amount: true } });
    if (!p) throw new AppError("NOT_FOUND");
    await lockBooking(tx, ctx.tenantId, p.bookingId);
    await tx.bookingPayment.delete({ where: { id: p.id } });
    await audit(tx, { tenantId: ctx.tenantId, actor, action: "booking.payment.voided", entityType: "booking", entityId: p.bookingId, metadata: { paymentId: p.id, kind: p.kind, method: p.method, amount: p.amount } });
  });
}

/** Historial de una reserva a partir de la auditoría (quién hizo qué y cuándo). */
export async function getBookingHistory(ctx: TenantContext, bookingId: string) {
  parseOrThrow(z.uuid(), bookingId);
  return withTenant(ctx, async (tx) => {
    const rows = await tx.auditLog.findMany({
      where: { tenantId: ctx.tenantId, entityId: bookingId },
      orderBy: { createdAt: "asc" },
      take: 100,
      select: { id: true, action: true, actorType: true, actorUserId: true, createdAt: true, metadata: true },
    });
    const ids = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => Boolean(x)))];
    const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ ...r, actorName: r.actorUserId ? (nameOf.get(r.actorUserId) ?? "Usuario") : r.actorType === "PUBLIC" ? "Jugador (online)" : "Sistema" }));
  });
}

/**
 * Totales de pagos por reserva (una sola consulta agrupada, sin límite de filas).
 * Se usa en listados, calendario e inicio para derivar el estado financiero.
 */
export async function paidTotalsByBooking(tx: Tx, tenantId: string, bookingIds: string[]): Promise<Map<string, PaidTotals>> {
  const out = new Map<string, PaidTotals>();
  if (!bookingIds.length) return out;
  const rows = await tx.$queryRaw<{ booking_id: string; deposits: bigint; payments: bigint; refunds: bigint }[]>`
    SELECT booking_id,
      coalesce(sum(amount) FILTER (WHERE kind = 'DEPOSIT'), 0)::bigint AS deposits,
      coalesce(sum(amount) FILTER (WHERE kind = 'PAYMENT'), 0)::bigint AS payments,
      coalesce(sum(amount) FILTER (WHERE kind = 'REFUND'), 0)::bigint AS refunds
    FROM booking_payments
    WHERE tenant_id = ${tenantId}::uuid AND booking_id = ANY(${bookingIds}::uuid[])
    GROUP BY booking_id`;
  for (const r of rows) {
    const deposits = Number(r.deposits), payments = Number(r.payments), refunds = Number(r.refunds);
    out.set(r.booking_id, { deposits, payments, refunds, net: deposits + payments - refunds });
  }
  return out;
}
