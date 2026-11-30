/**
 * Función programada de Netlify (ÚNICO scheduler de TURNUP en este hosting): llama a
 * POST /api/internal/jobs/tick con CRON_SECRET. El tick es idempotente y seguro ante
 * ejecuciones simultáneas o repetidas; si una ejecución falla, la siguiente retoma lo pendiente.
 *
 * Frecuencia (V2-J, plan gratuito): cada hora, sin ejecuciones de 02:00 a 06:59 de Argentina.
 * Cada llamada "despierta" la base de Neon (~5 min activa). Antes cada 30 min las 24 h ≈ 30 CU-h/mes
 * de los 100 del plan Free; ahora ≈ 12 CU-h en el peor caso. Ver src/modules/jobs/schedule.ts
 * (TICK_CRON debe ser igual a este literal). No afecta la disponibilidad: las solicitudes vencidas
 * dejan de ocupar el turno en el momento.
 */
import type { Config } from "@netlify/functions";

const handler = async () => {
  const secret = process.env.CRON_SECRET;
  const base = process.env.URL;
  if (!secret || !base) {
    console.error("tick: falta CRON_SECRET o URL");
    return new Response("misconfigured", { status: 500 });
  }
  const res = await fetch(`${base}/api/internal/jobs/tick`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
  });
  const body = await res.text();
  // Solo contadores (sin datos personales). Un status ≠ 200 queda visible en los logs de Netlify.
  if (res.ok) console.log(`tick: ${res.status} ${body.slice(0, 500)}`);
  else console.error(`tick: FALLÓ ${res.status} ${body.slice(0, 500)}`);
  return new Response(body, { status: res.status });
};

export default handler;
export const config: Config = { schedule: "5 0-4,10-23 * * *" };
