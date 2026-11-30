import { createHash } from "node:crypto";
import type { TenantContext } from "@/lib/db/tenant-context";
import { prepareBookingMessages } from "@/modules/messaging/service";
import { WhatsAppComposer } from "./WhatsAppComposer";

/**
 * Botón "WhatsApp" de una reserva: arma en el servidor los mensajes con datos actuales y el
 * enlace privado del jugador, y abre el redactor. Solo para pantallas del panel ya autorizadas.
 */
export async function BookingWhatsApp(props: {
  ctx: TenantContext;
  tenant: { slug: string; name: string; timezone: string; currency?: string | null };
  bookingId: string;
  triggerLabel?: string;
  small?: boolean;
  now?: Date;
}) {
  const p = await prepareBookingMessages(props.ctx, props.tenant, props.bookingId, props.now);
  // Si la reserva cambió (se confirmó, entró un pago), los mensajes cambian: la clave nueva
  // descarta el estado del redactor para no ofrecer un texto viejo.
  const version = createHash("sha256").update(JSON.stringify([p.suggested, p.messages, p.phone.raw])).digest("base64url").slice(0, 16);
  return (
    <WhatsAppComposer
      key={version}
      customerName={p.customerName}
      number={p.phone.parsed.ok ? p.phone.parsed.number : null}
      rawPhone={p.phone.raw}
      phoneProblem={p.phone.parsed.ok ? undefined : p.phone.parsed.reason}
      messages={p.messages}
      suggested={p.suggested}
      triggerLabel={props.triggerLabel}
      small={props.small}
    />
  );
}
