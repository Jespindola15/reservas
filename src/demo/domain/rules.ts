import { resolvePrice, type PriceRule } from "@/modules/booking/pricing";
import type { DemoCourt, DemoPaymentSettings } from "../types";

/** Importe de la seña/pago anticipado. Idéntico a `amountDueFor` de producción (src/modules/payments/transfers.ts). */
export function amountDueFor(price: number | null, depositType: string, depositValue: number): number | null {
  if (depositType === "NONE") return 0;
  if (depositType === "FIXED") return price === null ? depositValue : Math.min(depositValue, price);
  if (price === null) return null;
  if (depositType === "FULL") return price;
  return Math.round((price * Math.min(100, Math.max(1, depositValue))) / 100);
}

export const depositOf = (s: Pick<DemoPaymentSettings, "depositType" | "depositValue">, price: number | null) => amountDueFor(price, s.depositType, s.depositValue);

/** Precio de un turno con las reglas de la cancha (gana la más específica: ver `resolvePrice`). */
export function priceFor(court: Pick<DemoCourt, "priceRules" | "basePrice">, slot: { operatingDate: string; weekday: number; localMinute: number }, durationMinutes: number): number | null {
  return resolvePrice(court.priceRules as PriceRule[], { durationMinutes, weekday: slot.weekday, localMinute: slot.localMinute, operatingDate: slot.operatingDate, basePrice: court.basePrice });
}

/** Estados que ocupan el turno y los que admiten cambios (igual que el motor real). */
export const ACTIVE_STATUSES = ["PENDING", "CONFIRMED"] as const;
export const CLOSED_STATUSES = ["CANCELLED", "REJECTED", "EXPIRED", "COMPLETED", "NO_SHOW"] as const;
export const TRANSITIONS: Record<string, readonly string[]> = {
  PENDING: ["CONFIRMED", "REJECTED", "CANCELLED", "EXPIRED"],
  CONFIRMED: ["CANCELLED", "COMPLETED", "NO_SHOW"],
  CANCELLED: [], REJECTED: [], COMPLETED: [], NO_SHOW: [], EXPIRED: [],
};
export const SERIES_MAX_WEEKS = 26;
