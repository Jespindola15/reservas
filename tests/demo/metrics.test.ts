import { describe, expect, it } from "vitest";
import { generateDataset } from "@/demo/data/generate";
import { fixedClock } from "@/demo/store/clock";
import { DemoStore } from "@/demo/store/store";
import { overlayCounts } from "@/demo/store/persist";
import { FakeStorage, fakeLocks } from "./helpers";

/** Guardas de rendimiento/tamaño con márgenes amplios (el informe usa los valores reales impresos). */
describe("rendimiento y tamaño", () => {
  it("genera el dataset base dentro del presupuesto y reporta tamaños", () => {
    const g = globalThis as { gc?: () => void };
    g.gc?.();
    const heap0 = process.memoryUsage().heapUsed;
    const runs: number[] = [];
    let ds = generateDataset({ baseDate: "2026-12-09" });
    for (let i = 0; i < 3; i++) { const t = performance.now(); ds = generateDataset({ baseDate: "2026-12-09" }); runs.push(performance.now() - t); }
    const heap1 = process.memoryUsage().heapUsed;
    const json = JSON.stringify(ds).length;
    const st = new FakeStorage();
    const t0 = performance.now();
    const store = new DemoStore({ storage: st, locks: fakeLocks(), clock: fixedClock("2026-12-09T15:00:00Z") });
    const snap = store.init();
    const initMs = performance.now() - t0;
    const t1 = performance.now();
    const store2 = new DemoStore({ storage: st, locks: fakeLocks(), clock: fixedClock("2026-12-09T15:00:00Z"), writerId: "r" });
    store2.init();
    const reloadMs = performance.now() - t1;
    console.log("METRICS " + JSON.stringify({
      generateMsWarm: runs.map((r) => Math.round(r)), initColdStoreMs: Math.round(initMs), reloadWithCachedBaseMs: Math.round(reloadMs),
      courts: ds.courts.length, customers: ds.customers.length, bookings: ds.bookings.length, payments: ds.payments.length, series: ds.series.length,
      reviews: ds.reviews.length, messages: ds.messages.length, staff: ds.staff.length,
      datasetJsonBytes: json, heapDeltaApproxBytes: heap1 - heap0, persistedBytesInitial: snap.persistedBytes, overlay: overlayCounts(snap.persisted.overlay),
    }));
    expect(Math.min(...runs)).toBeLessThan(3000);
    expect(snap.persistedBytes).toBeLessThan(2000);
    // Timeout explícito: el test genera el dataset 5 veces (~1 s cada una) y en runners compartidos de CI rozaba el límite
    // por defecto de 5 s. Los presupuestos reales (arriba) no cambian.
  }, 30_000);
});
