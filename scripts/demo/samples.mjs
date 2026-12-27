// Descarga las 10 exportaciones (5 módulos × XLSX/CSV) con el estado inicial de la demo. Requiere el servidor en :3200.
import { chromium } from "@playwright/test";
import fs from "node:fs";
const OUT = process.argv[2] ?? "evidence-e4/samples";
fs.mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const page = await (await b.newContext({ locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", acceptDownloads: true })).newPage();
const mods = { reservas: "/demo/panel/reservas", finanzas: "/demo/panel/finanzas", clientes: "/demo/panel/clientes", estadisticas: "/demo/panel/estadisticas", transferencias: "/demo/panel/transferencias" };
for (const [k, u] of Object.entries(mods)) for (const fmt of ["xlsx", "csv"]) {
  await page.goto("http://localhost:3200" + u); await page.locator("h1").first().waitFor();
  await page.getByRole("button", { name: "Exportar" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("radio", { name: fmt === "xlsx" ? /Excel/ : /CSV/ }).check();
  await page.getByTestId("export-count").waitFor();
  const [d] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Descargar" }).click()]);
  await d.saveAs(`${OUT}/${d.suggestedFilename()}`); console.log(d.suggestedFilename());
}
await b.close();
