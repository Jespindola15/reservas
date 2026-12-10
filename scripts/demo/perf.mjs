// Mediciones reproducibles de la demo (Entrega 4). Uso:
//   NODE_ENV=production DATABASE_URL=postgresql://nadie:nada@127.0.0.1:1/inexistente npx next start -p 3200 &
//   node scripts/demo/perf.mjs [salida.json]
// Cada medición espera una CONDICIÓN OBSERVABLE (texto/elemento) y mide con performance.now() dentro de la página.
// Nunca se atrapan errores de espera: si una condición no ocurre, la medición FALLA (en la versión anterior un selector erróneo
// agotaba el timeout de 30 s de Playwright y el `.catch` lo ocultaba: de ahí los ≈30.300 ms de `customerSearchMs`).
import { chromium, devices } from "@playwright/test";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3200";
const N = Number(process.env.N ?? 5);
const OUT = process.argv[2] ?? "evidence-e4/metricas.json";
const stat = (a) => { const s = [...a].sort((x, y) => x - y); return { n: a.length, min: +s[0].toFixed(1), median: +s[Math.floor(s.length / 2)].toFixed(1), max: +s.at(-1).toFixed(1) }; };
const T = 8000; // timeout corto y explícito: una condición que no ocurre falla rápido

const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"] });
const out = { generatedAt: new Date().toISOString(), base: BASE, repetitions: N, profiles: {} };

// E5: perfiles con EMULACIÓN (CDP): CPU y red. No son dispositivos reales.
const THROTTLE = { desktop: { cpu: 1 }, mobile: { cpu: 1 }, "movil-gama-media": { cpu: 4, net: { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 } }, "movil-gama-baja": { cpu: 6, net: { latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 } } };
const PROFILES = [["desktop", { viewport: { width: 1440, height: 900 } }], ["mobile", { ...devices["Pixel 7"] }], ["movil-gama-media", { ...devices["Pixel 7"] }], ["movil-gama-baja", { ...devices["Pixel 7"] }]].filter(([n]) => !process.env.ONLY || process.env.ONLY.split(",").includes(n));
for (const [name, opts] of PROFILES) {
  const ctx = await browser.newContext({ ...opts, locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(name.startsWith("movil-gama") ? T * 4 : T);
  const th = THROTTLE[name];
  if (th && (th.cpu > 1 || th.net)) {
    const cdp = await ctx.newCDPSession(page);
    if (th.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: th.cpu });
    if (th.net) await cdp.send("Network.emulateNetworkConditions", { offline: false, ...th.net });
  }
  const reqs = [];
  page.on("request", (r) => reqs.push(`${r.method()} ${new URL(r.url()).pathname}`));
  const res = {};

  // 1) Carga de cada pantalla: FCP, tiempo hasta el contenido (h1 visible y sin aria-busy) y hasta interactivo (primer clic efectivo).
  const screens = { inicio: "/demo/panel", reservas: "/demo/panel/reservas", clientes: "/demo/panel/clientes", finanzas: "/demo/panel/finanzas?periodo=mes", estadisticas: "/demo/panel/estadisticas?period=month", transferencias: "/demo/panel/transferencias", comunicaciones: "/demo/panel/comunicaciones" };
  for (const [k, u] of Object.entries(screens)) {
    const fcp = [], content = [];
    for (let i = 0; i < N; i++) {
      await page.goto(BASE + u, { waitUntil: "commit" });
      await page.locator("h1").first().waitFor();
      await page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
      const m = await page.evaluate(() => ({ content: performance.now(), fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null }));
      content.push(m.content); if (m.fcp !== null) fcp.push(m.fcp);
    }
    res[k] = { fcpMs: fcp.length ? stat(fcp) : null, timeToContentMs: stat(content) };
  }

  // 2) Tiempo hasta interactivo: primer clic sobre un enlace de la navegación y cambio observable de la URL + h1.
  const tti = [];
  for (let i = 0; i < N; i++) {
    await page.goto(BASE + "/demo/panel", { waitUntil: "commit" });
    await page.locator("h1").first().waitFor();
    const t = await page.evaluate(async () => {
      const link = [...document.querySelectorAll("a")].find((a) => a.getAttribute("href") === "/demo/panel/reservas");
      const t0 = performance.now(); link.click();
      await new Promise((ok, no) => { const id = setInterval(() => { if (location.pathname.endsWith("/reservas") && document.querySelector("h1")?.textContent === "Reservas") { clearInterval(id); ok(); } }, 4); setTimeout(() => no(new Error("sin navegación")), 8000); });
      return performance.now() - t0;
    });
    tti.push(t);
  }
  res.navegacionInternaMs = stat(tti);

  // 3) Búsqueda de clientes: se escribe en #q, se envía y se espera a que el listado cambie (condición observable).
  const search = [];
  for (let i = 0; i < N; i++) {
    await page.goto(BASE + "/demo/panel/clientes", { waitUntil: "commit" });
    await page.locator("#q").waitFor();
    const before = await page.locator("tbody tr, ul li").count();
    await page.locator("#q").fill("Gonz");
    const t = await page.evaluate(async () => {
      const t0 = performance.now(); document.querySelector("#q").form.requestSubmit();
      await new Promise((ok, no) => { const id = setInterval(() => { if (new URLSearchParams(location.search).get("q") === "Gonz") { clearInterval(id); ok(); } }, 4); setTimeout(() => no(new Error("sin filtro")), 8000); });
      return performance.now() - t0;
    });
    search.push(t); void before;
  }
  res.busquedaClientesMs = stat(search);

  // 4) Cambio de filtro en Finanzas y Estadísticas.
  const filt = [];
  for (let i = 0; i < N; i++) {
    await page.goto(BASE + "/demo/panel/finanzas?periodo=hoy", { waitUntil: "commit" });
    await page.getByRole("button", { name: "Este año" }).waitFor();
    const t = await page.evaluate(async () => {
      const b = [...document.querySelectorAll("button")].find((x) => x.textContent === "Este año");
      const t0 = performance.now(); b.click();
      await new Promise((ok, no) => { const id = setInterval(() => { if (b.getAttribute("aria-current") === "page" || [...document.querySelectorAll("button")].find((x) => x.textContent === "Este año")?.getAttribute("aria-current") === "page") { clearInterval(id); ok(); } }, 4); setTimeout(() => no(new Error("sin filtro")), 8000); });
      return performance.now() - t0;
    });
    filt.push(t);
  }
  res.filtroFinanzasMs = stat(filt);

  // 5) Generación de exportaciones en el navegador (hasta que aparece el mensaje de resultado).
  for (const [k, url, fmt] of [["finanzasXlsx", "/demo/panel/finanzas?periodo=mes", /Excel/], ["finanzasCsv", "/demo/panel/finanzas?periodo=mes", /CSV/], ["reservasXlsx", "/demo/panel/reservas", /Excel/], ["estadisticasXlsx", "/demo/panel/estadisticas?period=month", /Excel/]]) {
    const ex = [];
    for (let i = 0; i < N; i++) {
      await page.goto(BASE + url, { waitUntil: "commit" });
      await page.getByRole("button", { name: "Exportar" }).click();
      const dlg = page.getByRole("dialog");
      await dlg.getByRole("radio", { name: fmt }).check();
      await page.getByTestId("export-count").waitFor();
      const dl = page.waitForEvent("download");
      const t0 = Date.now();
      await dlg.getByRole("button", { name: "Descargar" }).click();
      await page.getByTestId("export-result").waitFor();
      ex.push(Date.now() - t0); await dl;
    }
    res[`export_${k}Ms`] = stat(ex);
  }

  // 6) Memoria, estado persistido y red.
  res.persistedBytes = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("turnup-demo:")).reduce((a, k) => a + localStorage.getItem(k).length, 0));
  // Heap en una página NUEVA (la página larga de arriba acumula documentos anteriores y no es representativa; ver heap.mjs para antes/después de exportar).
  const fresh = await ctx.newPage();
  res.heapMB = {};
  for (const [k, u] of [["inicio", "/demo/panel"], ["finanzas", "/demo/panel/finanzas?periodo=mes"], ["estadisticas", "/demo/panel/estadisticas?period=month"]]) {
    await fresh.goto(BASE + u); await fresh.locator("h1").first().waitFor(); await fresh.waitForTimeout(1200);
    res.heapMB[k] = await fresh.evaluate(() => { globalThis.gc?.(); globalThis.gc?.(); return performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null; });
  }
  await fresh.close();
  res.jsTransferKB = await page.evaluate(() => Math.round(performance.getEntriesByType("resource").filter((e) => /\.js(\?|$)/.test(e.name)).reduce((a, e) => a + (e.encodedBodySize || 0), 0) / 1024));
  res.requests = { total: reqs.length, api: reqs.filter((r) => r.includes("/api/")).length, post: reqs.filter((r) => r.startsWith("POST")).length, nonDemo: [...new Set(reqs.filter((r) => !/_next|\/demo/.test(r)))] };
  out.profiles[name] = res;
  await ctx.close();
}
await browser.close();
fs.mkdirSync(OUT.replace(/\/[^/]+$/, ""), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
