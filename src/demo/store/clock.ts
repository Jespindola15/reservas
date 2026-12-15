import { todayIn } from "@/modules/booking/time";
import { DEMO_TIMEZONE } from "../constants";

/** Reloj inyectable: la demo siempre razona en hora de Argentina; los tests lo reemplazan. */
export type DemoClock = { now(): Date; today(): string };

export const systemClock: DemoClock = {
  now: () => new Date(),
  today: () => todayIn(DEMO_TIMEZONE),
};

export function fixedClock(isoInstant: string): DemoClock & { set(iso: string): void } {
  let current = new Date(isoInstant);
  return { now: () => current, today: () => todayIn(DEMO_TIMEZONE, current), set: (v) => { current = new Date(v); } };
}
