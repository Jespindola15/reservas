import { describe, expect, it } from "vitest";
import { ExportBudget, EXPORT_MAX_BYTES, EXPORT_MAX_ROWS, LIMIT_MESSAGE } from "@/modules/exports/limits";

const reason = (fn: () => void) => { try { fn(); } catch (e) { return (e as { details?: { reason?: string }; code?: string }).details?.reason ?? (e as Error).message; } return null; };

describe("presupuesto de exportación", () => {
  it("corta por filas, nunca trunca", () => {
    const b = new ExportBudget({ maxRows: 100 });
    expect(reason(() => b.check(100))).toBeNull();
    expect(reason(() => b.check(101))).toBe("rows");
    expect(new ExportBudget().maxRows).toBe(EXPORT_MAX_ROWS);
  });
  it("corta por tiempo (reloj simulado) y por memoria", () => {
    let t = 0, rss = 100e6;
    const b = new ExportBudget({ maxMs: 1000, maxRssMb: 500 }, () => t, () => rss);
    expect(reason(() => b.check(1))).toBeNull();
    t = 1001;
    expect(reason(() => b.check(1))).toBe("time");
    t = 10; rss = 501e6;
    expect(reason(() => b.check(1))).toBe("memory");
  });
  it("valida el tamaño REAL del archivo", () => {
    const b = new ExportBudget();
    expect(reason(() => b.checkBytes(EXPORT_MAX_BYTES))).toBeNull();
    expect(reason(() => b.checkBytes(EXPORT_MAX_BYTES + 1))).toBe("size");
  });
  it("hay un mensaje claro para cada motivo y pide dividir por períodos", () => {
    for (const k of ["rows", "size", "time", "memory"] as const) expect(LIMIT_MESSAGE[k]).toMatch(/período más corto/);
  });
});
