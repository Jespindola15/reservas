import { localDateTimeToInstant } from "@/modules/booking/time";
import { financialState, operationalState, OPERATIONAL_LABEL, type PaidTotals } from "@/modules/booking/states";
import {
  availableKinds, buildGeneralMessage, buildMessage, generalKinds, MESSAGE_KINDS, MESSAGE_LABEL, pickSuggested,
  type GeneralData, type MessageData, type MessageKind,
} from "@/modules/messaging/booking-messages";
import { bookingValues, DEFAULT_TEMPLATES, generalValues, renderForKind, validateTemplate, EDITABLE_KINDS, normalizeTemplate, type TemplateIssue } from "@/modules/messaging/templates";
import { nextId, putEntity, removeEntity } from "../store/overlay";
import type { DemoBooking, DemoDataset, DemoMessageEvent, DemoOverlay, DemoTemplate } from "../types";
import { DemoError } from "./errors";
import { paidTotals } from "./finance";
import type { Ctx } from "./mutations";
import { indexOf } from "./view-index";

/**
 * Comunicaciones de la demo. Tres cosas distintas, nunca mezcladas:
 *  1. Mensajes de WhatsApp PREPARADOS por el equipo (`messageEvents`): se generan con las plantillas reales y quedan registrados como
 *     PREPARED o «marcado como enviado a mano» (SIMULADO). La demo NO abre chats, NO envía nada y nunca muestra «entregado» ni «leído».
 *  2. Avisos automáticos SIMULADOS (`messages`): lo que el sistema real habría enviado por email al cambiar el estado de una reserva.
 *  3. Comunicaciones reales: ninguna. No existen en la demostración.
 */

export const SHARE_LINK = "/demo/complejo";
const SPORT: Record<string, string> = { PADEL: "Pádel", FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7" };

export function messageDataFor(view: DemoDataset, b: DemoBooking, now: Date): MessageData {
  const ix = indexOf(view);
  const court = ix.courtsById.get(b.courtId);
  const pays = ix.paymentsByBooking.get(b.id) ?? [];
  const totals: PaidTotals = paidTotals(pays);
  const op = operationalState({ status: b.status, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }, now);
  const fin = financialState(b.priceAmount, totals, b.status);
  const awaiting = op === "PENDING" && (b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED");
  const sortedPays = [...pays].sort((a, c) => (a.paidAt < c.paidAt ? 1 : -1));
  const t = view.tenant;
  return {
    customerName: b.customerName, complexName: t.name, courtName: court?.name ?? "Cancha", sportLabel: court ? SPORT[court.sport] ?? null : null,
    startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), timezone: t.timezone, currency: b.currency, total: b.priceAmount,
    depositRequested: awaiting && b.amountDue ? b.amountDue : null, paid: fin.paid, due: fin.enforceable ? fin.due : null,
    alias: awaiting ? (b.transfer?.alias ?? view.paymentSettings.alias) || null : null,
    address: [t.address, t.city].filter(Boolean).join(", ") || null, privateUrl: `${SHARE_LINK.replace("/complejo", "")}/reserva/${b.code}`,
    operational: op, financial: fin.key, transferReported: b.paymentStatus === "TRANSFER_REPORTED",
    transfer: b.paymentStatus === "AWAITING_TRANSFER" ? "awaiting" : b.paymentStatus === "TRANSFER_REPORTED" ? "reported" : b.paymentStatus === "VERIFIED" ? "verified" : null,
    verifiedTransfer: pays.filter((p) => p.kind === "DEPOSIT" && p.method === "TRANSFER").reduce((a, p) => a + p.amount, 0) || null,
    expiresAt: b.expiresAt ? new Date(b.expiresAt) : null, lastPayment: sortedPays.find((p) => p.kind !== "REFUND")?.amount ?? null, refunds: totals.refunds,
    reason: (b.status === "CANCELLED" || b.status === "REJECTED") && b.cancelReason && b.cancelReason !== "Cancelada por el jugador" ? b.cancelReason : null,
    previous: null, locationUrl: null, publicUrl: SHARE_LINK,
  };
}

export const customTemplates = (view: DemoDataset) => new Map(view.templates.map((t) => [t.kind, t.body]));

export type Composed = { kind: MessageKind; label: string; text: string };
export type BookingComposer = {
  bookingId: string; code: string; customerName: string; phone: string; label: string; suggested: MessageKind; messages: Composed[];
  last: { kind: string; status: string; at: string } | null;
};

/** Mensajes disponibles para una reserva según su estado real (mismas reglas de `prepareBookingMessages`), con plantillas personalizadas si las hay. */
export function prepareBookingMessages(view: DemoDataset, bookingId: string, now: Date, prefer?: string | null): BookingComposer {
  const ix = indexOf(view);
  const b = ix.bookingsById.get(bookingId);
  if (!b) throw new DemoError("BOOKING_NOT_FOUND");
  const data = messageDataFor(view, b, now);
  const kinds = availableKinds(data);
  const custom = customTemplates(view);
  const values = custom.size ? bookingValues(data, now) : null;
  const text = (k: (typeof kinds)[number]) => (custom.has(k) && values ? renderForKind(k, custom.get(k)!, values) : buildMessage(k, data, now));
  const last = lastEvent(view, { bookingId });
  return {
    bookingId: b.id, code: b.code, customerName: b.customerName, phone: b.customerPhone,
    label: `${b.code} · ${ix.courtsById.get(b.courtId)?.name ?? ""} · ${OPERATIONAL_LABEL[data.operational]}`,
    suggested: pickSuggested(kinds, prefer), messages: kinds.map((kind) => ({ kind, label: MESSAGE_LABEL[kind], text: text(kind) })), last,
  };
}

export function generalDataFor(view: DemoDataset, customerName: string): GeneralData {
  const t = view.tenant;
  return { customerName, complexName: t.name, address: [t.address, t.city].filter(Boolean).join(", ") || null, locationUrl: null, publicUrl: SHARE_LINK };
}

export function prepareCustomerMessages(view: DemoDataset, customerId: string) {
  const c = indexOf(view).customersById.get(customerId);
  if (!c) throw new DemoError("CUSTOMER_NOT_FOUND");
  const g = generalDataFor(view, c.name);
  const custom = customTemplates(view);
  const values = generalValues(g);
  const messages: Composed[] = generalKinds(g).map((kind) => ({ kind, label: MESSAGE_LABEL[kind], text: custom.has(kind) ? renderForKind(kind, custom.get(kind)!, values) : buildGeneralMessage(kind, g) }));
  return { customerId: c.id, customerName: c.name, phone: c.phone, messages, last: lastEvent(view, { customerId }) };
}

export function lastEvent(view: DemoDataset, key: { bookingId?: string; customerId?: string }): { kind: string; status: string; at: string } | null {
  let best: DemoMessageEvent | null = null;
  for (const e of view.messageEvents) {
    if (key.bookingId ? e.bookingId !== key.bookingId : e.customerId !== key.customerId) continue;
    if (!best || e.createdAt > best.createdAt || (e.createdAt === best.createdAt && e.id > best.id)) best = e;
  }
  return best ? { kind: best.kind, status: best.status, at: best.createdAt } : null;
}

export function recordMessageEvent(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, input: { bookingId?: string | null; customerId?: string | null; kind: string; status: "PREPARED" | "MARKED_SENT" }): DemoMessageEvent {
  if (!(MESSAGE_KINDS as readonly string[]).includes(input.kind)) throw new DemoError("VALIDATION_ERROR", { field: "kind" });
  const ix = indexOf(view);
  const b = input.bookingId ? ix.bookingsById.get(input.bookingId) : null;
  if (input.bookingId && !b) throw new DemoError("BOOKING_NOT_FOUND");
  const e: DemoMessageEvent = { id: nextId(ov, "me"), bookingId: b?.id ?? null, customerId: b ? b.customerId : input.customerId ?? null, kind: input.kind, status: input.status, createdAt: ctx.now.toISOString() };
  putEntity(ov, "messageEvents", e);
  return e;
}

/* ───────── Historial y cola «Para contactar» ───────── */
export const HISTORY_PAGE_SIZE = 50;
export const QUEUE_TYPES = ["sena", "verificar", "aprobacion", "recordatorio", "saldo", "avisos"] as const;
export type QueueType = (typeof QUEUE_TYPES)[number];
export const QUEUE_LABEL: Record<QueueType, string> = {
  sena: "Esperan la seña", verificar: "Transferencia informada", aprobacion: "Pendientes de aprobación", recordatorio: "Turnos en las próximas 48 h",
  saldo: "Terminados con saldo", avisos: "Cancelados, rechazados o vencidos (turnos futuros)",
};
const QUEUE_PREFER: Record<QueueType, MessageKind | undefined> = { sena: "sena-recordatorio", verificar: "recibida", aprobacion: "recibida", recordatorio: "recordatorio", saldo: "saldo", avisos: undefined };
export const QUEUE_PREVIEW = 10;
export const QUEUE_PAGE_SIZE = 40;
export const EVENT_STATUS_DEMO_LABEL = { PREPARED: "Preparado (copiado)", MARKED_SENT: "Marcado como enviado (simulado)" } as const;

type Range = { desde?: string; hasta?: string };
const bounds = (f: Range, tz: string) => {
  const from = f.desde ? localDateTimeToInstant(f.desde, "00:00", tz)?.getTime() ?? null : null;
  const toDay = f.hasta ? localDateTimeToInstant(f.hasta, "00:00", tz)?.getTime() ?? null : null;
  return { from, to: toDay === null ? null : toDay + 86_400_000 };
};

export function listMessageEvents(view: DemoDataset, f: Range & { cancha?: string; tipo?: string; estado?: string; page?: number }) {
  const { from, to } = bounds(f, view.tenant.timezone);
  const ix = indexOf(view);
  const all = view.messageEvents.filter((e) => {
    const t = Date.parse(e.createdAt);
    if (from !== null && t < from) return false;
    if (to !== null && t >= to) return false;
    if (f.tipo && e.kind !== f.tipo) return false;
    if (f.estado && e.status !== f.estado) return false;
    if (f.cancha && (!e.bookingId || ix.bookingsById.get(e.bookingId)?.courtId !== f.cancha)) return false;
    return true;
  }).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
  const page = Math.max(1, f.page ?? 1);
  return {
    total: all.length, page,
    rows: all.slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE).map((e) => ({
      ...e, booking: e.bookingId ? ix.bookingsById.get(e.bookingId) ?? null : null, customer: e.customerId ? ix.customersById.get(e.customerId) ?? null : null,
    })),
  };
}

export function listContactQueue(view: DemoDataset, f: Range & { cancha?: string; tipo?: string; page?: number }, now: Date) {
  const tz = view.tenant.timezone, nowMs = now.getTime();
  const { from, to } = bounds(f, tz);
  const ix = indexOf(view);
  const inRange = (s: number, min?: number, max?: number) => {
    const lo = Math.max(from ?? -Infinity, min ?? -Infinity), hi = Math.min(to ?? Infinity, max ?? Infinity);
    return s >= lo && s < hi;
  };
  const want = (t: QueueType) => !f.tipo || f.tipo === t;
  const take = f.tipo ? QUEUE_PAGE_SIZE : QUEUE_PREVIEW;
  const skip = f.tipo ? (Math.max(1, f.page ?? 1) - 1) * QUEUE_PAGE_SIZE : 0;
  const bookings = view.bookings.filter((b) => !f.cancha || b.courtId === f.cancha);
  const exp = (b: DemoBooking) => (b.expiresAt ? Date.parse(b.expiresAt) : Infinity);
  const by: Record<QueueType, { b: DemoBooking; due?: number }[]> = {
    sena: bookings.filter((b) => b.status === "PENDING" && b.paymentStatus === "AWAITING_TRANSFER" && exp(b) > nowMs && inRange(Date.parse(b.startsAt), nowMs)).sort((a, c) => exp(a) - exp(c)).map((b) => ({ b })),
    verificar: bookings.filter((b) => b.status === "PENDING" && b.paymentStatus === "TRANSFER_REPORTED" && inRange(Date.parse(b.startsAt), nowMs)).map((b) => ({ b })),
    aprobacion: bookings.filter((b) => b.status === "PENDING" && b.paymentStatus !== "AWAITING_TRANSFER" && b.paymentStatus !== "TRANSFER_REPORTED" && exp(b) > nowMs && inRange(Date.parse(b.startsAt), nowMs)).map((b) => ({ b })),
    recordatorio: bookings.filter((b) => b.status === "CONFIRMED" && inRange(Date.parse(b.startsAt), nowMs, nowMs + 48 * 3_600_000)).map((b) => ({ b })),
    avisos: bookings.filter((b) => (b.status === "CANCELLED" || b.status === "REJECTED" || b.status === "EXPIRED") && inRange(Date.parse(b.startsAt), nowMs)).map((b) => ({ b })),
    saldo: [],
  };
  for (const t of ["verificar", "aprobacion", "recordatorio", "avisos"] as const) by[t].sort((a, c) => (a.b.startsAt < c.b.startsAt ? -1 : a.b.startsAt > c.b.startsAt ? 1 : a.b.id < c.b.id ? -1 : 1));
  for (const b of [...bookings].sort((a, c) => (a.startsAt < c.startsAt ? 1 : -1))) {
    if ((b.status !== "CONFIRMED" && b.status !== "COMPLETED") || b.priceAmount === null || Date.parse(b.endsAt) > nowMs) continue;
    const due = b.priceAmount - paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    const s = Date.parse(b.startsAt);
    if (due > 0 && s >= (from ?? nowMs - 30 * 86_400_000) && s < (to ?? nowMs)) by.saldo.push({ b, due });
  }
  return QUEUE_TYPES.filter(want).map((t) => ({
    type: t, label: QUEUE_LABEL[t], total: by[t].length, page: f.tipo ? Math.max(1, f.page ?? 1) : 1,
    rows: by[t].slice(skip, skip + take).map(({ b, due }) => ({ id: b.id, code: b.code, customerName: b.customerName, startsAt: b.startsAt, court: ix.courtsById.get(b.courtId)?.name ?? "", due, prefer: QUEUE_PREFER[t], last: lastEvent(view, { bookingId: b.id }) })),
  }));
}

/* ───────── Plantillas editables ───────── */
export const TEMPLATE_KINDS = EDITABLE_KINDS;
export function saveTemplate(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, kind: string, rawBody: string): { issues: TemplateIssue[]; template: DemoTemplate | null } {
  if (!(EDITABLE_KINDS as string[]).includes(kind)) throw new DemoError("VALIDATION_ERROR", { field: "kind" });
  const body = normalizeTemplate(rawBody);
  const issues = validateTemplate(kind as MessageKind, body);
  if (issues.length) return { issues, template: null };
  void view;
  const t: DemoTemplate = { id: kind, kind, body, updatedAt: ctx.now.toISOString() };
  putEntity(ov, "templates", t);
  return { issues: [], template: t };
}
export function resetTemplate(ov: DemoOverlay, view: DemoDataset, kind: string): void {
  if (!(EDITABLE_KINDS as string[]).includes(kind)) throw new DemoError("VALIDATION_ERROR", { field: "kind" });
  if (view.templates.some((t) => t.id === kind) || ov.templates[kind]) removeEntity(ov, "templates", kind);
}
export { DEFAULT_TEMPLATES, MESSAGE_KINDS, MESSAGE_LABEL };
