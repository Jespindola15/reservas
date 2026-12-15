// Auditoría de bundles (Entrega 5 §7 y §13): (1) ningún chunk de las rutas /demo carga código de servidor/base de datos/correo/autenticación;
// (2) ningún chunk de las rutas del producto real (fuera de /demo) incluye código de la demo. Uso: node scripts/demo/audit-bundles.mjs [salida.json]
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const root = ".next/server/app";
const staticDir = ".next";
const DEMO_MARKERS = ["turnup-demo:", "Arena Norte", "DemoProvider", "generateDataset"];
const SERVER_MARKERS = ["@prisma/client", "PrismaClient", "better-auth", "DATABASE_URL", "@supabase", "brevo", "nodemailer", "pg-pool", "SUPABASE_"];

function* walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}
const manifests = [...walk(root)].filter((p) => p.endsWith("page_client-reference-manifest.js"));
const cache = new Map();
const text = (url) => {
  const rel = decodeURIComponent(url.replace(/^\/?_next\//, ""));
  const p = join(staticDir, rel);
  if (!cache.has(p)) cache.set(p, existsSync(p) ? readFileSync(p, "utf8") : "");
  return cache.get(p);
};
const rows = [];
for (const m of manifests) {
  const src = readFileSync(m, "utf8");
  const route = "/" + relative(root, m).replace(/\/?page_client-reference-manifest\.js$/, "");
  const chunks = new Set([...src.matchAll(/"(static\/chunks\/[^"]+\.js)"/g)].map((x) => x[1]));
  const entry = src.match(/"entryJSFiles":\{(.*?)\}\}/s)?.[1] ?? "";
  for (const x of entry.matchAll(/"(static\/chunks\/[^"]+\.js)"/g)) chunks.add(x[1]);
  let bytes = 0;
  const demoHits = new Set(), serverHits = new Set();
  for (const c of chunks) {
    const t = text(c);
    bytes += Buffer.byteLength(t);
    for (const k of DEMO_MARKERS) if (t.includes(k)) demoHits.add(k);
    for (const k of SERVER_MARKERS) if (t.includes(k)) serverHits.add(k);
  }
  rows.push({ route, chunks: chunks.size, bytes, demoCode: [...demoHits], serverCode: [...serverHits], isDemo: route.startsWith("/demo") });
}
const real = rows.filter((r) => !r.isDemo), demo = rows.filter((r) => r.isDemo);
const out = {
  demoRoutes: demo.length, realRoutes: real.length,
  realRoutesWithDemoCode: real.filter((r) => r.demoCode.length).map((r) => ({ route: r.route, hits: r.demoCode })),
  demoRoutesWithServerCode: demo.filter((r) => r.serverCode.length).map((r) => ({ route: r.route, hits: r.serverCode })),
  rows,
};
writeFileSync(process.argv[2] ?? "bundle-audit.json", JSON.stringify(out, null, 2));
console.log(`rutas demo: ${out.demoRoutes}, rutas reales: ${out.realRoutes}`);
console.log("rutas reales con código de la demo:", out.realRoutesWithDemoCode.length, JSON.stringify(out.realRoutesWithDemoCode));
console.log("rutas demo con código de servidor/BD/correo/auth:", out.demoRoutesWithServerCode.length, JSON.stringify(out.demoRoutesWithServerCode));
process.exit(out.realRoutesWithDemoCode.length || out.demoRoutesWithServerCode.length ? 1 : 0);
