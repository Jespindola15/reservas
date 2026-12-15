import { defineConfig, devices } from "@playwright/test";

/**
 * E2E de la DEMO (/demo): sin base de datos, sin sesión y sin variables de entorno de producción.
 * El servidor arranca con una DATABASE_URL inalcanzable a propósito: si algo de la demo intentara
 * consultar la base, las pruebas fallarían.
 */
const PORT = 3200;
export default defineConfig({
  testDir: "tests/demo-e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", ...(process.env.CI ? {} : { channel: "chrome" }) },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...(process.env.CI ? {} : { channel: "chrome" }) } },
    { name: "mobile", use: { ...devices["Pixel 7"], ...(process.env.CI ? {} : { channel: "chrome" }) }, grep: /@mobile/ },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/demo`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { NODE_ENV: "production", DATABASE_URL: "postgresql://nadie:nada@127.0.0.1:1/inexistente" },
  },
});
