/**
 * Revisión de la transferencia DESDE la reserva (lógica pura, sin base de datos: la usa también la demo).
 *
 * No hay reglas nuevas: acá solo se decide qué se muestra y qué acciones corresponden, a partir de los
 * mismos estados que ya usa `confirmTransfer` / `rejectTransfer`. Verificar el pago y confirmar la
 * reserva son UNA operación (la hace el servicio de transferencias); esta pantalla solo la expone.
 */

export type TransferReviewKey =
  | "AWAITING" // esperando que el jugador transfiera (turno bloqueado)
  | "REPORTED" // el jugador informó; el complejo debe verificar
  | "VERIFIED" // el complejo verificó el pago y la reserva está confirmada
  | "REJECTED" // reserva rechazada (la transferencia no se aceptó)
  | "EXPIRED" // venció el plazo sin resolverse
  | "CANCELLED"; // reserva cancelada

export const TRANSFER_REVIEW_LABEL: Record<TransferReviewKey, string> = {
  AWAITING: "Esperando la transferencia",
  REPORTED: "Transferencia informada: falta verificar",
  VERIFIED: "Pago verificado",
  REJECTED: "Transferencia rechazada",
  EXPIRED: "Plazo vencido",
  CANCELLED: "Reserva cancelada",
};

export type TransferReviewInput = {
  status: string;
  paymentStatus: string | null;
  expiresAt: Date | null;
};

/** ¿Esta reserva se cobra por transferencia? (si no, no hay nada que revisar). */
export function hasTransferFlow(b: { paymentStatus: string | null }): boolean {
  return b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED" || b.paymentStatus === "VERIFIED";
}

/** La reserva espera una verificación de transferencia (solo si se cobra por transferencia). */
export function transferIsOpen(b: TransferReviewInput, now: Date): boolean {
  if (!hasTransferFlow(b)) return false;
  const k = transferReviewKey(b, now);
  return k === "AWAITING" || k === "REPORTED";
}

export function transferReviewKey(b: TransferReviewInput, now: Date): TransferReviewKey {
  if (b.status === "REJECTED") return "REJECTED";
  if (b.status === "CANCELLED") return "CANCELLED";
  if (b.status === "EXPIRED" || (b.status === "PENDING" && b.expiresAt !== null && b.expiresAt <= now)) return "EXPIRED";
  if (b.paymentStatus === "VERIFIED") return "VERIFIED";
  if (b.paymentStatus === "TRANSFER_REPORTED") return "REPORTED";
  return "AWAITING";
}

/**
 * Acciones disponibles. Verificar/rechazar solo con la reserva abierta (PENDING y no vencida) y solo
 * quien tiene permiso `payments.verify`; el servidor vuelve a validar todo (estado, versión, plazo).
 */
export function transferReviewActions(key: TransferReviewKey, canVerify: boolean) {
  const open = key === "AWAITING" || key === "REPORTED";
  return { verify: open && canVerify, reject: open && canVerify, readOnly: !(open && canVerify), needsPermission: open && !canVerify };
}

/** Textos de ayuda para quien revisa, según el estado. */
export function transferReviewHint(key: TransferReviewKey): string {
  switch (key) {
    case "AWAITING":
      return "El jugador todavía no avisó que transfirió. Si ya recibiste el dinero en tu cuenta, podés confirmar igual.";
    case "REPORTED":
      return "Buscá el movimiento en tu banco o billetera (titular, importe y n.º de operación) y confirmá solo si el dinero llegó. El comprobante no acredita el pago.";
    case "VERIFIED":
      return "El pago fue verificado y la reserva quedó confirmada.";
    case "REJECTED":
      return "La reserva fue rechazada y el turno quedó libre.";
    case "EXPIRED":
      return "El plazo venció y el turno se liberó. Si el jugador transfirió igual, queda una incidencia para gestionar la devolución o una reprogramación.";
    case "CANCELLED":
      return "La reserva fue cancelada. Si hubo un pago verificado, la devolución se registra aparte.";
  }
}
