import type { PriceRule } from "@/modules/booking/pricing";
import type { ScheduleRule } from "@/modules/booking/time";

/** Todos los instantes viajan como ISO-8601 UTC (JSON-seguros). Dinero SIEMPRE en centavos enteros. */
export type DemoSport = "PADEL" | "FOOTBALL_5" | "FOOTBALL_7";
export type DemoBookingStatus = "PENDING" | "CONFIRMED" | "CANCELLED" | "REJECTED" | "COMPLETED" | "NO_SHOW" | "EXPIRED";
export type DemoPaymentStatus = "NOT_REQUIRED" | "AWAITING_TRANSFER" | "TRANSFER_REPORTED" | "VERIFIED" | null;
export type DemoPaymentKind = "DEPOSIT" | "PAYMENT" | "REFUND";
export type DemoPaymentMethod = "CASH" | "TRANSFER" | "CARD" | "MERCADOPAGO_MANUAL" | "OTHER";
export type DemoSeriesStatus = "ACTIVE" | "ENDED" | "CANCELLED";
export type DemoRole = "OWNER" | "ADMIN" | "STAFF";

export type DemoTenant = {
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  address: string;
  city: string;
  description: string;
  /** Contacto comercial: pendiente hasta que se confirme un dato oficial. Nunca se inventa. */
  contactPhone: string | null;
  contactEmail: string | null;
  /** Minutos que dura una solicitud pendiente sin transferencia (reservas online). */
  pendingExpirationMinutes: number;
  /** Reglas de la reserva online (mismos campos que el producto real). */
  minLeadMinutes: number;
  maxAdvanceDays: number;
  bookingRequiresApproval: boolean;
  publicCancellationMinutes: number;
  cancellationPolicy: string;
  depositNote: string;
  services: string[];
  /** Preferencias de avisos (SIMULADAS: no se envía ningún email). */
  notificationPrefs?: { enabled: boolean; notifyPlayers: boolean; reminder24: boolean; reminder2: boolean; notifyOwner: boolean; digestEnabled: boolean; digestHour: number };
  /** Pasos de la puesta en marcha marcados a mano (6 = reglas revisadas, 2 = omitido, 7 = terminada). */
  onboardingDone?: number[];
  /** Avisos de la bandeja ya leídos (ids derivados). */
  readNotices?: string[];
};

export type DemoPaymentSettings = {
  alias: string;
  cbuCvu: string;
  holderName: string;
  bankName: string;
  transferWindowMinutes: number;
  reviewWindowMinutes: number;
  /** Igual que el producto real: NONE | PERCENT | FIXED | FULL. */
  depositType: "NONE" | "PERCENT" | "FIXED" | "FULL";
  /** PERCENT: 1–100. FIXED: centavos. */
  depositValue: number;
  instructions: string;
};

export type DemoCourt = {
  id: string;
  name: string;
  sport: DemoSport;
  description: string;
  isActive: boolean;
  archivedAt: string | null;
  slotStepMinutes: number;
  allowedDurations: number[];
  sortOrder: number;
  capacity: number;
  basePrice: number | null;
  surface: string;
  covered: boolean;
  lighting: boolean;
  /** Clave de una imagen LOCAL (nunca una URL externa). */
  imageKey: string;
  /** Alta de la cancha (si falta, rige el inicio del historial). Base de la capacidad histórica. */
  createdAt?: string;
  /** Altas/bajas de actividad (como la auditoría `court.activated/deactivated` del producto real). Si falta, se deriva de `archivedAt`. */
  activityLog?: { action: "court.activated" | "court.deactivated"; at: string }[];
  schedule: ScheduleRule[];
  priceRules: PriceRule[];
};

export type DemoCustomer = {
  id: string;
  contactKey: string;
  name: string;
  phone: string;
  email: string;
  notes: string | null;
  createdAt: string;
};

export type DemoBooking = {
  id: string;
  code: string;
  courtId: string;
  customerId: string;
  status: DemoBookingStatus;
  source: "ONLINE" | "MANUAL";
  origin: "DIRECT" | "MARKETPLACE" | null;
  startsAt: string;
  endsAt: string;
  /** Día operativo local (YYYY-MM-DD). */
  operatingDate: string;
  durationMinutes: number;
  priceAmount: number | null;
  currency: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  notes: string | null;
  internalNotes: string | null;
  expiresAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  seriesId: string | null;
  paymentStatus: DemoPaymentStatus;
  amountDue: number | null;
  transferPayerName: string | null;
  transferReference: string | null;
  transferReportedAt: string | null;
  paymentVerifiedAt: string | null;
  paymentReceivedAmount: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  /** Reserva online: copia de los datos de cobro (ficticios) vigentes al reservar. */
  transfer?: DemoTransferSnapshot;
  /** Clave de la operación: reenviar el mismo formulario no duplica la reserva. */
  idempotencyKey?: string;
  /** Referencia bancaria verificada (normalizada). Una misma referencia no puede confirmar dos reservas. */
  paymentReference?: string | null;
  /** Comprobante opcional que adjuntó el jugador (un máximo de uno por reserva). */
  receipt?: DemoReceipt;
  /** Quién cargó la reserva (id de `staff`). Ausente = no se registró (reservas online o datos de ejemplo). */
  createdBy?: string | null;
  /** Cantidad de reprogramaciones y fecha de la última (como los eventos `booking.rescheduled` del producto real). Ausente = ninguna. */
  reschedules?: number;
  lastRescheduledAt?: string | null;
};

/**
 * Comprobante OPCIONAL de la transferencia (solo local). O bien una imagen reducida guardada en este navegador, o un
 * comprobante de EJEMPLO (`sample`) que se dibuja con los datos de la reserva. No acredita el pago.
 */
export type DemoReceipt =
  | { sample: true; uploadedAt: string }
  | { sample?: false; contentType: "image/jpeg" | "image/png" | "image/webp"; dataUrl: string; fileName: string | null; uploadedAt: string };

export type DemoTransferSnapshot = {
  alias: string;
  cbuCvu: string;
  holderName: string;
  bankName: string;
  instructions: string;
  amountDue: number;
  reviewWindowMinutes: number;
  takenAt: string;
};

export type DemoPayment = {
  id: string;
  bookingId: string;
  kind: DemoPaymentKind;
  method: DemoPaymentMethod;
  amount: number;
  note: string | null;
  paidAt: string;
  recordedBy: string | null;
  /** Clave de la operación (evita duplicar un cobro si se reenvía el formulario). */
  idempotencyKey?: string;
};

export type DemoSeries = {
  id: string;
  courtId: string;
  customerId: string;
  weekday: number;
  startMinute: number;
  durationMinutes: number;
  startsOn: string;
  endsOn: string;
  status: DemoSeriesStatus;
  notes: string | null;
};

export type DemoStaff = { id: string; name: string; email: string; role: DemoRole };

export type DemoReview = {
  id: string;
  bookingId: string;
  courtId: string;
  customerId: string;
  rating: number;
  comment: string;
  createdAt: string;
  reply: string | null;
  repliedAt: string | null;
};

/** Comunicación SIMULADA: nunca se envía nada, solo se registra qué se habría enviado. */
export type DemoMessage = {
  id: string;
  bookingId: string | null;
  customerId: string;
  channel: "WHATSAPP" | "EMAIL";
  event: "BOOKING_CONFIRMED" | "BOOKING_REMINDER" | "TRANSFER_PENDING" | "BOOKING_CANCELLED" | "REVIEW_REQUEST";
  body: string;
  createdAt: string;
  status: "SIMULATED";
};

/** Feriado, cierre o día con horario especial (igual que `ScheduleException` del producto real). courtId null = todo el complejo. */
export type DemoException = {
  id: string;
  courtId: string | null;
  /** Día operativo local (YYYY-MM-DD). */
  date: string;
  kind: "CLOSED" | "SPECIAL_HOURS";
  openMinute: number | null;
  closeMinute: number | null;
  reason: string;
};

/** Bloqueo administrativo de una cancha (mantenimiento, evento). Igual que `AvailabilityBlock` del producto real. */
export type DemoBlock = {
  id: string;
  courtId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  createdAt: string;
};

export const INCIDENT_KINDS = ["LATE_TRANSFER", "PAID_BUT_EXPIRED", "PAID_BUT_REJECTED", "REFUND", "UNDERPAID", "OVERPAID", "DUPLICATE_REFERENCE", "OTHER"] as const;
export type DemoIncidentKind = (typeof INCIDENT_KINDS)[number];
export const INCIDENT_RESOLUTIONS = ["REFUNDED_EXTERNALLY", "RESCHEDULED", "NO_PAYMENT_RECEIVED", "OTHER"] as const;
export type DemoIncidentResolution = (typeof INCIDENT_RESOLUTIONS)[number];

/** Incidencia de pago (igual que `PaymentIncident` del producto real). */
export type DemoIncident = {
  id: string;
  bookingId: string;
  kind: DemoIncidentKind;
  status: "OPEN" | "RESOLVED";
  amount: number | null;
  notes: string | null;
  resolution: DemoIncidentResolution | null;
  createdAt: string;
  resolvedAt: string | null;
};

/** Mensaje de WhatsApp PREPARADO por el equipo (como `MessageEvent` real). Nunca implica envío: la demo no abre chats ni envía nada. */
export type DemoMessageEvent = {
  id: string;
  bookingId: string | null;
  customerId: string | null;
  kind: string;
  /** PREPARED: se generó/copió. MARKED_SENT: el equipo lo marcó a mano como enviado (SIMULADO). Nunca «entregado» ni «leído». */
  status: "PREPARED" | "MARKED_SENT";
  createdAt: string;
};

/** Plantilla de mensaje personalizada del complejo (id = tipo de mensaje). */
export type DemoTemplate = { id: string; kind: string; body: string; updatedAt: string };

export type DemoMeta = {
  schemaVersion: number;
  seed: number;
  /** Fecha local (YYYY-MM-DD) usada como "hoy" al generar. Los datos relativos se anclan a ella. */
  baseDate: string;
  historyStart: string;
  futureEnd: string;
};

/** Dataset base: determinista a partir de (seed, baseDate, schemaVersion). Nunca se persiste entero. */
export type DemoDataset = {
  meta: DemoMeta;
  tenant: DemoTenant;
  paymentSettings: DemoPaymentSettings;
  courts: DemoCourt[];
  customers: DemoCustomer[];
  bookings: DemoBooking[];
  payments: DemoPayment[];
  series: DemoSeries[];
  staff: DemoStaff[];
  reviews: DemoReview[];
  messages: DemoMessage[];
  exceptions: DemoException[];
  blocks: DemoBlock[];
  incidents: DemoIncident[];
  messageEvents: DemoMessageEvent[];
  templates: DemoTemplate[];
};

export type Patch<T> = Record<string, T | null>; // null = eliminado
export type CollectionName = "courts" | "customers" | "bookings" | "payments" | "series" | "staff" | "reviews" | "messages" | "exceptions" | "blocks" | "incidents" | "messageEvents" | "templates";

/** Cambios del visitante sobre el dataset base (lo único que se persiste además de la receta). */
export type DemoOverlay = {
  courts: Patch<DemoCourt>;
  customers: Patch<DemoCustomer>;
  bookings: Patch<DemoBooking>;
  payments: Patch<DemoPayment>;
  series: Patch<DemoSeries>;
  staff: Patch<DemoStaff>;
  reviews: Patch<DemoReview>;
  messages: Patch<DemoMessage>;
  exceptions: Patch<DemoException>;
  blocks: Patch<DemoBlock>;
  incidents: Patch<DemoIncident>;
  messageEvents: Patch<DemoMessageEvent>;
  templates: Patch<DemoTemplate>;
  tenant: Partial<DemoTenant> | null;
  paymentSettings: Partial<DemoPaymentSettings> | null;
  /** Contador para ids nuevos del visitante. */
  idSeq: number;
};

export type DemoPersisted = {
  schemaVersion: number;
  seed: number;
  baseDate: string;
  /** Se incrementa en cada escritura: permite detectar escrituras concurrentes de otra pestaña. */
  rev: number;
  savedAt: string;
  writerId: string;
  overlay: DemoOverlay;
};
