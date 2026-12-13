import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bookOnline, fresh, P, reportTransfer } from "./helpers";

/**
 * ENTREGA 5 §7 y §16: recorrido comercial integral de 24 pasos, en escritorio y en celular (mismo test, mismas aserciones; ningún paso se omite en silencio),
 * con instrumentación del navegador que registra TODA salida posible: peticiones, fetch, XHR, sendBeacon, WebSocket, EventSource, cookies, IndexedDB,
 * Cache API, Server Actions (cabecera Next-Action) y cabeceras Set-Cookie. Se ejecuta contra un servidor con base de datos inalcanzable.
 */
const OUT = path.join(process.cwd(), "evidence-e5", "aislamiento");
mkdirSync(OUT, { recursive: true });
const cents = (t: string | null) => Math.round(Number((t ?? "0").replace(/[^\d,]/g, "").replace(",", ".")) * 100);
const money = async (page: Page, id: string) => cents(await page.getByTestId(id).first().textContent());

type Log = { kind: string; detail: string }[];
async function instrument(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __out: { kind: string; detail: string }[] };
    w.__out = [];
    const rec = (kind: string, detail: string) => w.__out.push({ kind, detail: String(detail).slice(0, 200) });
    const of = window.fetch.bind(window);
    window.fetch = (...a: Parameters<typeof fetch>) => { const u = a[0] instanceof Request ? a[0].url : String(a[0]); const m = (a[1]?.method ?? (a[0] instanceof Request ? a[0].method : "GET")).toUpperCase(); rec("fetch", `${m} ${u}`); return of(...a); };
    const ox = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, m: string, u: string | URL, ...r: unknown[]) { rec("xhr", `${m} ${u}`); return (ox as (...x: unknown[]) => void).call(this, m, u, ...r); } as typeof ox;
    const ob = navigator.sendBeacon?.bind(navigator);
    if (ob) navigator.sendBeacon = (u: string | URL, d?: BodyInit | null) => { rec("sendBeacon", String(u)); return ob(u, d); };
    const OW = window.WebSocket; window.WebSocket = class extends OW { constructor(u: string | URL, p?: string | string[]) { rec("websocket", String(u)); super(u, p); } } as typeof WebSocket;
    const OE = window.EventSource; if (OE) window.EventSource = class extends OE { constructor(u: string | URL, i?: EventSourceInit) { rec("eventsource", String(u)); super(u, i); } } as typeof EventSource;
    const d = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    if (d?.set) Object.defineProperty(document, "cookie", { get: d.get!.bind(document), set: (v: string) => { rec("cookie-write", v.split("=")[0] ?? ""); d.set!.call(document, v); }, configurable: true });
    const oo = indexedDB.open.bind(indexedDB); indexedDB.open = (...a: Parameters<typeof indexedDB.open>) => { rec("indexeddb", String(a[0])); return oo(...a); };
    if ("caches" in window) { const oc = caches.open.bind(caches); caches.open = (n: string) => { rec("cache-open", n); return oc(n); }; }
    // Claves de localStorage escritas: solo deben ser las de la demo.
    const sp = Storage.prototype.setItem; Storage.prototype.setItem = function (this: Storage, k: string, v: string) { rec("storage-set", `${this === localStorage ? "local" : "session"}:${k}`); return sp.call(this, k, v); };
    const rp = Storage.prototype.removeItem; Storage.prototype.removeItem = function (this: Storage, k: string) { rec("storage-remove", `${this === localStorage ? "local" : "session"}:${k}`); return rp.call(this, k); };
    const cl = Storage.prototype.clear; Storage.prototype.clear = function (this: Storage) { rec("storage-CLEAR", "clear()"); return cl.call(this); };
  });
}

test("@mobile recorrido integral de 24 pasos con instrumentación de aislamiento", async ({ page }, info) => {
  test.setTimeout(240_000);
  const mobile = info.project.name === "mobile";
  const requests: { method: string; url: string; headers: Record<string, string>; type: string }[] = [];
  const setCookies: string[] = [];
  page.on("request", (r) => requests.push({ method: r.method(), url: r.url(), headers: r.headers(), type: r.resourceType() }));
  page.on("response", async (r) => { const h = r.headers(); if (h["set-cookie"]) setCookies.push(`${r.url()} → ${h["set-cookie"]}`); });
  const browserLogs: Log[] = [];
  const grab = async () => { const l = await page.evaluate(() => (window as unknown as { __out?: Log }).__out ?? []).catch(() => [] as Log); browserLogs.push(l); };
  await instrument(page);
  await fresh(page);

  // 1–3 abrir /demo, entrar como jugador, consultar Arena Norte
  await page.goto("/demo");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").first()).toBeVisible();
  const priceBefore = await page.getByTestId("public-court").filter({ hasText: "Pádel 1" }).first().textContent();
  // 4–6 elegir cancha, crear reserva, informar la transferencia simulada
  const { code } = await bookOnline(page, { name: "Recorrido E5", dayIndex: 3, court: "Pádel 2" });
  await expect(page.getByText(/PAGO SIMULADO — No realices ninguna transferencia bancaria\./).first()).toBeVisible();
  await reportTransfer(page, "OPER-E5-0001");
  // 7 seguimiento del jugador
  await expect(page.getByRole("heading", { name: /esperando que el complejo verifique/ })).toBeVisible();
  // 8–9 panel del administrador y búsqueda de la reserva
  await page.getByRole("link", { name: /Ver como administrador/ }).click();
  await page.goto(`${P}/reservas?q=${code}`);
  await expect(page.getByText("Recorrido E5").first()).toBeVisible();
  // 10 verificar la transferencia
  await page.goto(`${P}/finanzas`);
  const collected0 = await money(page, "fin-collected");
  await page.goto(`${P}/transferencias`);
  const item = page.locator(`li[data-code="${code}"]`);
  await item.getByText("Confirmar pago", { exact: true }).click();
  await item.getByRole("button", { name: "Confirmar: el dinero llegó" }).click();
  await page.getByRole("button", { name: "Sí, verifiqué el pago" }).click();
  await expect(page.getByText(/Pago verificado\. La reserva .* quedó confirmada/).first()).toBeVisible();
  // 11 Finanzas
  await page.goto(`${P}/finanzas`);
  const deposit = (await money(page, "fin-collected")) - collected0;
  expect(deposit).toBeGreaterThan(0);
  // 12 registrar el saldo
  await page.goto(`${P}/reservas?q=${code}`);
  await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().click();
  await page.getByRole("button", { name: /Marcar como totalmente pagado/ }).first().click();
  await page.getByRole("button", { name: /^Registrar \$/ }).click();
  await expect(page.getByText(/Pagada|pagado en su totalidad|Saldo cobrado/i).first()).toBeVisible();
  // 13 Estadísticas
  await page.goto(`${P}/estadisticas?period=month`);
  expect(Number(await page.getByTestId("stat-bookings").textContent())).toBeGreaterThan(0);
  // 14 Comunicaciones (simulado)
  await page.goto(`${P}/reservas?q=${code}`);
  await page.locator('a[href^="/demo/panel/reservas/"]:not([href$="fijos"])').first().click();
  await page.getByRole("button", { name: /WhatsApp/ }).first().click();
  const wa = page.getByRole("dialog");
  await wa.getByRole("button", { name: "Marcar como enviado (simulado)" }).click();
  await expect(wa.getByText(/no se envió ningún mensaje/)).toBeVisible();
  await page.keyboard.press("Escape");
  // 15–16 descargar Excel y CSV
  for (const [fmt, rx] of [["xlsx", /Excel/], ["csv", /CSV/]] as const) {
    await page.goto(`${P}/finanzas?periodo=mes`);
    await page.getByRole("button", { name: "Exportar" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("radio", { name: rx }).check();
    const [d] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Descargar" }).click()]);
    expect(d.suggestedFilename()).toMatch(new RegExp(`finanzas.*\\.${fmt}$`));
    await expect(page.getByTestId("export-result")).toContainText("datos ficticios");
    await dlg.getByRole("button", { name: "Cerrar" }).first().click();
  }
  // 17 modificar una tarifa
  await page.goto(`${P}/canchas`);
  await page.getByRole("link", { name: /Pádel 1/ }).first().click();
  const tarifas = page.locator("section", { has: page.getByRole("heading", { name: "Tarifas" }) });
  await tarifas.getByText("+ Agregar tarifa").click();
  await tarifas.locator('input[name="amount"]').fill("4321");
  await tarifas.getByRole("button", { name: "Agregar tarifa" }).click();
  await expect(tarifas.getByText(/4\.321/).first()).toBeVisible();
  // 18 verificar el nuevo precio como jugador
  await page.goto("/demo/complejo");
  await expect(page.getByTestId("public-court").filter({ hasText: "Pádel 1" }).first()).toContainText("4.321");
  expect(await page.getByTestId("public-court").filter({ hasText: "Pádel 1" }).first().textContent()).not.toBe(priceBefore);
  // 19–20 editar la página pública y verificar el cambio
  await page.goto(`${P}/pagina`);
  await page.locator('textarea[name="description"]').fill("Texto editado por el recorrido E5.");
  await page.getByRole("button", { name: "Guardar página pública" }).click();
  await expect(page.getByText("Página pública actualizada.").first()).toBeVisible();
  await page.goto("/demo/complejo");
  await expect(page.getByText("Texto editado por el recorrido E5.")).toBeVisible();
  // 21–23 volver al seguimiento, recargar y verificar persistencia
  await page.goto(`/demo/reserva/${code}`);
  await expect(page.getByTestId("tracking-status")).toHaveText("Confirmada");
  await page.reload();
  await expect(page.getByTestId("tracking-status")).toHaveText("Confirmada");
  await page.context().newPage().then(async (p2) => { await p2.goto(`/demo/reserva/${code}`); await expect(p2.getByTestId("tracking-status")).toHaveText("Confirmada"); await p2.close(); });
  // 24 reiniciar
  await grab();
  await page.goto(`${P}/finanzas`);
  await page.getByRole("button", { name: /Reiniciar demo/ }).click();
  await page.getByRole("button", { name: "Sí, reiniciar" }).click();
  await expect(page.getByRole("dialog", { name: "¿Reiniciar la demo?" })).toHaveCount(0); // el reinicio terminó (el diálogo se cierra al finalizar)
  await page.goto(`${P}/reservas?q=${code}`);
  await expect(page.getByText("Recorrido E5")).toHaveCount(0);
  await grab();

  // ─── Resultados de aislamiento ───
  const origin = new URL(page.url()).origin;
  const ours = requests.filter((r) => r.url.startsWith(origin));
  const foreign = requests.filter((r) => !r.url.startsWith(origin) && !r.url.startsWith("data:") && !r.url.startsWith("blob:"));
  const api = ours.filter((r) => /\/api\//.test(new URL(r.url).pathname));
  const posts = ours.filter((r) => r.method !== "GET");
  const actions = requests.filter((r) => r.headers["next-action"]);
  const nonDemoNav = ours.filter((r) => !/^\/(demo|_next\/|icons\/|favicon|manifest|sw\.js)/.test(new URL(r.url).pathname));
  const flat = browserLogs.flat();
  const byKind = (k: string) => flat.filter((e) => e.kind === k);
  const badStorage = flat.filter((e) => e.kind.startsWith("storage-") && !/:turnup-demo:/.test(e.detail));
  const fetchNotNext = byKind("fetch").filter((e) => !/\/demo|\/_next\//.test(e.detail));
  const summary = {
    proyecto: info.project.name, mobile,
    peticionesTotales: requests.length, peticionesAlOrigen: ours.length,
    peticionesAOtrosOrigenes: foreign.map((r) => r.url),
    llamadasApi: api.map((r) => `${r.method} ${r.url}`),
    peticionesNoGET: posts.map((r) => `${r.method} ${r.url}`),
    serverActions: actions.map((r) => r.url),
    navegacionFueraDeDemo: [...new Set(nonDemoNav.map((r) => new URL(r.url).pathname))],
    setCookie: setCookies,
    fetchDelNavegador: byKind("fetch").length, fetchNoDemoNoNext: fetchNotNext,
    xhr: byKind("xhr"), sendBeacon: byKind("sendBeacon"), websocket: byKind("websocket"), eventsource: byKind("eventsource"),
    cookiesEscritas: byKind("cookie-write"), indexedDB: byKind("indexeddb"), cacheApi: byKind("cache-open"),
    localStorageClear: byKind("storage-CLEAR"), almacenamientoFueraDeLaDemo: badStorage,
    clavesEscritas: [...new Set(flat.filter((e) => e.kind === "storage-set").map((e) => e.detail))],
    categorias: {
      "navegación y estáticos de Next.js (GET)": ours.filter((r) => /\/_next\//.test(r.url) || r.type === "document").length,
      "datos RSC de rutas de la demo (GET ?_rsc)": ours.filter((r) => /_rsc=/.test(r.url)).length,
    },
  };
  writeFileSync(path.join(OUT, `instrumentacion-${info.project.name}.json`), JSON.stringify(summary, null, 2));
  expect(summary.peticionesAOtrosOrigenes).toEqual([]);
  expect(summary.llamadasApi).toEqual([]);
  expect(summary.peticionesNoGET).toEqual([]);
  expect(summary.serverActions).toEqual([]);
  expect(summary.navegacionFueraDeDemo).toEqual([]);
  expect(summary.setCookie).toEqual([]);
  expect(summary.fetchNoDemoNoNext).toEqual([]);
  for (const k of ["xhr", "sendBeacon", "websocket", "eventsource", "cookiesEscritas", "indexedDB", "localStorageClear", "almacenamientoFueraDeLaDemo"] as const) expect(summary[k], k).toEqual([]);
});
