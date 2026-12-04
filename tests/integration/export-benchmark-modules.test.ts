import { writeFileSync } from "node:fs";
import { DateTime } from "luxon";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { buildXlsx } from "@/modules/exports/xlsx";
import { runExport, type ExportKind } from "@/modules/exports/service";
import { TZ, appRole, owner, resetDb } from "../support/fixtures";

// Benchmark por módulo (solo con BENCH=1): 1.000 / 10.000 / 20.000 registros por módulo + rechazo controlado por encima del tope.
// Todo ficticio, en la base de prueba aislada; mide la tubería completa (consulta + generación + tamaño + memoria).
const run = process.env.BENCH ? describe : describe.skip;
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });
const NOW = new Date("2030-06-01T12:00:00Z");
const actor = { type: "USER" as const, userId: null };

async function seed(n: number, mode: "bookings" | "payments" | "customers" | "transfers" | "stats") {
  await resetDb();
  const t = await owner.tenant.create({ data: { slug: "benchmark", name: "Benchmark", timezone: TZ }, select: { id: true } });
  const courts: string[] = [];
  for (let i = 0; i < 10; i++) courts.push((await owner.court.create({ data: { tenantId: t.id, name: `C${i}`, sport: i % 2 ? "PADEL" : "FOOTBALL_5" }, select: { id: true } })).id);
  const cust = mode === "customers" ? null : await owner.customer.create({ data: { tenantId: t.id, contactKey: "b", name: "Bench", phone: "1155550000" } });
  const arr = `ARRAY[${courts.map((c) => `'${c}'`).join(",")}]::uuid[]`;
  const base = DateTime.fromISO("2030-05-01T00:00", { zone: TZ }).toUTC().toISO();
  if (mode === "customers") {
    await owner.$executeRawUnsafe(`INSERT INTO customers (tenant_id, contact_key, name, phone, email) SELECT '${t.id}', 'k' || i, 'Cliente ' || i, '11555' || lpad(i::text,5,'0'), 'c' || i || '@example.com' FROM generate_series(1, ${n}) i`);
  } else {
    const bn = mode === "payments" ? Math.ceil(n / 2) : n;
    for (let done = 0; done < bn; done += 5000) {
      const m = Math.min(5000, bn - done);
      // un turno por hora y cancha dentro del mes de mayo/junio (sin solaparse)
      await owner.$executeRawUnsafe(`
        INSERT INTO bookings (tenant_id, court_id, customer_id, code, status, source, starts_at, ends_at, duration_minutes, price_amount, currency, customer_name, customer_phone, idempotency_key, version, payment_status, amount_due, transfer_reported_at, expires_at)
        SELECT '${t.id}', (${arr})[(i % 10) + 1], '${cust!.id}', 'B' || lpad(i::text, 7, '0'), ${mode === "transfers" ? "'PENDING'" : "'CONFIRMED'"}, 'MANUAL',
          '${base}'::timestamptz + ((i / 10) * interval '1 hour'), '${base}'::timestamptz + ((i / 10) * interval '1 hour') + interval '50 minutes',
          50, 4000000, 'ARS', 'Cliente ' || i, '11555' || lpad(i::text, 5, '0'), 'bench-idem-' || lpad(i::text, 8, '0'), 1,
          ${mode === "transfers" ? "'TRANSFER_REPORTED'" : "NULL"}, ${mode === "transfers" ? "4000000" : "NULL"}, ${mode === "transfers" ? `'${base}'::timestamptz + (i * interval '1 minute')` : "NULL"}, ${mode === "transfers" ? "'2031-01-01'::timestamptz" : "NULL"}
        FROM generate_series(${done}, ${done + m - 1}) i`);
    }
    if (mode === "payments") {
      await owner.$executeRawUnsafe(`
        INSERT INTO booking_payments (tenant_id, booking_id, kind, method, amount, paid_at, idempotency_key)
        SELECT tenant_id, id, 'DEPOSIT'::"PaymentKind", 'CASH'::"PaymentMethod", 1000000, starts_at - interval '2 days', 'bp1-' || id FROM bookings WHERE tenant_id='${t.id}'
        UNION ALL SELECT tenant_id, id, 'PAYMENT'::"PaymentKind", 'TRANSFER'::"PaymentMethod", 500000, starts_at, 'bp2-' || id FROM bookings WHERE tenant_id='${t.id}'`);
    }
  }
  for (const tb of ["bookings", "booking_payments", "customers"]) await owner.$executeRawUnsafe(`ANALYZE ${tb}`);
  return { ctx: { tenantId: t.id, userId: null }, tenant: { slug: "benchmark", name: "Benchmark", timezone: TZ, currency: "ARS" } };
}

async function measure(kind: ExportKind, ctx: never, tenant: never, input: Record<string, unknown>, label: string, out: string[]) {
  global.gc?.();
  const rss0 = process.memoryUsage().rss;
  let peak = rss0;
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
  const res: string[] = [];
  for (const formato of ["xlsx", "csv"]) {
    const t0 = performance.now();
    try {
      const r = await runExport(kind, ctx, tenant, { ...input, formato }, actor, NOW);
      res.push(`${formato}: filas=${r.total} total_ms=${Math.round(performance.now() - t0)} MB=${(r.bytes.byteLength / 1e6).toFixed(2)}`);
    } catch (e) {
      const x = e as { code?: string; details?: { reason?: string } };
      res.push(`${formato}: RECHAZADA ${x.code}/${x.details?.reason} en ${Math.round(performance.now() - t0)} ms`);
    }
  }
  clearInterval(timer);
  peak = Math.max(peak, process.memoryUsage().rss);
  out.push(`${kind};${label};${res.join(" | ")} | rss_pico_MB=${Math.round(peak / 1e6)} (base ${Math.round(rss0 / 1e6)})`);
}

run("benchmark por módulo", () => {
  it("1.000 / 10.000 / 20.000 y rechazo >20.000", async () => {
    const out: string[] = [];
    const plan: { kind: ExportKind; mode: Parameters<typeof seed>[1]; input: Record<string, unknown> }[] = [
      { kind: "reservas", mode: "bookings", input: { periodo: "historial" } },
      { kind: "finanzas", mode: "payments", input: { periodo: "rango", desde: "2030-04-01", hasta: "2030-12-31" } },
      { kind: "clientes", mode: "customers", input: {} },
      { kind: "transferencias", mode: "transfers", input: { periodo: "rango", desde: "2030-04-01", hasta: "2030-12-31" } },
      { kind: "estadisticas", mode: "stats", input: { periodo: "rango", desde: "2030-05-01", hasta: "2030-07-31" } },
    ];
    for (const p of plan.filter((x) => !process.env.BENCH_ONLY || process.env.BENCH_ONLY.split(",").includes(x.kind))) {
      for (const n of [1000, 10_000, 20_000, 20_001]) {
        // estadísticas: filas = canchas; el volumen relevante son reservas; se mide hasta 20.000 (no tiene rechazo por filas)
        if (p.kind === "estadisticas" && n === 20_001) continue;
        const s = await seed(n, p.mode);
        await measure(p.kind, s.ctx as never, s.tenant as never, p.input, `${n}`, out);
      }
    }
    if (process.env.BENCH_ONLY) { writeFileSync(process.env.BENCH_OUT ?? "/tmp/evidence/benchmark-modulos.txt", out.join("\n") + "\n"); return; }
    // tres exportaciones simultáneas de 20.000 reservas
    const s = await seed(20_000, "bookings");
    const t0 = performance.now(); const rss0 = process.memoryUsage().rss; let peak = rss0;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
    const rs = await Promise.allSettled([1, 2, 3].map(() => runExport("reservas", s.ctx as never, s.tenant as never, { periodo: "historial", formato: "xlsx" }, actor, NOW)));
    clearInterval(timer);
    out.push(`simultaneas;3 x reservas 20000 xlsx;${rs.map((r) => (r.status === "fulfilled" ? "ok" : `rechazada(${(r.reason as { details?: { reason?: string } }).details?.reason})`)).join(",")} total_ms=${Math.round(performance.now() - t0)} rss_pico_MB=${Math.round(peak / 1e6)}`);
    writeFileSync(process.env.BENCH_OUT ?? "/tmp/evidence/benchmark-modulos.txt", out.join("\n") + "\n");
    expect(out.length).toBeGreaterThan(10);
    void buildXlsx;
  }, 3_000_000);
});
