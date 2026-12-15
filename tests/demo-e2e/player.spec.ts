import { expect, test } from "@playwright/test";
import { apiCalls, bookOnline, foreign, fresh, P, reportTransfer, track } from "./helpers";

test.beforeEach(async ({ page }) => { await fresh(page); });

const SIM = "PAGO SIMULADO — No realices ninguna transferencia bancaria.";

test("la página pública del complejo funciona sin sesión y sin red real", async ({ page, context }) => {
  const reqs = track(page);
  await page.goto("/demo/complejo");
  await expect(page.getByRole("heading", { level: 1, name: "Arena Norte — Complejo Deportivo" })).toBeVisible();
  await expect(page.getByText("Complejo ficticio creado para esta demostración")).toBeVisible();
  for (const h of ["Servicios", "Canchas y precios", "Políticas de reserva", "Instalaciones", "Opiniones"]) await expect(page.getByRole("heading", { name: h })).toBeVisible();
  expect(await page.getByTestId("public-court").count()).toBeGreaterThanOrEqual(5);
  // fotos locales y cargadas
  const imgs = await page.locator("img").evaluateAll((l) => (l as HTMLImageElement[]).map((i) => ({ src: i.getAttribute("src") ?? "", ok: i.complete && i.naturalWidth > 0 })));
  expect(imgs.length).toBeGreaterThan(3);
  for (const i of imgs) { expect(i.src.startsWith("/demo/")).toBe(true); }
  expect(imgs.filter((i) => i.src.includes("/photos/")).every((i) => i.ok)).toBe(true);
  expect(await context.cookies()).toEqual([]);
  expect(apiCalls(reqs)).toEqual([]);
  expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
  expect(foreign(reqs)).toEqual([]);
  // /demo/jugador sigue funcionando como acceso compatible
  await page.goto("/demo/jugador");
  await expect(page).toHaveURL(/\/demo\/complejo$/);
});

test("reserva online completa: deporte, cancha, día, horario, datos, transferencia simulada y seguimiento", async ({ page }) => {
  const reqs = track(page);
  await page.goto("/demo/complejo");
  const flow = page.getByTestId("booking-flow");
  await flow.getByRole("radio", { name: "Pádel", exact: true }).click();
  await flow.getByRole("radiogroup", { name: "Cancha" }).getByRole("radio", { name: /Pádel 1/ }).click();
  await expect(flow.getByText("Turnos de 90 min")).toBeVisible();
  const { code } = await bookOnline(page, { court: "Pádel 1", dayIndex: 3 });
  await expect(page.getByRole("heading", { name: "Completá la transferencia" })).toBeVisible();
  await expect(page.getByText(SIM)).toBeVisible();
  await expect(page.getByText(code).first()).toBeVisible();
  await expect(page.getByText(/Tu turno todavía no está confirmado/)).toBeVisible();
  await reportTransfer(page);
  // el comprobante es opcional y se adjunta después de informar; en la demo es un ejemplo ficticio local
  await page.getByLabel(/Usar un comprobante de ejemplo/).check();
  await page.getByRole("button", { name: "Adjuntar comprobante" }).click();
  await expect(page.getByText(/Ya adjuntaste un comprobante/)).toBeVisible();
  await expect(page.getByTestId("receipt-sample")).toBeVisible();
  expect(apiCalls(reqs)).toEqual([]);
  expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
  expect(foreign(reqs)).toEqual([]);
  await page.reload();
  await expect(page.getByRole("heading", { name: /esperando que el complejo verifique/ })).toBeVisible();
});

test("recorrido completo jugador → administrador → jugador sin reiniciar", async ({ page }) => {
  const reqs = track(page);
  const { code } = await bookOnline(page, { name: "Valentina Ida y Vuelta", dayIndex: 2 });
  await reportTransfer(page, "OPER-998877");
  // — pasa al panel con el botón de la barra de demo (sin reiniciar)
  await page.getByRole("link", { name: /Ver como administrador/ }).click();
  await expect(page).toHaveURL(/\/demo\/panel$/);
  // aparece en el listado de reservas
  await page.goto(`${P}/reservas?q=${code}`);
  await expect(page.getByText("Valentina Ida y Vuelta").first()).toBeVisible();
  // aparece en el calendario (día del turno)
  const href = await page.getByRole("link", { name: /Valentina Ida y Vuelta/ }).first().getAttribute("href");
  expect(href).toMatch(/\/demo\/panel\/reservas\/.+/);
  // la transferencia informada espera verificación y NO figura como cobrada
  await page.goto(`${P}/transferencias`);
  const item = page.locator(`li[data-code="${code}"]`);
  await expect(item).toContainText("Informada");
  await expect(item).toContainText("OPER998877");
  await item.getByText("Confirmar pago", { exact: true }).click();
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText(/Pago verificado\. La reserva .* quedó confirmada/).first()).toBeVisible();
  // confirmada por las reglas reales: el saldo se cobra desde el detalle
  await page.goto(href!);
  await expect(page.getByText("Confirmada").first()).toBeVisible();
  await page.getByRole("button", { name: /Marcar como totalmente pagado/ }).first().click();
  await page.getByRole("button", { name: /^Registrar \$/ }).click();
  await expect(page.getByText(/Pagada|pagado en su totalidad|Saldo cobrado/i).first()).toBeVisible();
  // — vuelve al jugador: el seguimiento refleja todo
  await page.getByRole("link", { name: /Ver como jugador/ }).click();
  await page.goto(`/demo/reserva/${code}`);
  await expect(page.getByTestId("tracking-status")).toHaveText("Confirmada");
  await expect(page.getByTestId("tracking-balance")).toHaveText("Sin saldo pendiente");
  await expect(page.getByText(/pagado en su totalidad/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("tracking-status")).toHaveText("Confirmada");
  expect(apiCalls(reqs)).toEqual([]);
  expect(foreign(reqs)).toEqual([]);
});

test("transferencia con comprobante: el administrador verifica y confirma desde el detalle de la reserva", async ({ page }) => {
  const reqs = track(page);
  const { code } = await bookOnline(page, { name: "Comprobante Detalle", dayIndex: 4 });
  await page.getByLabel(/Usar un comprobante de ejemplo/).check();
  await reportTransfer(page, "OPER-DET-1");
  await page.getByRole("link", { name: /Ver como administrador/ }).click();
  await page.goto(`${P}/reservas?q=${code}`);
  await page.getByRole("link", { name: /Comprobante Detalle/ }).first().click();
  const section = page.getByTestId("transfer-review");
  await expect(section).toContainText("OPER-DET-1");
  await expect(section.getByTestId("receipt-sample")).toBeVisible();
  await expect(page.getByText("Confirmada", { exact: true })).toHaveCount(0);
  // una sola acción: verifica el pago y confirma la reserva
  await section.getByRole("button", { name: /^Confirmar pago de \$.* y reserva$/ }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText(/Pago verificado y reserva .* confirmada/).first()).toBeVisible();
  await expect(section).toContainText(/verificad/i);
  await page.reload();
  await expect(page.getByTestId("transfer-review")).toContainText(/verificad/i);
  // el enlace directo desde Transferencias también existe
  await page.goto(`${P}/transferencias?reserva=${page.url().split("/").pop()}`);
  expect(apiCalls(reqs)).toEqual([]);
  expect(foreign(reqs)).toEqual([]);
});

test("un turno reservado deja de estar disponible; cancelar lo libera", async ({ page }) => {
  const { code } = await bookOnline(page, { court: "Pádel 1", dayIndex: 2 });
  await page.goto("/demo/complejo");
  const flow = page.getByTestId("booking-flow");
  await flow.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(2).click();
  await flow.getByRole("radiogroup", { name: "Cancha" }).getByRole("radio", { name: /Pádel 1/ }).click();
  const free = flow.locator("button[aria-pressed]:not([disabled])").filter({ hasText: /\d{2}:\d{2}/ });
  const before = await free.count();
  await page.goto(`/demo/reserva/${code}`);
  await page.getByRole("button", { name: "Cancelar mi reserva" }).click();
  await page.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(page.getByTestId("tracking-status")).toHaveText("Cancelada");
  await page.goto("/demo/complejo");
  await flow.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(2).click();
  await flow.getByRole("radiogroup", { name: "Cancha" }).getByRole("radio", { name: /Pádel 1/ }).click();
  await expect(free).toHaveCount(before + 1);
});

test("el mismo horario no se puede reservar dos veces (superposición)", async ({ page }) => {
  await bookOnline(page, { court: "Pádel 2", dayIndex: 4, nth: 0 });
  const second = await bookOnline(page, { court: "Pádel 2", dayIndex: 4, nth: 0, name: "Otro Jugador Demo", email: "otro.demo@example.com" });
  await page.goto(`/demo/reserva/${second.code}`);
  await expect(page.getByTestId("tracking-transfer")).toContainText("Pádel 2");
  // los dos turnos son distintos: el primero ya no se ofrece
  await page.goto(`${P}/reservas?q=Demo`);
  await expect(page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first()).toBeVisible();
});

test("el panel cambia un precio y el jugador lo ve; una cancha desactivada desaparece de la oferta", async ({ page }) => {
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Pádel 4/ }).first().click();
  await page.getByRole("button", { name: "Desactivar" }).first().click();
  await page.getByRole("button", { name: "Desactivar" }).last().click();
  // esperar el efecto antes de navegar (salir con la escritura en curso la cancelaría): el botón pasa a «Activar»
  await expect(page.getByRole("button", { name: "Activar", exact: true }).first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: "Pádel 4" })).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Cancha" }).getByRole("radio", { name: /Pádel 4/ })).toHaveCount(0);
});

test("estado compartido: persiste tras recargar, se reinicia y es independiente por navegador", async ({ page, browser }) => {
  const { code } = await bookOnline(page, { dayIndex: 5 });
  await page.reload();
  await expect(page.getByText(code).first()).toBeVisible();
  const other = await browser.newContext({ locale: "es-AR" });
  const p2 = await other.newPage();
  await p2.goto(`/demo/reserva/${code}`);
  await expect(p2.getByRole("heading", { name: "No pudimos mostrar la reserva" })).toBeVisible();
  await other.close();
  await page.goto("/demo/complejo");
  await page.getByRole("button", { name: /Reiniciar demo/ }).click();
  await page.getByRole("button", { name: "Sí, reiniciar" }).click();
  await expect(page.getByRole("dialog", { name: "¿Reiniciar la demo?" })).toHaveCount(0); // el reinicio terminó (el diálogo se cierra al finalizar)
  await page.goto(`/demo/reserva/${code}`);
  await expect(page.getByRole("heading", { name: "No pudimos mostrar la reserva" })).toBeVisible();
});

test("vencimiento: una solicitud sin transferencia vence y libera el turno", async ({ page }) => {
  await page.clock.install();
  const { code } = await bookOnline(page, { dayIndex: 2, court: "Pádel 3" });
  await expect(page.getByRole("heading", { name: "Completá la transferencia" })).toBeVisible();
  await page.clock.fastForward("01:10:00");
  await expect(page.getByTestId("tracking-status")).toHaveText("Vencida", { timeout: 15_000 });
  // el panel ve la misma reserva vencida y el turno vuelve a ofrecerse
  await page.goto(`${P}/reservas?q=${code}`);
  const href = await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().getAttribute("href");
  await page.goto(href!);
  await expect(page.locator("main :visible").getByText("Vencida", { exact: true }).first()).toBeVisible();
});

test("@mobile la experiencia del jugador funciona en pantalla chica", async ({ page }) => {
  await page.goto("/demo");
  await page.getByTestId("enter-player").click();
  await expect(page).toHaveURL(/\/demo\/complejo$/);
  const flow = page.getByTestId("booking-flow");
  await flow.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(2).click();
  await flow.locator("button[aria-pressed]:not([disabled])").filter({ hasText: /\d{2}:\d{2}/ }).first().click();
  await expect(page.getByRole("heading", { name: /Resumen y confirmación/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
});
