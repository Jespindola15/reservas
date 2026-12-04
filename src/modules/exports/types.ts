/** Contrato común de las exportaciones (CSV y XLSX salen de la MISMA tabla, nunca de dos fuentes). */
export type ColumnType =
  | "text" //     texto libre (se neutralizan fórmulas)
  | "code" //     identificador: siempre texto (no se interpreta como número ni fecha)
  | "phone" //    teléfono: siempre texto; conserva el "+" inicial
  | "int" //      entero
  | "money" //    importe en unidades de moneda (2 decimales)
  | "datetime" // fecha y hora locales del complejo
  | "date" //     fecha local
  | "time"; //    hora local

export type Column = { key: string; header: string; type: ColumnType; width?: number };

/** Fecha/hora local YA convertida a la zona del complejo (sin zona): lo que se ve en el panel. */
export type LocalDate = { y: number; m: number; d: number; hh?: number; mm?: number; ss?: number };

export type CellValue = string | number | null | undefined | LocalDate;

export type Table = {
  /** Nombre de la hoja de Excel (máx. 31 caracteres). */
  name: string;
  columns: Column[];
  rows: CellValue[][];
  /** Nota al pie opcional (solo Excel/Resumen). */
  note?: string;
};

export type KeyValue = { label: string; value: CellValue; type?: ColumnType; bold?: boolean };
export type Summary = { title: string; rows: KeyValue[] };

export type Workbook = { summary: Summary; tables: Table[] };
