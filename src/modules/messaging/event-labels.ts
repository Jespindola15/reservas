/** Estados del historial de comunicaciones (compartido entre servidor y navegador). */
export const EVENT_STATUSES = ["PREPARED", "OPENED", "MARKED_SENT"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  PREPARED: "Preparado (copiado)",
  OPENED: "WhatsApp abierto (sin confirmar envío)",
  MARKED_SENT: "Marcado a mano como enviado (WhatsApp no lo confirma)",
};
