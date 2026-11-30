import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db/prisma";
import { withSystem } from "@/lib/db/tenant-context";
import { getEnv } from "@/lib/env";
import { logger, redact } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { processNotifications, scheduleTimedNotifications } from "@/modules/notifications/processor";
import { expirePendingBookings } from "./expire-pending";

/**
 * Política de retención (lo único que se borra automáticamente). Reservas y
 * auditoría NUNCA se borran: requieren una política de retención definida.
 */
export const RETENTION = {
  rateLimitsHours: 24,
  expiredSessionsHours: 24,
  expiredVerificationsHours: 1,
  closedInvitationsDays: 30,
  sentNotificationsDays: 90,
  failedNotificationsDays: 180,
} as const;

/** Alerta crítica: log estructurado + webhook opcional, como máximo 1 cada 30 min por clave. */
export async function sendAlert(key: string, message: string, details: Record<string, unknown> = {}) {
  logger.error("alert", undefined, { alertKey: key, message, ...details });
  const url = getEnv().ALERT_WEBHOOK_URL;
  if (!url) return;
  const gate = await consumeRateLimit(`alert:${key}`, { window: 1800, max: 1 }).catch(() => ({ allowed: false }));
  if (!gate.allowed) return;
  const text = `⚠️ TURNUP: ${message}`;
  await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // "text" (Slack) y "content" (Discord). Sin datos personales.
    body: JSON.stringify({ text, content: text }),
    signal: AbortSignal.timeout(5_000),
  }).catch((e) => logger.warn("alert.webhook_failed", { error: e instanceof Error ? e.message : String(e) }));
}

/** Ejecuta un paso registrando inicio, fin, resultado y fallas consecutivas en job_runs. */
export async function runJob<T>(name: string, fn: () => Promise<T>): Promise<{ ok: true; result: T } | { ok: false; error: string }> {
  await withSystem((tx) =>
    tx.jobRun.upsert({ where: { name }, create: { name, lastStartedAt: new Date() }, update: { lastStartedAt: new Date() } }),
  );
  try {
    const result = await fn();
    await withSystem((tx) =>
      tx.jobRun.update({
        where: { name },
        data: {
          lastFinishedAt: new Date(),
          lastSuccessAt: new Date(),
          lastStatus: "ok",
          lastError: null,
          consecutiveFailures: 0,
          lastResult: (result ?? null) as Prisma.InputJsonValue,
        },
      }),
    );
    return { ok: true, result };
  } catch (e) {
    const error = redact(e instanceof Error ? e.message : String(e)).slice(0, 300);
    const run = await withSystem((tx) =>
      tx.jobRun.update({
        where: { name },
        data: { lastFinishedAt: new Date(), lastStatus: "error", lastError: error, consecutiveFailures: { increment: 1 } },
        select: { consecutiveFailures: true },
      }),
    ).catch(() => ({ consecutiveFailures: 0 }));
    logger.error("job.failed", e, { job: name, consecutiveFailures: run.consecutiveFailures });
    if (run.consecutiveFailures >= 3) await sendAlert(`job:${name}`, `El job "${name}" falló ${run.consecutiveFailures} veces seguidas.`);
    return { ok: false, error };
  }
}

/** Limpieza de registros temporales (con lock: una sola ejecución a la vez). */
export async function cleanup(now: Date = new Date()) {
  return withSystem(async (tx) => {
    const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('turnup:cleanup')) AS ok`;
    if (!lock[0]?.ok) return { skipped: true };
    const h = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
    const rateLimits = await tx.rateLimit.deleteMany({ where: { windowStart: { lt: h(RETENTION.rateLimitsHours) } } });
    const sessions = await tx.session.deleteMany({ where: { expiresAt: { lt: h(RETENTION.expiredSessionsHours) } } });
    const verifications = await tx.verification.deleteMany({ where: { expiresAt: { lt: h(RETENTION.expiredVerificationsHours) } } });
    const invitations = await tx.invitation.deleteMany({
      where: {
        acceptedAt: null,
        OR: [{ revokedAt: { lt: h(RETENTION.closedInvitationsDays * 24) } }, { expiresAt: { lt: h(RETENTION.closedInvitationsDays * 24) } }],
      },
    });
    const sent = await tx.notification.deleteMany({ where: { status: { in: ["SENT", "SKIPPED"] }, createdAt: { lt: h(RETENTION.sentNotificationsDays * 24) } } });
    const failed = await tx.notification.deleteMany({ where: { status: "FAILED", createdAt: { lt: h(RETENTION.failedNotificationsDays * 24) } } });
    return { rateLimits: rateLimits.count, sessions: sessions.count, verifications: verifications.count, invitations: invitations.count, notifications: sent.count + failed.count };
  });
}

/**
 * Tarea programada ÚNICA (cada hora; ver src/modules/jobs/schedule.ts). Cada paso es idempotente y seguro ante
 * ejecuciones simultáneas; un paso que falla no impide los siguientes.
 */
export async function tick(now: Date = new Date()) {
  const expire = await runJob("expire_pending", () => expirePendingBookings());
  // Aviso al complejo cuando a una transferencia informada le quedan ≤ 75 min de revisión
  // (la tarea corre cada hora: con 75 el aviso siempre llega antes del vencimiento).
  const reviewAlerts = await runJob("transfer_review_alerts", () => withSystem((tx) => tx.$queryRaw<{ n: number }[]>`SELECT app_transfer_review_alerts(75) AS n`));
  const schedule = await runJob("schedule_notifications", () => scheduleTimedNotifications(now));
  const send = await runJob("send_notifications", () => processNotifications({ batchSize: 50 }));
  let clean: Awaited<ReturnType<typeof runJob>> | { ok: true; result: "not_due" } = { ok: true, result: "not_due" };
  let due = false; // limpieza y alertas de consumo: como mucho una vez por hora
  const last = await withSystem((tx) => tx.jobRun.findUnique({ where: { name: "cleanup" }, select: { lastSuccessAt: true } }));
  if (!last?.lastSuccessAt || now.getTime() - last.lastSuccessAt.getTime() > 50 * 60_000) {
    clean = await runJob("cleanup", () => cleanup(now));
    due = true;
  }
  const usage = due ? await runJob("usage_alerts", () => checkUsageAlerts(now)) : { ok: true as const, result: "not_due" };
  await runJob("tick", async () => ({ at: now.toISOString() }));
  return { expire, reviewAlerts, schedule, send, cleanup: clean, usage };
}

/** Nivel de alerta de consumo: 70, 85 o 95 % del límite del plan gratuito (0 = sin alerta). */
export function usageLevel(used: number, limit: number): 0 | 70 | 85 | 95 {
  const pct = limit > 0 ? used / limit : 0;
  return pct >= 0.95 ? 95 : pct >= 0.85 ? 85 : pct >= 0.7 ? 70 : 0;
}

/**
 * Alertas de consumo de los planes gratuitos que TURNUP puede medir solo (V2-J): tamaño de la base
 * (Neon) e imágenes guardadas (Supabase). Una alerta por recurso, nivel y mes (email al superadmin,
 * aviso en el panel y webhook si está configurado). Los emails diarios se avisan al enviar.
 * Las CU-horas de Neon y los créditos de Netlify no se pueden leer sin claves de sus APIs:
 * se revisan en sus paneles (docs/V2_ETAPA_J.md).
 */
export async function checkUsageAlerts(now: Date = new Date()) {
  const { imageStorageUsage } = await import("@/lib/storage/usage");
  const { dbLimitBytes } = await import("@/modules/platform/billing");
  const { enqueueForSuperadmins } = await import("@/modules/notifications/processor");
  const month = now.toISOString().slice(0, 7);
  const [db, images] = await withSystem(async (tx) => {
    const [size] = await tx.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database())::bigint AS bytes`;
    return [Number(size?.bytes ?? 0), await imageStorageUsage(tx)] as const;
  });
  const checks = [
    { resource: "db", label: "Base de datos (Neon)", used: db, limit: dbLimitBytes() },
    { resource: "images", label: "Imágenes (Supabase)", used: images.bytes, limit: images.quotaBytes },
  ];
  const alerts: string[] = [];
  for (const c of checks) {
    const level = usageLevel(c.used, c.limit);
    if (!level) continue;
    const payload = { resource: c.resource, label: c.label, level, usedMb: Math.round(c.used / 1048576), limitMb: Math.round(c.limit / 1048576) };
    const created = await withSystem((tx) => enqueueForSuperadmins(tx, "admin_quota_warning", `admin:usage:${c.resource}:${month}:${level}`, payload));
    if (created) {
      alerts.push(`${c.resource}:${level}`);
      await sendAlert(`usage-${c.resource}-${level}`, `${c.label}: ${level}% del plan gratuito (${payload.usedMb} de ${payload.limitMb} MB).`);
    }
  }
  return { dbMb: Math.round(db / 1048576), imagesMb: Math.round(images.bytes / 1048576), alerts };
}

/** Datos para /api/health (sin datos personales). */
export async function healthSnapshot() {
  const t0 = Date.now();
  await prisma.$queryRaw`SELECT 1`;
  const dbMs = Date.now() - t0;
  const { jobs, backlog, failed24h } = await withSystem(async (tx) => ({
    jobs: await tx.jobRun.findMany({ select: { name: true, lastSuccessAt: true, lastStatus: true, consecutiveFailures: true } }),
    backlog: await tx.notification.count({ where: { status: { in: ["PENDING", "SENDING"] }, createdAt: { lt: new Date(Date.now() - 15 * 60_000) } } }),
    failed24h: await tx.notification.count({ where: { status: "FAILED", updatedAt: { gt: new Date(Date.now() - 86_400_000) } } }),
  }));
  const { inspectDbSafety } = await import("@/lib/db/safety");
  const safety = await inspectDbSafety();
  return { dbMs, jobs, backlog, failed24h, safety };
}
