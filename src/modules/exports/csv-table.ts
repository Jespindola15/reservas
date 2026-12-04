import { neutralizeFormula, stripInvalidXml } from "./safe";
import type { CellValue, Column, LocalDate, Table } from "./types";

/**
 * CSV de una tabla plana.
 *  - UTF-8 con BOM: Excel abre bien tildes y ñ.
 *  - Separador ";" y decimal ",": es la configuración regional de Argentina (Excel en es-AR usa ";" como
 *    separador de listas). Con "," como separador, Excel es-AR dejaría todo en una sola columna.
 *    Los importes llevan 2 decimales y SIN separador de miles (40000,50) para no mezclarse con el decimal.
 *  - Fin de línea CRLF (RFC 4180); texto siempre entre comillas, con comillas y saltos de línea escapados.
 *  - Límite conocido: Excel infiere tipos al abrir un CSV (puede quitar ceros a la izquierda de un
 *    teléfono o leer un código como número). El XLSX guarda teléfonos y códigos como texto: es el formato recomendado
 *    para conservar identificadores; el CSV es para integraciones y análisis.
 */
export const CSV_SEPARATOR = ";";
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function formatLocal(v: LocalDate, type: "datetime" | "date" | "time"): string {
  const date = `${pad(v.y, 4)}-${pad(v.m)}-${pad(v.d)}`;
  const time = `${pad(v.hh ?? 0)}:${pad(v.mm ?? 0)}`;
  return type === "date" ? date : type === "time" ? time : `${date} ${time}`;
}

export function csvField(value: CellValue, col: Column): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "object") return formatLocal(value, col.type === "date" || col.type === "time" ? col.type : "datetime");
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return col.type === "money" ? value.toFixed(2).replace(".", ",") : String(Math.trunc(value) === value ? value : value).replace(".", ",");
  }
  // Texto, código o teléfono: siempre entre comillas y sin fórmulas.
  const safe = neutralizeFormula(stripInvalidXml(String(value)), { phone: col.type === "phone" });
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsvTable(table: Pick<Table, "columns" | "rows">): string {
  const head = table.columns.map((c) => `"${c.header.replace(/"/g, '""')}"`).join(CSV_SEPARATOR);
  const lines = [head];
  for (const row of table.rows) lines.push(table.columns.map((c, i) => csvField(row[i], c)).join(CSV_SEPARATOR));
  return "﻿" + lines.join("\r\n") + "\r\n";
}
