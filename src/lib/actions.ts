import "server-only";
import { isAppError, toPublicError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export type ActionResult = {
  ok: boolean;
  message: string;
  /**
   * Acción opcional de comunicación tras una operación EXITOSA (V2 etapa E): solo identificadores;
   * el redactor pide los mensajes al servidor al abrirse.
   */
  whatsapp?: { slug: string; bookingId: string; prefer?: string };
} | null;

/** Agrega la acción "Comunicar por WhatsApp" a un resultado, solo si la operación salió bien. */
export function withWhatsApp(res: ActionResult, whatsapp: { slug: string; bookingId: string; prefer?: string }): ActionResult {
  return res?.ok ? { ...res, whatsapp } : res;
}

/** Ejecuta una Server Action y convierte errores en mensajes seguros. */
export async function runAction(name: string, fn: () => Promise<string>): Promise<ActionResult> {
  try {
    return { ok: true, message: await fn() };
  } catch (e) {
    if (!isAppError(e)) logger.error("action.unhandled_error", e, { action: name });
    return { ok: false, message: toPublicError(e).body.message };
  }
}
