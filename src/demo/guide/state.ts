import { z } from "zod";
import { DEMO_STORAGE_PREFIX } from "../constants";
import { safeLocalStorage, type StorageLike } from "../store/store";
import type { GuideMode, GuideRefs, GuideState, TourId } from "./types";

/** Clave propia de la guía. Cuelga del prefijo de la demo: el reinicio completo de la demo la borra junto con el resto. */
export const GUIDE_STORAGE_KEY = `${DEMO_STORAGE_PREFIX}guide:v1`;

const refsSchema = z.object({
  adminCode: z.string().max(40).optional(),
  playerCode: z.string().max(40).optional(),
  playerId: z.string().max(60).optional(),
  baseIds: z.array(z.string().max(60)).max(5000).optional(),
  slot: z.object({ courtId: z.string(), courtName: z.string(), date: z.string(), time: z.string() }).optional(),
});

const stateSchema = z.object({
  v: z.literal(1),
  mode: z.enum(["idle", "running", "paused"]),
  tour: z.union([z.null(), z.literal("main"), z.string().regex(/^module:[a-z-]+$/)]),
  step: z.number().int().min(0).max(200),
  completed: z.array(z.string().max(40)).max(40),
  modulesDone: z.array(z.string().max(40)).max(40),
  free: z.boolean(),
  finished: z.boolean(),
  refs: refsSchema,
});

export function initialGuideState(): GuideState {
  return { v: 1, mode: "idle", tour: null, step: 0, completed: [], modulesDone: [], free: false, finished: false, refs: {} };
}

/** Lee el estado guardado. Si no existe o está dañado, vuelve al estado inicial (nunca lanza). */
export function parseGuideState(raw: string | null): GuideState {
  if (!raw || raw.length > 200_000) return initialGuideState();
  try {
    const r = stateSchema.safeParse(JSON.parse(raw));
    return r.success ? (r.data as GuideState) : initialGuideState();
  } catch { return initialGuideState(); }
}

export function loadGuideState(storage: StorageLike | null = safeLocalStorage()): GuideState {
  if (!storage) return initialGuideState();
  try { return parseGuideState(storage.getItem(GUIDE_STORAGE_KEY)); } catch { return initialGuideState(); }
}

export function saveGuideState(s: GuideState, storage: StorageLike | null = safeLocalStorage()): void {
  if (!storage) return;
  try { storage.setItem(GUIDE_STORAGE_KEY, JSON.stringify(s)); } catch { /* sin espacio o sin acceso: la guía sigue en memoria */ }
}

export function clearGuideState(storage: StorageLike | null = safeLocalStorage()): void {
  if (!storage) return;
  try { storage.removeItem(GUIDE_STORAGE_KEY); } catch { /* nada que hacer */ }
}

// ── Transiciones puras ─────────────────────────────────────────────────────────────────────────────────────────────

const uniq = (a: string[], x: string | undefined) => (x && !a.includes(x) ? [...a, x] : a);

export function startTour(s: GuideState, tour: TourId, step = 0): GuideState {
  return { ...s, mode: "running", tour, step, free: false, refs: tour === "main" ? s.refs : { ...s.refs, baseIds: undefined } };
}
export function goToStep(s: GuideState, step: number): GuideState { return { ...s, step: Math.max(0, step), refs: { ...s.refs, baseIds: undefined } }; }
export function setMode(s: GuideState, mode: GuideMode): GuideState { return { ...s, mode }; }
export function exitTour(s: GuideState, free = false): GuideState { return { ...s, mode: "idle", tour: s.tour === "main" ? "main" : null, free: free || s.free }; }
export function markStage(s: GuideState, stage: string | undefined): GuideState { return stage ? { ...s, completed: uniq(s.completed, stage) } : s; }
export function markModule(s: GuideState, id: string): GuideState { return { ...s, modulesDone: uniq(s.modulesDone, id) }; }
export function mergeRefs(s: GuideState, patch: Partial<GuideRefs> | null | undefined): GuideState {
  if (!patch) return s;
  const refs = { ...s.refs, ...patch };
  for (const k of Object.keys(refs) as (keyof GuideRefs)[]) if (refs[k] === undefined) delete refs[k];
  return { ...s, refs };
}
/** Reiniciar solo la guía: borra progreso y referencias, y NO toca reservas ni cambios del visitante. */
export function resetGuideOnly(s: GuideState): GuideState { return { ...initialGuideState(), free: s.free }; }
/** `true` si hay un recorrido principal empezado que se puede continuar. */
export function canResume(s: GuideState): boolean { return s.tour === "main" && s.mode !== "running" && (s.step > 0 || s.completed.length > 0) && !s.finished; }
