// Prueba de carga HTTP controlada contra un build de producción local con la base aislada reservas_load.
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
const BASE = process.env.LOAD_BASE;
const SECRET = process.env.LOAD_SECRET;
const data = JSON.parse(fs.readFileSync(`${process.env.LOAD_DIR ?? "/tmp/load"}/data.json`, "utf8"));
const tz = "America/Argentina/Buenos_Aires";
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: tz });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
const token = (id) => createHmac("sha256", SECRET).update(`turnup:booking-link:v1:${id}`).digest("base64url");

async function timed(url, init = {}) {
  const s = performance.now();
  try {
    const r = await fetch(url, { ...init, headers: { "x-real-ip": ip(), ...(init.headers ?? {}) } });
    await r.arrayBuffer();
    return { ms: performance.now() - s, status: r.status };
  } catch { return { ms: performance.now() - s, status: 0 }; }
}
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
function report(name, res, secs) {
  const ms = res.map((r) => r.ms).sort((a, b) => a - b);
  const by = {};
  for (const r of res) by[r.status] = (by[r.status] ?? 0) + 1;
  console.log(`${name}: ${res.length} pedidos en ${secs.toFixed(1)} s = ${(res.length / secs).toFixed(1)}/s | p50 ${pct(ms, 0.5).toFixed(0)} ms p95 ${pct(ms, 0.95).toFixed(0)} ms p99 ${pct(ms, 0.99).toFixed(0)} ms | ${JSON.stringify(by)}`);
}

const reads = {
  disponibilidad: () => { const t = pick(data.tenants); return `${BASE}/api/public/${t.slug}/availability?date=${day(1 + Math.floor(Math.random() * 5))}&duration=60`; },
  seguimiento: () => { const b = pick(data.bookings); return `${BASE}/${b.slug}/reserva/${b.code}?t=${token(b.id)}`; },
  pagina: () => `${BASE}/${pick(data.tenants).slug}`,
};
async function steady(name, gen, conc, secs) {
  const res = [];
  const end = Date.now() + secs * 1000;
  const s = performance.now();
  await Promise.all(Array.from({ length: conc }, async () => { while (Date.now() < end) res.push(await timed(gen())); }));
  report(`${name} (concurrencia ${conc})`, res, (performance.now() - s) / 1000);
}

const mode = process.argv[2];
if (mode === "reads") {
  for (const conc of [5, 20, 50]) {
    await steady("mixto lectura", () => { const r = Math.random(); return (r < 0.5 ? reads.disponibilidad : r < 0.8 ? reads.seguimiento : reads.pagina)(); }, conc, 20);
  }
  await steady("solo seguimiento", reads.seguimiento, 20, 15);
}
if (mode === "contention") {
  // 100 personas a la vez por EL MISMO turno; luego 200 reservas a turnos distintos (en 40 complejos).
  const all = JSON.parse(fs.readFileSync(`${process.env.LOAD_DIR ?? "/tmp/load"}/spread.json`, "utf8")); // [[slug, courtId, iso]] turnos libres
  const [slug0, court0, slot] = all[0];
  const body = (court, at, n) => JSON.stringify({ courtId: court, startsAt: at, durationMinutes: 60, idempotencyKey: randomUUID(),
    customer: { name: `Carga ${n}`, phone: `+54911${String(10000000 + n)}`, email: `carga${n}@example.com` } });
  let s = performance.now();
  const same = await Promise.all(Array.from({ length: 100 }, (_, n) => timed(`${BASE}/api/public/${slug0}/bookings`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: body(court0, slot, n) })));
  report("100 a la vez por el mismo turno", same, (performance.now() - s) / 1000);
  const spread = all.slice(1).filter((_, i) => i % 2 === 0).slice(0, 200);
  s = performance.now();
  const many = await Promise.all(spread.map(([slug, court, at], n) => timed(`${BASE}/api/public/${slug}/bookings`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: body(court, at, 1000 + n) })));
  report(`${spread.length} reservas simultáneas a turnos distintos`, many, (performance.now() - s) / 1000);
}
