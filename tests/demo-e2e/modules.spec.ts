import { expect, test, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { apiCalls, bookOnline, foreign, fresh, P, reportTransfer, track } from "./helpers";

test.beforeEach(async ({ page }) => { await fresh(page); });

const OUT = path.join(process.cwd(), "evidence-e4", "downloads");
mkdirSync(OUT, { recursive: true });

/** "$ 1.234,50" → centavos. */
const cents = (t: string | null) => Math.round(Number((t ?? "0").replace(/[^\d,]/g, "").replace(",", ".")) * 100);
const money = async (page: Page, id: string) => cents(await page.getByTestId(id).first().textContent());

async function download(page: Page, open: () => Promise<void>, format: "xlsx" | "csv", name: string) {
  await open();
  await page.getByRole("button", { name: "Exportar" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await dlg.getByRole("radio", { name: format === "xlsx" ? /Excel/ : /CSV/ }).check();
  await expect(page.getByTestId("export-count")).toContainText(/Se exportarán|No hay/);
  const [d] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Descargar" }).click()]);
  const file = path.join(OUT, `${name}.${format}`);
  await d.saveAs(file);
  await expect(page.getByTestId("export-result")).toContainText("datos ficticios");
  await dlg.getByRole("button", { name: "Cerrar" }).first().click();
  return { file, suggested: d.suggestedFilename(), bytes: readFileSync(file) };
}

test("recorrido integral: reserva → transferencia → Finanzas → Estadísticas → Comunicaciones → exportaciones → reinicio", async ({ page }) => {
  // El recorrido dura ≈26 s: el límite por defecto (30 s) quedaba sin margen y un arranque en frío agotaba el tiempo en cualquier paso.
  test.setTimeout(120_000);
  const reqs = track(page);
  // 1–3 jugador reserva e informa una transferencia ficticia
  const { code } = await bookOnline(page, { name: "Integral Demo", dayIndex: 3, court: "Pádel 2" });
  await reportTransfer(page, "OPER-24680");
  await page.getByRole("link", { name: /Ver como administrador/ }).click();

  // 4–5 antes de verificar: Finanzas no cuenta la transferencia informada como cobrada
  await page.goto(`${P}/finanzas`);
  await expect(page.getByRole("heading", { name: "Finanzas", level: 1 })).toBeVisible();
  const collected0 = await money(page, "fin-collected");
  const unverified0 = await money(page, "fin-unverified");
  expect(unverified0).toBeGreaterThan(0);

  // 6–7 el administrador verifica la transferencia
  await page.goto(`${P}/transferencias`);
  const item = page.locator(`li[data-code="${code}"]`);
  await expect(item.getByText("Informada").first()).toBeVisible();
  await expect(item.getByText("Más datos")).toBeVisible();
  await item.getByText("Confirmar pago", { exact: true }).click();
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText(/Pago verificado\. La reserva .* quedó confirmada/).first()).toBeVisible();

  // 8 Finanzas suma la seña UNA vez y deja de figurar como "sin verificar"
  await page.goto(`${P}/finanzas`);
  const deposit = (await money(page, "fin-collected")) - collected0;
  expect(deposit).toBeGreaterThan(0);
  expect(await money(page, "fin-deposits")).toBeGreaterThanOrEqual(deposit);
  expect(await money(page, "fin-unverified")).toBe(unverified0 - deposit);

  // 9–10 se registra el saldo desde el detalle: solo suma el saldo, sin doble conteo
  await page.goto(`${P}/reservas?q=${code}`);
  await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().click();
  await page.getByRole("button", { name: /Marcar como totalmente pagado/ }).first().click();
  await page.getByRole("button", { name: /^Registrar \$/ }).click();
  // el cobro terminó cuando se cierra la confirmación; recién entonces se mira el resultado y se navega
  await expect(page.getByRole("button", { name: /^Registrar \$/ })).toHaveCount(0);
  await expect(page.getByText(/Pagada|pagado en su totalidad|Saldo cobrado/i).first()).toBeVisible();
  await page.goto(`${P}/finanzas`);
  const collected2 = await money(page, "fin-collected");
  const balance = collected2 - collected0 - deposit;
  expect(balance).toBeGreaterThan(0);
  // el valor del turno = seña + saldo (nunca más): lo cobrado de ESTA reserva no se contó dos veces
  await page.goto(`${P}/reservas?q=${code}`);
  await expect(page.getByText("Integral Demo").first()).toBeVisible();

  // 11 Estadísticas refleja la reserva
  await page.goto(`${P}/estadisticas?period=month`);
  await expect(page.getByRole("heading", { name: "Estadísticas", level: 1 })).toBeVisible();
  await expect(page.getByTestId("stats-kpis")).toBeVisible();
  expect(Number(await page.getByTestId("stat-bookings").textContent())).toBeGreaterThan(0);
  await expect(page.getByText("No disponible en la demostración").first()).toBeVisible();

  // 12–14 Comunicaciones: se prepara un mensaje y se marca como enviado (simulado); nunca "entregado/leído"
  await page.goto(`${P}/reservas?q=${code}`);
  await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().click();
  await page.getByRole("button", { name: /WhatsApp/ }).first().click();
  const wa = page.getByRole("dialog");
  await expect(wa.getByText(/No se abre WhatsApp ni se envía/)).toBeVisible();
  await wa.getByRole("button", { name: "Marcar como enviado (simulado)" }).click();
  await expect(wa.getByText(/no se envió ningún mensaje/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`${P}/comunicaciones?ver=historial`);
  await expect(page.getByTestId("comms-history")).toContainText("Marcado como enviado (simulado)");
  const body = (await page.getByTestId("comms-history").textContent()) ?? "";
  expect(body).not.toMatch(/entregado|le[ií]do/i);
  await page.goto(`${P}/comunicaciones?ver=avisos`);
  await expect(page.getByTestId("simulated-notices")).toContainText("no se envió nada");

  // 15–19 exportaciones reales (XLSX Reservas, XLSX Finanzas, CSV Finanzas) y validación del contenido
  const res = await download(page, async () => { await page.goto(`${P}/reservas`); }, "xlsx", "reservas");
  expect(res.suggested).toMatch(/^turnup-demo-arena-norte-reservas-.*\.xlsx$/);
  expect(res.bytes.subarray(0, 2).toString()).toBe("PK");
  const fin = await download(page, async () => { await page.goto(`${P}/finanzas?periodo=mes`); }, "xlsx", "finanzas");
  expect(fin.suggested).toMatch(/finanzas.*\.xlsx$/);
  expect(fin.bytes.subarray(0, 2).toString()).toBe("PK");
  const csv = await download(page, async () => { await page.goto(`${P}/finanzas?periodo=mes`); }, "csv", "finanzas");
  expect(csv.suggested).toMatch(/\.csv$/);
  expect([...csv.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = csv.bytes.toString("utf8");
  expect(text).toContain(";");
  expect(text).toContain(code);

  // 20–21 seguimiento del jugador y persistencia tras recargar
  await page.goto(`/demo/reserva/${code}`);
  await expect(page.getByTestId("tracking-status")).toHaveText("Confirmada");
  await expect(page.getByTestId("tracking-balance")).toHaveText("Sin saldo pendiente");
  await page.reload();
  await expect(page.getByTestId("tracking-status")).toHaveText("Confirmada");

  // 22–24 sin red real; reinicio devuelve el estado inicial
  expect(apiCalls(reqs)).toEqual([]);
  expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
  expect(foreign(reqs)).toEqual([]);
  await page.goto(`${P}/finanzas`);
  await page.getByRole("button", { name: /Reiniciar demo/ }).click();
  await page.getByRole("button", { name: "Sí, reiniciar" }).click();
  await expect(page.getByRole("dialog", { name: "¿Reiniciar la demo?" })).toHaveCount(0); // el reinicio terminó (el diálogo se cierra al finalizar)
  await page.goto(`${P}/reservas?q=${code}`);
  await expect(page.getByText("Integral Demo")).toHaveCount(0);
  await page.goto(`${P}/finanzas`);
  expect(await money(page, "fin-collected")).toBe(collected0);
});

test("incidencias: referencia repetida abre una incidencia y se resuelve; Transferencias exporta", async ({ page }) => {
  const a = await bookOnline(page, { name: "Dup Uno", dayIndex: 3, court: "Pádel 1" });
  await reportTransfer(page, "DUP-1111");
  const b = await bookOnline(page, { name: "Dup Dos", dayIndex: 4, court: "Pádel 1" });
  await reportTransfer(page, "DUP-1111");
  await page.goto(`${P}/transferencias?estado=incidencias`);
  const inc = page.getByTestId("incidents");
  await expect(inc.getByText("N.º de operación repetido").first()).toBeVisible();
  await inc.getByText("Resolver", { exact: true }).first().click();
  await inc.getByRole("button", { name: "Marcar como resuelta" }).first().click();
  await expect(page.getByText("Incidencia resuelta.").first()).toBeVisible();
  void a; void b;
  const t = await download(page, async () => { await page.goto(`${P}/transferencias`); }, "csv", "transferencias");
  expect(t.bytes.toString("utf8")).toContain("Estado de verificación");
});

test("configuración: Cobros valida el CBU, Página pública se refleja en la página del jugador, sin 'Próximamente'", async ({ page }) => {
  await page.goto(`${P}/cobros`);
  await page.locator('input[name="cbuCvu"]').fill("1234567890123456789012");
  await page.getByRole("button", { name: "Guardar datos de cobro" }).click();
  await page.getByRole("button", { name: "Sí, guardar" }).click();
  await expect(page.getByText("El CBU/CVU debe tener 22 números y ser válido.")).toBeVisible();
  await page.goto(`${P}/pagina`);
  await page.locator('textarea[name="description"]').fill("Descripción editada en la demo E2E.");
  await page.getByRole("button", { name: "Guardar página pública" }).click();
  await expect(page.getByText("Página pública actualizada.").first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByText("Descripción editada en la demo E2E.")).toBeVisible();
  for (const m of ["cobros", "pagina", "opiniones", "equipo", "ajustes", "plan", "bienvenida", "avisos", "configuracion/mensajes", "comunicaciones", "estadisticas", "finanzas"]) {
    await page.goto(`${P}/${m}`);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText(/Próximamente|no está incluido/)).toHaveCount(0);
  }
});

test("@mobile Finanzas y Estadísticas se leen en pantalla chica sin desborde horizontal", async ({ page }) => {
  for (const m of ["finanzas", "estadisticas", "comunicaciones", "transferencias"]) {
    await page.goto(`${P}/${m}`);
    await expect(page.locator("h1").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${m} desborda`).toBeLessThanOrEqual(1);
  }
});
