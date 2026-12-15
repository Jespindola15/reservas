import { expect, test, type Page } from "@playwright/test";
import { bookOnline, fresh, P, reportTransfer } from "../demo-e2e/helpers";

const OUT = process.env.EVIDENCE_DIR ?? "evidence-e4";
const shot = (page: Page, name: string, full = false) => page.screenshot({ path: `${OUT}/screenshots/${test.info().project.name}-${name}.png`, fullPage: full });
const settle = async (page: Page) => { await expect(page.locator("h1").first()).toBeVisible(); await page.waitForFunction(() => !document.querySelector("[aria-busy=true]")); };

/** Capturas de los módulos de la Entrega 4 con datos creados por el recorrido (no un estado vacío). */
test("capturas E4: Finanzas, Estadísticas, Transferencias e Incidencias, Comunicaciones, Configuración", async ({ page }) => {
  test.setTimeout(240_000);
  await fresh(page);
  // dos reservas con la misma referencia → incidencia real; una verificada → cobros visibles
  const a = await bookOnline(page, { name: "Camila Captura", dayIndex: 2, court: "Pádel 2" });
  await reportTransfer(page, "CAP-7001");
  await bookOnline(page, { name: "Dario Duplicado", dayIndex: 3, court: "Pádel 3" });
  await reportTransfer(page, "CAP-7001");
  await page.goto(`${P}/transferencias`);
  const item = page.locator(`li[data-code="${a.code}"]`);
  await item.getByText("Confirmar pago", { exact: true }).click();
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText(/Pago verificado/).first()).toBeVisible();
  await page.goto(`${P}/reservas?q=${a.code}`);
  await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().click();
  await page.getByRole("button", { name: /WhatsApp/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Marcar como enviado (simulado)" }).click();
  await expect(page.getByText(/no se envió ningún mensaje/)).toBeVisible();
  await shot(page, "07-whatsapp-simulado");
  await page.keyboard.press("Escape");

  const pages: [string, string, boolean][] = [
    ["01-finanzas-hoy", `${P}/finanzas`, true], ["02-finanzas-mes", `${P}/finanzas?periodo=mes`, true], ["03-estadisticas", `${P}/estadisticas?period=month`, true],
    ["04-transferencias-informadas", `${P}/transferencias`, true], ["05-transferencias-incidencias", `${P}/transferencias?estado=incidencias`, true],
    ["06-comunicaciones", `${P}/comunicaciones`, true], ["08-comunicaciones-historial", `${P}/comunicaciones?ver=historial`, true],
    ["09-configuracion", `${P}/configuracion`, true], ["10-cobros", `${P}/cobros`, true], ["11-pagina-publica", `${P}/pagina`, true], ["12-mensajes", `${P}/configuracion/mensajes`, true],
    ["13-opiniones", `${P}/opiniones`, true], ["14-equipo", `${P}/equipo`, true], ["15-plan", `${P}/plan`, true],
  ];
  for (const [name, url, full] of pages) { await page.goto(url); await settle(page); await page.waitForTimeout(500); await shot(page, name, full); }
});

test("video: recorrido integral jugador → admin → Finanzas → Estadísticas → Comunicaciones → exportación", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "el video se graba en escritorio");
  test.setTimeout(240_000);
  const beat = (ms = 1400) => page.waitForTimeout(ms);
  await fresh(page);
  const { code } = await bookOnline(page, { name: "Valentina Ríos", dayIndex: 2, court: "Pádel 2" });
  await beat(1800); await reportTransfer(page, "OPER-998877"); await beat(1800);
  await page.getByRole("link", { name: /Ver como administrador/ }).click(); await beat();
  await page.goto(`${P}/finanzas`); await beat(2200);
  await page.goto(`${P}/transferencias`); await beat(1600);
  const item = page.locator(`li[data-code="${code}"]`);
  await item.getByText("Confirmar pago", { exact: true }).click(); await beat(1200);
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click(); await beat(1000);
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click(); await beat(1800);
  await page.goto(`${P}/finanzas`); await beat(2600);
  await page.goto(`${P}/estadisticas?period=month`); await beat(2600);
  await page.goto(`${P}/reservas?q=${code}`); await beat(1200);
  await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().click(); await beat(1400);
  await page.getByRole("button", { name: /WhatsApp/ }).first().click(); await beat(2200);
  await page.getByRole("dialog").getByRole("button", { name: "Marcar como enviado (simulado)" }).click(); await beat(1800);
  await page.keyboard.press("Escape");
  await page.goto(`${P}/comunicaciones?ver=historial`); await beat(2200);
  await page.goto(`${P}/finanzas?periodo=mes`); await beat(1200);
  await page.getByRole("button", { name: "Exportar" }).click(); await beat(1800);
  const dl = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: "Descargar" }).click(); await dl; await beat(2200);
});
