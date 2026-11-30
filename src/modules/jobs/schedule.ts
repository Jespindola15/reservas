/**
 * Calendario de la tarea programada en Netlify (V2-J, plan gratuito).
 *
 * Cada ejecución despierta la base de Neon, que queda activa ~5 minutos. En el plan Free hay
 * 100 CU-horas al mes (a 0,25 CU: 400 horas despierta). Cada 30 minutos las 24 h costaba
 * ≈ 30 CU-h/mes aun sin ningún uso; cada hora y sin ejecuciones de 02:00 a 06:59 (Argentina)
 * baja a ≈ 12 CU-h en el peor caso (19 ejecuciones por día), y de día casi siempre coincide
 * con uso real (la base ya está despierta).
 *
 * Debe coincidir con `schedule` en netlify/functions/expire-pending.mts (Netlify exige un literal):
 *   "5 0-4,10-23 * * *"  → minuto 5 de las horas UTC 0–4 y 10–23 = 21:05 a 01:05 y 07:05 a 20:05 (UTC−3).
 *
 * Nada de esto afecta la disponibilidad: una solicitud vencida deja de ocupar el turno en el momento
 * (lo resuelven la consulta de disponibilidad y la creación de reservas, no la tarea).
 */
export const TICK_CRON = "5 0-4,10-23 * * *";
export const QUIET_UTC_HOURS = [5, 6, 7, 8, 9] as const;

/** Tiempo sin tarea a partir del cual /api/health avisa (contempla el hueco nocturno). */
export function tickStaleMs(now: Date = new Date()): number {
  const h = now.getUTCHours();
  // Durante el hueco y hasta la primera ejecución de la mañana (10:05 UTC) + margen.
  if ((QUIET_UTC_HOURS as readonly number[]).includes(h) || (h === 10 && now.getUTCMinutes() < 45)) return 7 * 3_600_000;
  return 80 * 60_000;
}
