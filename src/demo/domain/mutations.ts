import { DateTime } from "luxon";
import type { ScheduleRule } from "@/modules/booking/time";
import { localMidnight, weekdayOf } from "@/modules/booking/time";
import type { PriceRule } from "@/modules/booking/pricing";
import { demoContactKey } from "../data/generate";
import { nextId, putEntity, removeEntity } from "../store/overlay";
import type { DemoBlock, DemoBooking, DemoBookingStatus, DemoCourt, DemoCustomer, DemoDataset, DemoOverlay, DemoPayment, DemoPaymentMethod, DemoSeries, DemoSport } from "../types";
import { exceptionsFor, findConflict, validateSlot, windowsOn } from "./availability";
import { DemoError } from "./errors";
import { paidTotals } from "./finance";
import { amountDueFor, depositOf, priceFor, SERIES_MAX_WEEKS, TRANSITIONS } from "./rules";
import { indexOf } from "./view-index";
import { courtEvents } from "./court-activity";

/**
 * Acciones del visitante. Cada una recibe la vista efectiva y el overlay (dentro de `store.commit`) y escribe SOLO el overlay.
 * Si lanzan `DemoError`, `commit` no persiste nada. Importes siempre en centavos enteros.
 */
export type Ctx = { now: Date };
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const iso = (d: Date) => d.toISOString();
const clean = (s: string | null | undefined) => (s ?? "").trim();

export function newCode(view: DemoDataset, ov: DemoOverlay): string {
  const used = new Set(view.bookings.map((b) => b.code));
  let n = ov.idSeq * 7919 + 104729;
  for (;;) {
    let s = "";
    let x = n;
    for (let i = 0; i < 8; i++) { s += ALPHABET[x % ALPHABET.length]; x = Math.floor(x / ALPHABET.length) + 13 * (i + 1); }
    if (!used.has(s)) return s;
    n += 1;
  }
}

/* ───────────── Clientes ───────────── */
export type CustomerInput = { name: string; phone: string; email?: string | null; notes?: string | null };

function validateCustomer(i: CustomerInput) {
  const name = clean(i.name), phone = clean(i.phone), email = clean(i.email);
  if (name.length < 2 || name.length > 80) throw new DemoError("VALIDATION_ERROR", { field: "name" });
  if (phone.length < 6 || phone.length > 30) throw new DemoError("VALIDATION_ERROR", { field: "phone" });
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) throw new DemoError("VALIDATION_ERROR", { field: "email" });
  const notes = clean(i.notes).slice(0, 1000) || null;
  return { name, phone, email, notes };
}

export function createCustomer(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: CustomerInput): DemoCustomer {
  const v = validateCustomer(input);
  const key = demoContactKey(v.email || null, v.phone);
  if (view.customers.some((c) => c.contactKey === key)) throw new DemoError("CUSTOMER_DUPLICATE");
  const c: DemoCustomer = { id: nextId(ov, "cu"), contactKey: key, name: v.name, phone: v.phone, email: v.email, notes: v.notes, createdAt: iso(ctx.now) };
  putEntity(ov, "customers", c);
  return c;
}

/** Única edición de cliente que ofrece el panel real: las observaciones internas desde la ficha. */
export function updateCustomerNotes(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string, notes: string): DemoCustomer {
  const cur = indexOf(view).customersById.get(id);
  if (!cur) throw new DemoError("CUSTOMER_NOT_FOUND");
  const clean = notes.trim().slice(0, 2000);
  const next = { ...cur, notes: clean === "" ? null : clean };
  putEntity(ov, "customers", next);
  return next;
}

export function updateCustomer(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string, input: CustomerInput): DemoCustomer {
  const cur = indexOf(view).customersById.get(id);
  if (!cur) throw new DemoError("CUSTOMER_NOT_FOUND");
  const v = validateCustomer(input);
  const key = demoContactKey(v.email || null, v.phone);
  if (view.customers.some((c) => c.id !== id && c.contactKey === key)) throw new DemoError("CUSTOMER_DUPLICATE");
  const next: DemoCustomer = { ...cur, name: v.name, phone: v.phone, email: v.email, notes: v.notes, contactKey: key };
  putEntity(ov, "customers", next);
  // Las reservas guardan una copia de los datos de contacto (como el producto real): se mantienen al día.
  for (const b of indexOf(view).bookingsByCustomer.get(id) ?? []) putEntity(ov, "bookings", { ...b, customerName: v.name, customerPhone: v.phone, customerEmail: v.email });
  return next;
}

/** Cliente existente por contacto o nuevo (para reservas manuales). */
export function resolveCustomer(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: CustomerInput | { customerId: string }): DemoCustomer {
  if ("customerId" in input) {
    const c = indexOf(view).customersById.get(input.customerId) ?? ov.customers[input.customerId] ?? undefined;
    if (!c) throw new DemoError("CUSTOMER_NOT_FOUND");
    return c;
  }
  const v = validateCustomer(input);
  const key = demoContactKey(v.email || null, v.phone);
  const hit = view.customers.find((c) => c.contactKey === key) ?? Object.values(ov.customers).find((c): c is DemoCustomer => !!c && c.contactKey === key);
  return hit ?? createCustomer(ov, view, ctx, input);
}

/* ───────────── Reservas ───────────── */
export type ManualBookingInput = {
  courtId: string;
  startsAt: string | Date;
  durationMinutes: number;
  customer: CustomerInput | { customerId: string };
  notes?: string | null;
  internalNotes?: string | null;
  /** Seña cobrada al crear (centavos). 0/undefined = sin cobro. */
  depositAmount?: number;
  depositMethod?: DemoPaymentMethod;
  /** Reserva creada ya como solicitud pendiente (mismo flujo que online). */
  pending?: boolean;
};

export function addPayment(ov: DemoOverlay, ctx: Ctx, bookingId: string, kind: DemoPayment["kind"], amount: number, method: DemoPaymentMethod, note: string | null, key?: string): DemoPayment {
  const p: DemoPayment = { id: nextId(ov, "pay"), bookingId, kind, method, amount, note, paidAt: iso(ctx.now), recordedBy: "st-duenio", ...(key ? { idempotencyKey: key } : {}) };
  putEntity(ov, "payments", p);
  return p;
}

export function createManualBooking(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: ManualBookingInput, extra: readonly DemoBooking[] = []): DemoBooking {
  const court = indexOf(view).courtsById.get(input.courtId);
  if (!court) throw new DemoError("COURT_NOT_FOUND");
  const start = new Date(input.startsAt);
  const slot = validateSlot(court, view.tenant.timezone, start, input.durationMinutes, ctx.now, 0, exceptionsFor(view, court.id));
  if (findConflict(view, court.id, slot.startsAt.getTime(), slot.startsAt.getTime() + input.durationMinutes * 60_000, ctx.now, { extra })) throw new DemoError("SLOT_UNAVAILABLE");
  const customer = resolveCustomer(ov, view, ctx, input.customer);
  const price = priceFor(court, slot, input.durationMinutes);
  const due = amountDueFor(price, view.paymentSettings.depositType, view.paymentSettings.depositValue);
  const dep = input.depositAmount ?? 0;
  if (!Number.isInteger(dep) || dep < 0) throw new DemoError("VALIDATION_ERROR", { field: "depositAmount" });
  if (price !== null && dep > price) throw new DemoError("PAYMENT_EXCEEDS_BALANCE");
  const now = iso(ctx.now);
  const pending = input.pending === true;
  const end = new Date(slot.startsAt.getTime() + input.durationMinutes * 60_000);
  const b: DemoBooking = {
    id: nextId(ov, "bk"), code: newCode(view, ov), courtId: court.id, customerId: customer.id,
    status: pending ? "PENDING" : "CONFIRMED", source: "MANUAL", origin: "DIRECT",
    startsAt: iso(slot.startsAt), endsAt: iso(end), operatingDate: slot.operatingDate, durationMinutes: input.durationMinutes,
    priceAmount: price, currency: view.tenant.currency,
    customerName: customer.name, customerPhone: customer.phone, customerEmail: customer.email,
    notes: clean(input.notes).slice(0, 500) || null, internalNotes: clean(input.internalNotes).slice(0, 500) || null,
    expiresAt: pending ? iso(new Date(ctx.now.getTime() + view.tenant.pendingExpirationMinutes * 60_000)) : null,
    confirmedAt: pending ? null : now, cancelledAt: null, cancelReason: null, seriesId: null,
    paymentStatus: pending ? "AWAITING_TRANSFER" : null, amountDue: due,
    transferPayerName: null, transferReference: null, transferReportedAt: null, paymentVerifiedAt: null, paymentReceivedAmount: null,
    createdAt: now, updatedAt: now, version: 1, createdBy: "st-duenio",
  };
  putEntity(ov, "bookings", b);
  if (dep > 0) addPayment(ov, ctx, b.id, "DEPOSIT", dep, input.depositMethod ?? "CASH", "Seña registrada al crear la reserva");
  return b;
}

function mustBooking(view: DemoDataset, id: string): DemoBooking {
  const b = indexOf(view).bookingsById.get(id);
  if (!b) throw new DemoError("BOOKING_NOT_FOUND");
  return b;
}

export function rescheduleBooking(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string, to: { courtId?: string; startsAt: string | Date; durationMinutes?: number }, expectedVersion?: number): DemoBooking {
  const b = mustBooking(view, id);
  if (expectedVersion !== undefined && b.version !== expectedVersion) throw new DemoError("STALE_VERSION");
  if (b.status !== "PENDING" && b.status !== "CONFIRMED") throw new DemoError("BOOKING_CLOSED");
  const ix = indexOf(view);
  const court = ix.courtsById.get(to.courtId ?? b.courtId);
  if (!court) throw new DemoError("COURT_NOT_FOUND");
  const duration = to.durationMinutes ?? b.durationMinutes;
  const slot = validateSlot(court, view.tenant.timezone, new Date(to.startsAt), duration, ctx.now, 0, exceptionsFor(view, court.id));
  const endMs = slot.startsAt.getTime() + duration * 60_000;
  if (findConflict(view, court.id, slot.startsAt.getTime(), endMs, ctx.now, { exclude: b.id })) throw new DemoError("SLOT_UNAVAILABLE");
  const price = priceFor(court, slot, duration);
  const paid = paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
  const due = amountDueFor(price, view.paymentSettings.depositType, view.paymentSettings.depositValue);
  const next: DemoBooking = {
    ...b, courtId: court.id, startsAt: iso(slot.startsAt), endsAt: iso(new Date(endMs)), operatingDate: slot.operatingDate, durationMinutes: duration,
    priceAmount: price, amountDue: due, updatedAt: iso(ctx.now), version: b.version + 1,
    reschedules: (b.reschedules ?? 0) + 1, lastRescheduledAt: iso(ctx.now),
  };
  void paid; // el cobrado se conserva; el saldo se recalcula con el nuevo precio (igual que el producto real)
  putEntity(ov, "bookings", next);
  return next;
}

export function changeBookingStatus(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string, to: DemoBookingStatus, opts: { reason?: string | null; expectedVersion?: number } = {}): DemoBooking {
  const b = mustBooking(view, id);
  if (opts.expectedVersion !== undefined && b.version !== opts.expectedVersion) throw new DemoError("STALE_VERSION");
  if (!(TRANSITIONS[b.status] ?? []).includes(to)) throw new DemoError(b.status === "PENDING" || b.status === "CONFIRMED" ? "INVALID_TRANSITION" : "BOOKING_CLOSED");
  if (b.status === "PENDING" && to === "CONFIRMED") {
    if (b.expiresAt && Date.parse(b.expiresAt) <= ctx.now.getTime()) throw new DemoError("BOOKING_EXPIRED");
    if (b.paymentStatus === "TRANSFER_REPORTED" || b.paymentStatus === "AWAITING_TRANSFER") throw new DemoError("TRANSFER_PENDING");
  }
  if ((to === "COMPLETED" || to === "NO_SHOW") && Date.parse(b.startsAt) > ctx.now.getTime()) throw new DemoError("INVALID_TRANSITION");
  const now = iso(ctx.now);
  const next: DemoBooking = {
    ...b, status: to, updatedAt: now, version: b.version + 1,
    confirmedAt: to === "CONFIRMED" ? now : b.confirmedAt,
    cancelledAt: to === "CANCELLED" || to === "REJECTED" ? now : b.cancelledAt,
    cancelReason: to === "CANCELLED" || to === "REJECTED" ? clean(opts.reason).slice(0, 300) || null : b.cancelReason,
    expiresAt: to === "CONFIRMED" ? null : b.expiresAt,
  };
  putEntity(ov, "bookings", next);
  return next;
}

export function updateBookingNotes(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string, notes: { notes?: string | null; internalNotes?: string | null }): DemoBooking {
  const b = mustBooking(view, id);
  const next = { ...b, notes: notes.notes !== undefined ? clean(notes.notes).slice(0, 500) || null : b.notes, internalNotes: notes.internalNotes !== undefined ? clean(notes.internalNotes).slice(0, 500) || null : b.internalNotes, updatedAt: iso(ctx.now), version: b.version + 1 };
  putEntity(ov, "bookings", next);
  return next;
}

/* ───────────── Pagos ───────────── */
export function balanceOf(view: DemoDataset, bookingId: string): { price: number | null; paid: number; due: number | null; balance: number | null } {
  const b = mustBooking(view, bookingId);
  const paid = paidTotals(indexOf(view).paymentsByBooking.get(bookingId) ?? []).net;
  return { price: b.priceAmount, paid, due: b.amountDue, balance: b.priceAmount === null ? null : Math.max(0, b.priceAmount - paid) };
}

export type PaymentInput = { kind: "DEPOSIT" | "PAYMENT" | "REFUND"; amount: number; method: DemoPaymentMethod; note?: string | null; idempotencyKey?: string; confirmClosed?: boolean };

export function recordPayment(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, input: PaymentInput): DemoPayment | null {
  const b = mustBooking(view, bookingId);
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new DemoError("VALIDATION_ERROR", { field: "amount" });
  const list = indexOf(view).paymentsByBooking.get(bookingId) ?? [];
  if (input.idempotencyKey) {
    const dup = list.find((p) => p.idempotencyKey === input.idempotencyKey) ?? Object.values(ov.payments).find((p) => p && p.idempotencyKey === input.idempotencyKey);
    if (dup) return null; // reenvío del mismo formulario: no duplica el cobro
  }
  const totals = paidTotals(list);
  if (input.kind === "REFUND") {
    if (input.amount > totals.net) throw new DemoError("REFUND_EXCEEDS_PAID");
  } else {
    if (b.status === "CANCELLED" && !input.confirmClosed) throw new DemoError("PAYMENT_ON_CANCELLED_CONFIRM");
    if (b.status !== "PENDING" && b.status !== "CONFIRMED" && b.status !== "COMPLETED" && b.status !== "NO_SHOW" && b.status !== "CANCELLED") throw new DemoError("BOOKING_NOT_ACTIVE");
    if (input.kind === "DEPOSIT" && totals.deposits > 0) throw new DemoError("DEPOSIT_ALREADY_REGISTERED");
    if (b.priceAmount !== null && totals.net + input.amount > b.priceAmount) throw new DemoError("PAYMENT_EXCEEDS_BALANCE");
  }
  const p = addPayment(ov, ctx, bookingId, input.kind, input.amount, input.method, clean(input.note).slice(0, 300) || null, input.idempotencyKey);
  putEntity(ov, "bookings", { ...b, updatedAt: iso(ctx.now), version: b.version + 1 });
  return p;
}

/** "Marcar como pagado": registra el saldo completo. Si ya hay seña, el resto va como PAGO (nunca duplica la seña). */
export function settleBalance(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, method: DemoPaymentMethod, expectedBalance?: number): DemoPayment {
  const b = mustBooking(view, bookingId);
  if ((b.status !== "CONFIRMED" && b.status !== "COMPLETED") || b.priceAmount === null) throw new DemoError("SETTLE_NOT_ALLOWED");
  const { balance, paid } = balanceOf(view, bookingId);
  if (balance === null || balance <= 0) throw new DemoError("BOOKING_ALREADY_PAID");
  if (expectedBalance !== undefined && expectedBalance !== balance) throw new DemoError("BALANCE_CHANGED");
  void paid;
  const p = addPayment(ov, ctx, bookingId, "PAYMENT", balance, method, "Saldo cobrado");
  putEntity(ov, "bookings", { ...b, updatedAt: iso(ctx.now), version: b.version + 1 });
  return p;
}

/** Anula un pago registrado (se descuenta del total abonado). */
export function voidPayment(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, paymentId: string): void {
  const b = mustBooking(view, bookingId);
  const p = (indexOf(view).paymentsByBooking.get(bookingId) ?? []).find((x) => x.id === paymentId);
  if (!p) throw new DemoError("NOT_FOUND");
  removeEntity(ov, "payments", paymentId);
  putEntity(ov, "bookings", { ...b, updatedAt: iso(ctx.now), version: b.version + 1 });
}

/* ───────────── Reservas fijas ───────────── */
export type SeriesInput = { courtId: string; startsOn: string; endsOn: string; startTime: string; durationMinutes: number; customer: CustomerInput | { customerId: string }; notes?: string | null };
export type Occurrence = { date: string; startsAt: string; status: "ok" | "taken" | "closed" | "past" };

function occurrenceDates(startsOn: string, endsOn: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < startsOn) throw new DemoError("VALIDATION_ERROR", { field: "endsOn" });
  const out: string[] = [];
  let d = DateTime.fromISO(startsOn);
  const end = DateTime.fromISO(endsOn);
  while (d <= end && out.length <= SERIES_MAX_WEEKS) { out.push(d.toISODate()!); d = d.plus({ weeks: 1 }); }
  if (out.length > SERIES_MAX_WEEKS) throw new DemoError("SERIES_TOO_LONG");
  return out;
}

export function previewSeries(view: DemoDataset, ctx: Ctx, input: SeriesInput): { occurrences: Occurrence[]; ok: number } {
  const court = indexOf(view).courtsById.get(input.courtId);
  if (!court || !court.isActive) throw new DemoError("COURT_NOT_FOUND");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.startTime)) throw new DemoError("VALIDATION_ERROR", { field: "startTime" });
  const [hh, mm] = input.startTime.split(":").map(Number) as [number, number];
  const tz = view.tenant.timezone;
  const occurrences: Occurrence[] = occurrenceDates(input.startsOn, input.endsOn).map((date) => {
    const startsAt = localMidnight(date, tz)!.plus({ minutes: hh * 60 + mm }).toJSDate();
    let status: Occurrence["status"];
    if (startsAt.getTime() <= ctx.now.getTime()) status = "past";
    else {
      try { validateSlot(court, tz, startsAt, input.durationMinutes, ctx.now, 0, exceptionsFor(view, court.id)); status = findConflict(view, court.id, startsAt.getTime(), startsAt.getTime() + input.durationMinutes * 60_000, ctx.now) ? "taken" : "ok"; }
      catch { status = "closed"; }
    }
    return { date, startsAt: iso(startsAt), status };
  });
  return { occurrences, ok: occurrences.filter((o) => o.status === "ok").length };
}

export function createSeries(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: SeriesInput & { skipDates?: string[] }): { series: DemoSeries; created: DemoBooking[]; failed: { date: string; reason: string }[] } {
  const preview = previewSeries(view, ctx, input);
  const skip = new Set(input.skipDates ?? []);
  const todo = preview.occurrences.filter((o) => o.status === "ok" && !skip.has(o.date));
  if (todo.length === 0) throw new DemoError("SERIES_NO_AVAILABLE");
  const customer = resolveCustomer(ov, view, ctx, input.customer);
  const tz = view.tenant.timezone;
  const [hh, mm] = input.startTime.split(":").map(Number) as [number, number];
  const series: DemoSeries = {
    id: nextId(ov, "sr"), courtId: input.courtId, customerId: customer.id, weekday: weekdayOf(input.startsOn, tz) ?? 1, startMinute: hh * 60 + mm,
    durationMinutes: input.durationMinutes, startsOn: input.startsOn, endsOn: input.endsOn, status: "ACTIVE", notes: clean(input.notes).slice(0, 500) || null,
  };
  putEntity(ov, "series", series);
  const created: DemoBooking[] = [];
  const failed: { date: string; reason: string }[] = [];
  for (const o of todo) {
    try {
      // `extra` incluye lo creado en esta misma operación: dos fechas nunca se superponen entre sí.
      const b = createManualBooking(ov, view, ctx, { courtId: input.courtId, startsAt: o.startsAt, durationMinutes: input.durationMinutes, customer: { customerId: customer.id }, notes: input.notes }, created);
      const withSeries = { ...b, seriesId: series.id };
      putEntity(ov, "bookings", withSeries);
      created.push(withSeries);
    } catch (e) { failed.push({ date: o.date, reason: e instanceof DemoError ? e.code : "ERROR" }); }
  }
  if (created.length === 0) throw new DemoError("SERIES_NO_AVAILABLE");
  return { series, created, failed };
}

/** Cancela la serie y sus reservas FUTURAS aún activas (las pasadas no se tocan). */
export function cancelSeries(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, seriesId: string, fromDate?: string): { cancelled: number } {
  const s = view.series.find((x) => x.id === seriesId);
  if (!s) throw new DemoError("NOT_FOUND");
  putEntity(ov, "series", { ...s, status: "CANCELLED" });
  let cancelled = 0;
  for (const b of view.bookings) {
    if (b.seriesId !== seriesId || (fromDate && b.operatingDate < fromDate) || (b.status !== "PENDING" && b.status !== "CONFIRMED") || Date.parse(b.startsAt) <= ctx.now.getTime()) continue;
    changeBookingStatus(ov, view, ctx, b.id, "CANCELLED", { reason: "Reserva fija cancelada" });
    cancelled += 1;
  }
  return { cancelled };
}

/* ───────────── Canchas ───────────── */
export type CourtInput = {
  name: string; sport: DemoSport; description?: string; capacity?: number; surface?: string; covered?: boolean; lighting?: boolean;
  allowedDurations?: number[]; slotStepMinutes?: number; basePrice?: number | null;
};

function validateCourt(view: DemoDataset, i: CourtInput, selfId?: string) {
  const name = clean(i.name);
  if (name.length < 2 || name.length > 60) throw new DemoError("VALIDATION_ERROR", { field: "name" });
  void selfId; // El producto real no exige nombres únicos de cancha.
  const durations = i.allowedDurations ?? [60];
  if (!durations.length || durations.some((d) => !Number.isInteger(d) || d < 15 || d > 720)) throw new DemoError("INVALID_DURATION");
  const step = i.slotStepMinutes ?? Math.min(...durations);
  if (!Number.isInteger(step) || step < 5 || step > 720) throw new DemoError("VALIDATION_ERROR", { field: "slotStepMinutes" });
  if (i.basePrice != null && (!Number.isInteger(i.basePrice) || i.basePrice < 0)) throw new DemoError("PRICE_INVALID");
  return { name, durations: [...new Set(durations)].sort((a, b) => a - b), step };
}

export function createCourt(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: CourtInput): DemoCourt {
  const v = validateCourt(view, input);
  const court: DemoCourt = {
    id: nextId(ov, "ct"), name: v.name, sport: input.sport, description: clean(input.description).slice(0, 500), isActive: true, archivedAt: null,
    slotStepMinutes: v.step, allowedDurations: v.durations, sortOrder: view.courts.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1,
    capacity: input.capacity ?? 4, basePrice: input.basePrice ?? null, surface: clean(input.surface), covered: input.covered ?? false, lighting: input.lighting ?? true,
    imageKey: input.sport === "PADEL" ? "padel" : input.sport === "FOOTBALL_5" ? "futbol5" : "futbol7", schedule: [], priceRules: [],
    createdAt: iso(ctx.now),
  };
  putEntity(ov, "courts", court);
  return court;
}

function mustCourt(view: DemoDataset, id: string): DemoCourt {
  const c = indexOf(view).courtsById.get(id);
  if (!c) throw new DemoError("COURT_NOT_FOUND");
  return c;
}

export function updateCourt(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string, input: CourtInput): DemoCourt {
  const cur = mustCourt(view, id);
  const v = validateCourt(view, input, id);
  const next: DemoCourt = { ...cur, name: v.name, sport: input.sport, description: clean(input.description).slice(0, 500), allowedDurations: v.durations, slotStepMinutes: v.step, capacity: input.capacity ?? cur.capacity, surface: clean(input.surface), covered: input.covered ?? cur.covered, lighting: input.lighting ?? cur.lighting, basePrice: input.basePrice === undefined ? cur.basePrice : input.basePrice };
  putEntity(ov, "courts", next);
  return next;
}

export function validateSchedule(rules: readonly ScheduleRule[]): void {
  const by = new Map<number, ScheduleRule[]>();
  for (const r of rules) {
    if (!Number.isInteger(r.weekday) || r.weekday < 1 || r.weekday > 7 || !Number.isInteger(r.openMinute) || !Number.isInteger(r.closeMinute) || r.openMinute < 0 || r.closeMinute > 2880 || r.openMinute >= r.closeMinute) throw new DemoError("SCHEDULE_INVALID");
    by.set(r.weekday, [...(by.get(r.weekday) ?? []), r]);
  }
  for (const list of by.values()) {
    const s = [...list].sort((a, b) => a.openMinute - b.openMinute);
    for (let i = 1; i < s.length; i++) if (s[i]!.openMinute < s[i - 1]!.closeMinute) throw new DemoError("SCHEDULE_INVALID");
  }
}

export function setCourtSchedule(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string, rules: ScheduleRule[]): DemoCourt {
  const cur = mustCourt(view, id);
  validateSchedule(rules);
  const next = { ...cur, schedule: rules.map((r) => ({ weekday: r.weekday, openMinute: r.openMinute, closeMinute: r.closeMinute })).sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute) };
  putEntity(ov, "courts", next);
  return next;
}

export function setCourtPrices(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string, basePrice: number | null, priceRules: PriceRule[]): DemoCourt {
  const cur = mustCourt(view, id);
  if (basePrice !== null && (!Number.isInteger(basePrice) || basePrice < 0)) throw new DemoError("PRICE_INVALID");
  const next = { ...cur, basePrice, priceRules };
  putEntity(ov, "courts", next);
  return next;
}

/** Seña/pago anticipado: configuración del complejo (igual que "Configuración de pagos" del producto real). */
export function setDeposit(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, type: DemoDataset["paymentSettings"]["depositType"], value: number): void {
  if (!["NONE", "PERCENT", "FIXED", "FULL"].includes(type)) throw new DemoError("VALIDATION_ERROR", { field: "depositType" });
  if (type === "PERCENT" && (!Number.isInteger(value) || value < 1 || value > 100)) throw new DemoError("VALIDATION_ERROR", { field: "depositValue" });
  if (type === "FIXED" && (!Number.isInteger(value) || value < 0)) throw new DemoError("VALIDATION_ERROR", { field: "depositValue" });
  ov.paymentSettings = { ...(ov.paymentSettings ?? {}), depositType: type, depositValue: type === "PERCENT" || type === "FIXED" ? value : 0 };
  void view;
}

/** Desactivar (igual que el producto real): deja de ofrecer turnos nuevos; las reservas existentes y el historial se conservan. */
export function archiveCourt(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string): DemoCourt {
  const cur = mustCourt(view, id);
  const next = { ...cur, isActive: false, archivedAt: iso(ctx.now), activityLog: [...courtEvents(cur), { action: "court.deactivated" as const, at: iso(ctx.now) }] };
  putEntity(ov, "courts", next);
  return next;
}

export function restoreCourt(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string): DemoCourt {
  const cur = indexOf(view).courtsById.get(id);
  if (!cur) throw new DemoError("COURT_NOT_FOUND");
  const next = { ...cur, isActive: true, archivedAt: null, activityLog: [...courtEvents(cur), { action: "court.activated" as const, at: iso(ctx.now) }] };
  putEntity(ov, "courts", next);
  return next;
}

/** Borrado físico SOLO si nunca tuvo reservas (igual que el producto real). Con historial: desactivar. */
export function deleteCourt(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string): void {
  if (!indexOf(view).courtsById.has(id)) throw new DemoError("COURT_NOT_FOUND");
  if (view.bookings.some((b) => b.courtId === id) || view.series.some((x) => x.courtId === id)) throw new DemoError("COURT_HAS_HISTORY");
  removeEntity(ov, "courts", id);
  for (const e of view.exceptions) if (e.courtId === id) removeEntity(ov, "exceptions", e.id);
  for (const bl of view.blocks) if (bl.courtId === id) removeEntity(ov, "blocks", bl.id);
}

/** Mueve una cancha una posición en el orden de la página pública y el panel (igual que el real: renumera 0..n-1). */
export function moveCourt(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string, direction: "up" | "down"): void {
  const list = [...view.courts].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const i = list.findIndex((c) => c.id === id);
  if (i < 0) throw new DemoError("COURT_NOT_FOUND");
  const j = direction === "up" ? i - 1 : i + 1;
  if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j]!, list[i]!];
  list.forEach((c, k) => { if (c.sortOrder !== k) putEntity(ov, "courts", { ...c, sortOrder: k }); });
}

// ------------------------------------------------ Feriados, días especiales y bloqueos (igual que el panel real)

export type ScheduleConflicts = { count: number; sample: { code: string; startsAt: string; courtName: string }[] };

/** Reservas futuras activas (pendientes o confirmadas) que quedaron FUERA del horario vigente. No las modifica. */
export function bookingsOutsideSchedule(view: DemoDataset, courtIds: string[] | null, now: Date): ScheduleConflicts {
  const tz = view.tenant.timezone;
  const out: ScheduleConflicts["sample"] = [];
  let count = 0;
  for (const b of indexOf(view).sorted) {
    if ((b.status !== "PENDING" && b.status !== "CONFIRMED") || Date.parse(b.endsAt) <= now.getTime()) continue;
    if (courtIds && !courtIds.includes(b.courtId)) continue;
    const court = indexOf(view).courtsById.get(b.courtId);
    if (!court) continue;
    const s = Date.parse(b.startsAt), e = Date.parse(b.endsAt);
    const local = localMidnight(b.operatingDate, tz)!;
    let inside = false;
    for (const d of [b.operatingDate, local.minus({ days: 1 }).toISODate()!]) {
      const m = localMidnight(d, tz)!.toMillis();
      if (windowsOn(view, court, d).some((w) => m + w.openMinute * 60_000 <= s && e <= m + w.closeMinute * 60_000)) { inside = true; break; }
    }
    if (!inside) { count += 1; if (out.length < 5) out.push({ code: b.code, startsAt: b.startsAt, courtName: court.name }); }
  }
  return { count, sample: out };
}

export type ExceptionInput = { courtId: string | null; date: string; kind: "CLOSED" | "SPECIAL_HOURS"; openMinute: number | null; closeMinute: number | null; reason: string };

export function createException(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: ExceptionInput): { id: string; conflicts: ScheduleConflicts } {
  const reason = input.reason.trim();
  if (reason.length < 2 || reason.length > 200 || !localMidnight(input.date, view.tenant.timezone)) throw new DemoError("VALIDATION_ERROR");
  const okHours = input.kind === "CLOSED"
    ? input.openMinute === null && input.closeMinute === null
    : input.openMinute !== null && input.closeMinute !== null && input.openMinute >= 0 && input.openMinute <= 1439 && input.closeMinute > input.openMinute && input.closeMinute <= input.openMinute + 1440 && input.closeMinute <= 2880;
  if (!okHours) throw new DemoError("VALIDATION_ERROR", { field: "hours" }, "Horario especial inválido");
  if (input.courtId && !indexOf(view).courtsById.get(input.courtId)?.isActive) throw new DemoError("COURT_NOT_FOUND");
  if (view.exceptions.length >= 1000) throw new DemoError("LIMIT_REACHED");
  const id = nextId(ov, "ex");
  const ex = { id, courtId: input.courtId, date: input.date, kind: input.kind, openMinute: input.openMinute, closeMinute: input.closeMinute, reason };
  putEntity(ov, "exceptions", ex);
  void ctx;
  return { id, conflicts: bookingsOutsideSchedule({ ...view, exceptions: [...view.exceptions, ex] }, input.courtId ? [input.courtId] : null, ctx.now) };
}

export function deleteException(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string): void {
  if (!view.exceptions.some((e) => e.id === id)) throw new DemoError("NOT_FOUND");
  removeEntity(ov, "exceptions", id);
}

export type BlockInput = { courtId: string; startsAt: Date; endsAt: Date; reason: string };

export function createBlock(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: BlockInput): DemoBlock {
  const reason = input.reason.trim();
  if (reason.length < 2 || reason.length > 200) throw new DemoError("VALIDATION_ERROR");
  if (!(input.endsAt > input.startsAt)) throw new DemoError("VALIDATION_ERROR");
  if (input.endsAt <= ctx.now) throw new DemoError("SLOT_IN_PAST");
  if (input.endsAt.getTime() - input.startsAt.getTime() > 31 * 86_400_000) throw new DemoError("VALIDATION_ERROR");
  const court = indexOf(view).courtsById.get(input.courtId);
  if (!court || !court.isActive) throw new DemoError("COURT_NOT_FOUND");
  if (findConflict(view, court.id, input.startsAt.getTime(), input.endsAt.getTime(), ctx.now)) throw new DemoError("BLOCK_CONFLICT");
  const block: DemoBlock = { id: nextId(ov, "bl"), courtId: court.id, startsAt: iso(input.startsAt), endsAt: iso(input.endsAt), reason, createdAt: iso(ctx.now) };
  putEntity(ov, "blocks", block);
  return block;
}

export function deleteBlock(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, id: string): void {
  if (!view.blocks.some((b) => b.id === id)) throw new DemoError("NOT_FOUND");
  removeEntity(ov, "blocks", id);
}

export { depositOf };
