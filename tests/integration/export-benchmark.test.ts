import { writeFileSync } from "node:fs";
import { DateTime } from "luxon";
import { afterAll, describe, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { buildBookingsExport } from "@/modules/exports/bookings-dataset";
import { toCsvTable } from "@/modules/exports/csv-table";
import { buildXlsx } from "@/modules/exports/xlsx";
import { TZ, appRole, owner, resetDb } from "../support/fixtures";

// Benchmark (solo con BENCH=1): 1.000 / 10.000 / 50.000 reservas ficticias con 2 pagos cada una, en la base de prueba aislada.
const run = process.env.BENCH ? describe : describe.skip;
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });

run("benchmark de exportación", () => {
  it("mide tiempo y memoria", async () => {
    await resetDb();
    const t = await owner.tenant.create({ data: { slug: "benchmark", name: "Benchmark", timezone: TZ }, select: { id: true } });
    const courts = [];
    for (let i = 0; i < 10; i++) courts.push((await owner.court.create({ data: { tenantId: t.id, name: `C${i}`, sport: "PADEL" }, select: { id: true } })).id);
    const cust = await owner.customer.create({ data: { tenantId: t.id, contactKey: "b", name: "Bench", phone: "1155550000" } });
    const ctx = { tenantId: t.id, userId: null };
    const tenant = { name: "Benchmark", timezone: TZ, currency: "ARS" };
    const base = DateTime.fromISO("2030-01-01T00:00", { zone: TZ });
    const results: string[] = [];
    let inserted = 0;
    for (const target of [1000, 10_000, 50_000]) {
      while (inserted < target) {
        const n = Math.min(5000, target - inserted);
        await owner.$executeRawUnsafe(`
          WITH g AS (SELECT generate_series(${inserted}, ${inserted + n - 1}) AS i)
          INSERT INTO bookings (tenant_id, court_id, customer_id, code, status, source, starts_at, ends_at, duration_minutes, price_amount, currency, customer_name, customer_phone, idempotency_key, version)
          SELECT '${t.id}', (ARRAY[${courts.map((c) => `'${c}'`).join(",")}]::uuid[])[(i % 10) + 1], '${cust.id}', 'B' || lpad(i::text, 7, '0'), 'CONFIRMED', 'MANUAL',
            '${base.toUTC().toISO()}'::timestamptz + ((i / 10) * interval '1 hour'), '${base.toUTC().toISO()}'::timestamptz + ((i / 10) * interval '1 hour') + interval '50 minutes',
            50, 4000000, 'ARS', 'Cliente ' || i, '11555' || lpad(i::text, 5, '0'), 'bench-idem-' || lpad(i::text, 8, '0'), 1 FROM g`);
        await owner.$executeRawUnsafe(`
          INSERT INTO booking_payments (tenant_id, booking_id, kind, method, amount, idempotency_key)
          SELECT tenant_id, id, 'DEPOSIT'::"PaymentKind", 'CASH'::"PaymentMethod", 1000000, 'bp1-' || id FROM bookings WHERE tenant_id = '${t.id}' AND code >= 'B' || lpad('${inserted}', 7, '0') AND code < 'B' || lpad('${inserted + n}', 7, '0')
          UNION ALL
          SELECT tenant_id, id, 'PAYMENT'::"PaymentKind", 'TRANSFER'::"PaymentMethod", 500000, 'bp2-' || id FROM bookings WHERE tenant_id = '${t.id}' AND code >= 'B' || lpad('${inserted}', 7, '0') AND code < 'B' || lpad('${inserted + n}', 7, '0')`);
        inserted += n;
      }
      await owner.$executeRawUnsafe("ANALYZE bookings"); await owner.$executeRawUnsafe("ANALYZE booking_payments"); // autovacuum equivalente
      global.gc?.();
      const rss0 = process.memoryUsage().rss;
      let peak = rss0;
      const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
      const t0 = performance.now();
      const ex = await buildBookingsExport(ctx, tenant, { periodo: "historial" }, { now: new Date("2031-01-01T00:00:00Z"), cap: 1_000_000 });
      const t1 = performance.now();
      const x = buildXlsx(ex.workbook, { title: "b" });
      const t2 = performance.now();
      const c = toCsvTable(ex.bookings);
      const t3 = performance.now();
      clearInterval(timer);
      peak = Math.max(peak, process.memoryUsage().rss);
      results.push(`${target};${ex.total};datos_ms=${Math.round(t1 - t0)};xlsx_ms=${Math.round(t2 - t1)};xlsx_MB=${(x.byteLength / 1e6).toFixed(2)};csv_ms=${Math.round(t3 - t2)};csv_MB=${(c.length / 1e6).toFixed(2)};rss_pico_MB=${Math.round(peak / 1e6)};rss_base_MB=${Math.round(rss0 / 1e6)}`);
    }
    writeFileSync(process.env.BENCH_OUT ?? "/tmp/evidence/benchmark.txt", results.join("\n") + "\n");
  }, 900_000);
});
