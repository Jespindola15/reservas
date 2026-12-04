import { AppError } from "@/lib/errors";

/**
 * Presupuesto de una exportación (Netlify: funciones con tiempo y memoria acotados y respuesta en memoria de ~6 MB).
 * Se controla durante la generación (tiempo, memoria, filas) y sobre el archivo ya generado (tamaño real).
 * Al superarlo se corta con un error claro que pide un período más corto: NUNCA se entrega un archivo truncado.
 */
export const EXPORT_MAX_ROWS = 20_000;
// Netlify (docs.netlify.com/build/functions/configuration): 1024 MB de memoria, 60 s síncronos y 6 MB de respuesta en búfer.
// Plan gratuito legacy de Netlify: las funciones síncronas se cortan a los 10 s (26 s solo con Pro) → tope propio de 8 s.
// Una respuesta binaria en búfer viaja en base64 (+33 %): 4,4 MB de archivo ≈ 5,9 MB codificados, por debajo de los 6 MB.
export const EXPORT_MAX_BYTES = 4_400_000;
export const EXPORT_MAX_MS = Number(process.env.EXPORT_MAX_MS) > 0 ? Number(process.env.EXPORT_MAX_MS) : 8_000;
export const EXPORT_MAX_RSS_MB = Number(process.env.EXPORT_MAX_RSS_MB) > 0 ? Number(process.env.EXPORT_MAX_RSS_MB) : 850;

export type LimitReason = "rows" | "size" | "time" | "memory";

export function tooLarge(reason: LimitReason, details: Record<string, unknown> = {}): never {
  throw new AppError("LIMIT_REACHED", { resource: "export", reason, ...details });
}

export class ExportBudget {
  readonly startedAt: number;
  constructor(
    readonly opts: { maxRows?: number; maxMs?: number; maxRssMb?: number } = {},
    private readonly clock: () => number = () => performance.now(),
    private readonly rss: () => number = () => process.memoryUsage().rss,
  ) { this.startedAt = clock(); }

  get maxRows() { return this.opts.maxRows ?? EXPORT_MAX_ROWS; }

  /** Llamar entre lotes: corta si se pasó de filas, de tiempo o de memoria. */
  check(rows: number) {
    if (rows > this.maxRows) tooLarge("rows", { max: this.maxRows, count: rows });
    const ms = this.clock() - this.startedAt;
    if (ms > (this.opts.maxMs ?? EXPORT_MAX_MS)) tooLarge("time", { ms: Math.round(ms) });
    const mb = this.rss() / 1e6;
    if (mb > (this.opts.maxRssMb ?? EXPORT_MAX_RSS_MB)) tooLarge("memory", { mb: Math.round(mb) });
  }

  /** Tamaño real del archivo terminado. */
  checkBytes(bytes: number) {
    if (bytes > EXPORT_MAX_BYTES) tooLarge("size", { bytes, max: EXPORT_MAX_BYTES });
  }
}

/** Mensaje para la persona, según el motivo. */
export const LIMIT_MESSAGE: Record<LimitReason, string> = {
  rows: "La selección tiene demasiadas filas para un solo archivo. Elegí un período más corto o filtrá por cancha y descargá en partes.",
  size: "El archivo generado sería demasiado grande para descargarlo de una vez. Elegí un período más corto (por ejemplo, un mes por vez) o usá CSV.",
  time: "La exportación tardó demasiado y se canceló para no dejarla incompleta. Elegí un período más corto y probá de nuevo.",
  memory: "La exportación necesita más memoria de la disponible y se canceló. Elegí un período más corto y probá de nuevo.",
};
