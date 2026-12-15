import { expect, test, type Page } from "@playwright/test";
import { apiCalls, fresh, foreign, KEY, P, track } from "./helpers";

const GKEY = "turnup-demo:guide:v1";
const card = (page: Page) => page.getByTestId("guide-card");
const stepIs = (page: Page, id: string) => expect(card(page)).toHaveAttribute("data-step", id);
const next = (page: Page) => card(page).getByRole("button", { name: "Siguiente" }).click();
const guideState = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), GKEY);

/** Elige día, horario y datos ficticios en la página pública SIN recargar (la guía sigue viva) y confirma la reserva. */
async function reservarComoJugador(page: Page) {
  const flow = page.getByTestId("booking-flow");
  await expect(flow).toBeVisible();
  await flow.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(3).click();
  const slots = flow.locator("button[aria-pressed]:not([disabled])").filter({ hasText: /\d{2}:\d{2}/ });
  await expect(slots.first()).toBeVisible();
  await slots.first().click();
  await page.getByRole("button", { name: "Completar con datos ficticios" }).click();
  await page.getByRole("button", { name: /Reservar y ver datos para transferir|Confirmar reserva|Solicitar reserva/ }).click();
  await page.waitForURL(/\/demo\/reserva\/[A-Z0-9]+/);
}

test("recorrido completo: avanza solo cuando el resultado ocurre de verdad y termina en la pantalla final", async ({ page }) => {
  test.setTimeout(180_000);
  const reqs = track(page);
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await page.waitForURL(`**${P}`);
  await stepIs(page, "inicio-1");
  await expect(card(page).getByTestId("guide-count")).toHaveText(/Paso 1 de \d+/);
  await expect(card(page).getByRole("progressbar", { name: "Progreso de la guía" })).toBeVisible();

  await next(page); await stepIs(page, "inicio-2");
  await next(page); await stepIs(page, "cal-1");
  await expect(page).toHaveURL(/\/calendario\?.*view=day/);
  await next(page); await stepIs(page, "cal-2");

  // «Siguiente» no existe en un paso de acción: hay que elegir el turno de verdad (la guía se adelanta al ver el formulario abierto).
  await expect(card(page).getByRole("button", { name: "Siguiente" })).toHaveCount(0);
  const slot = (await guideState(page)).refs.slot as { courtName: string; time: string };
  const cell = page.locator(`a[aria-label="Reservar ${slot.courtName} a las ${slot.time}"]:visible`).first();
  await expect(cell).toBeVisible();
  await cell.click();
  await stepIs(page, "man-1");
  await card(page).getByRole("button", { name: "Completar con datos ficticios" }).click();
  await expect(page.locator('[data-tour="manual-form"] input[name="name"]')).not.toHaveValue("");
  await page.getByRole("button", { name: "Registrar reserva" }).click();

  await stepIs(page, "pub-1");
  const admin = (await guideState(page)).refs.adminCode as string;
  expect(admin).toMatch(/^[A-Z0-9]+$/);
  for (const id of ["pub-2", "pub-3", "pub-4", "pub-5"]) { await next(page); await stepIs(page, id); }
  await reservarComoJugador(page);
  await stepIs(page, "pub-6");
  const code = (await guideState(page)).refs.playerCode as string;
  expect(code).toMatch(/^[A-Z0-9]+$/);
  expect(code).not.toBe(admin);

  await page.getByLabel(/Número de operación/).fill("OPER-GUIA-1");
  await page.getByRole("button", { name: "Ya realicé la transferencia" }).click();
  await page.getByRole("button", { name: "Sí, ya transferí" }).click();
  await stepIs(page, "tr-1");
  await expect(page).toHaveURL(/\/transferencias/);
  await next(page); await stepIs(page, "tr-2");

  // Solo la transferencia de LA reserva guiada confirma la etapa.
  const item = page.locator(`li[data-code="${code}"]`);
  await item.getByText("Confirmar pago", { exact: true }).click();
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click();
  await item.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await stepIs(page, "sal-1");
  await expect(page).toHaveURL(/\/reservas\//);
  await next(page); await stepIs(page, "sal-2");
  await page.getByRole("button", { name: /Marcar como totalmente pagado/ }).first().click();
  await page.getByRole("button", { name: /^Registrar \$/ }).click();
  await stepIs(page, "fin-1");

  for (const id of ["fin-2", "fin-3", "est-1", "est-2", "cli-1", "cfg-1", "exp-1"]) { await next(page); await stepIs(page, id); }
  await expect(page).toHaveURL(/\/reservas$/);

  // Exportación real y local: la guía se oculta mientras el diálogo está abierto y avanza al descargar.
  const download = page.waitForEvent("download");
  await page.locator('[data-tour="export"]').click();
  await expect(card(page)).toHaveCount(0);
  await page.getByRole("button", { name: /Descargar/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await page.getByRole("dialog", { name: "Exportar reservas" }).getByLabel("Cerrar").click();

  const fin = page.getByTestId("guide-final");
  await expect(fin).toBeVisible();
  await expect(fin.getByRole("heading", { name: "¡Ya conocés TURNUP!" })).toBeVisible();
  await expect(fin.getByTestId("guide-cta")).toHaveAttribute("href", "/para-complejos");
  await expect(fin.getByRole("button", { name: "Seguir explorando" })).toBeVisible();
  await expect(fin.getByRole("button", { name: "Repetir recorrido" })).toBeVisible();
  await expect(fin.getByRole("button", { name: "Reiniciar demostración" })).toBeVisible();

  const done = (await guideState(page)).completed as string[];
  expect(done).toEqual(expect.arrayContaining(["inicio", "calendario", "manual", "jugador", "transferencia", "saldo", "finanzas", "estadisticas", "clientes", "config", "exportar"]));
  await fin.getByRole("button", { name: "Seguir explorando" }).click();
  await expect(page.getByTestId("guide-final")).toHaveCount(0);

  // La seña no se contó dos veces: cobrado = seña + saldo de LA reserva (el precio total).
  const st = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY);
  const b = Object.values(st.overlay.bookings as Record<string, { code: string; id: string; priceAmount: number }>).find((x) => x.code === code)!;
  const pays = Object.values(st.overlay.payments as Record<string, { bookingId: string; amount: number; kind: string }>).filter((p) => p.bookingId === b.id);
  expect(pays.reduce((a, p) => a + p.amount, 0)).toBe(b.priceAmount);

  expect(apiCalls(reqs)).toEqual([]);
  expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
  expect(foreign(reqs).filter((r) => !/para-complejos/.test(r))).toEqual([]);
});

test("pausar, reanudar y persistir: el progreso sobrevive a una recarga y el menú muestra las etapas", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  await next(page); await next(page); await stepIs(page, "cal-1");
  await card(page).getByRole("button", { name: "Pausar recorrido" }).click();
  await expect(card(page)).toHaveCount(0);
  await page.reload();
  await expect(card(page)).toHaveCount(0);
  await page.getByTestId("guide-menu-button").click();
  await expect(page.getByTestId("guide-stages").locator("li[data-done='true']")).toHaveCount(1);
  await page.getByTestId("guide-continue").click();
  await stepIs(page, "cal-1");
  await card(page).getByRole("button", { name: "Anterior" }).click();
  await stepIs(page, "inicio-2");
  await card(page).getByRole("button", { name: "Salir del recorrido" }).click();
  await expect(card(page)).toHaveCount(0);
  expect((await guideState(page)).free).toBe(false);
});

test("omitir un paso de acción no bloquea; reiniciar la guía no borra las reservas; el reinicio completo borra todo", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  for (const id of ["inicio-2", "cal-1", "cal-2"]) { await next(page); await stepIs(page, id); }
  await card(page).getByRole("button", { name: "Omitir paso" }).click();
  await stepIs(page, "man-1");

  // Una reserva hecha por el visitante sobrevive al reinicio de la guía.
  await page.goto(`${P}/calendario?nueva=1`);
  await stepIs(page, "man-1");
  const before = (await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY)).overlay.bookings;
  await page.getByTestId("guide-menu-button").click();
  await page.getByTestId("guide-reset").click();
  await expect(card(page)).toHaveCount(0);
  expect(await guideState(page)).toBeNull();
  expect((await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY)).overlay.bookings).toEqual(before);

  // Reinicio completo de la demo: también desaparece el estado de la guía.
  await page.goto("/demo");
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  await page.getByRole("button", { name: "Reiniciar demo" }).click();
  await page.getByRole("button", { name: "Sí, reiniciar" }).click();
  await expect(page.getByRole("dialog", { name: "¿Reiniciar la demo?" })).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  expect(await guideState(page)).toBeNull();
});

test("exploración libre: se recuerda y el acceso directo como administrador o jugador sigue funcionando", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("explore-free").click();
  await page.waitForURL(`**${P}`);
  await expect(card(page)).toHaveCount(0);
  expect((await guideState(page)).free).toBe(true);
  await page.goto("/demo");
  await expect(page.getByTestId("enter-admin")).toBeVisible();
  await expect(page.getByTestId("enter-player")).toBeVisible();
  for (const t of ["Sin necesidad de registrarte.", "Datos completamente ficticios.", "Sin pagos reales.", "Podés reiniciar la demostración cuando quieras."]) await expect(page.getByText(t, { exact: true })).toBeVisible();
});

test("guía contextual: el «?» abre la ayuda de la pantalla actual y explica sus 4 puntos", async ({ page }) => {
  await fresh(page);
  await page.goto(`${P}/finanzas`);
  await page.getByTestId("guide-help").click();
  await expect(card(page)).toContainText("Finanzas: para qué sirve");
  for (const t of ["Qué podés hacer", "Qué ganás", "Cómo se hace"]) { await next(page); await expect(card(page)).toContainText(t); }
  await card(page).getByRole("button", { name: "Terminar" }).click();
  await expect(card(page)).toHaveCount(0);
  expect((await guideState(page)).modulesDone).toContain("finanzas");
});

test("teclado y accesibilidad: Escape pausa, las flechas navegan y los controles tienen nombre", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  await expect(card(page)).toHaveAttribute("role", "dialog");
  await expect(card(page).getByRole("heading", { level: 2 })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await stepIs(page, "inicio-2");
  await page.keyboard.press("ArrowLeft");
  await stepIs(page, "inicio-1");
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guía interactiva" })).toBeVisible();
});

test("un paso que ya no se puede completar se explica, ofrece alternativa y permite omitir o reiniciar", async ({ page }) => {
  await fresh(page);
  await expect(page.getByTestId("guide-menu-button")).toBeVisible(); // la guía ya terminó de cargar su estado
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 1, mode: "running", tour: "main", step: 11, completed: [], modulesDone: [], free: false, finished: false, refs: { playerCode: "NOEXISTE" } })), GKEY);
  await page.goto(`${P}/transferencias`);
  await stepIs(page, "tr-1");
  await expect(page.getByTestId("guide-blocked")).toContainText("No encontramos la reserva");
  await expect(card(page).getByRole("button", { name: /Usar otra transferencia informada|Ir a la página pública/ })).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Reiniciar la demostración" })).toBeVisible();
  await card(page).getByRole("button", { name: "Omitir paso" }).click();
  await stepIs(page, "tr-2");
});

test("@mobile la tarjeta es una hoja inferior, entra en pantalla y no tapa los controles", async ({ page, isMobile }) => {
  test.skip(!isMobile, "solo en el perfil móvil");
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  const vp = page.viewportSize()!;
  // El desplazamiento hacia el elemento resaltado es animado: esperar a que termine antes de medir.
  await expect.poll(async () => {
    const a = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(150);
    return a === (await page.evaluate(() => window.scrollY));
  }).toBe(true);
  const box = (await card(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  expect(box.height).toBeLessThanOrEqual(vp.height * 0.6);
  for (const name of ["Anterior", "Siguiente", "Pausar recorrido", "Salir del recorrido"]) {
    const b = (await card(page).getByRole("button", { name }).boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(30);
  }
  // El elemento resaltado queda visible por encima de la tarjeta.
  const kpis = (await page.locator('[data-tour="dash-kpis"]').boundingBox())!;
  expect(kpis.y + Math.min(kpis.height, 40)).toBeLessThan(box.y);
  // La página sigue pudiendo desplazarse (sin bloqueo de scroll).
  const y0 = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(y0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("@mobile en todos los pasos la tarjeta cabe, Pausar y Salir son tocables y el último control del formulario es alcanzable", async ({ page, isMobile }) => {
  test.setTimeout(120_000);
  test.skip(!isMobile, "solo en el perfil móvil");
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  const vp = page.viewportSize()!;
  // Recorre los pasos con «Siguiente»/«Omitir paso» y verifica en cada uno que nada quede tapado ni fuera de pantalla.
  for (let i = 0; i < 40; i++) {
    if (await page.getByTestId("guide-cta").count()) break;
    const c = card(page);
    await c.waitFor();
    const box = (await c.boundingBox())!;
    expect(box.y + box.height, "la tarjeta cabe en la pantalla").toBeLessThanOrEqual(vp.height);
    expect(box.height, "la tarjeta no ocupa más del 60 % de la pantalla").toBeLessThanOrEqual(vp.height * 0.6 + 1);
    for (const name of ["Pausar recorrido", "Salir del recorrido"]) {
      const hit = await c.getByRole("button", { name }).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !!top && (top === el || el.contains(top));
      });
      expect(hit, `${name} se puede tocar en ${await c.getAttribute("data-step")}`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await c.getByRole("button", { name: /^(Siguiente|Omitir paso|Terminar)$/ }).first().click();
    await page.waitForTimeout(150);
  }
  await expect(page.getByTestId("guide-cta")).toBeVisible();
});

test("@mobile se puede salir y pausar desde la tarjeta, y completar la reserva manual sin que la tarjeta tape el botón", async ({ page, isMobile }) => {
  test.setTimeout(90_000);
  test.skip(!isMobile, "solo en el perfil móvil");
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  await card(page).getByRole("button", { name: "Siguiente" }).click();
  await stepIs(page, "inicio-2");
  await card(page).getByRole("button", { name: "Siguiente" }).click();
  await stepIs(page, "cal-1");
  await card(page).getByRole("button", { name: "Siguiente" }).click();
  await stepIs(page, "cal-2");
  await card(page).getByRole("button", { name: "Omitir paso" }).click();
  await stepIs(page, "man-1");
  const form = page.locator('[data-tour="manual-form"]');
  await expect(form).toBeVisible();
  await card(page).getByRole("button", { name: "Completar con datos ficticios" }).click();
  // Clic real (sin force): si la tarjeta tapara el botón, Playwright fallaría por interceptación.
  await form.getByRole("button", { name: "Registrar reserva" }).click();
  // Pausar y luego salir, con la guía ya en otro paso o en el mismo.
  await card(page).getByRole("button", { name: "Pausar recorrido" }).click();
  await expect(card(page)).toHaveCount(0);
  await page.getByTestId("guide-menu-button").click();
  await page.getByTestId("guide-continue").click();
  await card(page).waitFor();
  await card(page).getByRole("button", { name: "Salir del recorrido" }).click();
  await expect(card(page)).toHaveCount(0);
});

test("la guía no deja rastro fuera de /demo: claves propias, sin elementos de guía y sin estilos residuales en el producto real", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("start-tour").click();
  await stepIs(page, "inicio-1");
  await card(page).getByRole("button", { name: "Siguiente" }).click();
  // Todas las claves que escribió la demo (incluida la de la guía) viven bajo el espacio de nombres de la demo.
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).toContain(GKEY);
  expect(keys.every((k) => k.startsWith("turnup-demo:"))).toBe(true);
  // Las páginas del producto real no tienen guía ni modifican nada de la página.
  for (const url of ["/explorar", "/para-complejos"]) {
    const reqs = track(page);
    await page.goto(url);
    await expect(page.locator("[data-guide-root]")).toHaveCount(0);
    await expect(page.getByTestId("guide-card")).toHaveCount(0);
    expect(await page.evaluate(() => document.body.style.paddingBottom + document.documentElement.style.scrollPaddingBottom)).toBe("");
    expect(apiCalls(reqs).filter((r) => r.startsWith("POST"))).toEqual([]);
  }
  // El producto real no lee ni escribe la clave de la guía: sigue intacta en su espacio de nombres.
  expect(await page.evaluate((k) => localStorage.getItem(k) !== null, GKEY)).toBe(true);
});
