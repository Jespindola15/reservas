import { expect, test, type Page } from "@playwright/test";
import { inDays, nextSunday, nowMs } from "./clock";
import { apiCalls, foreign, fresh, KEY, P, track } from "./helpers";

test.beforeEach(async ({ page }) => { await fresh(page); });

const dayUrl = (date: string) => `${P}/calendario?view=day&date=${date}`;

/**
 * Abre el calendario de un día y espera a que la página esté estable. El panel se dibuja en el cliente cuando carga el estado
 * local y su CSS se inyecta en ese momento: durante un instante pueden verse a la vez la agenda (lista) y la grilla, y entonces
 * un mismo horario libre aparece dos veces. Se espera a que los controles estén y a que la agenda quede oculta por la hoja de estilos.
 */
async function gotoDay(page: Page, date: string) {
  await page.goto(dayUrl(date));
  // Sin depender del nombre de las clases CSS (cambia según el empaquetador: webpack o Turbopack).
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator('[class*="agendaOnly"]:visible')).toHaveCount(0);
}

const addMin = (t: string, m: number) => { const [h, mm] = t.split(":").map(Number); const x = h! * 60 + mm! + m; return `${String(Math.floor(x / 60) % 24).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

/** Horas de inicio libres de una cancha tales que el turno de 90 min entra completo (sin chocar con otro). */
async function startable(page: Page, court: string) {
  await expect(page.locator("[data-court-id]").first()).toBeVisible();
  const times = await page.locator(`a[aria-label^="Reservar ${court} a las"]:visible`).evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")!.split("a las ")[1]!));
  const set = new Set(times);
  const ok = times.filter((t) => set.has(addMin(t, 30)) && set.has(addMin(t, 60)));
  expect(ok.length, `sin horarios libres en ${court}`).toBeGreaterThan(3);
  return ok;
}

/** Crea una reserva manual desde el calendario (celda libre). Devuelve la hora y el enlace al detalle. */
async function manual(page: Page, o: { date: string; court: string; name: string; nth?: number; accept?: (time: string, free: string[]) => boolean }) {
  await gotoDay(page, o.date);
  const all = [...new Set(await startable(page, o.court))];
  // `accept` permite exigir una condición extra al horario (p. ej. que haya otro turno libre más tarde).
  const ok = o.accept ? all.filter((t) => o.accept!(t, all)) : all;
  expect(ok.length, `sin horarios que cumplan la condición en ${o.court}`).toBeGreaterThan(0);
  // Las celdas libres del calendario son de 30 min, pero un turno solo es válido si cae en la grilla de la cancha
  // (que depende del día: horario de apertura y reservas existentes). Se prueban candidatos hasta que la demo acepte uno;
  // los inválidos deben ser rechazados con un aviso claro (eso también se verifica).
  const first = Math.min((o.nth ?? 0) * 6, ok.length - 1);
  let time = "";
  for (const candidate of [...ok.slice(first), ...ok.slice(0, first)]) {
    await gotoDay(page, o.date);
    await page.locator(`a[aria-label="Reservar ${o.court} a las ${candidate}"]:visible`).click();
    await page.locator('input[name="name"]').fill(o.name);
    await page.locator('input[name="phone"]').fill(`DEMO ${Math.floor(1000 + Math.random() * 9000)}`);
    await page.getByRole("button", { name: "Registrar reserva" }).click();
    const done = page.getByText(/Reserva registrada \(código/).first();
    const rejected = page.getByRole("alert").filter({ hasText: /no corresponde a un turno válido/ });
    await expect(done.or(rejected).first()).toBeVisible();
    if (await done.isVisible()) { time = candidate; break; }
  }
  expect(time, `ningún horario libre de ${o.court} fue aceptado`).not.toBe("");
  await page.goto(`${P}/reservas?q=${encodeURIComponent(o.name)}`);
  const link = page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first();
  await expect(link).toBeVisible();
  return { time, href: (await link.getAttribute("href"))! };
}

test("acceso sin sesión, bienvenida y navegación del panel sin peticiones reales", async ({ page, context }) => {
  const reqs = track(page);
  expect(await context.cookies()).toEqual([]);
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Tu complejo. Todo bajo control." })).toBeVisible();
  await expect(page.getByText("Sin registro. Sin pagos reales. Datos ficticios.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Explorar panel administrativo/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Simular una reserva/ })).toBeVisible();
  await page.getByTestId("enter-admin").click();
  await expect(page).toHaveURL(/\/demo\/panel$/);
  for (const [name, url] of [["Calendario", "calendario"], ["Reservas", "reservas"], ["Transferencias", "transferencias"], ["Clientes", "clientes"], ["Configuración", "configuracion"]] as const) {
    await page.getByRole("complementary").getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(new RegExp(`/demo/panel/${url}`));
  }
  await page.goto(`${P}/finanzas`);
  // E4: Finanzas ya es un módulo completo (antes mostraba el aviso de "no incluido").
  await expect(page.getByRole("heading", { name: "Finanzas", level: 1 })).toBeVisible();
  await expect(page.getByText("no está incluido")).toHaveCount(0);
  expect(apiCalls(reqs)).toEqual([]);
  expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
  expect(foreign(reqs)).toEqual([]);
  expect(await context.cookies()).toEqual([]);
});

test("reserva manual: se ve en calendario y listado, impide superposición y persiste tras recargar", async ({ page }) => {
  const date = inDays(10);
  const a = await manual(page, { date, court: "Pádel 1", name: "Cliente Uno Demo" });
  // la celda ya no figura libre y la reserva aparece en el calendario del día
  await gotoDay(page, date);
  await expect(page.locator(`a[aria-label="Reservar Pádel 1 a las ${a.time}"]:visible`)).toHaveCount(0);
  await expect(page.locator("[data-booking-id]", { hasText: "Cliente Uno Demo" })).toHaveCount(1);
  // segunda reserva en el mismo turno: el formulario manual rechaza
  await page.goto(`${P}/calendario?view=day&date=${date}&nueva=1&court=ct-padel-1&time=${a.time}`);
  await page.locator('input[name="name"]').fill("Cliente Dos Demo");
  await page.locator('input[name="phone"]').fill("DEMO 5678");
  await page.getByRole("button", { name: "Registrar reserva" }).click();
  await expect(page.getByText(/Reserva registrada/)).toHaveCount(0);
  await expect(page.getByText(/ya no está disponible|ocupad|no corresponde|superpon/i).first()).toBeVisible();
  await page.goto(`${P}/reservas?q=Cliente+Dos`);
  await expect(page.getByText("Cliente Dos Demo")).toHaveCount(0);
  await page.reload();
  await page.goto(`${P}/reservas?q=Cliente+Uno`);
  await expect(page.getByText("Cliente Uno Demo").first()).toBeVisible();
});

test("reprogramar desde el detalle: mueve el turno, libera el anterior, valida superposición y persiste", async ({ page }) => {
  const date = inDays(11);
  const a = await manual(page, { date, court: "Pádel 2", name: "Mover Uno Demo", nth: 0 });
  const b = await manual(page, { date, court: "Pádel 2", name: "Mover Dos Demo", nth: 1 });
  expect(a.time).not.toBe(b.time);
  // a una hora ocupada por la otra reserva: error y nada cambia
  await page.goto(a.href);
  const form = page.locator("section", { has: page.getByRole("heading", { name: "Reprogramar" }) });
  await form.locator('input[name="time"]').fill(b.time);
  await form.getByRole("button", { name: "Mover reserva" }).click();
  await page.getByRole("button", { name: "Mover reserva" }).last().click();
  await expect(page.getByText(/ya no está disponible|superpon|ocupad/i).first()).toBeVisible();
  await gotoDay(page, date);
  await expect(page.locator(`a[aria-label="Reservar Pádel 2 a las ${a.time}"]:visible`)).toHaveCount(0);
  // a una hora libre: se mueve, el turno viejo queda libre y el nuevo ocupado
  await gotoDay(page, date);
  const freeTimes = await startable(page, "Pádel 2");
  // Destino alineado a la grilla de 90 min: a partir de un turno válido (a.time), los múltiplos de 90 min también lo son.
  // (Una celda libre de 30 min cualquiera puede caer fuera de la grilla, según el día.)
  const target = [3, 4, 5, 6, 7, 8].map((k) => addMin(a.time, 90 * k)).find((t) => freeTimes.includes(t))!;
  expect(target, "sin un turno libre alineado a la grilla para reprogramar").toBeTruthy();
  await page.goto(a.href);
  const f2 = page.locator("section", { has: page.getByRole("heading", { name: "Reprogramar" }) });
  await f2.locator('input[name="time"]').fill(target);
  await f2.getByRole("button", { name: "Mover reserva" }).click();
  await page.getByRole("button", { name: "Mover reserva" }).last().click();
  await expect(page.getByText("Reserva reprogramada.").first()).toBeVisible();
  await gotoDay(page, date);
  await expect(page.locator(`a[aria-label="Reservar Pádel 2 a las ${a.time}"]:visible`)).toHaveCount(1);
  await expect(page.locator(`a[aria-label="Reservar Pádel 2 a las ${target}"]:visible`)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(`a[aria-label="Reservar Pádel 2 a las ${target}"]:visible`)).toHaveCount(0);
});

test("reprogramar arrastrando el turno en el calendario diario", async ({ page }) => {
  const date = inDays(20);
  const a = await manual(page, { date, court: "Pádel 3", name: "Arrastre Demo", accept: (t, free) => free.includes(addMin(t, 180)) });
  await gotoDay(page, date);
  const card = page.locator("[data-booking-id]", { hasText: "Arrastre Demo" }).first();
  await expect(card).toBeVisible();
  const freeTimes = await startable(page, "Pádel 3");
  const targetTime = addMin(a.time, 180); // siguiente turno de la grilla de 90 min, dejando uno libre en el medio
  expect(freeTimes).toContain(targetTime);
  const target = page.locator(`a[aria-label="Reservar Pádel 3 a las ${targetTime}"]:visible`);
  const from = (await card.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + 40, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 10, { steps: 25 });
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: "Confirmar cambio de horario" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Mover", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(`a[aria-label="Reservar Pádel 3 a las ${a.time}"]:visible`)).toHaveCount(1);
  await expect(page.locator(`a[aria-label="Reservar Pádel 3 a las ${targetTime}"]:visible`)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(`a[aria-label="Reservar Pádel 3 a las ${a.time}"]:visible`)).toHaveCount(1);
});

test("arrastrar sobre un turno ocupado no mueve nada", async ({ page }) => {
  const date = inDays(13);
  // Pantalla alta: el calendario de los viernes/sábados llega hasta las 02:00 y el arrastre necesita ver origen y destino a la vez.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await manual(page, { date, court: "Pádel 1", name: "Origen Demo", nth: 0 });
  await manual(page, { date, court: "Pádel 1", name: "Destino Demo", nth: 1 });
  await gotoDay(page, date);
  const src = page.locator("[data-booking-id]", { hasText: "Origen Demo" }).first();
  const dst = page.locator("[data-booking-id]", { hasText: "Destino Demo" }).first();
  const a = (await src.boundingBox())!, b = (await dst.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + 40, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + 10, { steps: 20 });
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: "Confirmar cambio de horario" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Mover", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: /ya no está disponible|superpon|ocupad|válido|Otra reserva|choca/i }).first()).toBeVisible();
  await page.reload();
  await expect(src).toBeVisible();
  await expect(dst).toBeVisible();
});

test("turnos fijos: crear, ver ocurrencias, detectar conflictos y cancelar la serie", async ({ page }) => {
  test.setTimeout(90_000);
  const startsOn = inDays(14);
  const endsOn = inDays(14 + 21);
  // Primer turno de la grilla de Pádel 4 en esa fecha (turnos de 90 min desde la apertura; la apertura depende del día:
  // 08:00 de lunes a sábado y 09:00 los domingos). En una fecha futura sin reservas la primera celda libre es la apertura.
  await gotoDay(page, startsOn);
  await expect(page.locator("[data-court-id]").first()).toBeVisible();
  const startTime = (await page.locator('a[aria-label^="Reservar Pádel 4 a las"]:visible').first().getAttribute("aria-label"))!.split("a las ")[1]!;
  expect(startTime).toMatch(/^\d{2}:\d{2}$/);
  await expect(page.locator(`a[aria-label="Reservar Pádel 4 a las ${startTime}"]:visible`)).toHaveCount(1);
  const fill = async (name: string) => {
    await page.goto(`${P}/reservas/fijos`);
    await page.locator('input[name="name"]').fill(name);
    await page.locator('input[name="phone"]').fill(`DEMO ${Math.floor(1000 + Math.random() * 9000)}`);
    await page.locator('select[name="courtId"]').selectOption({ label: "Pádel 4" });
    await page.locator('input[name="startsOn"]').fill(startsOn);
    await page.locator('input[name="endsOn"]').fill(endsOn);
    await page.locator('input[name="startTime"]').fill(startTime);
    await page.getByRole("button", { name: "Revisar disponibilidad" }).click();
  };
  // paso 1: revisar → muestra las fechas
  await fill("Serie Uno Demo");
  await expect(page.getByText(/Fechas \(\d+ libres de \d+\)/)).toBeVisible();
  // paso 2: confirmar → crea las reservas
  await page.getByRole("button", { name: "Confirmar turno fijo" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Turno fijo creado: \d+ reservas?\./ }).first()).toBeVisible();
  await page.goto(`${P}/reservas/fijos`);
  const row = page.locator("tr", { hasText: "Serie Uno Demo" });
  await expect(row).toHaveCount(1);
  // las ocurrencias existen como reservas y ocupan el calendario
  await page.goto(`${P}/reservas?q=Serie+Uno`);
  await expect(page.locator('main a[href^="/demo/panel/reservas/"]:visible').first()).toBeVisible();
  expect(await page.locator('table a[href^="/demo/panel/reservas/"]:visible').count()).toBeGreaterThanOrEqual(3);
  // una segunda serie en el mismo horario: todas las fechas figuran ocupadas y no se puede confirmar
  await fill("Serie Dos Demo");
  await expect(page.getByText("Ocupado").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar turno fijo" })).toBeDisabled();
  await page.goto(`${P}/reservas?q=Serie+Dos`);
  await expect(page.getByText("Serie Dos Demo")).toHaveCount(0);
  // cancelar la serie: se cancelan las reservas futuras
  await page.goto(`${P}/reservas/fijos`);
  await page.locator("tr", { hasText: "Serie Uno Demo" }).getByRole("button", { name: "Cancelar serie" }).click();
  await page.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(page.locator("tr", { hasText: "Serie Uno Demo" })).toHaveCount(0);
  await page.reload();
  await expect(page.locator("tr", { hasText: "Serie Uno Demo" })).toHaveCount(0);
  await gotoDay(page, startsOn);
  await expect(page.locator(`a[aria-label="Reservar Pádel 4 a las ${startTime}"]:visible`)).toHaveCount(1);
});

test("cancha: editar datos se refleja en la oferta pública y persiste", async ({ page }) => {
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Fútbol 5 Norte/ }).first().click();
  await expect(page.getByRole("heading", { name: "Datos de la cancha" })).toBeVisible();
  const name = "Fútbol 5 Norte";
  await page.locator("section", { has: page.getByRole("heading", { name: "Datos de la cancha" }) }).locator('input[name="name"]').fill(`${name} Editada`);
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cancha actualizada.").first()).toBeVisible();
  await page.goto(`${P}/canchas`);
  await expect(page.getByText(`${name} Editada`).first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: `${name} Editada` })).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("public-court").filter({ hasText: `${name} Editada` })).toHaveCount(1);
});

test("cancha: crear, desactivar (desaparece de la oferta), activar y eliminar sin historial", async ({ page }) => {
  await page.goto(`${P}/canchas`);
  await page.locator('input[name="name"]').fill("Cancha E2E");
  await page.locator('select[name="sport"]').selectOption("PADEL");
  await page.locator('input[name="basePrice"]').fill("18000");
  await page.getByRole("button", { name: "Crear cancha" }).click();
  await expect(page.getByText(/Cancha creada/).first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: "Cancha E2E" })).toHaveCount(1);
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Cancha E2E/ }).click();
  await page.getByRole("button", { name: "Desactivar" }).click();
  await page.getByRole("button", { name: "Desactivar" }).last().click();
  await expect(page.getByText("Inactiva").first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: "Cancha E2E" })).toHaveCount(0);
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Cancha E2E/ }).click();
  await page.getByRole("button", { name: "Activar" }).click();
  await expect(page.getByText("Activa", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Eliminar" }).click();
  await page.getByRole("button", { name: "Eliminar" }).last().click();
  await expect(page).toHaveURL(/\/demo\/panel\/canchas$/);
  await expect(page.getByText("Cancha E2E")).toHaveCount(0);
});

test("precios: una tarifa nueva cambia el precio que ve el jugador y quitarla lo restituye", async ({ page }) => {
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Pádel 1/ }).first().click();
  const tarifas = page.locator("section", { has: page.getByRole("heading", { name: "Tarifas" }) });
  await tarifas.getByText("+ Agregar tarifa").click();
  await tarifas.locator('input[name="amount"]').fill("1234");
  await tarifas.getByRole("button", { name: "Agregar tarifa" }).click();
  await expect(tarifas.getByText(/1\.234/).first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: "Pádel 1" }).first()).toContainText("1.234");
  await page.reload();
  await expect(page.getByTestId("public-court").filter({ hasText: "Pádel 1" }).first()).toContainText("1.234");
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Pádel 1/ }).first().click();
  const tarifasSection = page.locator("section", { has: page.getByRole("heading", { name: "Tarifas" }) });
  await tarifasSection.locator("tr", { hasText: "1.234" }).getByRole("button", { name: "Quitar" }).click();
  // esperar el efecto antes de navegar: salir de la página con la escritura en curso la cancelaría
  await expect(tarifasSection.locator("tr", { hasText: "1.234" })).toHaveCount(0);
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: "Pádel 1" }).first()).not.toContainText("1.234");
});

test("horario semanal: cerrar el domingo se refleja en el calendario y en la oferta pública", async ({ page }) => {
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Pádel 4/ }).first().click();
  const sched = page.locator("section", { has: page.getByRole("heading", { name: "Horario semanal" }) });
  await sched.locator('input[name="open_7"]').uncheck();
  await sched.getByRole("button", { name: "Guardar horario" }).click();
  await expect(page.getByText("Horario guardado.").first()).toBeVisible();
  // próximo domingo
  const sunday = nextSunday();
  await gotoDay(page, sunday);
  await expect(page.locator('a[aria-label^="Reservar Pádel 4 a las"]:visible')).toHaveCount(0);
  await expect(page.locator('a[aria-label^="Reservar Pádel 1 a las"]:visible').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('a[aria-label^="Reservar Pádel 4 a las"]:visible')).toHaveCount(0);
});

test("feriado: cerrar un día quita los horarios del calendario y de la oferta pública", async ({ page }) => {
  await page.goto(`${P}/horarios`);
  const date = inDays(6);
  const card = page.locator("section", { has: page.getByRole("heading", { name: "Feriados y días especiales" }) });
  await card.locator('input[name="date"]').fill(date);
  await card.locator('input[name="reason"]').fill("Cierre de prueba E2E");
  await card.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("Cierre de prueba E2E").first()).toBeVisible();
  await gotoDay(page, date);
  await expect(page.locator('a[aria-label^="Reservar"]:visible')).toHaveCount(0);
  await page.goto("/demo/complejo");
  await page.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(6).click();
  await expect(page.getByText(/cerrada|No quedan turnos libres|No hay canchas/).first()).toBeVisible();
});

test("seña: registrar y ver el saldo en el detalle, en el cliente y persistir", async ({ page }) => {
  const date = inDays(15);
  const a = await manual(page, { date, court: "Pádel 1", name: "Seña Demo Cliente" });
  await page.goto(a.href);
  await expect(page.getByText(/Todavía no se registraron pagos/)).toBeVisible();
  await page.getByText("Registrar otro pago (seña, pago parcial o devolución)").click();
  await page.locator('select[name="kind"]').selectOption("DEPOSIT");
  await page.locator('input[name="amount"]').fill("5000");
  await page.getByRole("button", { name: "Registrar", exact: true }).click();
  await expect(page.getByText("Pago registrado.").first()).toBeVisible();
  await expect(page.getByText(/Saldo pendiente/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Seña/).first()).toBeVisible();
  await expect(page.getByText(/Todavía no se registraron pagos/)).toHaveCount(0);
  // la seña no se puede duplicar
  await page.getByText("Registrar otro pago (seña, pago parcial o devolución)").click();
  await page.locator('select[name="kind"]').selectOption("DEPOSIT");
  await page.locator('input[name="amount"]').fill("1000");
  await page.getByRole("button", { name: "Registrar", exact: true }).click();
  await expect(page.getByText(/Ya se registró la seña/).first()).toBeVisible();
});

test("cobrar el saldo deja la reserva totalmente pagada", async ({ page }) => {
  const a = await manual(page, { date: inDays(16), court: "Pádel 2", name: "Saldo Demo Cliente" });
  await page.goto(a.href);
  await page.getByRole("button", { name: /Marcar como totalmente pagado/ }).first().click();
  await page.getByRole("button", { name: /^Registrar \$/ }).click();
  await expect(page.getByText(/totalmente pagada|Saldo registrado/i).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /Marcar como totalmente pagado/ })).toHaveCount(0);
});

test("notas del cliente: se guardan, persisten y se ven al recargar", async ({ page }) => {
  await page.goto(`${P}/clientes`);
  await page.locator('a[href^="/demo/panel/clientes/"]').first().click();
  const notes = `Prefiere turno noche ${nowMs()}`;
  await page.locator('textarea[name="notes"]').fill(notes);
  await page.getByRole("button", { name: "Guardar observaciones" }).click();
  await expect(page.getByText("Observaciones guardadas.").first()).toBeVisible();
  await page.reload();
  await expect(page.locator('textarea[name="notes"]')).toHaveValue(notes);
  // no existe alta/edición de clientes (el producto real crea clientes desde las reservas)
  await page.goto(`${P}/clientes`);
  await expect(page.getByRole("button", { name: /Nuevo cliente/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Nuevo cliente/ })).toHaveCount(0);
});

test("cancelar una reserva la marca cancelada, libera el turno y se refleja en el calendario", async ({ page }) => {
  const date = inDays(17);
  const a = await manual(page, { date, court: "Pádel 3", name: "Cancelar Demo" });
  await gotoDay(page, date);
  await expect(page.locator(`a[aria-label="Reservar Pádel 3 a las ${a.time}"]:visible`)).toHaveCount(0);
  await page.goto(a.href);
  const cancel = page.getByRole("button", { name: "Cancelar reserva" });
  await expect(cancel).toBeVisible();
  await cancel.click();
  await page.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(page.getByText(/Reserva cancelada/).first()).toBeVisible();
  await expect(page.locator("main :visible").getByText("Cancelada", { exact: true }).first()).toBeVisible();
  await gotoDay(page, date);
  await expect(page.locator(`a[aria-label="Reservar Pádel 3 a las ${a.time}"]:visible`)).toHaveCount(1);
  await page.reload();
  await expect(page.locator(`a[aria-label="Reservar Pádel 3 a las ${a.time}"]:visible`)).toHaveCount(1);
});

test("estado: JSON bajo la clave de la demo; reinicio y navegadores independientes", async ({ page, browser }) => {
  await manual(page, { date: inDays(18), court: "Pádel 1", name: "Persistente Demo" });
  const raw = await page.evaluate((k) => localStorage.getItem(k), KEY);
  expect(raw).toBeTruthy();
  expect(JSON.parse(raw!).schemaVersion).toBeGreaterThanOrEqual(2);
  const other = await browser.newContext({ locale: "es-AR" });
  const p2 = await other.newPage();
  await p2.goto(`${P}/reservas?q=Persistente`);
  await expect(p2.getByText("Persistente Demo")).toHaveCount(0);
  await other.close();
  await page.getByRole("button", { name: /Reiniciar demo/ }).click();
  await page.getByRole("button", { name: "Sí, reiniciar" }).click();
  await expect(page.getByRole("dialog", { name: "¿Reiniciar la demo?" })).toHaveCount(0); // el reinicio terminó (el diálogo se cierra al finalizar)
  await page.goto(`${P}/reservas?q=Persistente`);
  await expect(page.getByText("Persistente Demo")).toHaveCount(0);
});

test("varias pestañas comparten estado", async ({ page, context }) => {
  const p2 = await context.newPage();
  await p2.goto(`${P}/reservas`);
  await manual(page, { date: inDays(19), court: "Pádel 2", name: "Multi Pestaña Demo" });
  await p2.goto(`${P}/reservas?q=Multi+Pesta`);
  await expect(p2.getByText("Multi Pestaña Demo").first()).toBeVisible();
});

test("@mobile navegación móvil del panel", async ({ page }) => {
  await page.goto(P);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Calendario" }).locator("visible=true").first().click();
  await expect(page).toHaveURL(/calendario/);
  await expect(page.getByRole("heading", { level: 1, name: /de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});
