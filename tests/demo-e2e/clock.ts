import type { Page } from "@playwright/test";

/**
 * Reloj de las pruebas E2E de la demo.
 *
 * La demo calcula «hoy» en el navegador con la zona horaria de la demo (America/Argentina/Buenos_Aires, ver playwright.demo.config.ts).
 * Las pruebas deben calcular sus fechas con la MISMA zona (no en UTC: pasadas las 21:00 de Argentina el día UTC ya es el siguiente)
 * y, para poder verificarlas en cualquier día y hora, el instante «ahora» puede fijarse con DEMO_E2E_NOW (ISO 8601 con offset),
 * por ejemplo `DEMO_E2E_NOW=2026-12-14T22:30:00-03:00`. Sin la variable se usa el reloj real.
 */
export const TZ = "America/Argentina/Buenos_Aires";

const fixed = process.env.DEMO_E2E_NOW ? new Date(process.env.DEMO_E2E_NOW) : null;
if (fixed && Number.isNaN(fixed.getTime())) throw new Error(`DEMO_E2E_NOW inválida: ${process.env.DEMO_E2E_NOW}`);

/** Instante «ahora» de las pruebas (en ms). */
export const nowMs = () => (fixed ? fixed.getTime() : Date.now());

const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** Fecha (YYYY-MM-DD) del día argentino que está `n` días después de hoy. Los días se suman sobre el calendario local (no 24 h). */
export function inDays(n: number): string {
  const [y, m, d] = ymd.format(new Date(nowMs())).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}

/** Día de la semana (0 = domingo … 6 = sábado) de una fecha YYYY-MM-DD. */
export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Próximo domingo (estrictamente posterior a hoy) en la zona de la demo. */
export function nextSunday(): string {
  const dow = weekday(inDays(0));
  return inDays(dow === 0 ? 7 : 7 - dow);
}

const installed = new WeakSet<object>();
/** Fija el reloj del navegador cuando DEMO_E2E_NOW está definida (idempotente por contexto). */
export async function installClock(page: Page) {
  if (!fixed) return;
  const ctx = page.context();
  if (installed.has(ctx)) return;
  installed.add(ctx);
  await ctx.clock.install({ time: fixed });
}
