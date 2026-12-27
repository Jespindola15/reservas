import { nextId, putEntity } from "../store/overlay";
import type { DemoDataset, DemoIncident, DemoIncidentKind, DemoIncidentResolution, DemoOverlay } from "../types";
import { INCIDENT_RESOLUTIONS } from "../types";
import { DemoError } from "./errors";
import type { Ctx } from "./mutations";
import { indexOf } from "./view-index";

export const INCIDENT_LABEL: Record<DemoIncidentKind, string> = {
  LATE_TRANSFER: "Transferencia fuera de plazo",
  UNDERPAID: "Pago menor al esperado",
  OVERPAID: "Pago mayor al esperado (devolver diferencia)",
  DUPLICATE_REFERENCE: "N.º de operación repetido",
  PAID_BUT_EXPIRED: "Pago recibido de una reserva vencida",
  PAID_BUT_REJECTED: "Pago recibido de una reserva rechazada",
  REFUND: "Devolución",
  OTHER: "Otra",
};
export const RESOLUTION_LABEL: Record<DemoIncidentResolution, string> = {
  REFUNDED_EXTERNALLY: "Devuelto por el complejo (fuera de TURNUP)",
  RESCHEDULED: "Reprogramada",
  NO_PAYMENT_RECEIVED: "No se recibió ningún pago",
  OTHER: "Otra resolución",
};

const iso = (d: Date) => d.toISOString();
const clean = (s: string | null | undefined) => (s ?? "").trim();

/** Abre una incidencia. Si ya hay una ABIERTA del mismo tipo para la reserva, no duplica (igual que producción). */
export function openIncident(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, kind: DemoIncidentKind, amount: number | null, notes: string | null): DemoIncident {
  const existing = [...view.incidents, ...Object.values(ov.incidents).filter((x): x is DemoIncident => !!x)].find((i) => i.bookingId === bookingId && i.kind === kind && i.status === "OPEN");
  if (existing) return existing;
  const inc: DemoIncident = { id: nextId(ov, "inc"), bookingId, kind, status: "OPEN", amount, notes: clean(notes).slice(0, 500) || null, resolution: null, createdAt: iso(ctx.now), resolvedAt: null };
  putEntity(ov, "incidents", inc);
  return inc;
}

/** Alta manual desde el formulario "Incidencia" del detalle de la transferencia. */
export function createIncidentManual(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, bookingId: string, input: { kind: DemoIncidentKind; amount?: number | null; notes?: string | null }): DemoIncident {
  if (!indexOf(view).bookingsById.has(bookingId)) throw new DemoError("BOOKING_NOT_FOUND");
  if (input.amount !== undefined && input.amount !== null && (!Number.isInteger(input.amount) || input.amount < 0)) throw new DemoError("VALIDATION_ERROR", { field: "amount" });
  return openIncident(ov, view, ctx, bookingId, input.kind, input.amount ?? null, input.notes ?? null);
}

export function resolveIncident(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string, resolution: DemoIncidentResolution, notes?: string | null): DemoIncident {
  const cur = view.incidents.find((i) => i.id === id);
  if (!cur) throw new DemoError("NOT_FOUND");
  if (cur.status !== "OPEN") throw new DemoError("ALREADY_PROCESSED");
  if (!INCIDENT_RESOLUTIONS.includes(resolution)) throw new DemoError("VALIDATION_ERROR", { field: "resolution" });
  const extra = clean(notes).slice(0, 500);
  const next: DemoIncident = { ...cur, status: "RESOLVED", resolution, resolvedAt: iso(ctx.now), notes: extra ? [cur.notes, extra].filter(Boolean).join(" · ") : cur.notes };
  putEntity(ov, "incidents", next);
  return next;
}

export const openIncidentsOf = (view: DemoDataset, bookingId: string) => view.incidents.filter((i) => i.bookingId === bookingId && i.status === "OPEN");
