import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_ENV } from "../../playwright.config";
import { resetRateLimits } from "./reset-limits";

const PW = E2E_ENV.SEED_OWNER_PASSWORD;
const SLUG = "complejo-deportivo-sur";
const OUT = process.env.EXPORT_EVIDENCE_DIR ?? "/tmp/evidence";

test.beforeEach(async ({ context }, info) => {
  await resetRateLimits();
  let h = 0;
  for (const ch of `${info.project.name}:mod:${info.title}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  await context.setExtraHTTPHeaders({ "x-real-ip": `10.${(h >> 16) & 255}.${(h >> 8) & 255}.${(h & 253) + 1}` });
});

/** Datos FICTICIOS en la base E2E aislada (*_e2e): turnos, cobros y una transferencia informada. Idempotente. */
async function seed() {
  const url = new URL(E2E_ENV.MIGRATION_DATABASE_URL);
  if (!url.pathname.endsWith("_e2e")) throw new Error("Solo se siembra en bases *_e2e");
  const db = new Client({ connectionString: E2E_ENV.MIGRATION_DATABASE_URL });
  await db.connect();
  try {
    const t = (await db.query("SELECT id FROM tenants WHERE slug = $1", [SLUG])).rows[0]?.id as string;
    // la transferencia sembrada queda VERIFICADA (no «por verificar») para no alterar los contadores de otras pruebas
    if ((await db.query("SELECT 1 FROM bookings WHERE tenant_id = $1 AND code = 'MOD20001' AND payment_status = 'VERIFIED'", [t])).rowCount) return;
    // limpia una siembra incompleta anterior (solo datos ficticios MOD*, base *_e2e)
    await db.query("DELETE FROM booking_payments WHERE tenant_id = $1 AND booking_id IN (SELECT id FROM bookings WHERE tenant_id = $1 AND code LIKE 'MOD%')", [t]);
    await db.query("DELETE FROM bookings WHERE tenant_id = $1 AND code LIKE 'MOD%'", [t]);
    await db.query("DELETE FROM customers WHERE tenant_id = $1 AND contact_key = 'tel:1155550777'", [t]);
    const court = (await db.query("SELECT id FROM courts WHERE tenant_id = $1 ORDER BY name LIMIT 1", [t])).rows[0]?.id as string;
    const cust = (await db.query("INSERT INTO customers (tenant_id, contact_key, name, phone, email) VALUES ($1, 'tel:1155550777', 'Cliente Modulo', '1155550777', 'modulo@example.com') RETURNING id", [t])).rows[0].id as string;
    for (let i = 0; i < 3; i++) {
      const day = new Date(Date.now() - (i + 1) * 86_400_000).toISOString().slice(0, 10);
      const transfer = i === 2;
      const b = await db.query(
        `INSERT INTO bookings (tenant_id, court_id, customer_id, code, status, source, starts_at, ends_at, duration_minutes, price_amount, currency, customer_name, customer_phone, idempotency_key, version, payment_status, amount_due, transfer_reported_at, expires_at)
         VALUES ($1,$2,$3,$4,$8,'MANUAL',($5::date + time '15:00'), ($5::date + time '16:00'), 60, 4000000, 'ARS', 'Cliente Modulo', '1155550777', $6, 1, $7, $9, $10, $11) RETURNING id`,
        [t, court, cust, `MOD${i}0001`, day, `mod-idem-000000${i}`, transfer ? "VERIFIED" : null, "CONFIRMED", transfer ? 4000000 : null, transfer ? new Date() : null, null],
      );
      if (!transfer) await db.query("INSERT INTO booking_payments (tenant_id, booking_id, kind, method, amount, paid_at, idempotency_key) VALUES ($1,$2,'DEPOSIT','CASH',1000000, now(), $3)", [t, b.rows[0].id, `mod-pay-0000000${i}`]);
    }
  } finally {
    await db.end();
  }
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Contraseña").fill(PW);
  await page.getByRole("button", { name: "Ingresar" }).click();
}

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

const MODULES = [
  { path: "finanzas", kind: "finanzas", title: "Exportar finanzas", period: "mes", unit: /movimientos/ },
  { path: "clientes", kind: "clientes", title: "Exportar clientes", period: "historial", unit: /clientes/ },
  { path: "estadisticas", kind: "estadisticas", title: "Exportar estadísticas", period: "mes", unit: /canchas/ },
  { path: "transferencias", kind: "transferencias", title: "Exportar transferencias", period: "mes", unit: /transferencias/ },
] as const;

// Un solo inicio de sesión del dueño (el login tiene tope de intentos por cuenta): recorre los cuatro módulos. @mobile
test("exportar finanzas, clientes, estadísticas y transferencias: modal, conteo y descarga real @mobile", async ({ page }, info) => {
  test.setTimeout(600_000);
  mkdirSync(OUT, { recursive: true });
  await seed();
  await login(page, "duenio@deportivo-sur.example.com");
  await page.waitForURL(`**/panel/${SLUG}`);
  for (const m of MODULES) {
    await test.step(m.kind, async () => {
      await page.goto(`/panel/${SLUG}/${m.path}`);
      const button = page.getByRole("button", { name: "Exportar", exact: true });
      await expect(button).toBeVisible();
      await button.click();
      const dialog = page.getByRole("dialog", { name: m.title });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("Período")).toHaveValue(m.period);
      await expect(dialog.getByTestId("export-summary")).toContainText("America/Argentina/Buenos_Aires");
      await expect(dialog.getByTestId("export-count")).not.toContainText("Calculando");
      await page.screenshot({ path: `${OUT}/modal-${m.kind}-${info.project.name}.png` });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      if (m.kind !== "clientes") {
        await dialog.getByLabel("Período").selectOption("rango");
        const d = new Date();
        await dialog.getByLabel("Desde").fill(new Date(d.getTime() - 30 * 86_400_000).toISOString().slice(0, 10));
        await dialog.getByLabel("Hasta").fill(d.toISOString().slice(0, 10));
      }
      await expect(dialog.getByTestId("export-count")).toContainText(/Se exportarán \d+/);
      const file = await downloadFile(page, dialog);
      expect(file.suggestedFilename()).toMatch(new RegExp(`^turnup-complejo-deportivo-sur-${m.kind}-.*\\.xlsx$`));
      await file.saveAs(`${OUT}/descarga-${m.kind}-${info.project.name}.xlsx`);
      await expect(dialog.getByTestId("export-result")).toContainText("Descargamos");
      await page.screenshot({ path: `${OUT}/modal-descargado-${m.kind}-${info.project.name}.png` });
    });
  }
  // rango mayor al máximo de estadísticas: se informa y no permite descargar
  await page.goto(`/panel/${SLUG}/estadisticas`);
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Exportar estadísticas" });
  await dialog.getByLabel("Período").selectOption("rango");
  await dialog.getByLabel("Desde").fill("2030-01-01");
  await dialog.getByLabel("Hasta").fill("2030-12-31");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Descargar" })).toBeDisabled();
  // otro complejo: ningún módulo exporta datos ajenos
  for (const legacy of ["tipo=clientes", "tipo=reservas", "tipo=pagos&periodo=mes", "tipo=actividad&periodo=mes"]) {
    const res = await page.request.get(`/panel/futbol-norte/exportar?${legacy}`);
    expect([403, 404], legacy).toContain(res.status());
  }
  for (const kind of ["reservas", "finanzas", "clientes", "estadisticas", "transferencias"]) {
    const res = await page.request.get(`/panel/futbol-norte/exportar?tipo=${kind}&formato=csv`);
    expect([403, 404], kind).toContain(res.status());
  }
});

test("personal (STAFF): no ve el botón y no llega a ninguna ruta de exportación", async ({ page }) => {
  await login(page, "staff@futbol-norte.example.com");
  await page.waitForURL("**/panel/futbol-norte");
  for (const p of ["reservas", "finanzas", "clientes", "estadisticas", "transferencias"]) {
    const r = await page.goto(`/panel/futbol-norte/${p}`);
    if (r?.status() === 200) await expect(page.getByRole("button", { name: "Exportar", exact: true })).toHaveCount(0);
  }
  // rutas CSV antiguas (compatibilidad): mismos permisos
  for (const q of ["tipo=clientes", "tipo=reservas", "tipo=pagos&periodo=mes", "tipo=actividad&periodo=mes"]) {
    const res = await page.request.get(`/panel/futbol-norte/exportar?${q}`);
    expect([401, 403, 404], `legacy ${q}`).toContain(res.status());
    expect(res.headers()["content-type"] ?? "").not.toContain("text/csv");
  }
  for (const kind of ["reservas", "finanzas", "clientes", "estadisticas", "transferencias"]) {
    for (const q of [`formato=xlsx`, `formato=csv`, `accion=contar`]) {
      const res = await page.request.get(`/panel/futbol-norte/exportar?tipo=${kind}&${q}`);
      expect([401, 403, 404], `${kind} ${q}`).toContain(res.status());
      expect(res.headers()["content-type"] ?? "").not.toContain("spreadsheetml");
    }
  }
});

test("ruta CSV antigua de clientes: sin notas internas por defecto", async ({ page }) => {
  await login(page, "duenio@deportivo-sur.example.com");
  await page.waitForURL(`**/panel/${SLUG}`);
  const res = await page.request.get(`/panel/${SLUG}/exportar?tipo=clientes`);
  expect(res.status()).toBe(200);
  const head = (await res.text()).split("\r\n")[0] ?? "";
  expect(head).not.toContain("Notas");
  const on = await page.request.get(`/panel/${SLUG}/exportar?tipo=clientes&notasInternas=1`);
  expect(((await on.text()).split("\r\n")[0] ?? "")).toContain("Notas internas");
});
