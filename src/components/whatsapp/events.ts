/** Pedido para abrir el redactor global de WhatsApp (solo identificadores; el servidor arma todo). */
export type OpenWhatsAppDetail =
  | { slug: string; bookingId: string; prefer?: string }
  | { slug: string; customerId: string };

export const OPEN_WHATSAPP_EVENT = "turnup:whatsapp";

export function openWhatsApp(detail: OpenWhatsAppDetail) {
  window.dispatchEvent(new CustomEvent<OpenWhatsAppDetail>(OPEN_WHATSAPP_EVENT, { detail }));
}
