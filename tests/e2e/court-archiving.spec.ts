import { expect, test } from "@playwright/test";
import { E2E_ENV } from "../../playwright.config";
import { resetRateLimits } from "./reset-limits";

const OWNER_PW = E2E_ENV.SEED_OWNER_PASSWORD;
const SLUG = "complejo-deportivo-sur";

test.beforeEach(async ({ context }, info) => {
  await resetRateLimits();
  let h = 0;
  for (const ch of `${info.project.name}:arch:${info.title}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  await context.setExtraHTTPHeaders({ "x-real-ip": `10.${(h >> 16) & 255}.${(h >> 8) & 255}.${(h & 253) + 1}` });
});

// Una cancha archivada desaparece de la página pública sin redeploy, el backend rechaza reservas por la API
// (aun con una página abierta antes del archivado) y al restaurarla vuelve a aparecer. @mobile
test("archivado de cancha: oculta en lo público, bloquea reservas por API y se restaura @mobile", async ({ page, request }, info) => {
  const name = `Cancha Archivable ${info.project.name}`;
  await page.goto("/login");
  await page.getByLabel("Email").fill("duenio@deportivo-sur.example.com");
  await page.getByLabel("Contraseña").fill(OWNER_PW);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await page.waitForURL(`**/panel/${SLUG}`);

  // 1) Crear cancha activa con horario → aparece en la página pública
  await page.goto(`/panel/${SLUG}/canchas`);
  await page.getByLabel("Nombre").fill(name);
  await page.getByLabel("Deporte").selectOption("FOOTBALL_11");
  await page.getByLabel("Capacidad (jugadores)").fill("4");
  await page.getByLabel("Precio base por hora ($)").fill("20000");
  await page.getByRole("button", { name: "Crear cancha" }).click();
  await page.waitForURL(/\/canchas\/[0-9a-f-]{36}\?nueva=1/);
  const courtId = /canchas\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  for (let d = 1; d <= 7; d++) await page.locator(`input[name="open_${d}"]`).check();
  await page.getByRole("button", { name: "Guardar horario" }).click();
  await expect(page.getByText("Horario guardado.")).toBeVisible();

  // Explorar (catálogo y disponibilidad cacheados en el build de producción) refleja la cancha nueva al instante.
  const explorer = await page.context().browser()!.newContext({ ...info.project.use, extraHTTPHeaders: { "x-real-ip": "10.77.2.2" } });
  const ex = await explorer.newPage();
  const tom = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(Date.now() + 86_400_000));
  const card = (p: typeof ex) => p.getByRole("listitem").filter({ hasText: "Complejo Deportivo Sur" });
  const freeSlots = async () => {
    await ex.goto(`/explorar?fecha=${tom}`);
    const txt = await card(ex).first().innerText();
    return Number(/(\d+) turnos libres/.exec(txt)?.[1] ?? 0);
  };
  await ex.goto("/explorar");
  await expect(card(ex).first()).toContainText("Fútbol 11");
  const slotsActive = await freeSlots();
  expect(slotsActive).toBeGreaterThan(0);

  // Una persona abre la página pública ANTES de archivar (queda con la cancha elegible)
  const player = await page.context().browser()!.newContext({ ...info.project.use, extraHTTPHeaders: { "x-real-ip": "10.77.1.1" } });
  const stale = await player.newPage();
  await stale.goto(`/${SLUG}`);
  await expect(stale.getByRole("radio", { name: new RegExp(`^${name}`) })).toBeVisible();

  // 2) Archivar desde el panel
  await page.goto(`/panel/${SLUG}/canchas/${courtId}`);
  await page.getByRole("button", { name: "Desactivar", exact: true }).click();
  await page.getByRole("button", { name: /^Desactivar$/ }).last().click();
  await expect(page.getByText(/Cancha desactivada/)).toBeVisible();

  // 2b) Explorar: sin la cancha en el indicador de deportes, sin sus turnos y sin tocar a otros complejos
  await ex.goto("/explorar");
  await expect(card(ex).first()).not.toContainText("Fútbol 11");
  await expect(ex.getByRole("listitem").filter({ hasText: "Pádel Centro" }).first()).toBeVisible();
  await expect(ex.getByRole("listitem").filter({ hasText: "Fútbol Norte" }).first()).toBeVisible();
  const slotsArchived = await freeSlots();
  expect(slotsArchived).toBeLessThan(slotsActive);

  // 3) Ya no está en la página pública (sin redeploy) ni en la disponibilidad
  const fresh = await player.newPage();
  await fresh.goto(`/${SLUG}`);
  await expect(fresh.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(fresh.getByText(name)).toHaveCount(0);
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(Date.now() + 86_400_000));
  const av = await (await request.get(`/api/public/${SLUG}/availability?date=${tomorrow}&duration=60`)).json();
  expect(JSON.stringify(av)).not.toContain(courtId);

  // 4) La API rechaza una reserva directa sobre la cancha archivada (página vieja o URL armada a mano)
  const res = await request.post(`/api/public/${SLUG}/bookings`, {
    data: {
      courtId,
      startsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      durationMinutes: 60,
      customer: { name: "Pagina Vieja", phone: "11 5555-7777", email: "vieja@example.com" },
      idempotencyKey: `arch-${Date.now()}`,
    },
  });
  expect(res.ok()).toBe(false);
  expect((await res.json()).error.code).toBe("COURT_NOT_FOUND");

  // 5) Restaurar: vuelve a aparecer
  await page.goto(`/panel/${SLUG}/canchas/${courtId}`);
  await page.getByRole("button", { name: "Activar", exact: true }).click();
  await expect(page.getByText("Cancha activada.")).toBeVisible();
  await fresh.reload();
  await expect(fresh.getByRole("radio", { name: new RegExp(`^${name}`) })).toBeVisible();
  await ex.goto("/explorar");
  await expect(card(ex).first()).toContainText("Fútbol 11");
  expect(await freeSlots()).toBe(slotsActive);
  await player.close();
  await explorer.close();

  // Limpieza: la cancha de prueba no tiene reservas, así que se puede eliminar (no afecta el cupo del plan).
  await page.getByRole("button", { name: "Eliminar", exact: true }).click();
  await page.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await page.waitForURL(`**/panel/${SLUG}/canchas`);
});
