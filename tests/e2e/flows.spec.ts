import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { totp } from "../support/totp";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { E2E_ENV } from "../../playwright.config";
import { SA_STATE_FILE } from "./state";
import { resetRateLimits } from "./reset-limits";

const OWNER_PW = E2E_ENV.SEED_OWNER_PASSWORD;

// Cada prueba simula un cliente con IP propia (detrás de un proxy confiable).
test.beforeEach(async ({ context }, info) => {
  await resetRateLimits();
  let h = 0;
  for (const ch of `${info.project.name}:${info.title}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  await context.setExtraHTTPHeaders({ "x-real-ip": `10.${(h >> 16) & 255}.${(h >> 8) & 255}.${(h & 253) + 1}` });
});

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Ingresar" }).click();
}

// ---- Superadmin con verificación en dos pasos (obligatoria desde la Fase 3.1) ----
// El secreto TOTP y la última ventana usada se guardan en un archivo de la corrida (lo borra
// global-setup), no en memoria: si una prueba falla, Playwright reinicia el proceso de pruebas y
// la memoria se pierde, mientras que la base conserva el segundo factor ya activado. Esa pérdida
// era la causa de las fallas en cadena de las pruebas del superadministrador (Etapa D).
type SaState = { secret: string | null; lastWindow: number };
const readSa = (): SaState => (existsSync(SA_STATE_FILE) ? JSON.parse(readFileSync(SA_STATE_FILE, "utf8")) : { secret: null, lastWindow: -1 });
const writeSa = (st: SaState) => writeFileSync(SA_STATE_FILE, JSON.stringify(st));
/** Código TOTP de una ventana nueva (no reutiliza el último código usado, ni entre procesos). */
async function freshTotp(page: Page) {
  const st = readSa();
  if (!st.secret) throw new Error("No hay secreto TOTP del superadministrador guardado en esta corrida");
  while (Math.floor(Date.now() / 30_000) <= st.lastWindow) await page.waitForTimeout(1000);
  writeSa({ ...st, lastWindow: Math.floor(Date.now() / 30_000) });
  return totp(st.secret);
}
async function loginSuperadmin(page: Page) {
  await login(page, "superadmin@example.com", E2E_ENV.SEED_SUPERADMIN_PASSWORD);
  const code = page.getByLabel("Código de verificación");
  await Promise.race([page.waitForURL("**/panel"), code.waitFor()]);
  if (await code.isVisible()) {
    await code.fill(await freshTotp(page));
    await page.getByRole("button", { name: "Verificar" }).click();
    await page.waitForURL("**/panel");
  }
  await page.goto("/admin");
  if (page.url().includes("/admin/seguridad")) {
    // Alta del segundo factor por la interfaz real.
    await page.getByLabel("Contraseña actual").fill(E2E_ENV.SEED_SUPERADMIN_PASSWORD);
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByText("¿No podés escanear?").click();
    writeSa({ ...readSa(), secret: (await page.locator("details code").innerText()).trim() });
    await page.getByLabel("Ya guardé mis códigos de respaldo").check();
    await page.getByLabel("Código de 6 dígitos").fill(await freshTotp(page));
    await page.getByRole("button", { name: "Activar verificación en dos pasos" }).click();
    await page.waitForURL("**/admin");
  }
}

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(Date.now() + 86_400_000));
}

/** Reserva por la API pública (como lo haría el navegador) y devuelve la respuesta. */
async function apiBook(request: APIRequestContext, slug: string, courtIndex: number, n: number, duration = 60) {
  const avail = await (await request.get(`/api/public/${slug}/availability?date=${tomorrow()}&duration=${duration}`)).json();
  const court = avail.courts[courtIndex];
  const slot = court.slots.filter((s: { available: boolean }) => s.available).at(-1 - n);
  const res = await request.post(`/api/public/${slug}/bookings`, {
    data: {
      courtId: court.id,
      startsAt: slot.startsAt,
      durationMinutes: duration,
      customer: { name: `Persona ${n}`, phone: `11 4444-00${String(n).padStart(2, "0")}`, email: `p${n}@example.com` },
      idempotencyKey: `e2e-${slug}-${Date.now()}-${n}`,
    },
  });
  return { res, json: await res.json() };
}

// ---------------------------------------------------------------------------- Jugador

test("jugador: deporte → cancha → fecha → horario → datos → código y enlace de seguimiento @mobile", async ({ page }, info) => {
  const courtName = info.project.name === "mobile" ? "Cancha 3" : "Cancha 1";
  await page.goto("/padel-centro");
  await expect(page.getByRole("heading", { level: 1, name: "Pádel Centro" })).toBeVisible();
  await page.getByRole("radio", { name: new RegExp(`^${courtName}`) }).click();
  await page.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(1).click();
  await page.getByRole("radio", { name: "90 min" }).click();

  const slot = page.getByRole("button", { name: /^20:00/ });
  await expect(slot).toBeEnabled();
  await expect(slot).toContainText("$"); // precio visible antes de confirmar
  await slot.click();
  await expect(page.getByText("(90 min)")).toBeVisible();

  await page.getByLabel("Nombre y apellido").fill("Lionel Prueba");
  await page.getByLabel("Teléfono").fill("11 5555-0001");
  await page.getByLabel("Email").fill("lionel@example.com");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();

  await expect(page.getByRole("heading", { name: "¡Listo, nos vemos en la cancha!" })).toBeVisible();
  await expect(page.locator("strong").filter({ hasText: /^[A-HJ-NP-Z2-9]{8}$/ })).toBeVisible();
  await page.getByRole("link", { name: "Ver estado" }).click();
  await expect(page.getByRole("heading", { name: "Hola, Lionel" })).toBeVisible();
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();
  await expect(page.getByText("lionel@example.com")).toHaveCount(0); // sin datos personales
  await expect(page.getByText("11 5555-0001")).toHaveCount(0);

  await page.goto("/padel-centro");
  await page.getByRole("radio", { name: new RegExp(`^${courtName}`) }).click();
  await page.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(1).click();
  await page.getByRole("radio", { name: "90 min" }).click();
  // Los horarios ocupados se ocultan por defecto; se pueden mostrar para ver que quedaron tomados.
  await expect(page.getByRole("button", { name: /^20:00/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Ver también los ocupados" }).click();
  await expect(page.getByRole("button", { name: /^20:00/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^21:00/ })).toBeDisabled(); // se solapa
  await expect(page.getByRole("button", { name: /^21:30/ })).toBeEnabled(); // consecutiva
});

test("jugador: cancela con su enlace privado; con el código solo no se puede", async ({ page, request }) => {
  const { res, json } = await apiBook(request, "padel-centro", 1, 0);
  expect(res.status()).toBe(201);
  // Solo el código (sin token): no muestra nada.
  await page.goto(`/padel-centro/reserva/${json.code}`);
  await expect(page.getByRole("heading", { name: "No pudimos mostrar la reserva" })).toBeVisible();

  await page.goto(json.trackingUrl);
  await expect(page.getByRole("heading", { name: "Hola, Persona" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar mi reserva" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(page.getByText("Tu reserva fue cancelada")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
});

test("dos solicitudes simultáneas por HTTP al mismo turno: una 201 y una 409", async ({ request }) => {
  const avail = await (await request.get(`/api/public/padel-centro/availability?date=${tomorrow()}&duration=60`)).json();
  const court = avail.courts[1];
  const slot = court.slots.find((s: { available: boolean }) => s.available);
  const body = (n: number) => ({
    courtId: court.id,
    startsAt: slot.startsAt,
    durationMinutes: 60,
    customer: { name: `Persona ${n}`, phone: "11 4444-000" + n, email: `p${n}@example.com` },
    idempotencyKey: `e2e-concurrency-${Date.now()}-${n}`,
  });
  const [a, b] = await Promise.all([
    request.post("/api/public/padel-centro/bookings", { data: body(1) }),
    request.post("/api/public/padel-centro/bookings", { data: body(2) }),
  ]);
  expect([a.status(), b.status()].sort()).toEqual([201, 409]);
  const loser = a.status() === 409 ? await a.json() : await b.json();
  expect(loser.error.code).toBe("SLOT_UNAVAILABLE");
  expect(JSON.stringify(loser)).not.toMatch(/court_allocations|exclusion|constraint|23P01/i);
});

test("el cuerpo no puede elegir tenant, estado ni precio; datos inválidos dan 400", async ({ request }) => {
  const res = await request.post("/api/public/padel-centro/bookings", {
    data: { courtId: "not-a-uuid", startsAt: "ayer", durationMinutes: 90, tenantId: "x", status: "CONFIRMED" },
  });
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
});

// ----------------------------------------------------------------------- Administrador

test("dueño: crea cancha, horario y tarifa; carga reserva desde el calendario; busca cliente; reprograma y cancela", async ({ page }) => {
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  await expect(page.getByRole("heading", { name: /^Hola,/ })).toBeVisible();

  // Cancha nueva
  await page.goto("/panel/padel-centro/canchas");
  await page.getByLabel("Nombre").fill("Cancha Panorámica");
  await page.getByLabel("Deporte").selectOption("PADEL");
  await page.getByLabel("Capacidad (jugadores)").fill("4");
  await page.getByLabel("Precio base por hora ($)").fill("25000");
  await page.getByRole("button", { name: "Crear cancha" }).click();
  await page.waitForURL(/\/canchas\/[0-9a-f-]{36}\?nueva=1/);
  await expect(page.getByText("no tiene horario")).toBeVisible();

  // Horario: todos los días 09:00 a 23:00
  for (let d = 1; d <= 7; d++) await page.locator(`input[name="open_${d}"]`).check();
  await page.getByRole("button", { name: "Guardar horario" }).click();
  await expect(page.getByText("Horario guardado.")).toBeVisible();

  // Tarifa de fin de semana
  await page.getByText("+ Agregar tarifa").click();
  await page.locator('select[name="durationMinutes"]').selectOption("90");
  await page.getByLabel("Precio ($)").fill("33000");
  await page.getByLabel("Días").selectOption("weekend");
  await page.getByRole("button", { name: "Agregar tarifa" }).click();
  await expect(page.getByText("Tarifa agregada.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("cell", { name: "Sábado" })).toBeVisible();

  // Reserva manual desde una celda libre del calendario
  await page.goto(`/panel/padel-centro/calendario?date=${tomorrow()}`);
  await page.getByRole("link", { name: "Reservar Cancha Panorámica a las 10:00" }).click();
  await expect(page.getByRole("heading", { name: "Nueva reserva manual" })).toBeVisible();
  await page.getByLabel("Nombre del cliente").fill("Carla Manual");
  await page.getByLabel("Teléfono").fill("11 3333-4444");
  await page.getByRole("button", { name: "Registrar reserva" }).click();
  await expect(page.getByText(/Reserva registrada\. Código [A-HJ-NP-Z2-9]{8}/)).toBeVisible();
  await page.goto(`/panel/padel-centro/calendario?date=${tomorrow()}`);
  await expect(page.getByRole("link", { name: /Carla Manual/ })).toBeVisible();

  // Clientes
  await page.goto("/panel/padel-centro/clientes?q=3333-4444");
  await page.getByRole("link", { name: "Carla Manual" }).click();
  await expect(page.getByRole("heading", { name: "Historial de reservas" })).toBeVisible();

  // Detalle → reprogramar → cancelar
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Carla Manual" })).toBeVisible();
  await page.getByLabel("Hora").fill("12:00");
  await page.getByRole("button", { name: "Mover reserva" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mover reserva" }).click();
  await expect(page.getByText("Reserva reprogramada.")).toBeVisible();
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(page.getByText("Reserva cancelada. El turno quedó libre.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Reserva reprogramada", { exact: true })).toBeVisible(); // historial
});

test("dueña: aprueba una solicitud pendiente del sitio público", async ({ page, request }) => {
  const { res, json } = await apiBook(request, "futbol-norte", 0, 2);
  expect(res.status()).toBe(201);
  expect(json.status).toBe("PENDING");
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto(`/panel/futbol-norte/reservas?q=${json.code}`);
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByText("Pendiente", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText("Reserva confirmada.")).toBeVisible();
  await page.goto(json.trackingUrl);
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();
});

test("personal (STAFF) usa el calendario pero no la configuración", async ({ page }) => {
  await login(page, "staff@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  expect((await page.goto("/panel/futbol-norte/calendario"))?.status()).toBe(200);
  expect((await page.goto("/panel/futbol-norte/canchas"))?.status()).toBe(404);
  expect((await page.goto("/panel/futbol-norte/ajustes"))?.status()).toBe(404);
});

test("login con contraseña incorrecta muestra mensaje genérico", async ({ page }) => {
  await login(page, "duenio@padel-centro.example.com", "contraseña-incorrecta");
  await expect(page.getByText("Email o contraseña incorrectos.")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("el dueño no accede al panel de otro complejo ni al superadmin", async ({ page, request }) => {
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  expect((await page.goto("/panel/futbol-norte"))?.status()).toBe(404);
  expect((await page.goto("/panel/futbol-norte/clientes"))?.status()).toBe(404);
  expect((await page.goto("/admin"))?.status()).toBe(404);
  // Contadores en vivo del panel: propios sí, de otro complejo no, sin sesión tampoco.
  const own = await page.request.get("/api/panel/padel-centro/avisos");
  expect(own.status()).toBe(200);
  expect(Object.keys(await own.json()).sort()).toEqual(["incidents", "transfers", "unread"]);
  expect([403, 404]).toContain((await page.request.get("/api/panel/futbol-norte/avisos")).status());
  expect((await request.get("/api/panel/padel-centro/avisos")).status()).toBe(401);
});

test("cookies de sesión httpOnly y cabeceras de seguridad", async ({ page, context }) => {
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  const session = (await context.cookies()).find((c) => c.name.includes("session_token"));
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Lax");
  expect(session?.secure).toBe(true);
  const res = await page.goto("/futbol-norte");
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-powered-by"]).toBeUndefined();
});

test("superadmin accede al panel de plataforma", async ({ page }) => {
  await loginSuperadmin(page);
  await expect(page.getByRole("heading", { name: "Plataforma", exact: true })).toBeVisible();
  await page.goto("/admin/complejos");
  await expect(page.getByRole("cell", { name: /^Pádel Centro/ })).toBeVisible();
});

test("sin sesión, el panel redirige al login", async ({ page }) => {
  await page.goto("/panel/padel-centro/calendario");
  await expect(page).toHaveURL(/\/login\?next=%2Fpanel%2Fpadel-centro/);
});

test("el registro público está deshabilitado y el login desde otro origen se rechaza", async ({ request }) => {
  const signUp = await request.post("/api/auth/sign-up/email", {
    data: { email: "intruso@example.com", password: "una-clave-larga-123", name: "Intruso" },
    headers: { Origin: E2E_ENV.BETTER_AUTH_URL },
  });
  expect(signUp.ok()).toBe(false);
  const crossOrigin = await request.post("/api/auth/sign-in/email", {
    data: { email: "duenio@padel-centro.example.com", password: OWNER_PW },
    headers: { Origin: "https://sitio-malicioso.example" },
  });
  expect(crossOrigin.status()).toBe(403);
  expect(crossOrigin.headers()["set-cookie"] ?? "").not.toContain("session_token");
});

test("el job de vencimiento exige secreto", async ({ request }) => {
  expect((await request.post("/api/internal/jobs/expire-pending")).status()).toBe(401);
  const ok = await request.post("/api/internal/jobs/expire-pending", { headers: { authorization: `Bearer ${E2E_ENV.CRON_SECRET}` } });
  expect(ok.status()).toBe(200);
});

// ------------------------------------------------------------------ Fase 3

test("recuperar contraseña: mismo mensaje exista o no la cuenta @mobile", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "¿Olvidaste tu contraseña?" }).click();
  await expect(page).toHaveURL(/\/recuperar/);
  for (const email of ["duenio@padel-centro.example.com", "no-existe@example.com"]) {
    await page.goto("/recuperar");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: /enviar/i }).click();
    await expect(page.getByText(/Si el email corresponde a una cuenta/)).toBeVisible();
  }
  // Un enlace con token inválido no ofrece el formulario.
  await page.goto("/restablecer?token=..malo");
  await expect(page.getByText(/no es válido|venció/i)).toBeVisible();
});

test("dueño: equipo, vista mensual, exportación CSV y aviso de horario", async ({ page }) => {
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto("/panel/futbol-norte/equipo");
  await expect(page.getByRole("heading", { name: "Equipo" })).toBeVisible();
  await expect(page.getByText("staff@futbol-norte.example.com")).toBeVisible();
  await page.getByLabel("Email").fill(`nuevo-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Enviar invitación" }).click();
  await expect(page.getByText("Invitación enviada")).toBeVisible();
  await expect(page.getByText("Invitaciones pendientes")).toBeVisible();

  await page.goto("/panel/futbol-norte/calendario?view=month");
  await expect(page.getByRole("grid", { name: "Mes" })).toBeVisible();

  await page.goto("/panel/futbol-norte/reservas");
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  await page.getByLabel("Período").selectOption("historial");
  await page.getByRole("radio", { name: /CSV/ }).check();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^turnup-futbol-norte-reservas-historial-\d{4}-\d{2}-\d{2}\.csv$/);
});

test("personal no puede exportar ni gestionar el equipo", async ({ page }) => {
  await login(page, "staff@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  expect((await page.goto("/panel/futbol-norte/equipo"))?.status()).toBe(404);
  const res = await page.request.get("/panel/futbol-norte/exportar?tipo=reservas");
  expect(res.status()).toBe(403);
  await page.goto("/panel/futbol-norte/reservas");
  await expect(page.getByRole("button", { name: "Exportar", exact: true })).toHaveCount(0);
});

test("superadmin: planes y auditoría con filtros", async ({ page }) => {
  await loginSuperadmin(page);
  await page.goto("/admin/planes");
  // Los formularios ocasionales del superadmin viven en paneles modales.
  await page.getByRole("button", { name: "Nuevo plan" }).click();
  const nuevo = page.getByRole("dialog", { name: "Nuevo plan" });
  await nuevo.getByLabel("Nombre").fill("Plan E2E");
  await nuevo.getByLabel("Código").fill(`e2e-${Date.now() % 100000}`);
  await nuevo.getByRole("button", { name: "Crear plan" }).click();
  await expect(nuevo).toBeHidden();
  await expect(page.getByText("Plan creado.").filter({ visible: true })).toBeVisible();
  await page.goto("/admin/auditoria?action=platform.plan");
  await expect(page.getByText("Plan creado", { exact: true }).first()).toBeVisible();
  // Los nombres técnicos de los eventos nunca se muestran en la interfaz.
  await expect(page.getByText("platform.plan.created")).toHaveCount(0);
});

test("PWA: manifest, service worker sin caché del navegador y página offline", async ({ request, page }) => {
  const m = await request.get("/manifest.webmanifest");
  expect(m.status()).toBe(200);
  const json = await m.json();
  expect(json).toMatchObject({ short_name: "TURNUP", display: "standalone" });
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["cache-control"]).toMatch(/no-cache|no-store/);
  for (const icon of json.icons) expect((await request.get(icon.src)).status()).toBe(200);
  const off = await page.goto("/offline");
  expect(off?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
  // El navegador instala el service worker y no guarda en caché respuestas de la API.
  await page.goto("/");
  const cached = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) throw new Error("service worker no activo");
    const urls: string[] = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  expect(cached.some((u) => u.startsWith("/api/") || u.startsWith("/panel"))).toBe(false);
});

test("endpoints internos: tick y salud", async ({ request }) => {
  expect((await request.post("/api/internal/jobs/tick")).status()).toBe(401);
  const ok = await request.post("/api/internal/jobs/tick", { headers: { authorization: `Bearer ${E2E_ENV.CRON_SECRET}` } });
  expect(ok.status()).toBe(200);
  const health = await request.get("/api/health");
  expect(Object.keys(await health.json())).toEqual(["status"]);
});

// ------------------------------------------------------------------ Fase 3.1

test("dueño: turno fijo semanal con revisión de fechas y pago registrado a mano", async ({ page }) => {
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  await page.goto("/panel/padel-centro/reservas/fijos");
  await expect(page.getByText("Todavía no hay turnos fijos.")).toBeVisible();
  const start = tomorrow();
  const end = new Date(new Date(`${start}T12:00:00Z`).getTime() + 14 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel("Cliente").fill("Los Jueves FC");
  await page.getByLabel("Teléfono").fill("11 4444-5555");
  await page.getByLabel("Primera fecha").fill(start);
  await page.getByLabel("Hasta (máx. 26 semanas)").fill(end);
  await page.getByLabel("Hora").fill("12:00");
  await page.getByRole("button", { name: "Revisar disponibilidad" }).click();
  await expect(page.getByText(/Fechas \(3 libres de 3\)/)).toBeVisible();
  await page.getByRole("button", { name: "Confirmar turno fijo" }).click();
  await expect(page.getByText("Turno fijo creado: 3 reserva(s).")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("cell", { name: /Los Jueves FC/ })).toBeVisible();

  // Pago parcial y saldo en el detalle de una de las reservas
  await page.goto("/panel/padel-centro/reservas?q=Los%20Jueves");
  await page.getByRole("link", { name: /Los Jueves FC/ }).first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  await expect(page.getByText("Se repite cada semana")).toBeVisible();
  // V2-D: el botón abre el redactor de WhatsApp (vista previa, edición y copia) en lugar de ir directo a wa.me.
  await page.getByRole("button", { name: /^Preparar mensaje de WhatsApp para Los Jueves FC/ }).click();
  await expect(page.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/5491144445555\?text=/);
  await page.getByRole("dialog", { name: /^Mensaje para Los Jueves FC/ }).getByRole("button", { name: "Cerrar" }).click();
  // V2-C: con saldo exigible, el detalle prioriza "Marcar como totalmente pagado" y el pago
  // parcial queda en un desplegable (cambio intencional, ver docs/V2_ETAPA_C.md).
  await page.getByText("Registrar otro pago (seña, pago parcial o devolución)").click();
  await page.getByLabel("Importe ($)").fill("5000");
  await page.getByRole("button", { name: "Registrar", exact: true }).click();
  await expect(page.getByText("Pago registrado.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Seña · Efectivo")).toBeVisible();
});

test("calendario: filtros, hora actual y reprogramar arrastrando un turno", async ({ page }) => {
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  const day = tomorrow();
  await page.goto(`/panel/padel-centro/calendario?date=${day}`);
  await page.getByRole("link", { name: "Reservar Cancha 1 a las 15:00" }).click();
  await page.getByLabel("Nombre del cliente").fill("Arrastre Prueba");
  await page.getByLabel("Teléfono").fill("11 2222-3333");
  await page.getByRole("button", { name: "Registrar reserva" }).click();
  await expect(page.getByText(/Reserva registrada/)).toBeVisible();
  await page.goto(`/panel/padel-centro/calendario?date=${day}`);

  const event = page.locator("[data-booking-id]", { hasText: "Arrastre Prueba" });
  const target = page.locator('[data-court-name="Cancha 2"]');
  await event.scrollIntoViewIfNeeded();
  const from = (await event.boundingBox())!;
  const col = (await target.boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 });
  await page.mouse.move(col.x + 30, from.y + 10, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("dialog", { name: "Confirmar cambio de horario" })).toContainText("Cancha 2");
  await page.getByRole("button", { name: "Mover", exact: true }).click();
  await expect(page.getByText("Reserva movida a las 15:00.")).toBeVisible();
  await expect(page.locator('[data-court-name="Cancha 2"]').getByText("Arrastre Prueba")).toBeVisible();

  // Filtro por estado y línea de hora actual (en el día de hoy)
  await page.goto(`/panel/padel-centro/calendario?date=${day}&status=PENDING`);
  await expect(page.getByText("Arrastre Prueba")).toHaveCount(0);
  await page.goto("/panel/padel-centro/calendario");
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  if (hour >= 8) await expect(page.locator('[class*="nowLine"]').first()).toBeAttached();
});

test("dueño: estadísticas por período y clientes con filtros; personal no ve estadísticas @mobile", async ({ page }) => {
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto("/panel/futbol-norte/estadisticas?period=week");
  await expect(page.getByRole("heading", { name: "Estadísticas" })).toBeVisible();
  await expect(page.getByText("Cobrado", { exact: true })).toBeVisible();
  await expect(page.getByText("Pendiente de cobro")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Turnos por hora de inicio" })).toBeVisible();
  await page.goto("/panel/futbol-norte/estadisticas?period=custom&from=2030-03-10&to=2030-03-01");
  await expect(page.getByRole("status")).toContainText("rango de fechas válido");

  await page.goto("/panel/futbol-norte/clientes?filtro=frequent");
  await expect(page.getByRole("heading", { name: "Clientes", exact: true })).toBeVisible();
  await expect(page.getByLabel("Filtrar clientes")).toHaveValue("frequent");
  await page.getByLabel("Filtrar clientes").selectOption("all");
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page).toHaveURL(/filtro=all/);
  await page.context().clearCookies();

  await login(page, "staff@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  expect((await page.goto("/panel/futbol-norte/estadisticas"))?.status()).toBe(404);
});

test("portada lista los complejos y el dueño personaliza su página pública (logo, servicios, QR)", async ({ page }) => {
  await page.goto("/");
  const dir = page.getByRole("region", { name: "Complejos destacados" });
  await expect(dir.getByRole("link", { name: /Fútbol Norte/ })).toBeVisible();
  await expect(dir.getByRole("link", { name: /Pádel Centro/ })).toBeVisible();

  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto("/panel/futbol-norte/pagina");
  await expect(page.getByRole("heading", { name: "Página pública" })).toBeVisible();
  // PNG 1×1 válido; se recorta a 512×512 WebP en el servidor.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.getByLabel(/Archivo de imagen \(subir logo\)/).setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Subir logo", exact: true }).click();
  await expect(page.getByAltText("Logo actual")).toBeVisible();
  await page.getByLabel("Duchas").check();
  await page.getByLabel("Instagram").fill("@futbolnorte");
  await page.getByRole("button", { name: "Guardar página pública" }).click();
  await expect(page.getByText("Página pública actualizada.")).toBeVisible();
  const qr = await page.request.get("/panel/futbol-norte/qr?formato=png");
  expect(qr.status()).toBe(200);
  expect(qr.headers()["content-type"]).toBe("image/png");

  await page.goto("/futbol-norte");
  await expect(page.getByAltText("Logo de Fútbol Norte")).toBeVisible();
  await expect(page.getByText("Duchas")).toBeVisible();
  await expect(page.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://instagram.com/futbolnorte");
});

test("puesta en marcha: aviso en el inicio, pasos con avance y enlace + QR al final @mobile", async ({ page }) => {
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  await page.getByRole("link", { name: /Puesta en marcha: \d de 7 pasos/ }).click();
  await expect(page.getByRole("heading", { name: "Puesta en marcha" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Avance de la puesta en marcha" })).toBeVisible();
  const rules = page.getByRole("listitem").filter({ hasText: "Reglas de reserva" });
  // El proyecto móvil corre después sobre la misma base: el paso puede venir ya hecho.
  if (await rules.getByRole("button", { name: "Ya revisé las reglas" }).isVisible()) {
    await rules.getByRole("button", { name: "Ya revisé las reglas" }).click();
  }
  await expect(rules).toContainText("(completo)");
  await expect(page.getByAltText(/Código QR de/)).toBeVisible();
  await expect(page.getByText(/\/padel-centro$/).first()).toBeVisible();
});

test("superadmin: métricas comerciales, estado del sistema y pago de suscripción registrado a mano", async ({ page }) => {
  await loginSuperadmin(page);
  await page.goto("/admin");
  await expect(page.getByText("MRR registrado")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Alertas" })).toBeVisible();
  await page.goto("/admin/sistema");
  await expect(page.getByRole("heading", { name: "Tareas programadas" })).toBeVisible();
  await expect(page.getByText(/MB del plan gratuito/)).toBeVisible();
  // Fase 6: panel de correos con cupo diario, filtros y correo de prueba solo a direcciones autorizadas.
  await page.getByRole("link", { name: "Correos" }).first().click();
  await expect(page.getByRole("heading", { name: "Correos", level: 1 })).toBeVisible();
  await expect(page.getByText("Cupo diario usado")).toBeVisible();
  await expect(page.getByText(/\d+\/300/)).toBeVisible();
  await page.getByRole("button", { name: "Enviar correo de prueba" }).click();
  const test = page.getByRole("dialog", { name: "Correo de prueba" });
  await expect(test.getByLabel("Destinatario autorizado").locator("option")).toHaveCount(1);
  await test.getByRole("button", { name: "Enviar prueba" }).click();
  await expect(page.getByText(/ACEPTÓ el correo de prueba/).filter({ visible: true })).toBeVisible();
  await page.goto("/admin/correos?tipo=admin_test");
  await expect(page.getByRole("cell", { name: /Correo de prueba/ }).first()).toBeVisible();
  await page.goto("/admin/planes");
  await page.getByRole("button", { name: "Registrar pago" }).click();
  const form = page.getByRole("dialog", { name: "Registrar pago de suscripción" });
  await form.getByLabel("Complejo").selectOption({ label: "Pádel Centro" });
  await form.getByLabel("Importe ($)").fill("25000");
  await form.getByLabel("Período desde").fill("2099-01-01");
  await form.getByLabel("Período hasta").fill("2099-01-31");
  await form.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText(/Pago registrado\. Suscripción activa hasta el/).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Últimos pagos registrados" })).toContainText("Pádel Centro");
});

// ---------------------------------------------------------------------------- Plataforma de jugadores (Fase 4)

test("jugador con cuenta: registro, explorar, ficha, favorito, reserva con datos precargados, Mis turnos y cancelación @mobile", async ({ page }, info) => {
  const email = `jugadora-${info.project.name}-${Date.now()}@example.com`;
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Secciones" }).getByRole("link", { name: "Explorar" })).toBeVisible();
  await page.goto("/cuenta/registro");
  await page.getByLabel("Nombre y apellido").fill("Juana Jugadora");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Teléfono (opcional)").fill("11 5555-7777");
  await page.getByLabel("Ciudad (opcional)").fill("Rosario");
  await page.getByLabel("Contraseña (mín. 12 caracteres)").fill("clave-jugadora-123");
  await page.getByLabel("Repetir contraseña").fill("clave-jugadora-123");
  await page.getByLabel(/Acepto los términos/).check();
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByRole("heading", { name: "Hola, Juana" })).toBeVisible();
  // Un jugador no tiene acceso administrativo.
  expect((await page.goto("/panel/padel-centro"))?.status()).toBe(404);
  expect((await page.goto("/admin"))?.status()).toBe(404);

  await page.goto("/explorar?deporte=padel");
  await expect(page.getByRole("status")).toContainText("complejo");
  await page.getByRole("link", { name: /Pádel Centro/ }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Pádel Centro" })).toBeVisible();
  await page.getByRole("button", { name: "♡ Agregar a favoritos" }).click();
  await expect(page.getByRole("button", { name: "♥ En favoritos" })).toBeVisible();

  const courtName = info.project.name === "mobile" ? "Cancha 2" : "Cancha 1";
  await page.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(2).click();
  await page.getByRole("radio", { name: new RegExp(`^${courtName}`) }).click();
  await page.getByRole("radio", { name: "60 min" }).click();
  await page.getByRole("button", { name: /^19:00/ }).click();
  const summary = page.getByRole("definition").filter({ hasText: "Pádel Centro" });
  await expect(summary).toBeVisible();
  await expect(page.getByText("Precio del turno")).toBeVisible();
  await expect(page.getByLabel("Nombre y apellido")).toHaveValue("Juana Jugadora");
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByLabel("Teléfono").fill("11 5555-7777");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page.getByRole("heading", { name: "¡Listo, nos vemos en la cancha!" })).toBeVisible();

  await page.goto("/mis-turnos");
  const turn = page.getByRole("listitem").filter({ hasText: "Pádel Centro" }).first();
  await expect(turn).toContainText(courtName);
  await turn.getByRole("button", { name: "Cancelar turno" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, cancelar" }).click();
  // El turno pasa al historial como cancelado (el botón desaparece).
  await expect(page.getByRole("region", { name: "Canceladas y vencidas" }).getByRole("listitem").filter({ hasText: "Pádel Centro" }).first()).toContainText("Cancelada");

  await page.goto("/perfil");
  // Fase 6: aviso para confirmar el email (no bloquea el uso de la cuenta) y reenvío del enlace.
  await expect(page.getByText("Confirmá tu email.")).toBeVisible();
  await page.getByRole("button", { name: "Enviarme el enlace" }).click();
  await expect(page.getByText(/Te enviamos un nuevo enlace/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Complejos favoritos" }).getByRole("link", { name: /Pádel Centro/ })).toBeVisible();
  await page.getByLabel("Ciudad").fill("Funes");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Perfil actualizado.")).toBeVisible();
});

test("jugador vincula una reserva hecha como invitado con su enlace privado; con un enlace inválido no", async ({ page, request }) => {
  const { res, json } = await apiBook(request, "futbol-norte", 0, 3);
  expect(res.status()).toBe(201);
  await page.goto("/cuenta/registro");
  const email = `vincula-${Date.now()}@example.com`;
  await page.getByLabel("Nombre y apellido").fill("Pedro Invitado");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Contraseña (mín. 12 caracteres)").fill("clave-jugador-456");
  await page.getByLabel("Repetir contraseña").fill("clave-jugador-456");
  await page.getByLabel(/Acepto los términos/).check();
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByRole("heading", { name: "Hola, Pedro" })).toBeVisible();
  await page.goto("/mis-turnos");
  await page.getByLabel("Enlace privado de la reserva").fill(`${json.trackingUrl.split("?t=")[0]}?t=${"A".repeat(43)}`);
  await page.getByRole("button", { name: "Vincular reserva" }).click();
  await expect(page.getByText("El enlace no es válido o la reserva no existe.")).toBeVisible();
  await page.getByLabel("Enlace privado de la reserva").fill(`http://localhost${json.trackingUrl}`);
  await page.getByRole("button", { name: "Vincular reserva" }).click();
  await expect(page.getByText(`Reserva ${json.code} vinculada a tu cuenta.`)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Próximos" })).toContainText("Fútbol Norte");
});

test("ubicación: el dueño marca el complejo en el mapa y el jugador ordena por cercanía y ve cómo llegar", async ({ page, context }) => {
  // Las teselas de OpenStreetMap no se descargan en las pruebas (respeto de su política de uso).
  await context.route("https://tile.openstreetmap.org/**", (r) => r.fulfill({ status: 204, body: "" }));
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  await page.goto("/panel/padel-centro/pagina");
  const ubic = page.getByRole("region", { name: "Ubicación" });
  await ubic.getByLabel("Provincia").selectOption("Santa Fe");
  await ubic.getByRole("textbox", { name: /^Ciudad/ }).fill("Rosario");
  await ubic.getByRole("button", { name: "Abrir mapa" }).click();
  const map = ubic.getByLabel(/Mapa: tocá o arrastrá/);
  await expect(map).toBeVisible();
  // El mapa (Leaflet) se carga aparte: un clic antes de que esté listo se pierde. Esa carrera
  // era la causa del fallo intermitente de esta prueba en la Etapa D.
  await expect(map).toHaveAttribute("data-ready", "true");
  await map.click({ position: { x: 150, y: 150 } });
  await expect(ubic.getByText(/Ubicación elegida: -?\d+\.\d{5}, -?\d+\.\d{5}/)).toBeVisible();
  await page.getByRole("button", { name: "Guardar página pública" }).click();
  await expect(page.getByText("Página pública actualizada.")).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/padel-centro");
  await expect(page.getByRole("link", { name: "Cómo llegar" }).first()).toHaveAttribute("href", /maps\/dir\/\?api=1&destination=-?\d/);
  await page.getByRole("button", { name: "Ver en el mapa" }).click();
  await expect(page.getByRole("region", { name: "Mapa con la ubicación de Pádel Centro" })).toBeVisible();
  await expect(page.getByRole("link", { name: "OpenStreetMap" })).toBeVisible(); // atribución obligatoria

  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: -34.6037, longitude: -58.3816 });
  await page.goto("/explorar");
  await page.getByRole("button", { name: "📍 Ordenar por cercanía" }).click();
  await expect(page.getByText(/Ordenado por cercanía/)).toBeVisible();
  await expect(page.getByRole("listitem").first()).toContainText("Pádel Centro");
  await expect(page.getByRole("listitem").first()).toContainText(/📍 a \d+/);
});

// ---------------------------------------------------------------------------- Fase 5

test("regresión: reservar en la página pública con la sesión de un dueño de otro complejo", async ({ page }) => {
  // Reproducción del error reportado: un dueño con sesión abierta reservando en otro complejo.
  const posts: number[] = [];
  page.on("response", (r) => { if (r.url().includes("/bookings") && r.request().method() === "POST") posts.push(r.status()); });
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto("/padel-centro?desde=marketplace");
  await page.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(3).click();
  await page.getByRole("radio", { name: /^Cancha 2/ }).click();
  await page.getByRole("radio", { name: "60 min" }).click();
  await page.getByRole("button", { name: /^18:00/ }).click();
  await page.getByLabel("Teléfono").fill("11 5555 0000");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page.getByRole("heading", { name: /Listo/ })).toBeVisible();
  expect(posts).toEqual([201]);
});

test("transferencia: el dueño configura cobros, el jugador reserva e informa, el dueño verifica", async ({ page, browser }) => {
  await login(page, "duenio@deportivo-sur.example.com", OWNER_PW);
  await page.waitForURL("**/panel/**");
  await page.goto("/panel/complejo-deportivo-sur/cobros");
  await page.locator('select[name="depositType"]').selectOption("FIXED");
  await page.getByRole("textbox", { name: /^Valor de la seña/ }).fill("5000");
  await page.getByLabel("Alias").fill("deportivo.sur");
  await page.getByLabel("Titular de la cuenta").fill("Deportivo Sur SRL");
  await page.getByRole("button", { name: "Guardar datos de cobro" }).click();
  await page.getByRole("button", { name: "Sí, guardar" }).click();
  await expect(page.getByText("Datos de cobro guardados.")).toBeVisible();
  await expect(page.getByText("Vista previa para el jugador")).toBeVisible();
  await expect(page.getByText("deportivo.sur").first()).toBeVisible();
  // El panel queda abierto en "Hoy": debe enterarse solo de la transferencia informada.
  await page.clock.install();
  await page.goto("/panel/complejo-deportivo-sur");
  await expect(page.getByText(/transferencias? por verificar/)).toHaveCount(0);

  const player = await browser.newPage();
  await player.goto("/complejo-deportivo-sur");
  await player.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(1).click();
  await player.getByRole("radio", { name: /^Pádel 1/ }).click();
  await player.getByRole("radio", { name: "60 min" }).click();
  await player.getByRole("button", { name: /^19:00/ }).click();
  await expect(player.getByText("Seña a transferir ahora")).toBeVisible();
  await player.getByLabel("Nombre y apellido").fill("Tomás Transferencia");
  await player.getByLabel("Teléfono").fill("11 5555-3333");
  await player.getByLabel("Email").fill("tomas@example.com");
  await player.getByRole("radio", { name: "No" }).check();
  await player.getByLabel("Nombre del titular de la cuenta que transfiere").fill("Marta Titular");
  await player.getByRole("button", { name: "Reservar y ver datos para transferir" }).click();
  await expect(player.getByText(/Tu turno todavía no está confirmado/)).toBeVisible();
  await expect(player.getByText("deportivo.sur")).toBeVisible();
  await expect(player.getByText("Tiempo para transferir")).toBeVisible();
  const code = (await player.locator("strong").filter({ hasText: /^[A-HJ-NP-Z2-9]{8}$/ }).first().innerText()).trim();
  await player.getByLabel("Número de operación (opcional)").fill("998877");
  await player.getByRole("button", { name: "Ya realicé la transferencia" }).click();
  await player.getByRole("button", { name: "Sí, ya transferí" }).click();
  await expect(player.getByText(/Informaste la transferencia\. El complejo la está verificando/)).toBeVisible();
  await player.close();
  // Sin recargar: el sondeo liviano (cada 3 minutos desde V2-J, pestaña visible) detecta el cambio.
  await page.clock.runFor(181_000);
  await expect(page.getByText("1 transferencia por verificar.")).toBeVisible({ timeout: 15_000 });

  // Desde la lista de Reservas, un toque lleva a la sección de pago de ESA reserva…
  await page.goto(`/panel/complejo-deportivo-sur/reservas?q=${code}`);
  await page.getByRole("link", { name: "Verificar pago" }).click();
  const pay = page.locator("#transferencia");
  await expect(pay).toContainText("Marta Titular");
  await expect(pay).toContainText("998877");
  await expect(page.getByRole("button", { name: /^Confirmar$/ })).toHaveCount(0); // el Confirmar genérico no aplica: se verifica el dinero
  // …y una sola acción verifica el pago y confirma la reserva.
  await pay.getByRole("button", { name: /^Confirmar pago de \$.* y reserva$/ }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText("Pago verificado y reserva confirmada. Ya avisamos al jugador.")).toBeVisible();
  await expect(page.getByText("Confirmada", { exact: true }).first()).toBeVisible();
  // Transferencias sigue siendo el centro de trabajo y enlaza de ida y vuelta con la reserva.
  await page.goto("/panel/complejo-deportivo-sur/transferencias?estado=todas");
  await expect(page.getByRole("listitem").filter({ hasText: code })).toContainText("Abrir reserva");
  // Avisos internos del complejo con contador.
  await page.goto("/panel/complejo-deportivo-sur/avisos");
  await expect(page.getByText(new RegExp(`Transferencia informada · ${code}`))).toBeVisible();
});

test("superadmin suspende a un jugador: su sesión deja de funcionar al instante", async ({ page, browser }) => {
  const email = `suspendible-${Date.now()}@example.com`;
  const player = await browser.newPage();
  await player.goto("/cuenta/registro");
  await player.getByLabel("Nombre y apellido").fill("Pepe Suspendible");
  await player.getByLabel("Email").fill(email);
  await player.getByLabel("Contraseña (mín. 12 caracteres)").fill("clave-jugador-123");
  await player.getByLabel("Repetir contraseña").fill("clave-jugador-123");
  await player.getByLabel(/Acepto los términos/).check();
  await player.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(player.getByRole("heading", { name: "Hola, Pepe" })).toBeVisible();

  await loginSuperadmin(page);
  await page.goto(`/admin/usuarios?q=${encodeURIComponent(email)}`);
  await page.getByRole("link", { name: "Pepe Suspendible" }).click();
  await page.getByRole("button", { name: "Suspender usuario" }).click();
  const susp = page.getByRole("dialog", { name: "Suspender a Pepe Suspendible" });
  await susp.getByLabel("Motivo (queda registrado)").fill("Prueba automatizada de suspensión");
  await susp.getByRole("button", { name: "Suspender usuario" }).click();
  await page.getByRole("button", { name: "Suspender", exact: true }).click();
  await expect(page.getByText(/Suspendido el .*Prueba automatizada de suspensión/)).toBeVisible();
  // Las contraseñas y sesiones nunca se muestran.
  await expect(page.getByText(/clave-jugador-123/)).toHaveCount(0);

  await player.goto("/mis-turnos");
  await expect(player.getByText("Ingresá para ver tus reservas en todos los complejos.")).toBeVisible();
  await player.close();
});

test("responsive: el detalle de reserva y Finanzas no tienen scroll horizontal en 6 anchos y conservan sus acciones", async ({ page, request }) => {
  const { res, json } = await apiBook(request, "padel-centro", 0, 7);
  expect(res.status()).toBe(201);
  await login(page, "duenio@padel-centro.example.com", OWNER_PW);
  await page.waitForURL("**/panel/padel-centro");
  await page.goto(`/panel/padel-centro/reservas?q=${json.code}`);
  await page.getByRole("link", { name: /Persona 7/ }).first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  const detail = page.url();
  for (const url of [detail, "/panel/padel-centro/finanzas"]) {
    for (const width of [360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      await page.goto(url);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${url} a ${width}px`).toBeLessThanOrEqual(0);
      if (url === detail) {
        // V2-C: el pago parcial vive en un desplegable; se abre y se verifica junto al cobro total.
        await page.getByText("Registrar otro pago (seña, pago parcial o devolución)").click();
        for (const name of [/^Marcar como totalmente pagado/, "Registrar", "Guardar"]) {
          const box = await page.getByRole("button", typeof name === "string" ? { name, exact: true } : { name }).first().boundingBox();
          expect(box && box.x >= 0 && box.x + box.width <= width, `${name} visible a ${width}px`).toBe(true);
        }
      }
    }
  }
});

// Una sola sesión por prueba: el límite por cuenta (10 ingresos / 15 min) ya lo consumen las demás pruebas de padel-centro.
test("V2-C: marcar como totalmente pagado registra solo el saldo; navegación celular/escritorio; Configuración y estados vacíos", async ({ page, request }) => {
  const { res, json } = await apiBook(request, "futbol-norte", 1, 5);
  expect(res.status()).toBe(201);
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto(`/panel/futbol-norte/reservas?q=${json.code}`);
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  // Pendiente: todavía no se puede cobrar el saldo total
  await expect(page.getByRole("button", { name: /^Marcar como totalmente pagado/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText("Reserva confirmada.")).toBeVisible();

  const settle = page.getByRole("region", { name: "Pagos y señas" }).getByRole("button", { name: /^Marcar como totalmente pagado: registrar \$/ });
  await expect(settle).toBeVisible();
  const label = (await settle.getAttribute("aria-label"))!;
  const amount = label.match(/registrar (\$\s?[\d.]+)/)![1]!;
  await settle.click();
  const dialog = page.getByRole("dialog", { name: /¿Registrar el saldo de/ });
  await expect(dialog).toContainText(amount);
  await dialog.getByRole("radio", { name: "Transferencia" }).click();
  await expect(dialog.getByRole("radio", { name: "Transferencia" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: `Registrar ${amount}` }).click();
  await expect(page.getByText(/Listo: se registraron .* totalmente pagada/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Totalmente pagada").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Marcar como totalmente pagado/ })).toHaveCount(0);
  await expect(page.getByText(/Saldo total/).first()).toBeVisible();
  // En el listado aparece como pagada y ya no figura entre las que tienen saldo
  await page.goto(`/panel/futbol-norte/reservas?q=${json.code}&finanzas=pagada`);
  await expect(page.getByRole("table").getByRole("link").first()).toBeVisible();
  await page.goto(`/panel/futbol-norte/reservas?q=${json.code}&finanzas=con-saldo`);
  await expect(page.getByText("No hay reservas con saldo pendiente. Todo registrado.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver todas" })).toBeVisible();
  await page.goto("/panel/futbol-norte/reservas?q=no-existe-zzz");
  await expect(page.getByText("No hay reservas con esos filtros.")).toBeVisible();

  // Navegación en celular
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/panel/futbol-norte");
  const tabs = page.getByRole("navigation", { name: "Accesos rápidos" });
  for (const name of ["Inicio", "Calendario", "Reservas", "Pagos"]) await expect(tabs.getByRole("link", { name, exact: true })).toBeVisible();
  await tabs.getByRole("link", { name: "Reservas", exact: true }).click();
  await page.waitForURL("**/panel/futbol-norte/reservas");
  await expect(tabs.getByRole("link", { name: "Reservas", exact: true })).toHaveAttribute("aria-current", "page");
  // Navegación en escritorio
  await page.setViewportSize({ width: 1440, height: 900 });
  const side = page.getByRole("complementary", { name: "Navegación principal" });
  for (const name of ["Inicio", "Calendario", "Reservas", "Transferencias", "Clientes", "Finanzas", "Estadísticas", "Configuración"]) {
    await expect(side.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await side.getByRole("link", { name: /^Configuración/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Configuración del complejo" })).toBeVisible();
  await page.getByRole("link", { name: /Canchas y precios/ }).click();
  await page.waitForURL("**/panel/futbol-norte/canchas");
  await expect(side.getByRole("link", { name: /^Configuración/ })).toHaveAttribute("aria-current", "page");
  // Finanzas vacío: un período sin turnos muestra ambas perspectivas en cero
  await page.goto("/panel/futbol-norte/finanzas?periodo=rango&desde=2020-01-01&hasta=2020-01-31");
  await expect(page.getByRole("heading", { name: "Actividad según fecha del turno" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cobros según fecha de pago" })).toBeVisible();
});

test("V2-D: WhatsApp con vista previa, edición y enlace privado; el jugador ve lo abonado y actualiza", async ({ page, request, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { res, json } = await apiBook(request, "futbol-norte", 0, 6);
  expect(res.status()).toBe(201);
  await login(page, "duenio@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/futbol-norte");
  await page.goto(`/panel/futbol-norte/reservas?q=${json.code}`);
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText("Reserva confirmada.")).toBeVisible();

  await page.getByRole("button", { name: /^Preparar mensaje de WhatsApp para Persona 6/ }).click();
  const dlg = page.getByRole("dialog", { name: /^Mensaje para Persona 6/ });
  await expect(dlg.getByText(/TURNUP no envía mensajes/)).toBeVisible();
  await expect(dlg.getByRole("radio", { name: "Confirmación" })).toHaveAttribute("aria-checked", "true");
  const box = dlg.getByLabel(/^Mensaje/);
  const text = await box.inputValue();
  expect(text).toMatch(/^¡Hola, Persona! Tu reserva en .+ está confirmada\./);
  const link = text.match(/https?:\/\/\S+\/futbol-norte\/reserva\/[A-Z0-9]{8}\?t=[A-Za-z0-9_-]{43}/)![0];
  expect(link).toContain(json.code);
  // El enlace de wa.me lleva el número normalizado y el texto exacto (acentos y saltos de línea codificados)
  const open = dlg.getByRole("link", { name: "Abrir WhatsApp" });
  expect(decodeURIComponent((await open.getAttribute("href"))!.split("?text=")[1]!)).toBe(text);
  await expect(open).toHaveAttribute("href", /^https:\/\/wa\.me\/5491144440006\?text=/);
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", /noopener/);
  // Edición puntual, restaurar y otro tipo de mensaje
  await box.fill(`${text}\n¿Traés pelota? ⚽`);
  await expect(dlg.getByText("(editado)")).toBeVisible();
  expect(decodeURIComponent((await open.getAttribute("href"))!.split("?text=")[1]!)).toContain("¿Traés pelota? ⚽");
  await dlg.getByRole("button", { name: "Restaurar texto" }).click();
  await expect(box).toHaveValue(text);
  await dlg.getByRole("radio", { name: "Recordatorio del turno" }).click();
  await expect(box).toHaveValue(/Te esperamos .* a las \d\d:\d\d/);
  await dlg.getByRole("button", { name: "Copiar mensaje" }).click();
  await expect(dlg.getByRole("status").filter({ hasText: /copiado|seleccionado/ })).toBeVisible();
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // El jugador abre el enlace del mensaje sin sesión
  const player = await browser.newPage();
  await player.goto(link);
  await expect(player.getByRole("heading", { name: "Hola, Persona" })).toBeVisible();
  await expect(player.getByText("Confirmada", { exact: true })).toBeVisible();
  // Confirmada sin pagos: abonado $ 0 y el saldo completo, siempre visibles (V2-H)
  await expect(player.locator("dt", { hasText: "Abonado" }).locator("+ dd")).toHaveText("$ 0");
  await expect(player.locator("dt", { hasText: "Saldo pendiente" }).locator("+ dd")).toContainText("a pagar en el complejo");
  await expect(player.getByText(/^Actualizado a las \d\d:\d\d$/)).toBeVisible();

  // El complejo registra una seña: el jugador la ve al actualizar (sin recargar la página)
  await page.getByText("Registrar otro pago (seña, pago parcial o devolución)").click();
  await page.getByLabel("Importe ($)").fill("10000");
  await page.getByRole("button", { name: "Registrar", exact: true }).click();
  await expect(page.getByText("Pago registrado.")).toBeVisible();
  await player.getByRole("button", { name: "Actualizar" }).click();
  await expect(player.locator("dt", { hasText: "Abonado" }).locator("+ dd")).toHaveText("$ 10.000");
  await expect(player.getByText("a pagar en el complejo")).toBeVisible();
  await player.close();
});

// ---------------------------------------------------------------------------- V2 etapa E
/** Configura cobros por transferencia en Deportivo Sur (idempotente) — el dueño ya inició sesión. */
async function setupDeportivoTransfers(page: Page) {
  await page.goto("/panel/complejo-deportivo-sur/cobros");
  await page.locator('select[name="depositType"]').selectOption("FIXED");
  await page.getByRole("textbox", { name: /^Valor de la seña/ }).fill("5000");
  await page.getByRole("textbox", { name: "Alias" }).fill("deportivo.sur");
  await page.getByRole("textbox", { name: "Titular de la cuenta" }).fill("Deportivo Sur SRL");
  await page.getByRole("button", { name: "Guardar datos de cobro" }).click();
  await page.getByRole("button", { name: "Sí, guardar" }).click();
  await expect(page.getByText("Datos de cobro guardados.")).toBeVisible();
}
/** El jugador informa la transferencia desde su enlace privado. */
async function reportTransfer(browser: import("@playwright/test").Browser, trackingPath: string) {
  const p = await browser.newPage();
  await p.goto(trackingPath);
  await p.getByRole("button", { name: "Ya realicé la transferencia" }).click();
  await p.getByRole("button", { name: "Sí, ya transferí" }).click();
  await expect(p.getByText(/Informaste la transferencia/)).toBeVisible();
  await p.close();
}
const waText = async (dlg: import("@playwright/test").Locator) => decodeURIComponent((await dlg.getByRole("link", { name: "Abrir WhatsApp" }).getAttribute("href"))!.split("?text=")[1]!);

test("V2-E: WhatsApp después de aprobar y rechazar transferencias, reprogramar, cobrar parcial y total, y cancelar", async ({ page, request, browser }) => {
  const DS = "complejo-deportivo-sur";
  await login(page, "duenio@deportivo-sur.example.com", OWNER_PW);
  await page.waitForURL("**/panel/**");
  await setupDeportivoTransfers(page);
  const a = (await apiBook(request, DS, 0, 11)).json;
  const r = (await apiBook(request, DS, 0, 12)).json;
  expect(a.status).toBe("PENDING");
  await reportTransfer(browser, a.trackingUrl);
  await reportTransfer(browser, r.trackingUrl);

  // 1) Aprobar la transferencia → aviso + "Comunicar por WhatsApp" con el mensaje de aprobación
  await page.goto(`/panel/${DS}/transferencias`);
  const cardA = page.getByRole("listitem").filter({ hasText: a.code });
  await cardA.getByText("Confirmar pago").click();
  await cardA.getByRole("button", { name: "Confirmar: el dinero llegó" }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText(new RegExp(`Pago verificado. La reserva ${a.code}`))).toBeVisible();
  await page.getByRole("button", { name: "Comunicar por WhatsApp: Persona 11" }).click();
  let dlg = page.getByRole("dialog", { name: "Mensaje para Persona 11" });
  await expect(dlg.getByRole("radio", { name: "Transferencia aprobada" })).toHaveAttribute("aria-checked", "true");
  let text = await waText(dlg);
  expect(text).toContain("Verificamos tu transferencia de $ 5.000");
  expect(text).toMatch(/Total: \$ [\d.]+\. Abonado: \$ 5\.000\. Restante: \$ [\d.]+\./);
  expect(text).toContain(`/${DS}/reserva/${a.code}?t=`);
  expect(text).not.toMatch(/Pedido de seña|transferí/);
  await expect(dlg.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/5491144440011\?text=/);
  await dlg.getByRole("button", { name: "Cerrar" }).click(); // cerrar no deshace nada
  await expect(dlg).toBeHidden();

  // 2) Rechazar la otra → mensaje de transferencia rechazada (no "cancelada"), con el motivo
  const cardR = page.getByRole("listitem").filter({ hasText: r.code });
  await cardR.getByText("Rechazar", { exact: true }).click();
  await cardR.getByLabel("Motivo (lo ve el jugador)").fill("No recibimos la transferencia");
  await cardR.getByRole("button", { name: "Rechazar reserva" }).click();
  await page.getByRole("button", { name: "Sí, rechazar" }).click();
  await expect(page.getByText(`Reserva ${r.code} rechazada. El horario quedó libre.`)).toBeVisible();
  await page.getByRole("button", { name: "Comunicar por WhatsApp: Persona 12" }).click();
  dlg = page.getByRole("dialog", { name: "Mensaje para Persona 12" });
  await expect(dlg.getByRole("radio", { name: "Transferencia rechazada" })).toHaveAttribute("aria-checked", "true");
  text = await waText(dlg);
  expect(text).toContain("No pudimos verificar la transferencia");
  expect(text).toContain("Motivo: No recibimos la transferencia.");
  expect(text).not.toMatch(/cancelad|devoluci/i);
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // 3) Reprogramar desde el detalle → "Antes / Ahora" con datos de la operación
  await page.goto(`/panel/${DS}/reservas?q=${a.code}`);
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  const avail = await (await request.get(`/api/public/${DS}/availability?date=${tomorrow()}&duration=60`)).json();
  const free = avail.courts[0].slots.filter((s: { available: boolean }) => s.available)[0];
  const hora = new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(free.startsAt));
  await page.getByLabel("Hora").fill(hora);
  await page.getByRole("button", { name: "Mover reserva" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mover reserva" }).click();
  await expect(page.getByText("Reserva reprogramada.")).toBeVisible();
  await page.getByRole("button", { name: "Comunicar por WhatsApp: Persona 11" }).click();
  dlg = page.getByRole("dialog", { name: "Mensaje para Persona 11" });
  await expect(dlg.getByRole("radio", { name: "Reprogramación" })).toHaveAttribute("aria-checked", "true");
  text = await waText(dlg);
  expect(text).toMatch(/Antes: .*mañana de \d\d:\d\d a \d\d:\d\d\./);
  expect(text).toMatch(new RegExp(`Ahora: .+, mañana de ${hora} a`));
  expect(text).toContain(`/reserva/${a.code}?t=`); // mismo enlace privado
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // 4) Pago parcial → aviso global con WhatsApp; el mensaje no lo presenta como completo
  await page.getByText("Registrar otro pago (seña, pago parcial o devolución)").click();
  await page.getByLabel("Importe ($)").fill("1000");
  await page.getByRole("button", { name: "Registrar", exact: true }).click();
  const toast = page.getByRole("status").filter({ hasText: "Pago registrado." });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Comunicar por WhatsApp" }).click();
  dlg = page.getByRole("dialog", { name: "Mensaje para Persona 11" });
  await expect(dlg.getByRole("radio", { name: "Pago parcial" })).toHaveAttribute("aria-checked", "true");
  text = await waText(dlg);
  expect(text).toContain("Registramos tu pago de $ 1.000");
  expect(text).toMatch(/Abonado: \$ 6\.000\. Restante: \$ [\d.]+\./);
  expect(text).not.toMatch(/totalmente|completo/i);
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // 5) Cobro total → aviso con WhatsApp; cerrar el redactor no revierte el cobro
  await page.getByRole("region", { name: "Pagos y señas" }).getByRole("button", { name: /^Marcar como totalmente pagado: registrar/ }).click();
  const settle = page.getByRole("dialog", { name: /¿Registrar el saldo de/ });
  await settle.getByRole("button", { name: /^Registrar \$/ }).click();
  const toast2 = page.getByRole("status").filter({ hasText: /Listo: se registraron/ });
  await expect(toast2).toBeVisible();
  await toast2.getByRole("button", { name: "Comunicar por WhatsApp" }).click();
  dlg = page.getByRole("dialog", { name: "Mensaje para Persona 11" });
  await expect(dlg.getByRole("radio", { name: "Pago completo" })).toHaveAttribute("aria-checked", "true");
  text = await waText(dlg);
  expect(text).toContain("Confirmamos que tu reserva en Complejo Deportivo Sur está totalmente abonada.");
  expect(text).toContain("Saldo pendiente: $ 0.");
  await dlg.getByRole("button", { name: "Cerrar" }).click();
  await page.reload();
  await expect(page.getByText("Totalmente pagada").first()).toBeVisible();
  await expect(page.getByText(/Saldo total/).first()).toBeVisible();

  // 6) Cancelar → mensaje de cancelación; nunca habla de devoluciones sin registro
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(page.getByText("Reserva cancelada. El turno quedó libre.")).toBeVisible();
  await page.getByRole("button", { name: "Comunicar por WhatsApp: Persona 11" }).click();
  dlg = page.getByRole("dialog", { name: "Mensaje para Persona 11" });
  await expect(dlg.getByRole("radio", { name: "Cancelación" })).toHaveAttribute("aria-checked", "true");
  await expect(dlg.getByRole("radio")).toHaveText(["Cancelación", "Contacto"]); // nada de confirmar ni cobrar
  text = await waText(dlg);
  expect(text).toContain("quedó cancelada.");
  expect(text).not.toMatch(/devoluci|reintegr/i);
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // 7) Un aviso falso por URL no se muestra: la reserva rechazada no "se confirmó"
  await page.goto(`/panel/${DS}/reservas?q=${r.code}`);
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  await page.goto(`${page.url().split("?")[0]}?ok=confirmed`);
  await expect(page.getByText("Reserva confirmada.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Comunicar por WhatsApp/ })).toHaveCount(0);
});

test("V2-E: cliente con varias reservas, mensajes generales sin datos privados, Inicio en celular", async ({ page, request }) => {
  const DS = "complejo-deportivo-sur";
  await login(page, "duenio@deportivo-sur.example.com", OWNER_PW);
  await page.waitForURL("**/panel/**");
  await setupDeportivoTransfers(page);
  // Misma persona (mismo teléfono y email) con dos reservas
  const x = (await apiBook(request, DS, 0, 13)).json;
  const y = (await apiBook(request, DS, 1, 13)).json;
  expect(x.code).not.toBe(y.code);

  await page.goto(`/panel/${DS}/clientes?q=4444-0013`);
  await page.getByRole("link", { name: "Persona 13" }).click();
  await page.getByRole("button", { name: "Escribir por WhatsApp: Persona 13" }).click();
  const dlg = page.getByRole("dialog", { name: "Mensaje para Persona 13" });
  const about = dlg.getByLabel("Mensaje sobre");
  await expect(about).toHaveValue("general"); // no elige una reserva por su cuenta
  await expect(dlg.getByRole("radio", { name: "Contacto general" })).toHaveAttribute("aria-checked", "true");
  for (const name of ["Contacto general", "Enlace para reservar"]) {
    await dlg.getByRole("radio", { name }).click();
    const t = await waText(dlg);
    expect(t).not.toMatch(/\?t=|\/reserva\/|\$/);
    expect(t).not.toContain(x.code);
  }
  expect(await waText(dlg)).toContain(`/${DS}`);
  // Elegir explícitamente una de sus dos reservas → mensajes de esa reserva
  await expect(about.locator("option")).toHaveCount(3);
  await about.selectOption({ index: 1 });
  await expect(dlg.getByText(/^Reserva [A-HJ-NP-Z2-9]{8} · /)).toBeVisible();
  await expect(dlg.getByRole("radio", { name: "Pedido de seña" })).toHaveAttribute("aria-checked", "true");
  const t = await waText(dlg);
  expect(t).toMatch(new RegExp(`/reserva/(${x.code}|${y.code})\\?t=`));
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // Inicio en celular: "Para contactar" con un solo botón por fila y redactor usable
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/panel/${DS}`);
  const box = page.getByRole("region", { name: "Para contactar" });
  await expect(box).toBeVisible();
  const row = box.getByRole("listitem").filter({ hasText: "Persona 13" }).first();
  await expect(row.getByRole("button")).toHaveCount(1);
  await row.getByRole("button", { name: "Preparar mensaje de WhatsApp para Persona 13" }).click();
  const m = page.getByRole("dialog", { name: "Mensaje para Persona 13" });
  await expect(m.getByRole("radio", { name: "Recordatorio de seña" })).toHaveAttribute("aria-checked", "true");
  const bb = await m.boundingBox();
  expect(bb!.x).toBeGreaterThanOrEqual(0);
  expect(bb!.x + bb!.width).toBeLessThanOrEqual(390);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(sw).toBeLessThanOrEqual(390);
});

// ---------------------------------------------------------------------------- V2 etapa F
test("V2-F: plantilla personalizada con vista previa, historial (copiado, abierto, marcado) y centro de comunicaciones", async ({ page, request, context, browser }) => {
  const DS = "complejo-deportivo-sur";
  // Nunca se contacta un número real: wa.me se intercepta y responde vacío.
  await context.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>wa.me interceptado</title>" }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page, "duenio@deportivo-sur.example.com", OWNER_PW);
  await page.waitForURL("**/panel/**");
  await setupDeportivoTransfers(page);

  // 1) Plantilla de "Contacto": validación en vivo, vista previa y guardado
  await page.goto(`/panel/${DS}/configuracion`);
  await page.getByRole("link", { name: /Mensajes de WhatsApp/ }).click();
  await page.getByRole("navigation", { name: "Mensajes" }).getByRole("button", { name: /^Contacto$/ }).click();
  const body = page.getByLabel("Texto del mensaje");
  await body.fill("Hola {telefono}");
  await expect(page.getByText("La variable {telefono} no existe.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Guardar mensaje" })).toBeDisabled();
  await body.fill("{saludo} Te escribimos de {complejo} por {turno}.\nDirección: {direccion}\n{enlace}");
  await expect(page.locator("pre")).toContainText("¡Hola, Nicolás! Te escribimos de Complejo Deportivo Sur por Cancha 2,");
  await page.getByRole("button", { name: "Guardar mensaje" }).click();
  await expect(page.getByText("Mensaje guardado. Se usa desde ahora en todos los redactores.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Mensajes" }).getByRole("button", { name: /^Contacto\s*(Personalizado)?$/ })).toContainText("Personalizado");

  // 2) El redactor usa la plantilla con datos reales y registra cada paso (sin llamarlo "enviado")
  const bk = (await apiBook(request, DS, 0, 14)).json;
  await page.goto(`/panel/${DS}/reservas?q=${bk.code}`);
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Pagos y señas" })).toBeVisible();
  await page.getByRole("button", { name: "Preparar mensaje de WhatsApp para Persona 14" }).click();
  const dlg = page.getByRole("dialog", { name: "Mensaje para Persona 14" });
  await dlg.getByRole("radio", { name: "Contacto" }).click();
  const text = await dlg.getByLabel(/^Mensaje/).inputValue();
  expect(text).toMatch(new RegExp(`^¡Hola, Persona! Te escribimos de Complejo Deportivo Sur por .+, mañana de \\d\\d:\\d\\d a \\d\\d:\\d\\d\\.\\nDirección: Calle Falsa 123\\nhttp.*/${DS}/reserva/${bk.code}\\?t=`));
  await dlg.getByRole("button", { name: "Copiar mensaje" }).click();
  await expect(dlg.getByText("Mensaje copiado.")).toBeVisible();
  const popup = context.waitForEvent("page");
  await dlg.getByRole("link", { name: "Abrir WhatsApp" }).click();
  await (await popup).close();
  await expect(dlg.getByText("Se abrió WhatsApp. Si lo enviaste, podés dejarlo registrado.")).toBeVisible();
  await expect(dlg.getByText(/^Enviado|fue enviado/)).toHaveCount(0);
  await dlg.getByRole("button", { name: "Marcar como enviado" }).click();
  await expect(dlg.getByText("Marcado como enviado. Es un registro manual tuyo: WhatsApp no confirma el envío.")).toBeVisible();
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // 3) Centro de comunicaciones: historial con los tres estados y "Para contactar" con el último registro
  await page.getByRole("link", { name: /^Comunicaciones/ }).first().click();
  await page.getByRole("link", { name: "Historial" }).click();
  const rows = page.getByRole("row").filter({ hasText: "Persona 14" });
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Marcado a mano como enviado (WhatsApp no lo confirma)");
  await expect(rows.nth(1)).toContainText("WhatsApp abierto (sin confirmar envío)");
  await expect(rows.nth(2)).toContainText("Preparado (copiado)");
  await page.getByLabel("Estado").selectOption("OPENED");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Persona 14" })).toHaveCount(1);
  await page.getByRole("link", { name: "Para contactar" }).click();
  const sena = page.getByRole("region", { name: "Esperan la seña" });
  await expect(sena.getByRole("listitem").filter({ hasText: "Persona 14" })).toContainText("Marcado a mano como enviado (WhatsApp no lo confirma) · Contacto");

  // 4) Restaurar el texto predeterminado
  await page.goto(`/panel/${DS}/configuracion/mensajes`);
  await page.getByRole("navigation", { name: "Mensajes" }).getByRole("button", { name: /^Contacto\s*(Personalizado)?$/ }).click();
  await page.getByRole("button", { name: "Restaurar predeterminado" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, restaurar" }).click();
  await expect(page.getByText("Se restauró el texto predeterminado.")).toBeVisible();

  // 5) El personal no administra plantillas (otro complejo, rol con menos permisos)
  const staff = await browser.newPage();
  await staff.goto("/login");
  await staff.getByLabel("Email").fill("staff@futbol-norte.example.com");
  await staff.getByLabel("Contraseña").fill(OWNER_PW);
  await staff.getByRole("button", { name: "Ingresar" }).click();
  await staff.waitForURL("**/panel/**");
  const res = await staff.goto("/panel/futbol-norte/configuracion/mensajes");
  expect(res?.status()).toBe(404);
  await staff.goto("/panel/futbol-norte/comunicaciones");
  await expect(staff.getByRole("heading", { level: 1, name: "Comunicaciones" })).toBeVisible();
  await staff.close();
});

test("V2-G: compartir disponibilidad real desde Calendario y Comunicaciones, sin datos privados; celular", async ({ page, context }) => {
  const FN = "futbol-norte";
  // Nunca se contacta a nadie: wa.me se intercepta.
  await context.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>wa.me interceptado</title>" }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  await login(page, "staff@futbol-norte.example.com", OWNER_PW);
  await page.waitForURL("**/panel/**");

  // 1) Calendario: buscar, elegir horarios y armar el mensaje con el enlace público
  await page.goto(`/panel/${FN}/calendario`);
  await page.getByRole("button", { name: "Compartir disponibilidad" }).click();
  const dlg = page.getByRole("dialog", { name: "Compartir disponibilidad" });
  await dlg.getByLabel("Fecha").fill(tomorrow);
  await dlg.getByRole("button", { name: "Buscar horarios" }).click();
  const chips = dlg.getByRole("button", { pressed: true });
  await expect(chips.first()).toBeVisible();
  const all = await chips.count();
  expect(all).toBeGreaterThan(1);
  const msg = dlg.getByLabel(/^Mensaje/);
  const text = await msg.inputValue();
  expect(text).toMatch(/^\S+ ¡Turnos disponibles en .+!\n📅 Mañana/);
  expect(text).toMatch(new RegExp(`Reservá tu turno acá:\\nhttp\\S*/${FN}$`));
  expect(text).toContain("La disponibilidad puede cambiar");
  expect(text).not.toMatch(/\/reserva\/|[?&]t=|\$/);
  // Elegir: sacar un horario lo quita del texto; sin horarios no se puede compartir
  const first = chips.first();
  const firstTime = (await first.textContent())!.trim();
  await first.click();
  await expect(dlg.getByRole("button", { pressed: true })).toHaveCount(all - 1);
  await dlg.getByRole("button", { name: "Ninguno" }).click();
  await expect(dlg.getByRole("button", { name: "Copiar mensaje" })).toBeDisabled();
  await expect(dlg.getByRole("link", { name: "Compartir en WhatsApp" })).toHaveCount(0);
  await dlg.getByRole("button", { name: "Todos" }).click();
  expect(await msg.inputValue()).toContain(`• ${firstTime}`);
  // Precios opcionales
  await dlg.getByLabel("Incluir precios").check();
  expect(await msg.inputValue()).toMatch(/• \d\d:\d\d — \$ /);
  // Editar, copiar y compartir (wa.me sin número: la persona elige el chat o grupo)
  await msg.fill((await msg.inputValue()) + "\n¡Los esperamos!");
  await expect(dlg.getByText("(editado)")).toBeVisible();
  await dlg.getByRole("button", { name: "Copiar mensaje" }).click();
  await expect(dlg.getByText("Mensaje copiado.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("¡Los esperamos!");
  const href = await dlg.getByRole("link", { name: "Compartir en WhatsApp" }).getAttribute("href");
  expect(href).toMatch(/^https:\/\/wa\.me\/\?text=/);
  expect(decodeURIComponent(href!.split("text=")[1]!)).toContain("¡Los esperamos!");
  const popup = context.waitForEvent("page");
  await dlg.getByRole("link", { name: "Compartir en WhatsApp" }).click();
  await (await popup).close();
  // Franja horaria: menos horarios
  await dlg.getByLabel("Desde").fill("20:00");
  await dlg.getByLabel("Hasta").fill("22:00");
  await dlg.getByRole("button", { name: "Buscar horarios" }).click();
  await expect(dlg.getByText("Buscando horarios libres…")).toHaveCount(0);
  const ranged = await dlg.getByRole("button", { pressed: true }).count();
  expect(ranged).toBeLessThan(all);
  for (const t of await dlg.getByRole("button", { pressed: true }).allTextContents()) expect(t.trim() >= "20:00" && t.trim() < "22:00").toBe(true);
  await dlg.getByRole("button", { name: "Cerrar" }).click();

  // 2) Comunicaciones en celular: el mismo diálogo, sin desbordes
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/panel/${FN}/comunicaciones`);
  await page.getByRole("button", { name: "Compartir disponibilidad" }).click();
  const m = page.getByRole("dialog", { name: "Compartir disponibilidad" });
  await m.getByLabel("Fecha").fill(tomorrow);
  await m.getByRole("button", { name: "Buscar horarios" }).click();
  await expect(m.getByRole("button", { pressed: true }).first()).toBeVisible();
  await expect(m.getByRole("link", { name: "Compartir en WhatsApp" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await m.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390.5);
});

// ---------------------------------------------------------------------------- V2 etapa I
/** Foto "de celular": degradado con algo de ruido, JPEG de alta calidad (comprime como una foto real). */
async function phonePhoto(w: number, h: number, noise: number, quality: number) {
  const sharp = (await import("sharp")).default;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    const n = () => (Math.random() - 0.5) * noise;
    raw[o] = Math.max(0, Math.min(255, (x / w) * 255 + n()));
    raw[o + 1] = Math.max(0, Math.min(255, (y / h) * 255 + n()));
    raw[o + 2] = Math.max(0, Math.min(255, 128 + n()));
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality }).toBuffer();
}

test("V2-I: fotos grandes de celular se suben (portada y cancha): el navegador las achica y el servidor las valida", async ({ page }) => {
  test.setTimeout(90_000);
  const cover = await phonePhoto(3000, 2250, 90, 97);
  expect(cover.length).toBeGreaterThan(2 * 1024 * 1024); // antes: «Body exceeded 2mb limit»
  await login(page, "duenio@deportivo-sur.example.com", OWNER_PW);
  await page.waitForURL("**/panel/**");
  await page.goto("/panel/complejo-deportivo-sur/pagina");
  await page.getByLabel(/Archivo de imagen \(subir portada\)/).setInputFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer: cover });
  await expect(page.getByText(/Imagen optimizada para subir \(\d+,?\.?\d* MB → /)).toBeVisible();
  await page.getByRole("button", { name: "Subir portada", exact: true }).click();
  await expect(page.getByAltText("Portada actual")).toBeVisible({ timeout: 20_000 });

  // Cancha: el tope del servidor es 1,5 MB; una foto de ~3 MB igual entra
  await page.goto("/panel/complejo-deportivo-sur/canchas");
  await page.getByRole("main").getByRole("link").filter({ hasText: /Cancha|Fútbol|Pádel/ }).first().click();
  const court = await phonePhoto(2250, 3000, 90, 97);
  expect(court.length).toBeGreaterThan(1_572_864);
  const before = await page.locator("main img").count();
  await page.getByLabel("Imagen de la cancha").setInputFiles({ name: "cancha.jpg", mimeType: "image/jpeg", buffer: court });
  await expect(page.getByText(/Imagen optimizada para subir/)).toBeVisible();
  await page.getByRole("button", { name: "Subir imagen", exact: true }).click();
  await expect(page.locator("main img")).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.getByText("La imagen debe ser JPG, PNG o WebP de hasta 1,5 MB.")).toHaveCount(0);
});

// ---------------------------------------------------------------------------- V2 etapa K
test("V2-K: alta completa de un complejo nuevo — superadmin, dueño, personal, puesta en marcha y primera reserva", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const PW = "Clave-Alta-K-2026!";
  // 1) Superadmin: crea el complejo y da acceso al dueño y a un empleado
  await loginSuperadmin(page);
  await page.goto("/admin/complejos");
  await page.getByRole("button", { name: "Nuevo complejo" }).click();
  const nuevo = page.getByRole("dialog", { name: "Nuevo complejo" });
  await nuevo.getByLabel("Nombre").fill("Complejo Alta K");
  await nuevo.getByLabel("Slug (URL)").fill("alta-k");
  await nuevo.getByRole("button", { name: "Crear complejo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Complejo creado: /alta-k" })).toBeVisible();
  for (const [name, email, role] of [["Dueña Alta", "duena@alta-k.example.com", "OWNER"], ["Empleado Alta", "empleado@alta-k.example.com", "STAFF"]] as const) {
    await page.reload();
    await page.getByRole("button", { name: "Asignar administrador" }).click();
    const d = page.getByRole("dialog", { name: "Asignar administrador a un complejo" });
    await d.getByLabel("Complejo").selectOption({ label: "Complejo Alta K" });
    await d.getByLabel("Nombre").fill(name);
    await d.getByLabel("Email").fill(email);
    await d.getByLabel("Rol").selectOption(role);
    await d.getByLabel(/Contraseña inicial/).fill(PW);
    await d.getByRole("button", { name: "Asignar" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Usuario creado y asignado." })).toBeVisible();
  }

  // 2) Dueña: puesta en marcha completa
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.150" } });
  const o = await ctx.newPage();
  await login(o, "duena@alta-k.example.com", PW);
  await o.waitForURL("**/panel/alta-k");
  await expect(o.getByRole("link", { name: /Puesta en marcha: 0 de 7 pasos/ })).toBeVisible();
  await o.goto("/panel/alta-k/ajustes");
  await o.getByLabel("Teléfono").fill("11 4000-1234");
  await o.getByLabel("Dirección").fill("Av. Demo 1234, Ciudad");
  await o.getByLabel("Descripción").fill("Canchas de pádel techadas con vestuarios.");
  await o.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(o.getByText("Ajustes guardados.")).toBeVisible();
  await o.goto("/panel/alta-k/canchas");
  await o.getByLabel("Nombre").fill("Cancha Central");
  await o.getByLabel("Deporte").selectOption("PADEL");
  await o.getByLabel("Capacidad (jugadores)").fill("4");
  await o.getByLabel("Precio base por hora ($)").fill("24000");
  await o.getByRole("button", { name: "Crear cancha" }).click();
  await o.waitForURL(/\/canchas\/[0-9a-f-]{36}\?nueva=1/);
  for (let d = 1; d <= 7; d++) await o.locator(`input[name="open_${d}"]`).check();
  await o.getByRole("button", { name: "Guardar horario" }).click();
  await expect(o.getByText("Horario guardado.")).toBeVisible();
  await o.getByText("+ Agregar tarifa").click();
  await o.locator('select[name="durationMinutes"]').selectOption("90");
  await o.getByLabel("Precio ($)").fill("34000");
  await o.getByRole("button", { name: "Agregar tarifa" }).click();
  await expect(o.getByText("Tarifa agregada.")).toBeVisible();
  await o.goto("/panel/alta-k/cobros");
  await o.locator('select[name="depositType"]').selectOption("FIXED");
  await o.getByRole("textbox", { name: /^Valor de la seña/ }).fill("6000");
  await o.getByLabel("Alias").fill("alta.k.mp");
  await o.getByLabel("Titular de la cuenta").fill("Complejo Alta K SRL");
  await o.getByRole("button", { name: "Guardar datos de cobro" }).click();
  await o.getByRole("button", { name: "Sí, guardar" }).click();
  await expect(o.getByText("Datos de cobro guardados.")).toBeVisible();
  await o.goto("/panel/alta-k/pagina");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await o.getByLabel(/Archivo de imagen \(subir logo\)/).setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await o.getByRole("button", { name: "Subir logo", exact: true }).click();
  await expect(o.getByAltText("Logo actual")).toBeVisible();
  await o.goto("/panel/alta-k/bienvenida");
  await o.getByRole("button", { name: "Ya revisé las reglas" }).click();
  await expect(o.getByRole("button", { name: "Terminar puesta en marcha" })).toBeVisible();
  await o.getByRole("button", { name: "Terminar puesta en marcha" }).click();
  await expect(o.getByText(/\/alta-k$/).first()).toBeVisible();
  await o.goto("/panel/alta-k");
  await expect(o.getByRole("link", { name: /Puesta en marcha/ })).toHaveCount(0);

  // 3) Empleado: entra al panel operativo, no a la configuración
  const sctx = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.151" } });
  const s = await sctx.newPage();
  await login(s, "empleado@alta-k.example.com", PW);
  await s.waitForURL("**/panel/alta-k");
  expect((await s.goto("/panel/alta-k/calendario"))?.status()).toBe(200);
  // Ve los datos bancarios (para dárselos a un jugador) pero no puede cambiarlos.
  await s.goto("/panel/alta-k/cobros");
  await expect(s.getByText("Solo el dueño del complejo puede cambiar los datos bancarios.", { exact: false })).toBeVisible();
  await expect(s.getByRole("button", { name: "Guardar datos de cobro" })).toHaveCount(0);
  for (const path of ["equipo", "ajustes", "canchas"]) expect((await s.goto(`/panel/alta-k/${path}`))?.status()).toBe(404);

  // 4) Jugador sin cuenta: reserva con seña en la página pública nueva y el complejo la ve
  const p = await browser.newPage({ extraHTTPHeaders: { "x-real-ip": "203.0.113.152" } });
  await p.goto("/alta-k");
  await expect(p.getByRole("heading", { level: 1, name: "Complejo Alta K" })).toBeVisible();
  await p.getByRole("radiogroup", { name: "Fecha" }).getByRole("radio").nth(1).click();
  await p.getByRole("radio", { name: /^Cancha Central/ }).click();
  await p.getByRole("radio", { name: "90 min" }).click();
  await p.getByRole("button", { name: /^20:00/ }).click();
  await expect(p.getByText("Seña a transferir ahora")).toBeVisible();
  await p.getByLabel("Nombre y apellido").fill("Primera Reserva");
  await p.getByLabel("Teléfono").fill("11 5555-7777");
  await p.getByLabel("Email").fill("primera@example.com");
  await p.getByRole("button", { name: "Reservar y ver datos para transferir" }).click();
  await expect(p.getByText("alta.k.mp")).toBeVisible();
  await s.goto("/panel/alta-k/reservas");
  await expect(s.getByText("Primera Reserva")).toBeVisible();
  await Promise.all([ctx.close(), sctx.close(), p.close()]);
});
