import { putEntity } from "../store/overlay";
import { nextId } from "../store/overlay";
import type { DemoBooking, DemoCourt, DemoDataset, DemoMessage, DemoOverlay, DemoReceipt } from "../types";
import { blocks, daySlots, exceptionsFor, findConflict, validateSlot, type DaySlot } from "./availability";
import { DemoError } from "./errors";
import { validateReceipt } from "./receipt";
import { bookingFinancial, paidTotals } from "./finance";
import { addPayment, newCode, resolveCustomer, type Ctx } from "./mutations";
import { amountDueFor, priceFor } from "./rules";
import { indexOf } from "./view-index";
import { openIncident } from "./incidents";

/**
 * Reserva online simulada. Replica `createBookingAttempt`, `reportTransferInTx`, `confirmTransfer`,
 * `rejectTransfer`, `cancelBookingPublic` y el vencimiento de solicitudes del producto real, sobre el estado local.
 * No hay servidor: todo opera en el overlay dentro de `store.commit`.
 */
export const MAX_ACTIVE_ONLINE_PER_CUSTOMER = 4;
export const MAX_UNPAID_HOLDS = 2;
const iso = (d: Date) => d.toISOString();
const clean = (s: string | null | undefined) => (s ?? "").trim();

/** Canchas visibles en la oferta pública: solo activas, en el orden del complejo. */
export function publicCourts(view: DemoDataset): DemoCourt[] {
  return view.courts.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** "Desde $X": la tarifa más baja vigente de la cancha. */
export function fromPrice(c: DemoCourt): number | null {
  const all = [c.basePrice, ...c.priceRules.filter((r) => !r.specialDate).map((r) => r.amount)].filter((n): n is number => typeof n === "number");
  return all.length ? Math.min(...all) : null;
}

export type PublicSlot = DaySlot & { available: boolean };

/** Disponibilidad pública de un día: respeta anticipación mínima/máxima, reservas, bloqueos, feriados y vencimientos. */
export function publicDayAvailability(view: DemoDataset, courtId: string, date: string, durationMinutes: number, now: Date): PublicSlot[] {
  const court = indexOf(view).courtsById.get(courtId);
  if (!court || !court.isActive) return [];
  const t = view.tenant;
  const earliest = now.getTime() + t.minLeadMinutes * 60_000;
  const latest = now.getTime() + t.maxAdvanceDays * 86_400_000;
  return daySlots(view, court, date, now, durationMinutes).map((s) => {
    const sm = s.startsAt.getTime();
    return { ...s, available: !s.booking && !s.block && sm >= earliest && sm <= latest };
  });
}

export type OnlineBookingInput = {
  courtId: string;
  startsAt: string | Date;
  durationMinutes: number;
  customer: { name: string; phone: string; email: string };
  notes?: string | null;
  payerName?: string | null;
  idempotencyKey: string;
};

function addMessage(ov: DemoOverlay, ctx: Ctx, b: Pick<DemoBooking, "id" | "customerId" | "code">, event: DemoMessage["event"], body: string): void {
  putEntity(ov, "messages", { id: nextId(ov, "ms"), bookingId: b.id, customerId: b.customerId, channel: "EMAIL", event, body, createdAt: iso(ctx.now), status: "SIMULATED" });
}

function validContact(c: OnlineBookingInput["customer"]) {
  const name = clean(c.name), phone = clean(c.phone), email = clean(c.email);
  if (name.length < 2 || name.length > 80) throw new DemoError("VALIDATION_ERROR", { field: "name" });
  if (phone.length < 6 || phone.length > 30) throw new DemoError("VALIDATION_ERROR", { field: "phone" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new DemoError("VALIDATION_ERROR", { field: "email" });
  return { name, phone, email };
}

export function createOnlineBooking(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: OnlineBookingInput): { booking: DemoBooking; replayed: boolean } {
  const ix = indexOf(view);
  const prev = view.bookings.find((b) => b.idempotencyKey === input.idempotencyKey);
  if (prev) return { booking: prev, replayed: true };
  const t = view.tenant, ps = view.paymentSettings;
  const court = ix.courtsById.get(input.courtId);
  if (!court) throw new DemoError("COURT_NOT_FOUND");
  const contact = validContact(input.customer);
  const slot = validateSlot(court, t.timezone, new Date(input.startsAt), input.durationMinutes, ctx.now, t.minLeadMinutes, exceptionsFor(view, court.id));
  if (slot.startsAt.getTime() > ctx.now.getTime() + t.maxAdvanceDays * 86_400_000) throw new DemoError("TOO_FAR_AHEAD");
  const startMs = slot.startsAt.getTime(), endMs = startMs + input.durationMinutes * 60_000;
  if (findConflict(view, court.id, startMs, endMs, ctx.now)) throw new DemoError("SLOT_UNAVAILABLE");
  const customer = resolveCustomer(ov, view, ctx, contact);

  const mine = view.bookings.filter((b) => b.customerId === customer.id);
  const active = mine.filter((b) => (b.status === "PENDING" || b.status === "CONFIRMED") && Date.parse(b.endsAt) > ctx.now.getTime() && blocks(b, ctx.now) && b.source === "ONLINE").length;
  if (active >= MAX_ACTIVE_ONLINE_PER_CUSTOMER) throw new DemoError("LIMIT_REACHED", { resource: "active_bookings", max: MAX_ACTIVE_ONLINE_PER_CUSTOMER });

  const price = priceFor(court, slot, input.durationMinutes);
  const needsTransfer = ps.depositType !== "NONE";
  let amountDue: number | null = null;
  let snapshot: DemoBooking["transfer"];
  if (needsTransfer) {
    if (!(ps.alias || ps.cbuCvu) || !ps.holderName) throw new DemoError("PAYMENTS_NOT_CONFIGURED");
    amountDue = amountDueFor(price, ps.depositType, ps.depositValue);
    if (amountDue === null) throw new DemoError("AMOUNT_UNAVAILABLE");
    const holds = mine.filter((b) => b.status === "PENDING" && b.paymentStatus === "AWAITING_TRANSFER" && b.expiresAt && Date.parse(b.expiresAt) > ctx.now.getTime()).length;
    if (holds >= MAX_UNPAID_HOLDS) throw new DemoError("HOLD_LIMIT");
    snapshot = { alias: ps.alias, cbuCvu: ps.cbuCvu, holderName: ps.holderName, bankName: ps.bankName, instructions: ps.instructions, amountDue, reviewWindowMinutes: ps.reviewWindowMinutes, takenAt: iso(ctx.now) };
  }
  const status = needsTransfer || t.bookingRequiresApproval ? "PENDING" : "CONFIRMED";
  const now = iso(ctx.now);
  const expiresAt = status === "PENDING" ? iso(new Date(Math.min(ctx.now.getTime() + (needsTransfer ? ps.transferWindowMinutes : t.pendingExpirationMinutes) * 60_000, startMs))) : null;
  const b: DemoBooking = {
    id: nextId(ov, "bk"), code: newCode(view, ov), courtId: court.id, customerId: customer.id, status, source: "ONLINE", origin: "DIRECT",
    startsAt: iso(slot.startsAt), endsAt: iso(new Date(endMs)), operatingDate: slot.operatingDate, durationMinutes: input.durationMinutes,
    priceAmount: price, currency: t.currency, customerName: contact.name, customerPhone: contact.phone, customerEmail: contact.email,
    notes: clean(input.notes).slice(0, 500) || null, internalNotes: null, expiresAt, confirmedAt: status === "CONFIRMED" ? now : null,
    cancelledAt: null, cancelReason: null, seriesId: null,
    paymentStatus: needsTransfer ? "AWAITING_TRANSFER" : "NOT_REQUIRED", amountDue: needsTransfer ? amountDue : null,
    transferPayerName: needsTransfer ? clean(input.payerName).slice(0, 80) || null : null,
    transferReference: null, transferReportedAt: null, paymentVerifiedAt: null, paymentReceivedAmount: null,
    createdAt: now, updatedAt: now, version: 1, idempotencyKey: input.idempotencyKey, ...(snapshot ? { transfer: snapshot } : {}),
  };
  putEntity(ov, "bookings", b);
  // Comunicación SIMULADA: solo queda registrada; no se envía ningún mensaje.
  addMessage(ov, ctx, b, needsTransfer ? "TRANSFER_PENDING" : "BOOKING_CONFIRMED", needsTransfer ? `(Simulado) Reserva ${b.code} creada: falta informar la transferencia.` : `(Simulado) Reserva ${b.code} confirmada.`);
  return { booking: b, replayed: false };
}

const mustBooking = (view: DemoDataset, id: string): DemoBooking => {
  const b = indexOf(view).bookingsById.get(id);
  if (!b) throw new DemoError("BOOKING_NOT_FOUND");
  return b;
};

export function bookingByCode(view: DemoDataset, code: string): DemoBooking | null {
  const c = code.trim().toUpperCase();
  return view.bookings.find((b) => b.code === c) ?? null;
}

export const normalizeReference = (v: string | null | undefined): string | null => {
  const r = (v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return r.length >= 3 ? r.slice(0, 60) : null;
}

/** El jugador informa su transferencia SIMULADA. No confirma nada: el turno sigue bloqueado hasta que el complejo la revise. */
export function reportTransfer(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, rawReference: string | null, rawReceipt: DemoReceipt | null = null): { status: "reported"; reviewUntil: string } | { status: "late" } {
  const b = mustBooking(view, bookingId);
  const receipt = validateReceipt(rawReceipt);
  if (b.paymentStatus === "TRANSFER_REPORTED") throw new DemoError("ALREADY_PROCESSED");
  const expired = b.status === "EXPIRED" || (b.status === "PENDING" && b.expiresAt !== null && Date.parse(b.expiresAt) <= ctx.now.getTime());
  if (expired && b.paymentStatus === "AWAITING_TRANSFER") {
    // Nunca se reconfirma sola: queda una incidencia para que el complejo decida (una sola mientras esté abierta).
    openIncident(ov, view, ctx, b.id, "LATE_TRANSFER", b.amountDue, rawReference ? `Referencia informada: ${normalizeReference(rawReference) ?? "—"}` : "El jugador informó la transferencia después del plazo.");
    if (receipt) putEntity(ov, "bookings", { ...b, receipt });
    return { status: "late" };
  }
  if (b.status !== "PENDING" || b.paymentStatus !== "AWAITING_TRANSFER") throw new DemoError("TRANSFER_NOT_PENDING");
  const reviewUntil = iso(new Date(ctx.now.getTime() + (b.transfer?.reviewWindowMinutes ?? view.paymentSettings.reviewWindowMinutes) * 60_000));
  const ref = normalizeReference(rawReference);
  putEntity(ov, "bookings", { ...b, paymentStatus: "TRANSFER_REPORTED", transferReportedAt: iso(ctx.now), transferReference: ref, expiresAt: reviewUntil, updatedAt: iso(ctx.now), version: b.version + 1, ...(receipt ? { receipt } : {}) });
  if (ref && view.bookings.some((o) => o.id !== b.id && (o.transferReference === ref || o.paymentReference === ref))) {
    openIncident(ov, view, ctx, b.id, "DUPLICATE_REFERENCE", b.amountDue, `El n.º de operación ${ref} ya figura en otra reserva.`);
  }
  addMessage(ov, ctx, b, "TRANSFER_PENDING", `(Simulado) Transferencia informada de la reserva ${b.code}: pendiente de verificación.`);
  return { status: "reported", reviewUntil };
}

/** Adjuntar o reemplazar el comprobante después de informar: solo con la reserva abierta y el pago sin verificar. */
export function attachReceipt(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, rawReceipt: DemoReceipt): DemoBooking {
  const b = mustBooking(view, bookingId);
  const receipt = validateReceipt(rawReceipt);
  if (!receipt) throw new DemoError("RECEIPT_INVALID");
  if (b.status !== "PENDING" || (b.paymentStatus !== "TRANSFER_REPORTED" && b.paymentStatus !== "AWAITING_TRANSFER")) throw new DemoError("RECEIPT_NOT_ALLOWED");
  const next = { ...b, receipt, updatedAt: iso(ctx.now) };
  putEntity(ov, "bookings", next);
  return next;
}

export type ConfirmInput = { receivedAmount: number; difference?: "" | "ACCEPT_PARTIAL" | "ACCEPT_OVERPAID"; note?: string | null; reference?: string | null; expectedVersion: number };

/** El complejo verifica que recibió la transferencia: confirma la reserva y registra el cobro. */
export function confirmTransfer(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, input: ConfirmInput): DemoBooking {
  const b = mustBooking(view, bookingId);
  if (b.status !== "PENDING" || (b.paymentStatus !== "AWAITING_TRANSFER" && b.paymentStatus !== "TRANSFER_REPORTED")) throw new DemoError("ALREADY_PROCESSED");
  if (b.version !== input.expectedVersion) throw new DemoError("ALREADY_PROCESSED");
  if (b.expiresAt && Date.parse(b.expiresAt) <= ctx.now.getTime()) throw new DemoError("BOOKING_EXPIRED");
  if (!Number.isInteger(input.receivedAmount) || input.receivedAmount < 0) throw new DemoError("VALIDATION_ERROR", { field: "receivedAmount" });
  const diff = input.receivedAmount - (b.amountDue ?? 0);
  if (diff < 0 && input.difference !== "ACCEPT_PARTIAL") throw new DemoError("AMOUNT_MISMATCH", { expected: b.amountDue, received: input.receivedAmount });
  if (diff > 0 && input.difference !== "ACCEPT_OVERPAID") throw new DemoError("AMOUNT_MISMATCH", { expected: b.amountDue, received: input.receivedAmount });
  const reference = normalizeReference(input.reference) ?? normalizeReference(b.transferReference);
  if (reference && view.bookings.some((o) => o.id !== b.id && o.paymentReference === reference)) throw new DemoError("REFERENCE_ALREADY_USED");
  const now = iso(ctx.now);
  const next: DemoBooking = { ...b, paymentReference: reference, status: "CONFIRMED", confirmedAt: now, expiresAt: null, paymentStatus: "VERIFIED", paymentVerifiedAt: now, paymentReceivedAmount: input.receivedAmount, transferReference: reference ?? b.transferReference, updatedAt: now, version: b.version + 1 };
  putEntity(ov, "bookings", next);
  if (input.receivedAmount > 0) addPayment(ov, ctx, b.id, b.priceAmount !== null && input.receivedAmount >= b.priceAmount ? "PAYMENT" : "DEPOSIT", input.receivedAmount, "TRANSFER", clean(input.note).slice(0, 300) || "Transferencia verificada");
  if (diff < 0) openIncident(ov, view, ctx, b.id, "UNDERPAID", -diff, `Se esperaba ${b.amountDue} y se recibió ${input.receivedAmount} (centavos). Diferencia aceptada.`);
  if (diff > 0) openIncident(ov, view, ctx, b.id, "OVERPAID", diff, `Se esperaba ${b.amountDue} y se recibió ${input.receivedAmount} (centavos). Hay que devolver la diferencia.`);
  addMessage(ov, ctx, b, "BOOKING_CONFIRMED", `(Simulado) ¡Reserva ${b.code} confirmada! El complejo verificó tu pago.`);
  return next;
}

export function rejectTransfer(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, reason: string, expectedVersion: number, money?: { received: boolean; amount?: number | null }): DemoBooking {
  const b = mustBooking(view, bookingId);
  if (b.status !== "PENDING" || b.version !== expectedVersion) throw new DemoError("ALREADY_PROCESSED");
  const why = clean(reason);
  if (why.length < 3 || why.length > 300) throw new DemoError("VALIDATION_ERROR", { field: "reason" });
  const now = iso(ctx.now);
  const next: DemoBooking = { ...b, status: "REJECTED", cancelledAt: now, cancelReason: why, expiresAt: null, updatedAt: now, version: b.version + 1 };
  putEntity(ov, "bookings", next);
  // Si el complejo SÍ recibió plata, el rechazo deja una incidencia (el dinero no se cuenta como cobrado).
  if (money?.received) openIncident(ov, view, ctx, b.id, "PAID_BUT_REJECTED", money.amount ?? b.amountDue, `Reserva rechazada con dinero recibido. Motivo: ${why}`);
  addMessage(ov, ctx, b, "BOOKING_CANCELLED", `(Simulado) Reserva ${b.code} rechazada: ${why}`);
  return next;
}

/** Cancelación del jugador dentro del plazo del complejo (mismas reglas que `cancelBookingPublic`). */
export function cancelByPlayer(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string): DemoBooking {
  const b = mustBooking(view, bookingId);
  if (b.status !== "PENDING" && b.status !== "CONFIRMED") throw new DemoError("BOOKING_CLOSED");
  if (b.status === "PENDING" && b.expiresAt && Date.parse(b.expiresAt) <= ctx.now.getTime()) throw new DemoError("BOOKING_EXPIRED");
  if (ctx.now.getTime() >= Date.parse(b.startsAt) - view.tenant.publicCancellationMinutes * 60_000) throw new DemoError("CANCELLATION_WINDOW_CLOSED");
  const now = iso(ctx.now);
  const next: DemoBooking = { ...b, status: "CANCELLED", cancelledAt: now, cancelReason: "Cancelada por el jugador", updatedAt: now, version: b.version + 1 };
  putEntity(ov, "bookings", next);
  addMessage(ov, ctx, b, "BOOKING_CANCELLED", `(Simulado) Reserva ${b.code} cancelada por el jugador.`);
  return next;
}

/**
 * Vence las solicitudes pendientes cuyo plazo terminó (mismas reglas que `expireOverdueInTenant`). Se evalúa al iniciar,
 * al navegar, al volver a la pestaña y antes de cada operación; no hay cron ni temporizadores en segundo plano.
 * Devuelve cuántas venció. El turno ya quedaba libre antes (una pendiente vencida no bloquea): esto fija el estado.
 */
export function expireOverdue(ov: DemoOverlay, view: DemoDataset, ctx: Ctx): number {
  let n = 0;
  for (const b of view.bookings) {
    if (b.status === "PENDING" && b.expiresAt && Date.parse(b.expiresAt) <= ctx.now.getTime()) {
      putEntity(ov, "bookings", { ...b, status: "EXPIRED", updatedAt: iso(ctx.now), version: b.version + 1 });
      n++;
    }
  }
  return n;
}

export const hasOverdue = (view: DemoDataset, now: Date): boolean => view.bookings.some((b) => b.status === "PENDING" && b.expiresAt !== null && Date.parse(b.expiresAt) <= now.getTime());

/** Estado que ve el jugador al seguir su reserva (código, fecha, estado, pagos y saldo). */
export function trackingView(view: DemoDataset, b: DemoBooking, now: Date) {
  const court = indexOf(view).courtsById.get(b.courtId);
  const payments = indexOf(view).paymentsByBooking.get(b.id);
  const fin = bookingFinancial(b, payments);
  const expired = b.status === "EXPIRED" || (b.status === "PENDING" && b.expiresAt !== null && Date.parse(b.expiresAt) <= now.getTime());
  const status = expired ? ("EXPIRED" as const) : b.status;
  const active = !expired && (b.status === "PENDING" || b.status === "CONFIRMED");
  const deadline = Date.parse(b.startsAt) - view.tenant.publicCancellationMinutes * 60_000;
  const paid = paidTotals(payments ?? []).net;
  return {
    code: b.code, status, court, startsAt: b.startsAt, endsAt: b.endsAt, durationMinutes: b.durationMinutes,
    price: b.priceAmount, currency: b.currency, paymentStatus: b.paymentStatus, amountDue: b.amountDue, paid,
    balance: fin.enforceable ? fin.due : null, fullyPaid: fin.key === "PAID", firstName: b.customerName.trim().split(/\s+/)[0] ?? "",
    expiresAt: b.status === "PENDING" ? b.expiresAt : null, canCancel: active && now.getTime() < deadline, cancellationDeadline: new Date(deadline).toISOString(),
    transferReportedAt: b.transferReportedAt, transfer: !expired && b.status === "PENDING" && (b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED") ? (b.transfer ?? null) : null,
    version: b.version,
  };
}
