/**
 * Límites LOCALES de exportación de la demo. Los valores replican los del producto real (src/modules/exports/limits.ts), que no se
 * puede importar porque depende de `AppError` y de `process.env`. Coherencia verificada por revisión de código y por test
 * (tests/demo/exports.test.ts compara estas constantes con el texto del archivo real). Nunca se trunca en silencio: si se superan,
 * se informa y se pide reducir el período.
 */
export const EXPORT_MAX_ROWS = 20_000;
export const EXPORT_MAX_BYTES = 4_400_000;
export const FINANCE_MAX_RANGE_DAYS = 366;
export const STATS_MAX_RANGE_DAYS = 92;
export const GENERIC_MAX_RANGE_DAYS = 366 * 10;

export type LimitReason = "rows" | "size";
export const LIMIT_MESSAGE: Record<LimitReason, string> = {
  rows: "La selección tiene demasiadas filas para un solo archivo. Elegí un período más corto o filtrá por cancha y descargá en partes.",
  size: "El archivo generado sería demasiado grande para descargarlo de una vez. Elegí un período más corto (por ejemplo, un mes por vez) o usá CSV.",
};

export class ExportError extends Error {
  constructor(readonly code: "VALIDATION_ERROR" | "EXPORT_TOO_LARGE", message: string, readonly reason?: string) { super(message); this.name = "ExportError"; }
}
