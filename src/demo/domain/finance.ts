import { financialState, operationalState, type Financial, type OperationalKey, type PaidTotals, NO_PAYMENTS } from "@/modules/booking/states";
import type { DemoBooking, DemoDataset, DemoPayment } from "../types";

/** Totales de pagos de UNA reserva. Misma definición que `paidTotalsByBooking` (SQL) de producción. */
export function paidTotals(payments: readonly Pick<DemoPayment, "kind" | "amount">[]): PaidTotals {
  let deposits = 0, pay = 0, refunds = 0;
  for (const p of payments) {
    if (p.kind === "DEPOSIT") deposits += p.amount;
    else if (p.kind === "PAYMENT") pay += p.amount;
    else refunds += p.amount;
  }
  return { deposits, payments: pay, refunds, net: deposits + pay - refunds };
}

export function paymentsByBooking(ds: Pick<DemoDataset, "payments">): Map<string, DemoPayment[]> {
  const m = new Map<string, DemoPayment[]>();
  for (const p of ds.payments) { const a = m.get(p.bookingId); if (a) a.push(p); else m.set(p.bookingId, [p]); }
  return m;
}

export function bookingFinancial(b: Pick<DemoBooking, "priceAmount" | "status">, payments: readonly DemoPayment[] | undefined): Financial {
  return financialState(b.priceAmount, payments && payments.length ? paidTotals(payments) : NO_PAYMENTS, b.status);
}

export function bookingOperational(b: DemoBooking, now: Date): OperationalKey {
  return operationalState({ status: b.status, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }, now);
}

/** Estados que ocupan el turno (los demás lo liberan). Igual que el motor real. */
export const OCCUPYING_STATUSES = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] as const;
