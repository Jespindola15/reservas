import { z } from "zod";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { countryForTenant, parsePhone, type PhoneParse } from "@/lib/contact/whatsapp";
import { paidTotalsByBooking } from "@/modules/booking/payments";
import { trackingUrl } from "@/modules/booking/public-access";
import { financialState, NO_PAYMENTS, operationalState } from "@/modules/booking/states";
import { SPORT_LABEL } from "@/modules/courts/service";
import { loadTransferSettings, readTransferSnapshot } from "@/modules/payments/transfers";
import { availableKinds, buildMessage, MESSAGE_LABEL, type MessageKind } from "./booking-messages";

export type PreparedMessages = {
  bookingId: string;
  code: string;
  customerName: string;
  phone: { raw: string | null; parsed: PhoneParse };
  suggested: MessageKind;
  messages: { kind: MessageKind; label: string; text: string }[];
};

/**
 * Prepara los mensajes de WhatsApp de una reserva con los datos ACTUALES del servidor.
 * Lo llama una pantalla del panel que ya verificó el acceso al complejo (RLS por tenant).
 * Incluye el enlace privado del jugador: solo se entrega al equipo del complejo.
 */
export async function prepareBookingMessages(
  ctx: TenantContext,
  tenant: { slug: string; name: string; timezone: string; currency?: string | null },
  bookingId: string,
  now: Date = new Date(),
): Promise<PreparedMessages> {
  parseOrThrow(z.uuid(), bookingId);
  return withTenant(ctx, async (tx) => {
    const b = await tx.booking.findFirst({
      where: { id: bookingId, tenantId: ctx.tenantId },
      select: {
        id: true, code: true, status: true, startsAt: true, endsAt: true, expiresAt: true, priceAmount: true, currency: true,
        customerName: true, customerPhone: true, paymentStatus: true, amountDue: true, transferSnapshot: true,
        court: { select: { name: true, sport: true } },
        tenant: { select: { address: true } },
      },
    });
    if (!b) throw new AppError("BOOKING_NOT_FOUND");
    const totals = (await paidTotalsByBooking(tx, ctx.tenantId, [b.id])).get(b.id) ?? NO_PAYMENTS;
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
    const data = {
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
      address: b.tenant.address,
      privateUrl: trackingUrl(tenant.slug, b.code, b.id),
      operational: op,
      financial: fin.key,
      transferReported: b.paymentStatus === "TRANSFER_REPORTED",
    };
    const kinds = availableKinds(data);
    return {
      bookingId: b.id,
      code: b.code,
      customerName: b.customerName,
      phone: { raw: b.customerPhone, parsed: parsePhone(b.customerPhone, countryForTenant(tenant)) },
      suggested: kinds[0]!,
      messages: kinds.map((kind) => ({ kind, label: MESSAGE_LABEL[kind], text: buildMessage(kind, data, now) })),
    };
  });
}
