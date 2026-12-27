/** Errores de las reglas locales. Los mensajes son los del producto real (src/lib/errors.ts). */
const MESSAGES = {
  VALIDATION_ERROR: "Revisá los datos ingresados.",
  COURT_NOT_FOUND: "No encontramos esa cancha, o está archivada.",
  BOOKING_NOT_FOUND: "No encontramos la reserva.",
  CUSTOMER_NOT_FOUND: "No encontramos el cliente.",
  INVALID_DURATION: "La duración elegida no está permitida para esta cancha.",
  INVALID_SLOT: "El horario elegido no corresponde a un turno válido de la cancha.",
  SLOT_IN_PAST: "El horario elegido ya pasó o está demasiado cerca.",
  SLOT_UNAVAILABLE: "Ese horario ya no está disponible. Elegí otro.",
  INVALID_TRANSITION: "La reserva no admite ese cambio de estado.",
  BOOKING_CLOSED: "La reserva ya está cerrada: no admite cambios.",
  BOOKING_EXPIRED: "La solicitud ya venció.",
  STALE_VERSION: "La reserva cambió desde que abriste esta pantalla. Recargá e intentá de nuevo.",
  BOOKING_ALREADY_PAID: "La reserva ya está totalmente pagada: no se registró nada.",
  BALANCE_CHANGED: "El saldo cambió desde que abriste esta pantalla (se registró otro pago). Recargá para ver el importe actualizado.",
  SETTLE_NOT_ALLOWED: "Solo se puede marcar como pagado un turno confirmado o jugado con precio definido.",
  PAYMENT_EXCEEDS_BALANCE: "El importe supera el saldo pendiente de la reserva. Revisá los pagos ya registrados.",
  REFUND_EXCEEDS_PAID: "La devolución no puede superar lo abonado.",
  PAYMENT_ON_CANCELLED_CONFIRM: "Esta reserva está cancelada. Si igual querés registrar un cobro (por ejemplo, un cargo por cancelación), marcá la confirmación y volvé a registrar.",
  BOOKING_NOT_ACTIVE: "La reserva no está activa: no admite cobros.",
  DEPOSIT_ALREADY_REGISTERED: "Ya se registró la seña de esta reserva. Registrá el resto como pago.",
  TRANSFER_PENDING: "Esta reserva espera una transferencia: se aprueba o rechaza desde Transferencias.",
  TRANSFER_VERIFY_REQUIRED: "Esta reserva espera una transferencia: verificala desde Transferencias antes de confirmar.",
  SERIES_TOO_LONG: "Una reserva fija puede durar como máximo 26 semanas.",
  SERIES_NO_AVAILABLE: "Ninguna de las fechas está disponible: no se creó la reserva fija.",
  COURT_HAS_HISTORY: "La cancha tiene reservas registradas: no se puede eliminar, solo desactivar.",
  CUSTOMER_DUPLICATE: "Ya existe un cliente con ese teléfono o email.",
  SCHEDULE_INVALID: "El horario no es válido: la apertura debe ser anterior al cierre y no se pueden superponer franjas.",
  PRICE_INVALID: "El precio no es válido.",
  BLOCK_CONFLICT: "Hay reservas u otros bloqueos en ese intervalo.",
  LIMIT_REACHED: "Se alcanzó el máximo permitido para este elemento.",
  HOLD_LIMIT: "Ya tenés reservas esperando transferencia. Completá o cancelá una antes de reservar otro turno.",
  ALREADY_PROCESSED: "Esta operación ya fue procesada.",
  TRANSFER_NOT_PENDING: "Esta reserva no está esperando una transferencia.",
  AMOUNT_MISMATCH: "El importe recibido no coincide con el esperado: confirmá si aceptás la diferencia.",
  CANCELLATION_WINDOW_CLOSED: "Ya pasó el plazo para cancelar online. Comunicate con el complejo.",
  TOO_FAR_AHEAD: "Todavía no se puede reservar con tanta anticipación.",
  PAYMENTS_NOT_CONFIGURED: "El complejo todavía no configuró sus datos de cobro.",
  AMOUNT_UNAVAILABLE: "No se pudo calcular el importe a transferir.",
  REFERENCE_ALREADY_USED: "Ese número de operación ya se usó para confirmar otra reserva.",
  RECEIPT_INVALID: "El comprobante debe ser una imagen JPG, PNG o WebP liviana.",
  RECEIPT_NOT_ALLOWED: "Ya no se puede adjuntar un comprobante: la reserva está cerrada o el pago ya fue verificado.",
  NOT_FOUND: "No encontramos lo que buscabas.",
} as const;

export type DemoErrorCode = keyof typeof MESSAGES;

export class DemoError extends Error {
  readonly code: DemoErrorCode;
  readonly details?: Record<string, unknown>;
  constructor(code: DemoErrorCode, details?: Record<string, unknown>, message?: string) {
    super(message ?? MESSAGES[code]);
    this.name = "DemoError";
    this.code = code;
    this.details = details;
  }
}

export const isDemoError = (e: unknown): e is DemoError => e instanceof DemoError;
/** Mensaje seguro para mostrar al visitante. */
export const demoErrorMessage = (e: unknown): string => (isDemoError(e) ? e.message : "No pudimos completar la acción en la demostración.");
