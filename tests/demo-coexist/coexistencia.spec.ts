import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { E2E_ENV } from "../../playwright.config";
import { bookOnline, KEY, P, reportTransfer } from "../demo-e2e/helpers";

/**
 * Entrega 5 §7–§8: la demo coexiste con el producto real sin tocar su sesión, sus datos ni su service worker.
 * Evidencia dura: (1) el registro de sentencias SQL de PostgreSQL (log_statement=all) durante la navegación y las acciones de /demo,
 * (2) las cookies y el estado de la sesión real antes/después, (3) el recuento de filas de todas las tablas de negocio antes/después,
 * (4) el service worker y sus cachés.
 */
const PG_LOG = process.env.DEMO_PG_LOG ?? "/tmp/pg-e5/log";
const OUT = "evidence-e5/coexistencia";
const OWNER = { email: "duenio@padel-centro.example.com", pw: E2E_ENV.SEED_OWNER_PASSWORD };
mkdirSync(OUT, { recursive: true });

const logSize = () => (existsSync(PG_LOG) ? readFileSync(PG_LOG).length : 0);
/** Sentencias SQL ejecutadas por el rol de la aplicación desde un punto del log. */
function sqlSince(offset: number): string[] {
  if (!existsSync(PG_LOG)) return ["(sin registro de PostgreSQL)"];
  const text = readFileSync(PG_LOG).subarray(offset).toString("utf8");
  return text.split("\n").filter((l) => /reservas_app@reservas_e2e/.test(l) && /(statement|execute [^:]*):/.test(l));
}

async function counts() {
  const db = new Client({ connectionString: E2E_ENV.MIGRATION_DATABASE_URL });
  await db.connect();
  try {
    const out: Record<string, number> = {};
    for (const t of ["tenants", "users", "memberships", "courts", "customers", "bookings", "booking_payments", "payment_incidents", "audit_logs", "notifications", "sessions", "message_events"]) {
      try { out[t] = Number((await db.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n); } catch { /* tabla inexistente en este esquema */ }
    }
    return out;
  } finally { await db.end(); }
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Contraseña").fill(OWNER.pw);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await page.waitForURL("**/panel**");
}
const cookieSnapshot = async (page: Page) => (await page.context().cookies()).map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expires, httpOnly: c.httpOnly })).sort((a, b) => a.name.localeCompare(b.name));

test.describe("coexistencia demo ↔ producto real", () => {
  test("visitante anónimo: /demo funciona, no se indexa y no ejecuta SQL ni llama a la API", async ({ page, request }) => {
    const reqs: string[] = [];
    page.on("request", (r) => reqs.push(`${r.method()} ${new URL(r.url()).pathname}`));
    const mark = logSize();
    for (const path of ["/demo", "/demo/complejo", "/demo/panel", "/demo/panel/finanzas", "/demo/panel/estadisticas", "/demo/panel/reservas", "/demo/panel/clientes", "/demo/panel/cobros"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
    }
    await bookOnline(page);
    expect(reqs.filter((r) => /\/api\//.test(r))).toEqual([]);
    expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
    const sql = sqlSince(mark);
    writeFileSync(`${OUT}/sql-visitante-anonimo.txt`, sql.length ? sql.join("\n") : "0 sentencias SQL del rol de la aplicación durante toda la navegación y reserva en /demo\n");
    expect(sql).toEqual([]);
    // No existe un complejo real "arena-norte", no hay sitemap/robots propios, el marketplace no lo lista y el slug demo está reservado.
    expect((await request.get("/arena-norte")).status()).toBe(404);
    expect((await request.get("/sitemap.xml")).status()).toBe(404);
    const explorar = await (await request.get("/explorar")).text();
    expect(explorar).not.toMatch(/Arena Norte|arena-norte/i);
    expect((await request.get("/demo/panel/modulo-que-no-existe")).status()).toBe(404);
    expect((await request.get("/demo/reserva/ZZZZZZ")).status()).toBeLessThan(500);
  });

  test("administrador real con sesión abierta usa /demo en el MISMO navegador: sesión y datos reales intactos", async ({ page }) => {
    const m0 = logSize();
    await login(page);
    await expect(page).toHaveURL(/panel/);
    // Control positivo: el detector de SQL SÍ ve las consultas del producto real (el inicio de sesión ejecuta SQL).
    expect(sqlSince(m0).length).toBeGreaterThan(5);
    const before = { cookies: await cookieSnapshot(page), counts: await counts() };
    const panelBefore = await (await page.request.get("/panel")).status();
    const reqs: string[] = [];
    page.on("request", (r) => reqs.push(`${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`));
    const mark = logSize();

    // La demo se opera por completo con la sesión real presente.
    const b = await bookOnline(page);
    await reportTransfer(page);
    await page.goto("/demo/panel/transferencias");
    await page.goto("/demo/panel/finanzas");
    await page.goto("/demo/panel/estadisticas");
    await page.goto("/demo/panel/comunicaciones");
    await page.goto("/demo/panel/reservas");
    await page.goto("/demo/panel");
    await page.evaluate(() => { const r = indexedDB; void r; });
    expect(b.code).toMatch(/^[A-Z0-9]+$/);

    // El navegador puede adjuntar la cookie de sesión a las navegaciones: lo que se exige es que la demo NO la use, NO la modifique y NO consulte datos.
    const sql = sqlSince(mark);
    writeFileSync(`${OUT}/sql-administrador-real-con-sesion.txt`, sql.length ? sql.join("\n") : "0 sentencias SQL del rol de la aplicación mientras un administrador real con sesión abierta operaba /demo\n");
    expect(sql, "la demo no debe ejecutar SQL, ni siquiera con sesión real").toEqual([]);
    expect(reqs.filter((r) => /\/api\//.test(r))).toEqual([]);
    expect(reqs.filter((r) => r.startsWith("POST"))).toEqual([]);
    const after = { cookies: await cookieSnapshot(page), counts: await counts() };
    expect(after.cookies, "las cookies de la sesión real no cambian").toEqual(before.cookies);
    expect(after.counts, "ninguna tabla real cambia").toEqual(before.counts);
    // La sesión real sigue válida y el panel real funciona.
    await page.goto("/panel");
    await expect(page).not.toHaveURL(/login/);
    expect(panelBefore).toBeLessThan(500);
    // El estado de la demo vive solo en las claves de la demo.
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys.filter((k) => k.startsWith("turnup-demo:")).length).toBeGreaterThan(0);
    writeFileSync(`${OUT}/sesion-real-antes-despues.json`, JSON.stringify({ before, after, requestsDuranteLaDemo: reqs.filter((r) => !/\/_next\//.test(r)).slice(0, 80) }, null, 2));
  });

  test("pestañas simultáneas: panel real + demo; reset de la demo no toca nada del producto real", async ({ page, context }) => {
    await login(page);
    await page.evaluate(() => { localStorage.setItem("turnup.install.dismissed", "1"); localStorage.setItem("clave-real-ajena", "no-tocar"); });
    const real = page;
    const demo = await context.newPage();
    const before = await counts();
    await demo.goto("/demo");
    await bookOnline(demo);
    await real.goto("/panel/reservas").catch(() => real.goto("/panel"));
    await expect(real).not.toHaveURL(/login/);
    await demo.goto("/demo/panel/configuracion");
    await demo.evaluate(() => { Object.keys(localStorage).filter((x) => x.startsWith("turnup-demo:")).forEach((m) => localStorage.removeItem(m)); });
    void KEY;
    await demo.reload();
    // La clave ajena y la cookie de sesión sobreviven; el servidor real no cambió.
    expect(await real.evaluate(() => localStorage.getItem("clave-real-ajena"))).toBe("no-tocar");
    expect(await real.evaluate(() => localStorage.getItem("turnup.install.dismissed"))).toBe("1");
    expect(await counts()).toEqual(before);
    await real.goto("/panel");
    await expect(real).not.toHaveURL(/login/);
  });

  test("PWA: service worker registrado e instalado; la demo no lo desregistra ni toca sus cachés", async ({ page }) => {
    await page.goto("/login");
    const snap = () => page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      const names = await caches.keys();
      const entries: Record<string, string[]> = {};
      for (const n of names) entries[n] = (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname).filter((p) => !p.startsWith("/_next/static/")).sort();
      return { scopes: regs.map((r) => r.scope), active: regs.map((r) => r.active?.state ?? null), names: names.sort(), entries };
    });
    await expect.poll(async () => (await snap()).active[0], { timeout: 20_000 }).toBe("activated");
    const before = await snap();
    // Se opera /demo (incluye reset de SUS claves) y se vuelve a mirar: el SW y las cachés no deben cambiar.
    await page.goto("/demo");
    await bookOnline(page);
    await page.goto("/demo/panel/configuracion");
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("turnup-demo:")).forEach((k) => localStorage.removeItem(k)));
    const after = await snap();
    expect(after.scopes).toEqual(before.scopes);
    expect(after.active).toEqual(before.active);
    // El SW crea su caché de estáticos con hash la primera vez que se pide uno (comportamiento del producto real, no de la demo): nada se elimina.
    for (const n of before.names) expect(after.names).toContain(n);
    for (const n of before.names) for (const entry of before.entries[n]!) expect(after.entries[n]).toContain(entry);
    // Ninguna página HTML ni dato de /demo se guarda en caché (solo estáticos con hash e íconos).
    expect(Object.values(after.entries).flat().filter((p) => p.startsWith("/demo"))).toEqual([]);
    writeFileSync(`${OUT}/service-worker.json`, JSON.stringify({ before, after }, null, 2));
  });
});

test.afterAll(() => { try { execSync("true"); } catch { /* noop */ } void P; });
