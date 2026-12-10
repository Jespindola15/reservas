import type { DemoCourt } from "../types";

export type CourtEvent = { action: "court.activated" | "court.deactivated"; at: string };

/** Altas/bajas de actividad de una cancha. Si no hay registro, se deriva de `archivedAt` (cancha archivada = una baja). */
export function courtEvents(c: Pick<DemoCourt, "activityLog" | "archivedAt" | "isActive">): CourtEvent[] {
  if (c.activityLog) return [...c.activityLog].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return !c.isActive && c.archivedAt ? [{ action: "court.deactivated", at: c.archivedAt }] : [];
}

export type Interval = { from: number; to: number };

/**
 * Intervalos [from, to) en los que la cancha estuvo ACTIVA (misma lógica que `buildActivityIntervals` de producción).
 * `reliable=false` cuando el historial no alcanza (cancha inactiva sin ninguna baja registrada): se aplica el comportamiento
 * real (toda la ventana consultada) y la pantalla lo informa.
 */
export function buildActivityIntervals(c: Pick<DemoCourt, "activityLog" | "archivedAt" | "isActive" | "createdAt">, nowMs: number, historyStartMs: number): { intervals: Interval[]; reliable: boolean } {
  const ev = courtEvents(c);
  const created = c.createdAt ? Date.parse(c.createdAt) : historyStartMs;
  const reliable = c.isActive || ev.some((e) => e.action === "court.deactivated");
  const intervals: Interval[] = [];
  // Estado inicial: si el primer evento es una baja, estuvo activa antes; si es un alta, estaba inactiva.
  let active = ev.length === 0 ? c.isActive || !reliable : ev[0]!.action === "court.deactivated";
  let since = created;
  for (const e of ev) {
    const t = Date.parse(e.at);
    if (e.action === "court.deactivated" && active) { if (t > since) intervals.push({ from: since, to: t }); active = false; }
    else if (e.action === "court.activated" && !active) { since = Math.max(t, created); active = true; }
  }
  if (active && nowMs > since) intervals.push({ from: since, to: Number.MAX_SAFE_INTEGER });
  return { intervals, reliable };
}

/** Solapamiento en ms entre [a0,a1) y [b0,b1). */
export function overlapMs(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}
