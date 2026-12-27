import type { DemoCourt } from "../types";

export type CourtEvent = { action: "court.activated" | "court.deactivated"; at: string };

/** Altas/bajas de actividad de una cancha. Si no hay registro, se deriva de `archivedAt` (cancha archivada = una baja). */
export function courtEvents(c: Pick<DemoCourt, "activityLog" | "archivedAt" | "isActive">): CourtEvent[] {
  if (c.activityLog) return [...c.activityLog].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return !c.isActive && c.archivedAt ? [{ action: "court.deactivated", at: c.archivedAt }] : [];
}

export type Interval = { from: number; to: number };

/**
 * Intervalos [from, to) en los que la cancha estuvo ACTIVA. PORT EXACTO de `buildActivityIntervals` de producción
 * (src/modules/dashboard/stats.ts): una cancha nace activa en su alta; cada baja/alta abre o cierra un intervalo; los eventos
 * redundantes no cambian el estado. `reliable` es verdadero cuando el estado reconstruido coincide con `isActive`; si no
 * coincide (auditoría incompleta) NO se inventan fechas: la activa cuenta desde su alta y la inactiva queda sin intervalos
 * (quien llama decide el respaldo y lo marca como no confiable). `nowMs` se conserva por compatibilidad y no se usa (igual que producción).
 */
export function buildActivityIntervals(c: Pick<DemoCourt, "activityLog" | "archivedAt" | "isActive" | "createdAt">, _nowMs: number, historyStartMs: number): { intervals: Interval[]; reliable: boolean } {
  const ev = courtEvents(c);
  const created = c.createdAt ? Date.parse(c.createdAt) : historyStartMs;
  const intervals: Interval[] = [];
  let active = true;
  let since = created;
  for (const e of ev) {
    const t = Math.max(Date.parse(e.at), created);
    if (e.action === "court.deactivated" && active) {
      if (t > since) intervals.push({ from: since, to: t });
      active = false;
    } else if (e.action === "court.activated" && !active) {
      active = true;
      since = t;
    }
  }
  if (active) intervals.push({ from: since, to: Number.POSITIVE_INFINITY });
  if (active === c.isActive) return { intervals, reliable: true };
  return { intervals: c.isActive ? [{ from: created, to: Number.POSITIVE_INFINITY }] : [], reliable: false };
}

/** Solapamiento en ms entre [a0,a1) y [b0,b1). */
export function overlapMs(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}
