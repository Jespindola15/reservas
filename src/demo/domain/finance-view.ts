export { bookingFinancial, bookingOperational, paidTotals } from "./finance";
import type { DemoBooking, DemoPayment } from "../types";
import { paidTotals } from "./finance";

/** Saldo de una reserva (centavos): precio − neto cobrado, nunca negativo. `null` si no tiene precio. */
export function balanceFor(b: Pick<DemoBooking, "priceAmount">, payments: readonly DemoPayment[] | undefined): number | null {
  return b.priceAmount === null ? null : Math.max(0, b.priceAmount - paidTotals(payments ?? []).net);
}
