import { defineConfig, devices } from "@playwright/test";

/** Genera capturas y el video del recorrido jugador → admin → jugador (no forma parte de la suite de CI). */
const PORT = 3200;
export default defineConfig({
  testDir: "tests/demo-capture",
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: process.env.EVIDENCE_DIR ? `${process.env.EVIDENCE_DIR}/raw` : "test-results-capture",
  use: { baseURL: `http://localhost:${PORT}`, locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", ...(process.env.CI ? {} : { channel: "chrome" }) },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 720 }, video: { mode: "on", size: { width: 1280, height: 720 } }, ...(process.env.CI ? {} : { channel: "chrome" }) } },
    { name: "mobile", use: { ...devices["Pixel 7"], ...(process.env.CI ? {} : { channel: "chrome" }) } },
  ],
  webServer: { command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}/demo`, reuseExistingServer: true, timeout: 120_000, env: { NODE_ENV: "production", DATABASE_URL: "postgresql://nadie:nada@127.0.0.1:1/inexistente" } },
});
