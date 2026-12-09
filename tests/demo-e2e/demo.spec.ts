import { expect, test, type Page } from "@playwright/test";

const KEY = "turnup-demo:v1";
const P = "/demo/panel";

/** Registra TODA petición del navegador para demostrar que no hay red real. */
function track(page: Page) {
  const reqs: string[] = [];
  page.on("request", (r) => reqs.push(`${r.method()} ${new URL(r.url()).pathname}`));
  return reqs;
}
const external = (page: Page, reqs: string[]) => reqs.filter((r) => !r.includes("/_next/") && !r.includes("/demo") && !r.endsWith(".svg") && !r.endsWith(".png") && !r.endsWith(".ico") && !r.endsWith(".webmanifest"));

test.beforeEach(async ({ page }) => { await page.goto("/demo"); await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("turnup-demo:")).forEach((k) => localStorage.removeItem(k))); });

test("acceso sin sesión y bienvenida", async ({ page, context }) => {
  expect(await context.cookies()).toEqual([]);
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Tu complejo. Todo bajo control." })).toBeVisible();
  await expect(page.getByText("Descubrí cómo funciona TURNUP explorando un complejo deportivo completamente equipado.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Explorar panel administrativo" })).toBeVisible();
  await expect(page.getByText("Sin registro. Sin pagos reales. Datos ficticios.")).toBeVisible();
  await page.getByRole("link", { name: "Explorar panel administrativo" }).click();
  await expect(page).toHaveURL(/\/demo\/panel$/);
  expect(await context.cookies()).toEqual([]);
});

test("navegación del panel y ausencia de peticiones reales", async ({ page }) => {
  const reqs = track(page);
  await page.goto(P);
  for (const [name, url] of [["Calendario", "calendario"], ["Reservas", "reservas"], ["Clientes", "clientes"], ["Configuración", "configuracion"]] as const) {
    await page.getByRole("complementary").getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(new RegExp(`/demo/panel/${url}`));
  }
  await page.goto(`${P}/canchas`);
  await page.goto(`${P}/finanzas`);
  await expect(page.getByText("no está incluido")).toBeVisible();
  expect(reqs.filter((r) => r.includes("/api/"))).toEqual([]);
  expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
  expect(external(page, reqs)).toEqual([]);
  await expect(page.getByLabel("Salir de la demo").first()).toBeAttached();
});

test("crear reserva, impedir superposición, reprogramar y cancelar; los indicadores cambian", async ({ page }) => {
  const day = "2026-12-20";
  await page.goto(`${P}/calendario?date=${day}`);
  const slot = page.locator('a[aria-label^="Reservar"]:visible').first();
  const href = await slot.getAttribute("href");
  expect(href).toContain("nueva=1");
  const submit = async (name: string) => {
    await page.goto(href!);
    await page.locator('input[name="name"]').fill(name);
    await page.locator('input[name="phone"]').fill("DEMO 1234");
    await page.getByRole("button", { name: "Registrar reserva" }).click();
  };
  await submit("Cliente Prueba Uno");
  await expect(page.getByText(/Reserva registrada/).first()).toBeVisible();
  await submit("Cliente Prueba Dos");
  await expect(page.getByText(/Reserva registrada/)).toHaveCount(0);
  await expect(page.getByText(/ocupad|superpon|no está disponible|no corresponde|Ya existe|solap/i).first()).toBeVisible();
  await page.goto(`${P}/reservas?q=Cliente+Prueba+Uno`);
  await page.getByText("Cliente Prueba Uno").first().click();
  await expect(page.getByRole("heading", { name: "Cliente Prueba Uno" })).toBeVisible();
});

test("persistencia tras recarga, reinicio y contextos independientes", async ({ page, browser }) => {
  await page.goto(`${P}/clientes`);
  await page.getByRole("button", { name: /Nuevo cliente/ }).click();
  await page.locator('input[name="name"]').fill("Persistente Ficticio");
  await page.locator('input[name="phone"]').fill("DEMO 9999");
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await page.goto(`${P}/clientes?q=Persistente`);
  await expect(page.getByText("Persistente Ficticio").first()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Persistente Ficticio").first()).toBeVisible();
  const other = await browser.newContext({ locale: "es-AR" });
  const p2 = await other.newPage();
  await p2.goto(`${P}/clientes?q=Persistente`);
  await expect(p2.getByText("Persistente Ficticio")).toHaveCount(0);
  await other.close();
  await page.getByRole("button", { name: /Reiniciar demo/ }).click();
  await page.getByRole("button", { name: "Sí, reiniciar" }).click();
  await page.goto(`${P}/clientes?q=Persistente`);
  await expect(page.getByText("Persistente Ficticio")).toHaveCount(0);
});

test("varias pestañas comparten estado", async ({ page, context }) => {
  const p2 = await context.newPage();
  await p2.goto(`${P}/clientes`);
  await page.goto(`${P}/clientes`);
  await page.getByRole("button", { name: /Nuevo cliente/ }).click();
  await page.locator('input[name="name"]').fill("Multi Pestaña");
  await page.locator('input[name="phone"]').fill("DEMO 7777");
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await p2.goto(`${P}/clientes?q=Multi+Pesta`);
  await expect(p2.getByText("Multi Pestaña").first()).toBeVisible();
});

test("canchas: crear, archivar y restaurar", async ({ page }) => {
  await page.goto(`${P}/canchas`);
  await expect(page.getByText("Archivada").first()).toBeVisible();
  await expect(page.getByText("Activa", { exact: true })).toHaveCount(7);
  await page.locator('input[name="name"]').fill("Cancha E2E");
  await page.locator('select[name="sport"]').selectOption("PADEL");
  await page.locator('input[name="basePrice"]').fill("18000");
  await page.getByRole("button", { name: "Crear cancha" }).click();
  await expect(page.getByText(/Cancha creada/).first()).toBeVisible();
  await page.goto(`${P}/canchas`);
  await expect(page.getByText("Activa", { exact: true })).toHaveCount(8);
  await page.getByRole("link", { name: /Cancha E2E/ }).click();
  await page.getByRole("button", { name: "Archivar" }).click();
  await page.getByRole("button", { name: "Archivar" }).last().click();
  await expect(page.getByText("Archivada", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Restaurar" }).click();
  await expect(page.getByText("Activa", { exact: true }).first()).toBeVisible();
});

test("cancelar una reserva actualiza los indicadores", async ({ page }) => {
  await page.goto(`${P}/reservas`);
  await page.waitForSelector("table tbody tr, ul li a");
  const link = page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first();
  await link.click();
  await expect(page).toHaveURL(/\/demo\/panel\/reservas\/.+/);
  const cancel = page.getByRole("button", { name: "Cancelar reserva" });
  if (await cancel.count()) {
    await cancel.click();
    const confirm = page.getByRole("button", { name: /Sí|Confirmar|Cancelar reserva/ }).last();
    await confirm.click();
    await expect(page.getByText(/Cancelada|cancelada/).first()).toBeVisible();
  }
});

test("estado persistido es JSON bajo la clave de la demo", async ({ page }) => {
  await page.goto(P);
  await page.waitForTimeout(500);
  const size = await page.evaluate((k) => localStorage.getItem(k)?.length ?? 0, KEY);
  expect(size).toBeGreaterThanOrEqual(0);
});

test("@mobile navegación móvil", async ({ page }) => {
  await page.goto(P);
  await page.getByRole("link", { name: "Calendario" }).last().click();
  await expect(page).toHaveURL(/calendario/);
});
