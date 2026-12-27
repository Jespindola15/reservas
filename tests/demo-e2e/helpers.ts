import { expect, type Page } from "@playwright/test";
import { installClock } from "./clock";

export const KEY = "turnup-demo:v1";
export const P = "/demo/panel";

/** Registra TODA petición del navegador: sirve para demostrar que la demo no hace red real. */
export function track(page: Page) {
  const reqs: string[] = [];
  page.on("request", (r) => reqs.push(`${r.method()} ${new URL(r.url()).pathname}`));
  return reqs;
}
/** Peticiones que NO son navegación/estáticos de Next ni recursos propios de /demo. */
export const foreign = (reqs: string[]) =>
  reqs.filter((r) => !/\/_next\//.test(r) && !/\/demo(\/|$|\?)/.test(r) && !/\.(svg|png|ico|webmanifest|webp|woff2?|css|js)$/.test(r));
export const apiCalls = (reqs: string[]) => reqs.filter((r) => /\/api\//.test(r));

export async function fresh(page: Page) {
  await installClock(page);
  await page.goto("/demo");
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("turnup-demo:")).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
}

export type Booked = { code: string; url: string };

/** Reserva online completa como jugador: día `dayIndex` de la tira, primer horario libre (o el n-ésimo), cancha opcional. */
export async function bookOnline(page: Page, o: { dayIndex?: number; court?: string; nth?: number; name?: string; email?: string } = {}): Promise<Booked> {
  await page.goto("/demo/complejo");
  const flow = page.getByTestId("booking-flow");
  await expect(flow).toBeVisible();
  await flow.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(o.dayIndex ?? 2).click();
  if (o.court) await flow.getByRole("radiogroup", { name: "Cancha" }).getByRole("radio", { name: new RegExp(o.court) }).click();
  const slots = flow.locator("button[aria-pressed]:not([disabled])").filter({ hasText: /\d{2}:\d{2}/ });
  await expect(slots.first()).toBeVisible();
  await slots.nth(o.nth ?? 0).click();
  await expect(page.getByRole("heading", { name: /Resumen y confirmación/ })).toBeVisible();
  await page.getByRole("button", { name: "Completar con datos ficticios" }).click();
  if (o.name) await page.locator("#name").fill(o.name);
  if (o.email) await page.locator("#email").fill(o.email);
  await page.getByRole("button", { name: /Reservar y ver datos para transferir|Confirmar reserva|Solicitar reserva/ }).click();
  await page.waitForURL(/\/demo\/reserva\/[A-Z0-9]+/);
  const url = page.url();
  return { code: url.split("/").pop()!.split("?")[0]!, url };
}

export async function reportTransfer(page: Page, reference = "OP-12345") {
  await page.getByLabel(/Número de operación/).fill(reference);
  await page.getByRole("button", { name: "Ya realicé la transferencia" }).click();
  await page.getByRole("button", { name: "Sí, ya transferí" }).click();
  await expect(page.getByRole("heading", { name: /esperando que el complejo verifique/ })).toBeVisible();
}

/**
 * "Marcar como totalmente pagado" → "Registrar $…". Si el clic cae antes de que la página termine de
 * hidratar, no abre la confirmación: se reintenta el clic hasta que aparece (sin debilitar ninguna aserción posterior).
 */
export async function settleBalance(page: Page) {
  const registrar = page.getByRole("button", { name: /^Registrar \$/ });
  await expect(async () => {
    if (!(await registrar.isVisible())) await page.getByRole("button", { name: /Marcar como totalmente pagado/ }).first().click({ timeout: 3000 });
    await expect(registrar).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  await registrar.click();
  // El diálogo de confirmación dice «queda totalmente pagada»: sin esperar a que se cierre (= operación guardada),
  // un texto de la propia ventana cumplía la espera y la prueba recargaba antes de guardarse (causa del intermitente).
  await expect(registrar).toBeHidden({ timeout: 10_000 });
}
