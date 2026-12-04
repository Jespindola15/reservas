import { strToU8, zipSync } from "fflate";
import { clampCell, neutralizeFormula, stripInvalidXml } from "./safe";
import type { CellValue, Column, ColumnType, KeyValue, LocalDate, Workbook } from "./types";

/**
 * Escritor XLSX (Office Open XML) mínimo y auditable.
 *
 * Por qué propio y no una librería de hojas de cálculo: las librerías completas arrastran decenas de
 * dependencias y avisos de seguridad (SheetJS en npm está sin mantener y con CVE); acá solo hace falta
 * escribir hojas con celdas tipadas. Dependencia única: `fflate` (MIT, 0 dependencias) para el ZIP.
 *
 * Garantías: ninguna celda lleva fórmula (<f>): los textos van como cadenas en línea y, además, se
 * neutralizan los que empiezan con = + - @ ; fechas y montos son números con formato; teléfonos y códigos
 * son texto; fila de encabezado congelada con filtro; anchos de columna definidos.
 */

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Índices de estilo (cellXfs) definidos en styles.xml. */
const S = { default: 0, header: 1, text: 2, int: 3, money: 4, datetime: 5, date: 6, time: 7, label: 8, title: 9, note: 10 } as const;
const STYLE_OF: Record<ColumnType, number> = { text: S.text, code: S.text, phone: S.text, int: S.int, money: S.money, datetime: S.datetime, date: S.date, time: S.time };

const EPOCH = Date.UTC(1899, 11, 30);
/** Fecha local → número de serie de Excel (hora de pared del complejo, sin zona). */
export function excelSerial(v: LocalDate): number {
  const ms = Date.UTC(v.y, v.m - 1, v.d, v.hh ?? 0, v.mm ?? 0, v.ss ?? 0) - EPOCH;
  return ms / 86_400_000;
}

export function colName(i: number): string {
  let n = i + 1, s = "";
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

const SHEET_NAME_BAD = /[\\/?*[\]:]/g;
export const sheetName = (n: string) => n.replace(SHEET_NAME_BAD, " ").trim().slice(0, 31) || "Hoja";

function cell(ref: string, value: CellValue, type: ColumnType, styleOverride?: number): string {
  if (value === null || value === undefined || value === "") return styleOverride !== undefined ? `<c r="${ref}" s="${styleOverride}"/>` : "";
  const style = styleOverride ?? STYLE_OF[type];
  if (typeof value === "object") return `<c r="${ref}" s="${style}"><v>${excelSerial(value)}</v></c>`;
  if (typeof value === "number") return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : "";
  const text = clampCell(neutralizeFormula(stripInvalidXml(String(value)), { phone: type === "phone" }));
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

function colsXml(columns: Column[]): string {
  return `<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? defaultWidth(c)}" customWidth="1"/>`).join("")}</cols>`;
}
function defaultWidth(c: Column): number {
  switch (c.type) {
    case "datetime": return 17;
    case "date": return 12;
    case "time": return 8;
    case "money": return 14;
    case "int": return 10;
    case "phone": return 17;
    case "code": return 14;
    default: return Math.min(40, Math.max(12, c.header.length + 3));
  }
}

function dataSheetXml(columns: Column[], rows: CellValue[][], idx: number): { xml: string; filterRef: string } {
  const last = colName(columns.length - 1);
  const filterRef = `A1:${last}${rows.length + 1}`;
  const parts: string[] = [];
  parts.push(`<row r="1" ht="22" customHeight="1">${columns.map((c, i) => `<c r="${colName(i)}1" s="${S.header}" t="inlineStr"><is><t xml:space="preserve">${esc(stripInvalidXml(c.header))}</t></is></c>`).join("")}</row>`);
  for (let r = 0; r < rows.length; r++) {
    const rn = r + 2;
    const row = rows[r]!;
    let cells = "";
    for (let c = 0; c < columns.length; c++) cells += cell(`${colName(c)}${rn}`, row[c], columns[c]!.type);
    parts.push(`<row r="${rn}">${cells}</row>`);
  }
  const xml = `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}${rows.length + 1}"/>` +
    `<sheetViews><sheetView workbookViewId="0"${idx === 0 ? ' tabSelected="1"' : ""}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>${colsXml(columns)}<sheetData>${parts.join("")}</sheetData><autoFilter ref="${filterRef}"/>` +
    `<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`;
  return { xml, filterRef };
}

function summarySheetXml(title: string, rows: KeyValue[], idx: number): string {
  const out: string[] = [];
  out.push(`<row r="1" ht="26" customHeight="1">${cell("A1", title, "text", S.title)}</row>`);
  rows.forEach((r, i) => {
    const rn = i + 3;
    if (r.value === undefined && !r.label) { out.push(`<row r="${rn}"/>`); return; }
    const isHeading = r.bold && (r.value === null || r.value === undefined || r.value === "");
    const label = cell(`A${rn}`, r.label, "text", isHeading ? S.header : S.label);
    const value = isHeading ? `<c r="B${rn}" s="${S.header}"/>` : cell(`B${rn}`, r.value, r.type ?? "text");
    out.push(`<row r="${rn}">${label}${value}</row>`);
  });
  return `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B${rows.length + 2}"/>` +
    `<sheetViews><sheetView workbookViewId="0"${idx === 0 ? ' tabSelected="1"' : ""} showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    `<cols><col min="1" max="1" width="46" customWidth="1"/><col min="2" max="2" width="48" customWidth="1"/></cols><sheetData>${out.join("")}</sheetData>` +
    `<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}

const STYLES = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="166" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="167" formatCode="hh:mm"/></numFmts>` +
  `<fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>` +
  `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="11">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
  `<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` +
  `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>` +
  `</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Genera el archivo .xlsx (hoja Resumen + una hoja por tabla). */
export function buildXlsx(wb: Workbook, meta: { title: string; creator?: string; created?: Date }): Uint8Array {
  const names = [sheetName("Resumen"), ...wb.tables.map((t) => sheetName(t.name))];
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new Error("Nombres de hoja duplicados");
  const files: Record<string, Uint8Array> = {};
  const sheets: string[] = [summarySheetXml(wb.summary.title, wb.summary.rows, 0)];
  const filters: string[] = [];
  wb.tables.forEach((t, i) => {
    const { xml, filterRef } = dataSheetXml(t.columns, t.rows, i + 1);
    sheets.push(xml);
    filters.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i + 1}" hidden="1">'${names[i + 1]!.replace(/'/g, "''")}'!$A$1:$${filterRef.split(":")[1]!.replace(/(\d+)$/, "$$$1")}</definedName>`);
  });
  sheets.forEach((x, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(x)));
  const created = (meta.created ?? new Date()).toISOString().replace(/\.\d+Z$/, "Z");
  files["[Content_Types].xml"] = strToU8(`${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  files["_rels/.rels"] = strToU8(`${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  files["xl/workbook.xml"] = strToU8(`${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000" activeTab="0"/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><definedNames>${filters.join("")}</definedNames></workbook>`);
  files["xl/_rels/workbook.xml.rels"] = strToU8(`${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  files["xl/styles.xml"] = strToU8(STYLES);
  files["docProps/core.xml"] = strToU8(`${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title)}</dc:title><dc:creator>${esc(meta.creator ?? "TURNUP")}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created></cp:coreProperties>`);
  files["docProps/app.xml"] = strToU8(`${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>TURNUP</Application></Properties>`);
  return zipSync(files, { level: 6 });
}
