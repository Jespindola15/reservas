/**
 * Errores de dominio con mensajes PÚBLICOS controlados. Cualquier otro error se
 * trata como interno: se registra en el servidor y al cliente le llega un
 * mensaje genérico, sin trazas, SQL ni nombres de tablas.
 */
export const ERROR_CATALOG = {
  VALIDATION_ERROR: { status: 400, message: "Los datos enviados no son válidos." },
  UNAUTHENTICATED: { status: 401, message: "Tenés que iniciar sesión." },
  FORBIDDEN: { status: 403, message: "No tenés permiso para realizar esta acción." },
  NOT_FOUND: { status: 404, message: "No encontramos lo que buscás." },
  TENANT_NOT_FOUND: { status: 404, message: "El complejo no existe." },
  TENANT_SUSPENDED: { status: 403, message: "Este complejo no está recibiendo reservas en este momento." },
  COURT_NOT_FOUND: { status: 404, message: "La cancha no existe o no está disponible." },
  BOOKING_NOT_FOUND: { status: 404, message: "La reserva no existe." },
  INVALID_DURATION: { status: 422, message: "La duración elegida no está permitida para esta cancha." },
  INVALID_SLOT: { status: 422, message: "El horario elegido no corresponde a un turno válido de la cancha." },
  SLOT_IN_PAST: { status: 422, message: "El horario elegido ya pasó o está demasiado cerca." },
  SLOT_TOO_FAR: { status: 422, message: "Todavía no se puede reservar con tanta anticipación." },
  SLOT_UNAVAILABLE: { status: 409, message: "Ese horario ya no está disponible. Elegí otro." },
  BLOCK_CONFLICT: { status: 409, message: "Hay reservas u otros bloqueos en ese intervalo." },
  INVALID_TRANSITION: { status: 409, message: "La reserva no admite ese cambio de estado." },
  STALE_VERSION: { status: 409, message: "La reserva fue modificada por otra persona. Recargá e intentá de nuevo." },
  IDEMPOTENCY_MISMATCH: { status: 422, message: "Esta solicitud ya fue usada con datos distintos." },
  BOOKING_ALREADY_PAID: { status: 409, message: "La reserva ya está totalmente pagada: no se registró nada." },
  BALANCE_CHANGED: { status: 409, message: "El saldo cambió desde que abriste esta pantalla (se registró otro pago). Recargá para ver el importe actualizado." },
  SETTLE_NOT_ALLOWED: { status: 409, message: "Solo se puede marcar como pagado un turno confirmado o jugado con precio definido." },
  PAYMENT_ON_CANCELLED_CONFIRM: { status: 409, message: "Esta reserva está cancelada. Si igual querés registrar un cobro (por ejemplo, un cargo por cancelación), marcá la confirmación y volvé a registrar." },
  PAYMENT_EXCEEDS_BALANCE: { status: 409, message: "El importe supera el saldo pendiente de la reserva. Revisá los pagos ya registrados." },
  BOOKING_EXPIRED: { status: 409, message: "La solicitud venció y el turno fue liberado. No puede confirmarse." },
  BOOKING_CLOSED: { status: 409, message: "La reserva ya está cerrada (cancelada, rechazada o vencida)." },
  COURT_HAS_HISTORY: { status: 409, message: "La cancha tiene reservas registradas: no se puede eliminar, solo desactivar." },
  IMAGE_INVALID: { status: 422, message: "La imagen debe ser JPG, PNG o WebP de hasta 1,5 MB." },
  RECEIPT_INVALID: { status: 422, message: "El comprobante debe ser una imagen JPG, PNG o WebP (hasta 4 MB) o un PDF de hasta 1,5 MB." },
  RECEIPT_NOT_ALLOWED: { status: 409, message: "Ya no se puede adjuntar un comprobante: la reserva está cerrada o el pago ya fue verificado." },
  LIMIT_REACHED: { status: 422, message: "Se alcanzó el máximo permitido para este elemento." },
  INVALID_LINK: { status: 404, message: "El enlace no es válido o la reserva no existe." },
  CANCELLATION_WINDOW_CLOSED: { status: 409, message: "Ya no se puede cancelar online. Comunicate con el complejo." },
  EMAIL_TAKEN: { status: 409, message: "Ya existe una cuenta con ese email. Iniciá sesión o recuperá tu contraseña." },
  BOOKING_OWNED: { status: 409, message: "Esa reserva ya está vinculada a otra cuenta." },
  REVIEW_NOT_ALLOWED: { status: 422, message: "Solo podés opinar sobre turnos que jugaste en los últimos 90 días, una vez por reserva." },
  PAYMENTS_NOT_CONFIGURED: { status: 409, message: "Este complejo todavía no configuró sus datos de cobro. Contactalo para reservar." },
  AMOUNT_UNAVAILABLE: { status: 409, message: "Este horario no tiene precio configurado: no se puede calcular el importe a transferir." },
  HOLD_LIMIT: { status: 422, message: "Ya tenés reservas esperando transferencia. Informá o cancelá esas antes de pedir otra." },
  TRANSFER_NOT_PENDING: { status: 409, message: "Esta reserva no está esperando una transferencia." },
  TRANSFER_VERIFY_REQUIRED: { status: 409, message: "Esta reserva espera una transferencia: confirmala desde Transferencias, indicando el importe recibido." },
  LAST_SUPERADMIN: { status: 409, message: "Es el último superadministrador activo: no se puede suspender ni eliminar." },
  USER_HAS_FUTURE_BOOKINGS: { status: 409, message: "El usuario tiene reservas futuras activas. Resolvelas antes de eliminar la cuenta." },
  OWNER_REASSIGN_REQUIRED: { status: 409, message: "Es el único dueño de un complejo. Asigná otro dueño antes de eliminar la cuenta." },
  AMOUNT_MISMATCH: { status: 422, message: "El importe recibido no coincide con el esperado. Elegí qué hacer con la diferencia antes de confirmar." },
  REFERENCE_ALREADY_USED: { status: 409, message: "Ese número de operación ya se usó para confirmar otra reserva. Revisá el comprobante en tu banco." },
  IMAGE_STORAGE_REQUIRED: { status: 503, message: "La carga de imágenes todavía no está habilitada (falta configurar el almacenamiento de imágenes). Avisá al soporte de TURNUP." },
  ALREADY_PROCESSED: { status: 409, message: "Esta operación ya fue procesada por otra persona. Actualizá la página." },
  EMAIL_TEST_FAILED: { status: 502, message: "El proveedor de email rechazó el correo de prueba. El motivo figura en la tabla de envíos." },
  EMAIL_NOT_RETRYABLE: { status: 400, message: "Este email llevaba un enlace secreto que ya se borró: no se puede reintentar. La persona puede pedirlo de nuevo." },
  EMAIL_RECIPIENT_NOT_ALLOWED: { status: 400, message: "La prueba solo puede ir a tu email o a una dirección autorizada en EMAIL_TEST_RECIPIENTS." },
  RATE_LIMITED: { status: 429, message: "Demasiados intentos. Esperá un momento y volvé a probar." },
  TEMPORARILY_BUSY: { status: 503, message: "El sistema está atendiendo muchas solicitudes a la vez. Probá de nuevo en unos segundos." },
  INTERNAL: { status: 500, message: "Ocurrió un error inesperado. Intentá nuevamente." },
} as const;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly publicMessage: string;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, details?: Record<string, unknown>) {
    super(code);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_CATALOG[code].status;
    this.publicMessage = ERROR_CATALOG[code].message;
    this.details = details;
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

export type PublicError = { code: ErrorCode; message: string; details?: Record<string, unknown> };

/** Convierte cualquier error en algo seguro para enviar al cliente. */
export function toPublicError(e: unknown): { status: number; body: PublicError } {
  if (isAppError(e)) {
    return { status: e.status, body: { code: e.code, message: e.publicMessage, details: e.details } };
  }
  return { status: 500, body: { code: "INTERNAL", message: ERROR_CATALOG.INTERNAL.message } };
}
