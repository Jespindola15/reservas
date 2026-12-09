import type { DemoBlock, DemoBooking, DemoCourt, DemoCustomer, DemoDataset, DemoPayment } from "../types";
import { OCCUPYING_STATUSES } from "./finance";

export type ViewIndex = {
  courtsById: Map<string, DemoCourt>;
  customersById: Map<string, DemoCustomer>;
  bookingsById: Map<string, DemoBooking>;
  paymentsByBooking: Map<string, DemoPayment[]>;
  /** Reservas por día operativo (todas), ordenadas por inicio. */
  bookingsByDate: Map<string, DemoBooking[]>;
  /** Reservas que ocupan turno, por cancha, ordenadas por inicio. */
  occupyingByCourt: Map<string, DemoBooking[]>;
  bookingsByCustomer: Map<string, DemoBooking[]>;
  /** Todas las reservas ordenadas por inicio. */
  sorted: DemoBooking[];
  /** Bloqueos por cancha, ordenados por inicio. */
  blocksByCourt: Map<string, DemoBlock[]>;
};

const cache = new WeakMap<DemoDataset, ViewIndex>();
const occupying = new Set<string>(OCCUPYING_STATUSES);

/** Índices del dataset efectivo. Se calcula una vez por versión del estado (memoizado por identidad). */
export function indexOf(view: DemoDataset): ViewIndex {
  const hit = cache.get(view);
  if (hit) return hit;
  const sorted = [...view.bookings].sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : a.id < b.id ? -1 : 1));
  const push = <K>(m: Map<K, DemoBooking[]>, k: K, b: DemoBooking) => { const a = m.get(k); if (a) a.push(b); else m.set(k, [b]); };
  const bookingsByDate = new Map<string, DemoBooking[]>();
  const occupyingByCourt = new Map<string, DemoBooking[]>();
  const bookingsByCustomer = new Map<string, DemoBooking[]>();
  for (const b of sorted) {
    push(bookingsByDate, b.operatingDate, b);
    push(bookingsByCustomer, b.customerId, b);
    if (occupying.has(b.status)) push(occupyingByCourt, b.courtId, b);
  }
  const paymentsByBooking = new Map<string, DemoPayment[]>();
  for (const p of view.payments) { const a = paymentsByBooking.get(p.bookingId); if (a) a.push(p); else paymentsByBooking.set(p.bookingId, [p]); }
  const blocksByCourt = new Map<string, DemoBlock[]>();
  for (const bl of [...view.blocks].sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1))) { const a = blocksByCourt.get(bl.courtId); if (a) a.push(bl); else blocksByCourt.set(bl.courtId, [bl]); }
  const idx: ViewIndex = {
    courtsById: new Map(view.courts.map((c) => [c.id, c])),
    customersById: new Map(view.customers.map((c) => [c.id, c])),
    bookingsById: new Map(view.bookings.map((b) => [b.id, b])),
    paymentsByBooking, bookingsByDate, occupyingByCourt, bookingsByCustomer, sorted, blocksByCourt,
  };
  cache.set(view, idx);
  return idx;
}
