import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { audit, type Actor } from "@/lib/audit";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { localDateTimeToInstant } from "@/modules/booking/time";
import { BOOKING_KINDS, GENERAL_KINDS, MESSAGE_KINDS, type MessageKind } from "./booking-messages";
import { DEFAULT_TEMPLATES, EDITABLE_KINDS, ISSUE_MESSAGE, normalizeTemplate, validateTemplate } from "./templates";

/**
 * Plantillas por complejo e historial de comunicaciones (V2 etapa F). Todo con RLS por complejo.
 * El historial distingue: PREPARED (copiado), OPENED (se pidió abrir WhatsApp; NO es un envío) y
 * MARKED_SENT (la persona lo marcó a mano). No guarda el texto del mensaje ni el teléfono.
 */

import { EVENT_STATUSES } from "./event-labels";
export { EVENT_STATUSES, EVENT_STATUS_LABEL, type EventStatus } from "./event-labels";

// ------------------------------------------------------------------ Plantillas

export async function loadTemplates(ctx: TenantContext): Promise<Map<string, string>> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx.messageTemplate.findMany({ where: { tenantId: ctx.tenantId }, select: { kind: true, body: true } });
    return new Map(rows.map((r) => [r.kind, r.body]));
  });
}

export async function listTemplates(ctx: TenantContext) {
  return withTenant(ctx, async (tx) => {
    const rows = await tx.messageTemplate.findMany({ where: { tenantId: ctx.tenantId }, select: { kind: true, body: true, updatedAt: true } });
    const byKind = new Map(rows.map((r) => [r.kind, r]));
    return EDITABLE_KINDS.map((kind) => {
      const r = byKind.get(kind);
      return { kind, body: r?.body ?? DEFAULT_TEMPLATES[kind], custom: !!r, updatedAt: r?.updatedAt ?? null };
    });
  });
}

const kindSchema = z.enum(MESSAGE_KINDS);

export async function saveTemplate(ctx: TenantContext, raw: { kind: string; body: string }, actor: Actor) {
  const kind = parseOrThrow(kindSchema, raw.kind) as MessageKind;
  const issues = validateTemplate(kind, String(raw.body ?? ""));
  if (issues.length) throw new AppError("VALIDATION_ERROR", { issues: issues.map((i) => ISSUE_MESSAGE[i.code](i.detail)) });
  const body = normalizeTemplate(String(raw.body));
  return withTenant(ctx, async (tx) => {
    // Guardar el texto predeterminado tal cual equivale a restaurarlo.
    if (body === DEFAULT_TEMPLATES[kind]) {
      await tx.messageTemplate.deleteMany({ where: { tenantId: ctx.tenantId, kind } });
    } else {
      const userId = actor.type === "USER" ? actor.userId : null;
      await tx.messageTemplate.upsert({
        where: { tenantId_kind: { tenantId: ctx.tenantId, kind } },
        create: { tenantId: ctx.tenantId, kind, body, updatedByUserId: userId },
        update: { body, updatedByUserId: userId },
      });
    }
    await audit(tx, { tenantId: ctx.tenantId, actor, action: "message.template.updated", entityType: "message_template", entityId: kind, metadata: { kind, length: body.length } });
    return { kind, custom: body !== DEFAULT_TEMPLATES[kind] };
  });
}

export async function resetTemplate(ctx: TenantContext, rawKind: string, actor: Actor) {
  const kind = parseOrThrow(kindSchema, rawKind);
  return withTenant(ctx, async (tx) => {
    await tx.messageTemplate.deleteMany({ where: { tenantId: ctx.tenantId, kind } });
    await audit(tx, { tenantId: ctx.tenantId, actor, action: "message.template.reset", entityType: "message_template", entityId: kind, metadata: { kind } });
  });
}

// ------------------------------------------------------------------ Historial

const eventSchema = z.union([
  z.object({ bookingId: z.uuid(), kind: z.enum(BOOKING_KINDS), status: z.enum(EVENT_STATUSES) }).strict(),
  z.object({ customerId: z.uuid(), kind: z.enum(GENERAL_KINDS), status: z.enum(EVENT_STATUSES) }).strict(),
]);

/** Registra un paso del mensaje. La reserva o el cliente deben ser del complejo (además de RLS). */
export async function logMessageEvent(ctx: TenantContext, raw: unknown, actor: Actor) {
  const d = parseOrThrow(eventSchema, raw);
  return withTenant(ctx, async (tx) => {
    if ("bookingId" in d) {
      const b = await tx.booking.findFirst({ where: { id: d.bookingId, tenantId: ctx.tenantId }, select: { id: true, customerId: true } });
      if (!b) throw new AppError("BOOKING_NOT_FOUND");
      await tx.messageEvent.create({ data: { tenantId: ctx.tenantId, bookingId: b.id, customerId: b.customerId, kind: d.kind, status: d.status, actorUserId: actor.type === "USER" ? actor.userId : null } });
    } else {
      const c = await tx.customer.findFirst({ where: { id: d.customerId, tenantId: ctx.tenantId }, select: { id: true } });
      if (!c) throw new AppError("NOT_FOUND");
      await tx.messageEvent.create({ data: { tenantId: ctx.tenantId, customerId: c.id, kind: d.kind, status: d.status, actorUserId: actor.type === "USER" ? actor.userId : null } });
    }
  });
}

/** Último registro de una reserva (para avisar en el redactor que ya se contactó). */
export async function lastEventForBooking(ctx: TenantContext, bookingId: string) {
  return withTenant(ctx, (tx) =>
    tx.messageEvent.findFirst({ where: { tenantId: ctx.tenantId, bookingId }, orderBy: { createdAt: "desc" }, select: { kind: true, status: true, createdAt: true } }),
  );
}

export const historyFiltersSchema = z.object({
  desde: z.iso.date().optional(),
  hasta: z.iso.date().optional(),
  cancha: z.uuid().optional(),
  tipo: z.enum(MESSAGE_KINDS).optional(),
  estado: z.enum(EVENT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
export const HISTORY_PAGE_SIZE = 50;

export async function listMessageEvents(ctx: TenantContext, tz: string, raw: z.input<typeof historyFiltersSchema>) {
  const f = historyFiltersSchema.parse(raw);
  const from = f.desde ? localDateTimeToInstant(f.desde, "00:00", tz) : null;
  const toDay = f.hasta ? localDateTimeToInstant(f.hasta, "00:00", tz) : null;
  const to = toDay ? new Date(toDay.getTime() + 86_400_000) : null;
  return withTenant(ctx, async (tx) => {
    const where = {
      tenantId: ctx.tenantId,
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
      ...(f.tipo ? { kind: f.tipo } : {}),
      ...(f.estado ? { status: f.estado } : {}),
      ...(f.cancha ? { booking: { courtId: f.cancha } } : {}),
    };
    const [total, rows] = await Promise.all([
      tx.messageEvent.count({ where }),
      tx.messageEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (f.page - 1) * HISTORY_PAGE_SIZE,
        take: HISTORY_PAGE_SIZE,
        select: {
          id: true, kind: true, status: true, createdAt: true, actorUserId: true,
          booking: { select: { id: true, code: true, customerName: true, startsAt: true, court: { select: { name: true } } } },
          customer: { select: { id: true, name: true } },
        },
      }),
    ]);
    const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
    const actors = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const names = new Map(actors.map((a) => [a.id, a.name]));
    return { total, page: f.page, rows: rows.map((r) => ({ ...r, actorName: r.actorUserId ? names.get(r.actorUserId) ?? null : null })) };
  });
}

// ------------------------------------------------------------------ Para contactar

export const QUEUE_TYPES = ["sena", "verificar", "aprobacion", "recordatorio", "saldo", "avisos"] as const;
export type QueueType = (typeof QUEUE_TYPES)[number];
export const QUEUE_LABEL: Record<QueueType, string> = {
  sena: "Esperan la seña",
  verificar: "Transferencia informada",
  aprobacion: "Pendientes de aprobación",
  recordatorio: "Turnos en las próximas 48 h",
  saldo: "Terminados con saldo",
  avisos: "Cancelados, rechazados o vencidos (turnos futuros)",
};
const QUEUE_PREFER: Record<QueueType, MessageKind | undefined> = {
  sena: "sena-recordatorio", verificar: "recibida", aprobacion: "recibida", recordatorio: "recordatorio", saldo: "saldo", avisos: undefined,
};

export const queueFiltersSchema = z.object({
  desde: z.iso.date().optional(),
  hasta: z.iso.date().optional(),
  cancha: z.uuid().optional(),
  tipo: z.enum(QUEUE_TYPES).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
/** Vista general: primeros N por grupo con «Ver todos». Filtrado por tipo: páginas completas. */
export const QUEUE_PREVIEW = 10;
export const QUEUE_PAGE_SIZE = 40;

/**
 * Reservas que necesitan un mensaje, agrupadas por motivo. Cada fila trae el último registro de
 * comunicación para no contactar dos veces sin darse cuenta. Máximo 40 por motivo.
 */
export async function listContactQueue(ctx: TenantContext, tz: string, raw: z.input<typeof queueFiltersSchema>, now: Date = new Date()) {
  const f = queueFiltersSchema.parse(raw);
  const from = f.desde ? localDateTimeToInstant(f.desde, "00:00", tz) : null;
  const toDay = f.hasta ? localDateTimeToInstant(f.hasta, "00:00", tz) : null;
  const to = toDay ? new Date(toDay.getTime() + 86_400_000) : null;
  const range = (min?: Date, max?: Date) => {
    const gte = [from, min].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0];
    const lt = [to, max].filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0];
    return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
  };
  const base = { tenantId: ctx.tenantId, ...(f.cancha ? { courtId: f.cancha } : {}) };
  const select = { id: true, code: true, customerName: true, startsAt: true, endsAt: true, priceAmount: true, status: true, court: { select: { name: true } } } as const;
  const want = (t: QueueType) => !f.tipo || f.tipo === t;
  const take = f.tipo ? QUEUE_PAGE_SIZE : QUEUE_PREVIEW;
  const skip = f.tipo ? (f.page - 1) * QUEUE_PAGE_SIZE : 0;
  const totals = new Map<QueueType, number>();
  return withTenant(ctx, async (tx) => {
    const q = async (t: QueueType, where: object, orderBy: object = { startsAt: "asc" }) => {
      if (!want(t)) return [];
      const w = { ...base, ...where };
      const [rows, n] = await Promise.all([tx.booking.findMany({ where: w, orderBy: [orderBy, { id: "asc" }], skip, take, select }), tx.booking.count({ where: w })]);
      totals.set(t, n);
      return rows.map((b) => ({ ...b, type: t }));
    };
    const groups = await Promise.all([
      q("sena", { status: "PENDING", paymentStatus: "AWAITING_TRANSFER", expiresAt: { gt: now }, startsAt: range(now) }, { expiresAt: "asc" }),
      q("verificar", { status: "PENDING", paymentStatus: "TRANSFER_REPORTED", startsAt: range(now) }),
      q("aprobacion", { status: "PENDING", OR: [{ paymentStatus: null }, { paymentStatus: { notIn: ["AWAITING_TRANSFER", "TRANSFER_REPORTED"] } }], expiresAt: { gt: now }, startsAt: range(now) }),
      q("recordatorio", { status: "CONFIRMED", startsAt: range(now, new Date(now.getTime() + 48 * 3_600_000)) }),
      q("avisos", { status: { in: ["CANCELLED", "REJECTED", "EXPIRED"] }, startsAt: range(now) }),
    ]);
    let owed: { id: string; code: string; customerName: string; startsAt: Date; endsAt: Date; priceAmount: number | null; status: string; court: { name: string }; type: QueueType; due?: number }[] = [];
    if (want("saldo")) {
      // Turnos terminados con saldo: mismo cálculo que Finanzas (pagos netos contra el precio).
      const rows = await tx.$queryRaw<{ id: string; code: string; customer_name: string; starts_at: Date; ends_at: Date; price: number; status: string; court_name: string; due: bigint; total: bigint }[]>`
        WITH paid AS (
          SELECT booking_id, sum(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS net
          FROM booking_payments WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY booking_id
        )
        SELECT b.id, b.code, b.customer_name, b.starts_at, b.ends_at, b.price_amount AS price, b.status::text AS status, c.name AS court_name,
               (b.price_amount - coalesce(p.net, 0)) AS due, count(*) OVER () AS total
        FROM bookings b JOIN courts c ON c.id = b.court_id AND c.tenant_id = b.tenant_id
        LEFT JOIN paid p ON p.booking_id = b.id
        WHERE b.tenant_id = ${ctx.tenantId}::uuid AND b.status IN ('CONFIRMED', 'COMPLETED') AND b.price_amount IS NOT NULL
          AND b.ends_at <= ${now} AND b.price_amount > coalesce(p.net, 0)
          AND b.starts_at >= ${from ?? new Date(now.getTime() - 30 * 86_400_000)} AND b.starts_at < ${to ?? now}
          ${f.cancha ? Prisma.sql`AND b.court_id = ${f.cancha}::uuid` : Prisma.empty}
        ORDER BY b.starts_at DESC, b.id LIMIT ${take} OFFSET ${skip}`;
      totals.set("saldo", rows.length ? Number(rows[0]!.total) : skip ? await tx.$queryRaw<{ n: bigint }[]>`
        WITH paid AS (SELECT booking_id, sum(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS net FROM booking_payments WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY booking_id)
        SELECT count(*) AS n FROM bookings b LEFT JOIN paid p ON p.booking_id = b.id
        WHERE b.tenant_id = ${ctx.tenantId}::uuid AND b.status IN ('CONFIRMED', 'COMPLETED') AND b.price_amount IS NOT NULL
          AND b.ends_at <= ${now} AND b.price_amount > coalesce(p.net, 0)
          AND b.starts_at >= ${from ?? new Date(now.getTime() - 30 * 86_400_000)} AND b.starts_at < ${to ?? now}
          ${f.cancha ? Prisma.sql`AND b.court_id = ${f.cancha}::uuid` : Prisma.empty}`.then((r) => Number(r[0]?.n ?? 0)) : 0);
      owed = rows.map((r) => ({ id: r.id, code: r.code, customerName: r.customer_name, startsAt: r.starts_at, endsAt: r.ends_at, priceAmount: r.price, status: r.status, court: { name: r.court_name }, type: "saldo" as const, due: Number(r.due) }));
    }
    const all = [...groups.flat(), ...owed];
    const ids = all.map((r) => r.id);
    const events = ids.length
      ? await tx.messageEvent.findMany({ where: { tenantId: ctx.tenantId, bookingId: { in: ids } }, orderBy: { createdAt: "desc" }, select: { bookingId: true, kind: true, status: true, createdAt: true } })
      : [];
    const last = new Map<string, { kind: string; status: string; createdAt: Date }>();
    for (const e of events) if (e.bookingId && !last.has(e.bookingId)) last.set(e.bookingId, e);
    return QUEUE_TYPES.filter(want).map((t) => ({
      type: t,
      label: QUEUE_LABEL[t],
      total: totals.get(t) ?? 0,
      page: f.tipo ? f.page : 1,
      rows: all.filter((r) => r.type === t).map((r) => ({ ...r, prefer: QUEUE_PREFER[t], last: last.get(r.id) ?? null })),
    }));
  });
}
