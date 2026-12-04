import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_ENV } from "../../playwright.config";
import { resetRateLimits } from "./reset-limits";

const OWNER_PW = E2E_ENV.SEED_OWNER_PASSWORD;
const SLUG = "complejo-deportivo-sur";
const OUT = process.env.EXPORT_EVIDENCE_DIR ?? "/tmp/evidence";

test.beforeEach(async ({ context }, info) => {
  await resetRateLimits();
  let h = 0;
  for (const ch of `${info.project.name}:exp:${info.title}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  await context.setExtraHTTPHeaders({ "x-real-ip": `10.${(h >> 16) & 255}.${(h >> 8) & 255}.${(h & 253) + 1}` });
});

/** Reservas FICTICIAS en la base E2E aislada (*_e2e) para que el archivo tenga contenido. Idempotente. */
async function seedFictitiousBookings() {
  const url = new URL(E2E_ENV.MIGRATION_DATABASE_URL);
  if (!url.pathname.endsWith("_e2e")) throw new Error("Solo se siembra en bases *_e2e");
  const db = new Client({ connectionString: E2E_ENV.MIGRATION_DATABASE_URL });
  await db.connect();
  try {
    const t = (await db.query("SELECT id FROM tenants WHERE slug = $1", [SLUG])).rows[0]?.id as string;
    if ((await db.query("SELECT 1 FROM bookings WHERE tenant_id = $1 AND code LIKE 'EXP%'", [t])).rowCount) return;
    const court = (await db.query("SELECT id FROM courts WHERE tenant_id = $1 ORDER BY name LIMIT 1", [t])).rows[0]?.id as string;
    const cust = (await db.query("INSERT INTO customers (tenant_id, contact_key, name, phone) VALUES ($1, 'tel:1155550001', 'Cliente Ficticio', '1155550001') RETURNING id", [t])).rows[0].id as string;
    for (let i = 0; i < 3; i++) {
      const day = new Date(Date.now() + (i + 1) * 86_400_000).toISOString().slice(0, 10);
      const b = await db.query(
        `INSERT INTO bookings (tenant_id, court_id, customer_id, code, status, source, starts_at, ends_at, duration_minutes, price_amount, currency, customer_name, customer_phone, idempotency_key, version)
         VALUES ($1,$2,$3,$4,'CONFIRMED','MANUAL',($5::date + time '13:00') , ($5::date + time '14:00'), 60, 4000000, 'ARS', $6, '1155550001', $7, 1) RETURNING id`,
        [t, court, cust, `EXP${i}0001`, day, i === 0 ? "=HYPERLINK(\"http://ejemplo.invalido\",\"Cliente\")" : `Cliente Ficticio ${i}`, `exp-idem-000000${i}`],
      );
      await db.query("INSERT INTO booking_payments (tenant_id, booking_id, kind, method, amount, idempotency_key) VALUES ($1,$2,'DEPOSIT','CASH',1000000,$3)", [t, b.rows[0].id, `exp-pay-0000000${i}`]);
    }
  } finally {
    await db.end();
  }
}

/** Descarga con reintento: el tope de 6 exportaciones por minuto por usuario es compartido entre las pruebas. */
async function downloadFile(page: Page, dialog: ReturnType<Page["getByRole"]>) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const dl = page.waitForEvent("download", { timeout: 20_000 }).catch(() => null);
    const limited = page.waitForResponse((r) => r.url().includes("/exportar?") && r.status() === 429, { timeout: 20_000 }).catch(() => null);
    await dialog.getByRole("button", { name: "Descargar" }).click();
    const first = await Promise.race([dl.then((d) => (d ? "dl" : "none")), limited.then((r) => (r ? "429" : "none"))]);
    if (first === "dl") return (await dl)!;
    if (first === "429") { await page.waitForTimeout(61_000); continue; }
  }
  throw new Error("No se obtuvo la descarga");
}

async function loginOwner(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("duenio@deportivo-sur.example.com");
  await page.getByLabel("Contraseña").fill(OWNER_PW);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await page.waitForURL(`**/panel/${SLUG}`);
}

// Modal «Exportar»: botón visible, filtros, conteo real, descarga real, estados vacío y de error recuperable. @mobile
test("exportar reservas: modal accesible, descarga real y errores recuperables @mobile", async ({ page }, info) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  await seedFictitiousBookings();
  await loginOwner(page);
  await page.goto(`/panel/${SLUG}/reservas`);
  const button = page.getByRole("button", { name: "Exportar", exact: true });
  await expect(button).toBeVisible();
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Exportar reservas" });
  await expect(dialog).toBeVisible();
  // Valores por defecto: este mes, fecha del turno, todas las canchas (incluidas archivadas), todos los estados
  await expect(dialog.getByLabel("Período")).toHaveValue("mes");
  await expect(dialog.getByLabel("Criterio de fecha")).toHaveValue("turno");
  await expect(dialog.getByRole("combobox", { name: /^Cancha/ })).toHaveValue("");
  await expect(dialog.getByLabel("Estado de la reserva")).toHaveValue("");
  await expect(dialog.getByTestId("export-summary")).toContainText("America/Argentina/Buenos_Aires");
  await expect(dialog.getByTestId("export-count")).not.toContainText("Calculando");
  await page.screenshot({ path: `${OUT}/modal-${info.project.name}.png` });

  // Historial completo → cuenta real y descarga real del Excel
  await dialog.getByLabel("Período").selectOption("historial");
  await expect(dialog.getByTestId("export-count")).toContainText(/Se exportarán \d+ reservas|No hay reservas/);
  const file = await downloadFile(page, dialog);
  expect(file.suggestedFilename()).toMatch(/^turnup-complejo-deportivo-sur-reservas-historial-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const path = `${OUT}/descarga-${info.project.name}.xlsx`;
  await file.saveAs(path);
  await expect(dialog.getByTestId("export-result")).toContainText("Descargamos");
  await page.screenshot({ path: `${OUT}/modal-descargado-${info.project.name}.png` });

  // Rango inválido: no se puede descargar
  await dialog.getByLabel("Período").selectOption("rango");
  await dialog.getByLabel("Desde").fill("2030-05-10");
  await dialog.getByLabel("Hasta").fill("2030-05-01");
  await expect(dialog.getByRole("alert")).toContainText("Desde");
  await expect(dialog.getByRole("button", { name: "Descargar" })).toBeDisabled();

  // Estado vacío: un rango sin reservas no permite "descargar" un archivo vacío
  await dialog.getByLabel("Desde").fill("1999-01-01");
  await dialog.getByLabel("Hasta").fill("1999-01-31");
  await expect(dialog.getByTestId("export-count")).toContainText("No hay reservas con estos filtros");
  await expect(dialog.getByRole("button", { name: "Descargar" })).toBeDisabled();
  await page.screenshot({ path: `${OUT}/modal-vacio-${info.project.name}.png` });

  // Error del servidor: se informa, no se simula éxito; luego se recupera
  await dialog.getByLabel("Período").selectOption("historial");
  await expect(dialog.getByRole("button", { name: "Descargar" })).toBeEnabled();
  let fail = true;
  await page.route("**/exportar?**formato=**", async (route) => {
    const u = route.request().url();
    if (fail && !u.includes("accion=contar")) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "Error interno simulado." } }) });
    return route.continue();
  });
  await dialog.getByRole("button", { name: "Descargar" }).click();
  await expect(dialog.getByTestId("export-result")).toContainText("Error interno simulado");
  await page.screenshot({ path: `${OUT}/modal-error-${info.project.name}.png` });
  fail = false;
  expect((await downloadFile(page, dialog)).suggestedFilename()).toMatch(/\.xlsx$/);
  writeFileSync(`${OUT}/.ok-${info.project.name}`, "ok");
});

test("la API de exportación exige sesión y rechaza formatos y rangos inválidos", async ({ page, request }) => {
  const anon = await request.get(`/panel/${SLUG}/exportar?tipo=reservas&formato=xlsx`);
  expect([401, 403, 404]).toContain(anon.status());
  expect(anon.headers()["content-type"] ?? "").not.toContain("spreadsheetml");
  await loginOwner(page);
  const bad = await page.request.get(`/panel/${SLUG}/exportar?tipo=reservas&formato=pdf`);
  expect(bad.status()).toBe(400);
  const range = await page.request.get(`/panel/${SLUG}/exportar?tipo=reservas&formato=csv&periodo=rango&desde=2030-05-10&hasta=2030-05-01`);
  expect(range.status()).toBe(400);
  const ok = await page.request.get(`/panel/${SLUG}/exportar?tipo=reservas&formato=csv&periodo=historial`);
  expect(ok.status()).toBe(200);
  expect(ok.headers()["cache-control"]).toContain("no-store");
  expect(ok.headers()["x-content-type-options"]).toBe("nosniff");
  expect(ok.headers()["content-disposition"]).toMatch(/^attachment; filename="turnup-complejo-deportivo-sur-reservas-historial-[\d-]+\.csv"$/);
  // un tenantId enviado por el navegador se ignora: el complejo sale de la sesión y la URL
  const other = await page.request.get(`/panel/futbol-norte/exportar?tipo=reservas&formato=csv&periodo=historial`);
  expect([403, 404]).toContain(other.status());
});
