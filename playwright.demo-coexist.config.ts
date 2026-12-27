import { defineConfig, devices } from "@playwright/test";
import { E2E_ENV } from "./playwright.config";

/**
 * COEXISTENCIA demo ↔ producto real (Entrega 5 §8). SOLO contra una base AISLADA de pruebas (reservas_e2e, local/efímera):
 * el producto real corre con sesión de verdad y se comprueba que /demo no la toca ni consulta datos reales.
 * No forma parte de la CI de producción: requiere una base de pruebas (ver docs/DEMO.md).
 */
const PORT = 3100;
export default defineConfig({
  testDir: "tests/demo-coexist",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", trace: "retain-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `node -e "require('node:fs').rmSync('.next/cache/fetch-cache', { recursive: true, force: true })" && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: E2E_ENV,
  },
});
