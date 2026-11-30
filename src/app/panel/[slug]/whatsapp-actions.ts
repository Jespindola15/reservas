"use server";

import { z } from "zod";
import { requireTenant } from "@/lib/auth/dal";
import { isAppError, toPublicError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { MESSAGE_KINDS } from "@/modules/messaging/booking-messages";
import { logMessageEvent } from "@/modules/messaging/communications";
import { prepareAvailabilityShare } from "@/modules/messaging/availability-share";
import { prepareBookingMessages, prepareCustomerMessages, type ComposerPayload, type CustomerComposerPayload } from "@/modules/messaging/service";

/**
 * Prepara los mensajes de WhatsApp al abrir el redactor (V2 etapa E).
 * El navegador solo manda identificadores; el servidor re-autentica, re-autoriza, valida y
 * arma importes, estados, teléfono y enlaces con datos actuales del complejo de la sesión.
 */
const requestSchema = z.union([
  z.object({ bookingId: z.uuid(), prefer: z.string().max(40).optional() }).strict(),
  z.object({ customerId: z.uuid() }).strict(),
]);

export type WhatsAppRequest = z.input<typeof requestSchema>;
export type WhatsAppResult =
  | { ok: true; payload: ComposerPayload | CustomerComposerPayload }
  | { ok: false; message: string };

export async function prepareWhatsAppAction(slug: string, raw: WhatsAppRequest): Promise<WhatsAppResult> {
  try {
    const req = requestSchema.safeParse(raw);
    if (!req.success) return { ok: false, message: "No se pudo preparar el mensaje." };
    if ("bookingId" in req.data) {
      const { ctx, tenant } = await requireTenant(slug, "booking.read");
      // `prefer` solo elige entre los mensajes válidos para el estado real (si no coincide, se ignora).
      const prefer = (MESSAGE_KINDS as readonly string[]).includes(req.data.prefer ?? "") ? req.data.prefer : undefined;
      const p = await prepareBookingMessages(ctx, tenant, req.data.bookingId, new Date(), prefer);
      return { ok: true, payload: { recipient: p.recipient, booking: p.booking, suggested: p.suggested, messages: p.messages, last: p.last } };
    }
    const { ctx, tenant } = await requireTenant(slug, "customer.read");
    return { ok: true, payload: await prepareCustomerMessages(ctx, tenant, req.data.customerId, new Date()) };
  } catch (e) {
    if (!isAppError(e)) logger.error("action.unhandled_error", e, { action: "whatsapp.prepare" });
    return { ok: false, message: toPublicError(e).body.message };
  }
}

/**
 * Registra un paso del mensaje (V2-F): copiado, apertura de WhatsApp pedida o marcado a mano como
 * enviado. Abrir WhatsApp NUNCA se registra como envío. Falla en silencio para no trabar al usuario.
 */
export async function logMessageEventAction(slug: string, raw: unknown): Promise<{ ok: boolean }> {
  try {
    const isCustomer = typeof raw === "object" && raw !== null && "customerId" in raw;
    const { ctx, user } = await requireTenant(slug, isCustomer ? "customer.read" : "booking.read");
    await logMessageEvent(ctx, raw, { type: "USER", userId: user.id });
    return { ok: true };
  } catch (e) {
    if (!isAppError(e)) logger.error("action.unhandled_error", e, { action: "whatsapp.log" });
    return { ok: false };
  }
}

export type AvailabilityShareResult =
  | { ok: true; result: Awaited<ReturnType<typeof prepareAvailabilityShare>> }
  | { ok: false; message: string };

/**
 * Horarios libres para compartir (V2 etapa G). Solo lectura: no reserva, no bloquea y no registra
 * nada; el mensaje no lleva datos de clientes ni enlaces privados (solo el enlace público).
 */
export async function prepareAvailabilityShareAction(slug: string, raw: unknown): Promise<AvailabilityShareResult> {
  try {
    const { ctx, tenant } = await requireTenant(slug, "booking.read");
    return { ok: true, result: await prepareAvailabilityShare(ctx, tenant, raw, new Date()) };
  } catch (e) {
    if (!isAppError(e)) logger.error("action.unhandled_error", e, { action: "whatsapp.availability" });
    return { ok: false, message: toPublicError(e).body.message };
  }
}
