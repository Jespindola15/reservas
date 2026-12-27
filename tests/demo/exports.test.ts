import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { getBaseDataset } from "@/demo/store/store";
import { EXPORT_KINDS, buildBookingsExport, type ExportKind } from "@/demo/exports/datasets";
import { generateDemoExport, countDemoExport } from "@/demo/exports/service";
import { ExportError, EXPORT_MAX_BYTES, EXPORT_MAX_ROWS } from "@/demo/exports/limits";
import { financeReport } from "@/demo/domain/reports";
import { resolvePeriod } from "@/demo/domain/periods";
import { listBookingsView } from "@/demo/domain/selectors";
import type { DemoDataset } from "@/demo/types";

const NOW = new Date("2026-12-09T15:00:00Z");
const view = getBaseDataset(20260101, "2026-12-09");
const SHEETS: Record<ExportKind, string[]> = {
  reservas: ["Resumen", "Reservas", "Pagos", "Cancelaciones", "Por cancha"],
  finanzas: ["Resumen", "Por día (turnos)", "Movimientos", "Por cancha", "Por deporte", "Por medio de pago", "Saldos pendientes"],
  clientes: ["Resumen", "Clientes"],
  estadisticas: ["Resumen", "Por cancha", "Por deporte", "Por horario", "Por día de la semana"],
  transferencias: ["Resumen", "Transferencias"],
};
const sheetNames = (bytes: Uint8Array) => [...strFromU8(unzipSync(bytes)["xl/workbook.xml"]!).matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
const params = (kind: ExportKind) => (kind === "clientes" ? { periodo: "historial" } : kind === "reservas" ? { periodo: "historial" } : { periodo: "mes" });

describe("exportaciones locales (5 módulos × XLSX y CSV)", () => {
  for (const kind of EXPORT_KINDS) {
    it(`${kind}: XLSX con las hojas reales, nombre de archivo de la demo y sin fórmulas`, () => {
      const r = generateDemoExport(kind, view, { ...params(kind), formato: "xlsx" }, NOW);
      expect(r.filename).toMatch(new RegExp(`^turnup-demo-arena-norte-${kind}-.+\\.xlsx$`));
      expect(r.mime).toContain("spreadsheetml");
      expect(sheetNames(r.bytes)).toEqual(SHEETS[kind]);
      const files = unzipSync(r.bytes);
      for (const [n, b] of Object.entries(files)) if (n.includes("worksheets")) expect(strFromU8(b)).not.toContain("<f>");
      expect(strFromU8(files["xl/worksheets/sheet1.xml"]!)).toContain("DATOS FICTICIOS");
    });
    it(`${kind}: CSV con BOM UTF-8, separador «;», CRLF y la misma cantidad de filas`, () => {
      const r = generateDemoExport(kind, view, { ...params(kind), formato: "csv" }, NOW);
      expect([...r.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(r.bytes);
      expect(r.filename.endsWith(".csv")).toBe(true);
      expect(text).toContain(";");
      expect(text.endsWith("\r\n")).toBe(true);
      const records = text.slice(1).split("\r\n").filter(Boolean).length - 1;
      expect(records).toBe(r.total);
      expect(countDemoExport(kind, view, params(kind), NOW).count).toBe(r.total);
    });
  }

  it("Finanzas: la hoja Movimientos coincide con lo que muestra la pantalla de Finanzas", () => {
    const f = financeReport(view, resolvePeriod({ periodo: "mes" }, view.tenant.timezone, NOW), {}, 1);
    const r = generateDemoExport("finanzas", view, { periodo: "mes", formato: "csv" }, NOW);
    expect(r.total).toBe(f.movements);
  });

  it("Reservas: el total coincide con el listado del panel y respeta filtros", () => {
    const all = countDemoExport("reservas", view, { periodo: "historial" }, NOW).count;
    expect(all).toBe(view.bookings.length);
    const court = view.courts[0]!;
    const one = countDemoExport("reservas", view, { periodo: "historial", courtId: court.id }, NOW).count;
    expect(one).toBe(view.bookings.filter((b) => b.courtId === court.id).length);
    const conf = countDemoExport("reservas", view, { periodo: "historial", status: "CONFIRMED" }, NOW).count;
    expect(conf).toBe(view.bookings.filter((b) => b.status === "CONFIRMED").length);
    expect(listBookingsView(view, { status: "CONFIRMED" }, NOW).total).toBeGreaterThan(0);
  });

  it("notas internas: sin la opción la columna no existe; con ella sí", () => {
    const off = buildBookingsExport(view, { name: "x", timezone: view.tenant.timezone, currency: "ARS" }, { periodo: "historial" }, NOW);
    const on = buildBookingsExport(view, { name: "x", timezone: view.tenant.timezone, currency: "ARS" }, { periodo: "historial", notasInternas: true }, NOW);
    expect(off.primary.columns.some((c) => c.key === "internal")).toBe(false);
    expect(on.primary.columns.some((c) => c.key === "internal")).toBe(true);
  });

  it("protección contra inyección de fórmulas en CSV y XLSX", () => {
    const evil: DemoDataset = { ...view, bookings: view.bookings.map((b, i) => (i === 0 ? { ...b, customerName: "=HYPERLINK(\"http://x\")", notes: " @SUM(1)" } : b)) };
    const csv = new TextDecoder().decode(generateDemoExport("reservas", evil, { periodo: "historial", formato: "csv" }, NOW).bytes);
    expect(csv).toContain("\"'=HYPERLINK");
    expect(csv).not.toMatch(/;"=HYPERLINK/);
    const x = unzipSync(generateDemoExport("reservas", evil, { periodo: "historial", formato: "xlsx" }, NOW).bytes);
    expect(strFromU8(x["xl/worksheets/sheet2.xml"]!)).toContain("&apos;=HYPERLINK".replace("&apos;", "'"));
  });

  it("período vacío: archivo válido con 0 filas; rango inválido o demasiado largo se rechaza con mensaje", () => {
    const r = generateDemoExport("reservas", view, { periodo: "rango", desde: "2020-01-01", hasta: "2020-01-02", formato: "csv" }, NOW);
    expect(r.total).toBe(0);
    for (const p of [{ periodo: "rango", desde: "2026-02-01", hasta: "2026-01-01" }, { periodo: "rango", desde: "2024-01-01", hasta: "2026-01-01" }]) {
      expect(() => generateDemoExport("finanzas", view, { ...p, formato: "xlsx" }, NOW)).toThrow(ExportError);
    }
    expect(() => generateDemoExport("estadisticas", view, { periodo: "rango", desde: "2026-01-01", hasta: "2026-12-31", formato: "xlsx" }, NOW)).toThrow(/92/);
  });

  it("nunca trunca en silencio: sobre el tope de filas falla con EXPORT_TOO_LARGE", () => {
    const proto = view.bookings[0]!;
    const many = Array.from({ length: EXPORT_MAX_ROWS + 1 }, (_, i) => ({ ...proto, id: `x${i}`, code: `X${i}` }));
    const big: DemoDataset = { ...view, bookings: many };
    try { generateDemoExport("reservas", big, { periodo: "historial", formato: "csv" }, NOW); throw new Error("debía fallar"); } catch (e) { expect(e).toBeInstanceOf(ExportError); expect((e as ExportError).code).toBe("EXPORT_TOO_LARGE"); }
  });

  it("los límites locales coinciden con los del producto real", () => {
    const real = readFileSync("src/modules/exports/limits.ts", "utf8");
    expect(real).toContain(`EXPORT_MAX_ROWS = ${EXPORT_MAX_ROWS.toLocaleString("en").replace(/,/g, "_")}`);
    expect(real).toContain(`EXPORT_MAX_BYTES = ${EXPORT_MAX_BYTES.toLocaleString("en").replace(/,/g, "_")}`);
  });

  it("no incluye comprobantes, referencias bancarias ni datos de cobro", () => {
    const r = generateDemoExport("transferencias", view, { periodo: "historial", formato: "csv" }, NOW);
    const csv = new TextDecoder().decode(r.bytes);
    for (const b of view.bookings) if (b.transferReference) expect(csv).not.toContain(b.transferReference);
    expect(csv).not.toMatch(/alias|cbu|cvu/i);
  });
});
