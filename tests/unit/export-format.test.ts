import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { toCsvTable, csvField } from "@/modules/exports/csv-table";
import { clampCell, neutralizeFormula, stripInvalidXml, EXCEL_CELL_MAX } from "@/modules/exports/safe";
import { buildXlsx, colName, excelSerial, sheetName } from "@/modules/exports/xlsx";
import type { Column } from "@/modules/exports/types";

const T = (type: Column["type"]): Column => ({ key: "k", header: "H", type });

describe("neutralizeFormula", () => {
  const dangerous = ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1", "\n=1", "  =1+1", " =1", " \t @x", "＝1", "＋1", "－1", "＠x", "−1+2", "=HYPERLINK(\"x\")", "-cmd|' /C calc'!A0"];
  it.each(dangerous)("antepone apóstrofo a %j", (v) => {
    expect(neutralizeFormula(v).startsWith("'")).toBe(true);
  });
  it("no altera texto normal ni valores con signo en medio", () => {
    for (const v of ["Ana", "a=b", "1+1", "x-y", "mail@x.com", "", "Cancha #1"]) expect(neutralizeFormula(v)).toBe(v);
  });
  it("los teléfonos legítimos no se alteran, pero un teléfono con fórmula sí", () => {
    for (const v of ["+54 11 5555-0000", "+5491155550000", "011 4444-5555", "(011) 4444 5555"]) expect(neutralizeFormula(v, { phone: true })).toBe(v);
    expect(neutralizeFormula("+54 11 5555-0000", { phone: false })).toBe("'+54 11 5555-0000");
    expect(neutralizeFormula("+1+cmd|calc", { phone: true }).startsWith("'")).toBe(true);
    expect(neutralizeFormula("=+54 11", { phone: true }).startsWith("'")).toBe(true);
  });
});

describe("limpieza de celdas", () => {
  it("quita caracteres inválidos en XML", () => {
    expect(stripInvalidXml("a\u0000b\u0008c\u001Fd￾e")).toBe("abcde");
    expect(stripInvalidXml("ñ💥\t\n")).toBe("ñ💥\t\n");
  });
  it("recorta lo que excede el máximo de Excel con marca visible", () => {
    const long = "x".repeat(EXCEL_CELL_MAX + 100);
    const out = clampCell(long);
    expect(out.length).toBeLessThanOrEqual(EXCEL_CELL_MAX);
    expect(out).toContain("truncado");
    expect(clampCell("corto")).toBe("corto");
  });
});

describe("CSV", () => {
  it("BOM, separador ;, coma decimal, CRLF y texto escapado", () => {
    const csv = toCsvTable({
      columns: [{ key: "a", header: "Código", type: "code" }, { key: "m", header: "Monto", type: "money" }, { key: "t", header: "Texto", type: "text" }, { key: "i", header: "N", type: "int" }, { key: "d", header: "F", type: "datetime" }],
      rows: [["00123", 40000.5, 'di "hola"; chau\nlínea', 3, { y: 2030, m: 3, d: 5, hh: 9, mm: 5 }], ["A", null, null, undefined, null]],
    });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toBe('﻿"Código";"Monto";"Texto";"N";"F"\r\n"00123";40000,50;"di ""hola""; chau\nlínea";3;2030-03-05 09:05\r\n"A";;;;\r\n');
  });
  it("códigos y teléfonos van entre comillas (se conservan los ceros); importes sin comillas", () => {
    expect(csvField("00123", T("code"))).toBe('"00123"');
    expect(csvField("0111555", T("phone"))).toBe('"0111555"');
    expect(csvField(-5, T("money"))).toBe("-5,00");
    expect(csvField(Number.NaN, T("money"))).toBe("");
  });
  it("neutraliza fórmulas pero no cambia números negativos legítimos", () => {
    expect(csvField("=1+1", T("text"))).toBe("\"'=1+1\"");
    expect(csvField(-1234.5, T("money"))).toBe("-1234,50");
    expect(csvField("+54 11 5555-0000", T("phone"))).toBe('"+54 11 5555-0000"');
    expect(csvField("+54 11 5555-0000", T("text"))).toBe("\"'+54 11 5555-0000\"");
  });
});

describe("XLSX", () => {
  const wb = {
    summary: { title: "Resumen", rows: [{ label: "A", value: "=cmd" }, { label: "Total", value: 12.5, type: "money" as const }] },
    tables: [{ name: "Reservas", columns: [T("code"), { key: "m", header: "M", type: "money" as const }, { key: "d", header: "D", type: "datetime" as const }], rows: [["007", 1.5, { y: 2030, m: 3, d: 5, hh: 18, mm: 30 }], ["=A1", null, null]] }, { name: "Pagos", columns: [T("text")], rows: [] }],
  };
  const files = unzipSync(buildXlsx(wb, { title: "x" }));
  it("contiene las partes OOXML mínimas y es un zip válido", () => {
    for (const f of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml"]) expect(files[f], f).toBeTruthy();
    expect(strFromU8(files["xl/workbook.xml"]!)).toContain('name="Reservas"');
  });
  it("jamás emite fórmulas; textos con = quedan como texto neutralizado", () => {
    for (const [n, d] of Object.entries(files)) if (n.endsWith(".xml")) expect(strFromU8(d), n).not.toMatch(/<f[ >]/);
    const s2 = strFromU8(files["xl/worksheets/sheet2.xml"]!);
    expect(s2).toContain("'=A1");
    expect(strFromU8(files["xl/worksheets/sheet1.xml"]!)).toContain("'=cmd");
  });
  it("tipos: códigos como texto, montos y fechas numéricos, fila congelada y filtro", () => {
    const s2 = strFromU8(files["xl/worksheets/sheet2.xml"]!);
    expect(s2).toContain('t="inlineStr"><is><t xml:space="preserve">007<');
    expect(s2).toMatch(/<c r="B2" s="4"><v>1.5<\/v><\/c>/);
    expect(s2).toContain(`<v>${excelSerial({ y: 2030, m: 3, d: 5, hh: 18, mm: 30 })}</v>`);
    expect(s2).toContain('state="frozen"');
    expect(s2).toContain('<autoFilter ref="A1:C3"/>');
  });
  it("serial de Excel y nombres de columna/hoja", () => {
    expect(excelSerial({ y: 1900, m: 3, d: 1 })).toBe(61);
    expect(excelSerial({ y: 2030, m: 3, d: 5, hh: 12 })).toBeCloseTo(47547.5, 5);
    expect(colName(0)).toBe("A"); expect(colName(25)).toBe("Z"); expect(colName(26)).toBe("AA"); expect(colName(33)).toBe("AH");
    expect(sheetName("A/B:C?*[x]")).toBe("A B C   x");
    expect(sheetName("x".repeat(50))).toHaveLength(31);
  });
  it("rechaza hojas con el mismo nombre", () => {
    expect(() => buildXlsx({ summary: wb.summary, tables: [wb.tables[1]!, { ...wb.tables[1]! }] }, { title: "x" })).toThrow();
  });
});
