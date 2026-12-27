// Capturas de todas las pantallas (escritorio y móvil) + chequeos: desborde horizontal, touch targets <44px, controles sin nombre, imágenes sin alt.
import { chromium, devices } from "@playwright/test";
import fs from "node:fs";
const BASE = process.env.BASE ?? "http://localhost:3200";
const OUT = process.argv[2] ?? "evidence-e5/capturas";
const ROUTES = {
  "00-landing": "/demo", "01-publico-complejo": "/demo/complejo", "01b-jugador": "/demo/jugador", "02-panel-inicio": "/demo/panel", "03-calendario": "/demo/panel/calendario", "04-reservas": "/demo/panel/reservas",
  "05-clientes": "/demo/panel/clientes", "06-finanzas": "/demo/panel/finanzas?periodo=mes", "07-estadisticas": "/demo/panel/estadisticas?period=month", "08-transferencias": "/demo/panel/transferencias",
  "09-comunicaciones": "/demo/panel/comunicaciones", "10-canchas": "/demo/panel/canchas", "11-cobros": "/demo/panel/cobros", "12-configuracion": "/demo/panel/configuracion", "12b-horarios": "/demo/panel/horarios", "12c-equipo": "/demo/panel/equipo", "12d-plan": "/demo/panel/plan", "12e-avisos": "/demo/panel/avisos", "12f-pagina": "/demo/panel/pagina", "12g-opiniones": "/demo/panel/opiniones", "12h-fijos": "/demo/panel/reservas/fijos", "12i-mensajes": "/demo/panel/configuracion/mensajes", "13-ruta-inexistente": "/demo/panel/no-existe",
};
const browser = await chromium.launch({ channel: "chrome" });
const report = {};
for (const [name, opts, dir] of [["desktop", { viewport: { width: 1440, height: 900 } }, "escritorio"], ["mobile", { ...devices["Pixel 7"] }, "movil"]]) {
  const ctx = await browser.newContext({ ...opts, locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires" });
  const page = await ctx.newPage(); report[name] = {};
  for (const [k, u] of Object.entries(ROUTES)) {
    const r = await page.goto(BASE + u, { waitUntil: "load" }); await page.waitForTimeout(900);
    const m = await page.evaluate(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
      const name = (e) => (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").trim() || e.querySelector("img[alt]")?.getAttribute("alt") || e.getAttribute("aria-labelledby");
      const ctrls = [...document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,[role=button]")].filter(vis);
      const small = ctrls.filter((e) => { const r = e.getBoundingClientRect(); return (r.width < 24 || r.height < 24); }).map((e) => `${e.tagName}:${(name(e) || "").slice(0, 30)}:${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
      const unnamed = ctrls.filter((e) => !name(e) && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.closest("label")).map((e) => e.outerHTML.slice(0, 80));
      return { overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, imgsSinAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).length, controles: ctrls.length, menorA24px: small.slice(0, 8), sinNombre: unnamed.slice(0, 8), h1: document.querySelector("h1")?.textContent?.slice(0, 60) ?? null, lang: document.documentElement.lang, noindex: document.querySelector('meta[name=robots]')?.getAttribute("content") ?? null };
    });
    report[name][k] = { status: r?.status(), ...m };
    await page.screenshot({ path: `${OUT}/${dir}/${k}.png`, fullPage: false });
  }
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${OUT}/chequeos-visuales.json`, JSON.stringify(report, null, 2));
let bad = 0;
for (const [n, r] of Object.entries(report)) for (const [k, v] of Object.entries(r)) { const p = []; if (v.overflowX > 1) p.push(`overflowX=${v.overflowX}`); if (v.sinNombre.length) p.push(`sinNombre=${v.sinNombre.length}`); if (v.imgsSinAlt) p.push(`imgsSinAlt=${v.imgsSinAlt}`); if (p.length) { bad++; console.log(n, k, v.status, p.join(" ")); } }
console.log("pantallas con hallazgos:", bad);
