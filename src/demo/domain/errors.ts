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
  BOOKING_NOT_ACTIVE: "La reserva no está activa: no admite cobros.",
  DEPOSIT_ALREADY_REGISTERED: "Ya se registró la seña de esta reserva. Registrá el resto como pago.",
  TRANSFER_PENDING: "Esta reserva espera una transferencia: se aprueba o rechaza desde Transferencias.",
  TRANSFER_VERIFY_REQUIRED: "Esta reserva espera una transferencia: verificala desde Transferencias antes de confirmar.",
  SERIES_TOO_LONG: "Una reserva fija puede durar como máximo 26 semanas.",
  SERIES_NO_AVAILABLE: "Ninguna de las fechas está disponible: no se creó la reserva fija.",
  COURT_NAME_TAKEN: "Ya existe una cancha con ese nombre.",
  COURT_ARCHIVED: "La cancha está archivada. Restaurala para usarla.",
  COURT_HAS_FUTURE_BOOKINGS: "La cancha tiene reservas futuras. Cancelalas o reprogramalas antes de archivarla.",
  CUSTOMER_DUPLICATE: "Ya existe un cliente con ese teléfono o email.",
  SCHEDULE_INVALID: "El horario no es válido: la apertura debe ser anterior al cierre y no se pueden superponer franjas.",
  PRICE_INVALID: "El precio no es válido.",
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
