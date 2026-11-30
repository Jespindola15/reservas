import { z } from "zod";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { directionsUrl } from "@/lib/geo";
import { publicTenantUrl } from "@/lib/public-url";
import { parseOrThrow } from "@/lib/validation";
import { countryForTenant, parsePhone, type PhoneParse } from "@/lib/contact/whatsapp";
import { trackingUrl } from "@/modules/booking/public-access";
import { financialState, operationalState, OPERATIONAL_LABEL, type PaidTotals } from "@/modules/booking/states";
import { formatLocalDateTime } from "@/modules/booking/time";
import { SPORT_LABEL } from "@/modules/courts/service";
import { loadTransferSettings, readTransferSnapshot } from "@/modules/payments/transfers";
import {
  availableKinds,
  buildGeneralMessage,
  buildMessage,
  generalKinds,
  MESSAGE_LABEL,
  pickSuggested,
  type MessageData,
  type MessageKind,
} from "./booking-messages";
import { bookingValues, generalValues, renderForKind } from "./templates";

type TenantInfo = { slug: string; name: string; timezone: string; currency?: string | null };

export type ComposerPayload = {
  /** Destinatario: nombre y teléfono tal como están cargados, más el número normalizado si es seguro. */
  recipient: { name: string; raw: string | null; number: string | null; problem?: "empty" | "invalid" | "ambiguous" };
  /** Reserva a la que se refieren los mensajes (null = mensajes generales del cliente). */
  booking: { id: string; code: string; label: string } | null;
  suggested: MessageKind;
  messages: { kind: MessageKind; label: string; text: string }[];
  /** Último paso registrado para esta reserva (para no contactar dos veces sin darse cuenta). */
  last?: { kind: string; status: string; at: string } | null;
};

export type CustomerComposerPayload = ComposerPayload & {
  customerId: string;
  /** Reservas del cliente para elegir explícitamente (próximas primero). */
  bookings: { id: string; label: string }[];
};

function recipientOf(name: string, phone: string | null, tenant: TenantInfo) {
  const p: PhoneParse = parsePhone(phone, countryForTenant(tenant));
  return { name, raw: phone, number: p.ok ? p.number : null, problem: p.ok ? undefined : p.reason };
}

/** Enlace de mapas del complejo (o null si no cargó dirección ni ubicación). */
function locationOf(t: { address: string | null; city: string | null; province: string | null; latitude: number | null; longitude: number | null }) {
  const address = [t.address, t.city].filter(Boolean).join(", ") || null;
  return { address, url: directionsUrl(t) };
}

const TENANT_SELECT = { address: true, city: true, province: true, latitude: true, longitude: true } as const;

/**
 * Prepara los mensajes de WhatsApp de una reserva con los datos ACTUALES del servidor.
 * `prefer` es el mensaje de la operación recién hecha (p. ej. "confirmacion"): se sugiere solo si
 * coincide con el estado real; si no, se sugiere el que corresponde al estado.
 * Lo llama una pantalla o acción del panel que ya verificó el acceso al complejo (RLS por tenant).
 * Incluye el enlace privado del jugador: solo se entrega al equipo del complejo.
 */
export async function prepareBookingMessages(
  ctx: TenantContext,
  tenant: TenantInfo,
  bookingId: string,
  now: Date = new Date(),
  prefer?: string | null,
): Promise<ComposerPayload & { bookingId: string; code: string; customerName: string; phone: { raw: string | null; parsed: PhoneParse } }> {
  parseOrThrow(z.uuid(), bookingId);
  return withTenant(ctx, async (tx) => {
    const b = await tx.booking.findFirst({
      where: { id: bookingId, tenantId: ctx.tenantId },
      select: {
        id: true, code: true, status: true, startsAt: true, endsAt: true, expiresAt: true, priceAmount: true, currency: true,
        customerName: true, customerPhone: true, paymentStatus: true, amountDue: true, transferSnapshot: true, cancelReason: true,
        court: { select: { name: true, sport: true } },
        tenant: { select: TENANT_SELECT },
      },
    });
    if (!b) throw new AppError("BOOKING_NOT_FOUND");

    const payments = await tx.bookingPayment.findMany({
      where: { tenantId: ctx.tenantId, bookingId: b.id },
      select: { kind: true, method: true, amount: true },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
    });
    const totals: PaidTotals = { deposits: 0, payments: 0, refunds: 0, net: 0 };
    let verifiedTransfer = 0;
    for (const p of payments) {
      if (p.kind === "DEPOSIT") totals.deposits += p.amount;
      else if (p.kind === "PAYMENT") totals.payments += p.amount;
      else totals.refunds += p.amount;
      if (p.kind === "DEPOSIT" && p.method === "TRANSFER") verifiedTransfer += p.amount;
    }
    totals.net = totals.deposits + totals.payments - totals.refunds;
    const lastPayment = payments.find((p) => p.kind !== "REFUND")?.amount ?? null;

    const op = operationalState(b, now);
    const fin = financialState(b.priceAmount, totals, b.status);
    // Seña PEDIDA: solo mientras la reserva espera la transferencia (todavía no es dinero recibido).
    const awaiting = op === "PENDING" && (b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED");
    const depositRequested = awaiting && b.amountDue ? b.amountDue : null;
    let alias: string | null = null;
    if (depositRequested) {
      const snap = readTransferSnapshot(b.transferSnapshot);
      alias = snap ? snap.alias : ((await loadTransferSettings(tx, ctx.tenantId))?.alias ?? null);
    }
    const transfer = b.paymentStatus === "AWAITING_TRANSFER" ? "awaiting" : b.paymentStatus === "TRANSFER_REPORTED" ? "reported" : b.paymentStatus === "VERIFIED" ? "verified" : null;

    // Motivo y horario anterior: de la auditoría de la operación que dejó la reserva como está.
    let reason: string | null = null;
    let previous: MessageData["previous"] = null;
    if (b.status === "CANCELLED" || b.status === "REJECTED") {
      const last = await tx.auditLog.findFirst({
        where: { tenantId: ctx.tenantId, entityType: "booking", entityId: b.id, action: { in: ["booking.status.cancelled", "booking.status.rejected", "booking.transfer.rejected", "booking.public_cancelled", "booking.player_cancelled"] } },
        orderBy: { createdAt: "desc" },
        select: { action: true },
      });
      // Igual que el correo: el motivo se comunica cuando la decisión fue del complejo, no del jugador.
      if (last && last.action !== "booking.public_cancelled" && last.action !== "booking.player_cancelled") reason = b.cancelReason;
    }
    if (op === "CONFIRMED" || op === "PENDING") {
      const r = await tx.auditLog.findFirst({
        where: { tenantId: ctx.tenantId, entityType: "booking", entityId: b.id, action: "booking.rescheduled" },
        orderBy: { createdAt: "desc" },
        select: { metadata: true },
      });
      const meta = r?.metadata as { from?: { courtId?: string; startsAt?: string; duration?: number }; to?: { startsAt?: string } } | null;
      // Solo si la última reprogramación es la que dejó la reserva en su horario actual.
      if (meta?.from?.startsAt && meta.to?.startsAt && new Date(meta.to.startsAt).getTime() === b.startsAt.getTime()) {
        const from = new Date(meta.from.startsAt);
        const prevCourt = meta.from.courtId ? await tx.court.findFirst({ where: { id: meta.from.courtId, tenantId: ctx.tenantId }, select: { name: true } }) : null;
        if (!Number.isNaN(from.getTime()) && meta.from.duration) {
          previous = { startsAt: from, endsAt: new Date(from.getTime() + meta.from.duration * 60_000), courtName: prevCourt?.name ?? null };
        }
      }
    }

    const loc = locationOf(b.tenant);
    const data: MessageData = {
      customerName: b.customerName,
      complexName: tenant.name,
      courtName: b.court.name,
      sportLabel: SPORT_LABEL[b.court.sport] ?? null,
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      timezone: tenant.timezone,
      currency: b.currency,
      total: b.priceAmount,
      depositRequested,
      paid: fin.paid,
      due: fin.enforceable ? fin.due : null,
      alias,
      address: loc.address,
      privateUrl: trackingUrl(tenant.slug, b.code, b.id),
      operational: op,
      financial: fin.key,
      transferReported: b.paymentStatus === "TRANSFER_REPORTED",
      transfer,
      verifiedTransfer: verifiedTransfer || null,
      expiresAt: b.expiresAt,
      lastPayment,
      refunds: totals.refunds,
      reason,
      previous,
      locationUrl: loc.url,
      publicUrl: publicTenantUrl(tenant.slug),
    };
    const kinds = availableKinds(data);
    const parsed = parsePhone(b.customerPhone, countryForTenant(tenant));
    // Plantillas del complejo (V2-F): si hay una personalizada, se arma con ella; si no, el texto del sistema.
    const custom = new Map((await tx.messageTemplate.findMany({ where: { tenantId: ctx.tenantId }, select: { kind: true, body: true } })).map((t) => [t.kind, t.body]));
    const values = custom.size ? bookingValues(data, now) : null;
    const textFor = (k: (typeof kinds)[number]) => (custom.has(k) && values ? renderForKind(k, custom.get(k)!, values) : buildMessage(k, data, now));
    const lastEvent = await tx.messageEvent.findFirst({ where: { tenantId: ctx.tenantId, bookingId: b.id }, orderBy: { createdAt: "desc" }, select: { kind: true, status: true, createdAt: true } });
    return {
      bookingId: b.id,
      code: b.code,
      customerName: b.customerName,
      phone: { raw: b.customerPhone, parsed },
      recipient: recipientOf(b.customerName, b.customerPhone, tenant),
      booking: { id: b.id, code: b.code, label: `${formatLocalDateTime(b.startsAt, tenant.timezone)} · ${b.court.name} · ${OPERATIONAL_LABEL[op]}` },
      suggested: pickSuggested(kinds, prefer),
      messages: kinds.map((kind) => ({ kind, label: MESSAGE_LABEL[kind], text: textFor(kind) })),
      last: lastEvent ? { kind: lastEvent.kind, status: lastEvent.status, at: lastEvent.createdAt.toISOString() } : null,
    };
  });
}

/**
 * Mensajes generales para un cliente (contacto, enlace para reservar, ubicación): no incluyen
 * datos ni enlaces privados de ninguna reserva. Para hablar de una reserva, la persona elige
 * explícitamente una de la lista (nunca se elige sola) y se preparan sus mensajes aparte.
 */
export async function prepareCustomerMessages(ctx: TenantContext, tenant: TenantInfo, customerId: string, now: Date = new Date()): Promise<CustomerComposerPayload> {
  parseOrThrow(z.uuid(), customerId);
  return withTenant(ctx, async (tx) => {
    const c = await tx.customer.findFirst({ where: { id: customerId, tenantId: ctx.tenantId }, select: { id: true, name: true, phone: true } });
    if (!c) throw new AppError("NOT_FOUND");
    const t = await tx.tenant.findFirstOrThrow({ where: { id: ctx.tenantId }, select: TENANT_SELECT });
    const loc = locationOf(t);
    const g = { customerName: c.name, complexName: tenant.name, address: loc.address, locationUrl: loc.url, publicUrl: publicTenantUrl(tenant.slug) };
    const kinds = generalKinds(g);
    const custom = new Map((await tx.messageTemplate.findMany({ where: { tenantId: ctx.tenantId }, select: { kind: true, body: true } })).map((t) => [t.kind, t.body]));
    const values = generalValues(g);
    const select = { id: true, startsAt: true, status: true, expiresAt: true, endsAt: true, court: { select: { name: true } } } as const;
    const upcoming = await tx.booking.findMany({ where: { tenantId: ctx.tenantId, customerId: c.id, endsAt: { gt: now } }, orderBy: { startsAt: "asc" }, take: 10, select });
    const past = await tx.booking.findMany({ where: { tenantId: ctx.tenantId, customerId: c.id, endsAt: { lte: now } }, orderBy: { startsAt: "desc" }, take: 10, select });
    return {
      customerId: c.id,
      recipient: recipientOf(c.name, c.phone, tenant),
      booking: null,
      suggested: kinds[0]!,
      messages: kinds.map((kind) => ({ kind, label: MESSAGE_LABEL[kind], text: custom.has(kind) ? renderForKind(kind, custom.get(kind)!, values) : buildGeneralMessage(kind, g) })),
      bookings: [...upcoming, ...past].map((b) => ({
        id: b.id,
        label: `${formatLocalDateTime(b.startsAt, tenant.timezone)} · ${b.court.name} · ${OPERATIONAL_LABEL[operationalState(b, now)]}`,
      })),
    };
  });
}

/** Reserva del complejo por código (para avisos tras redirigir con ?verificada=CODIGO). */
export async function bookingRefByCode(ctx: TenantContext, code: string) {
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return null;
  return withTenant(ctx, (tx) =>
    tx.booking.findFirst({ where: { tenantId: ctx.tenantId, code }, select: { id: true, customerName: true, status: true, paymentStatus: true } }),
  );
}
