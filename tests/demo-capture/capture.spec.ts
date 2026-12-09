import { test, type Page } from "@playwright/test";
import { bookOnline, fresh, P, reportTransfer } from "../demo-e2e/helpers";

const OUT = process.env.EVIDENCE_DIR ?? "/tmp/evidence";
const shot = (page: Page, name: string, full = false) => page.screenshot({ path: `${OUT}/${test.info().project.name}-${name}.png`, fullPage: full });
const beat = (page: Page, ms = 1200) => page.waitForTimeout(ms);

test("capturas: bienvenida, panel, página pública, reserva y seguimiento", async ({ page }) => {
  test.setTimeout(180_000);
  await fresh(page);
  await page.goto("/demo"); await beat(page, 600); await shot(page, "01-bienvenida");
  await page.goto("/demo/complejo"); await beat(page, 800); await shot(page, "02-complejo-portada"); await shot(page, "03-complejo-completo", true);
  const { code } = await bookOnline(page, { name: "Camila Captura", dayIndex: 2 });
  await beat(page, 800); await shot(page, "04-transferencia-simulada"); await shot(page, "05-transferencia-completa", true);
  await reportTransfer(page, "OPER-554433"); await beat(page); await shot(page, "06-seguimiento-informada");
  await page.goto(`${P}`); await beat(page, 800); await shot(page, "07-panel-inicio");
  await page.goto(`${P}/calendario`); await beat(page, 800); await shot(page, "08-calendario");
  await page.goto(`${P}/transferencias`); await beat(page, 800); await shot(page, "09-transferencias");
  await page.goto(`${P}/reservas`); await beat(page, 800); await shot(page, "10-reservas");
  await page.goto(`${P}/canchas`); await beat(page, 800); await shot(page, "11-canchas");
  await page.goto(`${P}/clientes`); await beat(page, 800); await shot(page, "12-clientes");
  await page.goto(`/demo/reserva/${code}`); await beat(page, 600); await shot(page, "13-seguimiento");
});

test("video: recorrido jugador → administrador → jugador", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "el video se graba en escritorio");
  test.setTimeout(240_000);
  await fresh(page);
  await page.goto("/demo"); await beat(page, 2200);
  await page.getByTestId("enter-player").click().catch(async () => { await page.goto("/demo/complejo"); });
  await beat(page, 2000);
  const { code } = await bookOnline(page, { name: "Valentina Ríos de Prueba", dayIndex: 2 });
  await beat(page, 2800);
  await reportTransfer(page, "OPER-998877"); await beat(page, 2600);
  await page.getByRole("link", { name: /Ver como administrador/ }).click(); await beat(page, 2000);
  await page.goto(`${P}/transferencias`); await beat(page, 2200);
  const item = page.locator(`li[data-code="${code}"]`);
  await item.getByText("Confirmar pago", { exact: true }).click(); await beat(page, 1800);
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click(); await beat(page, 1500);
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click(); await beat(page, 2600);
  await page.goto(`${P}/reservas?q=${code}`); await beat(page, 2200);
  await page.getByRole("link", { name: /Ver como jugador/ }).click(); await beat(page, 1200);
  await page.goto(`/demo/reserva/${code}`); await beat(page, 3500);
});
