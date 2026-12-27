/**
 * Modo demostración LOCAL de TURNUP. Todo lo que hay bajo `src/demo/**` corre en el navegador,
 * con datos ficticios, sin base de datos, sin sesiones y sin llamadas de red.
 * Reglas de aislamiento: ver eslint.config.mjs y tests/demo/isolation.test.ts.
 */

/** Única clave (y prefijo) que la demo puede leer/escribir en localStorage. */
export const DEMO_STORAGE_PREFIX = "turnup-demo:";
export const DEMO_STORAGE_KEY = `${DEMO_STORAGE_PREFIX}v1`;
/** Copia (acotada) de un estado ilegible, por si hace falta diagnosticarlo. */
export const DEMO_CORRUPT_BACKUP_KEY = `${DEMO_STORAGE_PREFIX}v1:corrupt-backup`;
export const DEMO_LOCK_NAME = `${DEMO_STORAGE_PREFIX}v1:lock`;

/** Versión del formato del estado persistido Y del generador: si cambia alguno, sube. */
export const DEMO_SCHEMA_VERSION = 3; // v2: feriados y bloqueos en el dataset base · v3: incidencias de pago
export const DEMO_DEFAULT_SEED = 20_260_101;

export const DEMO_TIMEZONE = "America/Argentina/Buenos_Aires";
export const DEMO_CURRENCY = "ARS";

/** Ventana del dataset base respecto de la fecha base de generación. */
export const DEMO_HISTORY_DAYS = 182; // ~6 meses
export const DEMO_FUTURE_DAYS = 45;
/** Pasados estos días desde la fecha base se sugiere reiniciar (no se regenera solo). */
export const DEMO_STALE_AFTER_DAYS = 30;

/** Tope de bytes aceptado para el estado persistido (localStorage ronda 5 MB por origen). */
export const DEMO_MAX_PERSISTED_BYTES = 3_500_000;
export const DEMO_WARN_PERSISTED_BYTES = 2_500_000;

export const DEMO_BANNER_TEXT = "MODO DEMO — Datos ficticios";
export const DEMO_TRANSFER_NOTICE = "Pago simulado. No realices ninguna transferencia bancaria.";
