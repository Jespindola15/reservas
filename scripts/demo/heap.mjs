// Memoria JS (heap usado tras GC) por pantalla y antes/después de exportar. Requiere el servidor en :3200.
import { chromium } from "@playwright/test";
const b = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"] });
const heap = (p) => p.evaluate(() => { gc(); gc(); return +(performance.memory.usedJSHeapSize / 1048576).toFixed(1); });
const out = {};
for (const u of ["/demo/panel", "/demo/panel/finanzas?periodo=mes", "/demo/panel/estadisticas?period=month"]) {
  const p = await (await b.newContext()).newPage();
  await p.goto("http://localhost:3200" + u); await p.locator("h1").first().waitFor(); await p.waitForTimeout(1500);
  out[u] = { sinExportar: await heap(p) };
  if (u.includes("finanzas") || u.includes("estadisticas")) {
    await p.getByRole("button", { name: "Exportar" }).click();
    for (let i = 0; i < 4; i++) {
      const dl = p.waitForEvent("download");
      await p.getByRole("dialog").getByRole("button", { name: "Descargar" }).click();
      await p.getByTestId("export-result").waitFor(); await dl;
      await p.waitForTimeout(300);
      out[u][`trasExportar${i + 1}`] = await heap(p);
    }
  }
}
console.log(JSON.stringify(out, null, 2));
await b.close();
