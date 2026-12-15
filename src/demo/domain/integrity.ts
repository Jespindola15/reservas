import type { DemoDataset } from "../types";
import { OCCUPYING_STATUSES, paidTotals } from "./finance";

const isCents = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

/** Verifica invariantes del dataset. Devuelve la lista de problemas (vacía = íntegro). */
export function checkIntegrity(ds: DemoDataset, opts: { max?: number } = {}): string[] {
  const max = opts.max ?? 50;
  const errs: string[] = [];
  const add = (m: string) => { if (errs.length < max) errs.push(m); };

  const unique = (name: string, ids: string[]) => { if (new Set(ids).size !== ids.length) add(`ids duplicados en ${name}`); };
  unique("courts", ds.courts.map((c) => c.id)); unique("customers", ds.customers.map((c) => c.id));
  unique("bookings", ds.bookings.map((c) => c.id)); unique("payments", ds.payments.map((c) => c.id));
  unique("series", ds.series.map((c) => c.id)); unique("reviews", ds.reviews.map((c) => c.id));
  unique("codes", ds.bookings.map((b) => b.code));
  unique("contactKeys", ds.customers.map((c) => c.contactKey));

  const courts = new Map(ds.courts.map((c) => [c.id, c]));
  const customers = new Set(ds.customers.map((c) => c.id));
  const bookings = new Map(ds.bookings.map((b) => [b.id, b]));
  const series = new Set(ds.series.map((s) => s.id));

  const byCourt = new Map<string, { s: number; e: number; id: string }[]>();
  for (const b of ds.bookings) {
    if (!courts.has(b.courtId)) add(`${b.id}: cancha inexistente ${b.courtId}`);
    if (!customers.has(b.customerId)) add(`${b.id}: cliente inexistente ${b.customerId}`);
    if (b.seriesId && !series.has(b.seriesId)) add(`${b.id}: serie inexistente`);
    const s = Date.parse(b.startsAt), e = Date.parse(b.endsAt);
    if (!(s < e)) add(`${b.id}: fin anterior al inicio`);
    else if ((e - s) / 60_000 !== b.durationMinutes) add(`${b.id}: duración inconsistente`);
    if (b.priceAmount !== null && (!isCents(b.priceAmount) || b.priceAmount < 0)) add(`${b.id}: precio inválido`);
    if (b.amountDue !== null && !isCents(b.amountDue)) add(`${b.id}: importe a transferir inválido`);
    if (b.status === "CANCELLED" && !b.cancelledAt) add(`${b.id}: cancelada sin fecha de cancelación`);
    if (b.status === "PENDING" && !b.expiresAt) add(`${b.id}: pendiente sin vencimiento`);
    if (b.status === "CONFIRMED" && b.paymentStatus === "AWAITING_TRANSFER") add(`${b.id}: confirmada con transferencia sin informar`);
    if ((OCCUPYING_STATUSES as readonly string[]).includes(b.status)) {
      const a = byCourt.get(b.courtId) ?? []; a.push({ s, e, id: b.id }); byCourt.set(b.courtId, a);
    }
  }
  for (const [courtId, list] of byCourt) {
    list.sort((x, y) => x.s - y.s);
    for (let i = 1; i < list.length; i++) if (list[i]!.s < list[i - 1]!.e) add(`${courtId}: superposición entre ${list[i - 1]!.id} y ${list[i]!.id}`);
  }

  for (const bl of ds.blocks) {
    if (!courts.has(bl.courtId)) add(`${bl.id}: cancha inexistente`);
    const bs = Date.parse(bl.startsAt), be = Date.parse(bl.endsAt);
    if (!(bs < be)) add(`${bl.id}: bloqueo con fin anterior al inicio`);
    for (const x of byCourt.get(bl.courtId) ?? []) if (x.s < be && x.e > bs) add(`${bl.id}: bloqueo superpuesto con la reserva ${x.id}`);
  }
  unique("exceptions", ds.exceptions.map((x) => x.id)); unique("blocks", ds.blocks.map((x) => x.id));

  const perBooking = new Map<string, typeof ds.payments>();
  for (const p of ds.payments) {
    if (!bookings.has(p.bookingId)) add(`${p.id}: reserva inexistente`);
    if (!isCents(p.amount) || p.amount <= 0) add(`${p.id}: monto inválido`);
    const a = perBooking.get(p.bookingId); if (a) a.push(p); else perBooking.set(p.bookingId, [p]);
  }
  for (const [bid, list] of perBooking) {
    const t = paidTotals(list);
    if (t.refunds > t.deposits + t.payments) add(`${bid}: devoluciones mayores a lo cobrado`);
    const b = bookings.get(bid);
    if (b && b.priceAmount !== null && t.net > b.priceAmount) add(`${bid}: cobrado por encima del precio`);
  }
  for (const r of ds.reviews) { if (!bookings.has(r.bookingId)) add(`${r.id}: reserva inexistente`); if (r.rating < 1 || r.rating > 5) add(`${r.id}: puntaje inválido`); }
  for (const s of ds.series) { if (!courts.has(s.courtId) || !customers.has(s.customerId)) add(`${s.id}: referencias inválidas`); }
  return errs;
}
