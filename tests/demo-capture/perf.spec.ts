import { test } from "@playwright/test";
import { fresh, P } from "../demo-e2e/helpers";

test("métricas de rendimiento de la demo", async ({ page }) => {
  test.setTimeout(120_000);
  const sizes: Record<string, number> = {};
  page.on("response", async (r) => { const u = new URL(r.url()); if (/\/_next\/static\/.*\.js$/.test(u.pathname)) sizes[u.pathname] = (await r.body().catch(() => Buffer.alloc(0))).length; });
  await fresh(page);
  const rows: Record<string, unknown>[] = [];
  for (const [name, url] of [["Bienvenida", "/demo"], ["Complejo (público)", "/demo/complejo"], ["Panel inicio", `${P}`], ["Calendario", `${P}/calendario`], ["Reservas", `${P}/reservas`], ["Transferencias", `${P}/transferencias`]] as const) {
    await page.goto(url, { waitUntil: "load" });
    await page.waitForLoadState("networkidle");
    const m = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
      const lcp = new Promise<number | null>((res) => { try { new PerformanceObserver((l) => res(l.getEntries().at(-1)!.startTime)).observe({ type: "largest-contentful-paint", buffered: true }); setTimeout(() => res(null), 400); } catch { res(null); } });
      return Promise.all([lcp]).then(([l]) => ({ ttfb: Math.round(nav.responseStart), dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd), fcp: fcp && Math.round(fcp), lcp: l && Math.round(l) }));
    });
    rows.push({ pantalla: name, ...m });
  }
  // tiempo de una mutación (reserva manual) y tamaño del estado persistido
  await page.goto(`${P}/calendario`);
  const ls = await page.evaluate(() => { const k = Object.keys(localStorage).filter((x) => x.startsWith("turnup-demo:")); return k.map((x) => [x, (localStorage.getItem(x) ?? "").length]); });
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  console.log("PERF_ROWS " + JSON.stringify(rows));
  console.log("PERF_LS " + JSON.stringify(ls));
  console.log("PERF_JS " + JSON.stringify({ archivos: Object.keys(sizes).length, bytesTotalDescomprimidos: total }));
});

test("métricas: tamaño del estado y latencia de una reserva", async ({ page }) => {
  const { bookOnline } = await import("../demo-e2e/helpers");
  await fresh(page);
  const t0 = Date.now();
  await bookOnline(page, { name: "Perf Demo", dayIndex: 2 });
  const total = Date.now() - t0;
  const ls = await page.evaluate(() => Object.keys(localStorage).filter((x) => x.startsWith("turnup-demo:")).map((x) => [x, (localStorage.getItem(x) ?? "").length]));
  const t1 = Date.now();
  await page.goto(`${P}/reservas`); await page.waitForLoadState("networkidle");
  console.log("PERF_BOOK " + JSON.stringify({ recorridoCompletoMs: total, navegarYRenderizarReservasMs: Date.now() - t1, localStorage: ls }));
});
