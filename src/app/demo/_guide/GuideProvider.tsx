"use client";

/* eslint-disable react-hooks/set-state-in-effect -- la guía sincroniza con sistemas externos (localStorage, estado de la demo, barra de direcciones) */

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { clearGuideState, exitTour, goToStep, initialGuideState, loadGuideState, markModule, markStage, mergeRefs, resetGuideOnly, saveGuideState, setMode, startTour, canResume } from "@/demo/guide/state";
import { getTour, MAIN_STAGES } from "@/demo/guide/tours";
import type { GuideCtx, GuideState, GuideStep, GuideTour, TourId } from "@/demo/guide/types";
import { useDemo } from "../_state/DemoProvider";

export const GUIDE_EXPORT_EVENT = "turnup-demo:export-done";
export const GUIDE_RESET_REQUEST_EVENT = "turnup-demo:request-reset";

export type GuideApi = {
  state: GuideState;
  tour: GuideTour | null;
  step: GuideStep | null;
  ctx: GuideCtx;
  /** Texto de bloqueo del paso actual (null si se puede completar). */
  blocked: string | null;
  running: boolean;
  resumable: boolean;
  stageLabel: string | null;
  startMain: (opts?: { fresh?: boolean }) => void;
  startModule: (id: string) => void;
  resume: () => void;
  pause: () => void;
  exit: () => void;
  next: () => void;
  prev: () => void;
  skip: () => void;
  useAlternative: () => void;
  goToStepRoute: () => void;
  resetGuide: () => void;
  setFree: () => void;
  requestFullReset: () => void;
  afterFullReset: () => void;
  /** Cierra la pantalla final sin terminar la guía y vuelve a explorar. */
  keepExploring: () => void;
  /** Cuenta que cambia cada vez que se pide volver a la pantalla del paso. */
  focusToken: number;
  consumeFocus: () => boolean;
};

const Ctx = createContext<GuideApi | null>(null);
export function useGuide(): GuideApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useGuide fuera de GuideProvider");
  return v;
}

/** Lee la query (con Suspense propio) sin forzar a toda la demo a renderizarse en el cliente. */
function SearchWatcher({ onChange }: { onChange: (s: string) => void }) {
  const sp = useSearchParams();
  const str = sp.toString();
  // Sincroniza con la barra de direcciones (sistema externo).
  useEffect(() => { onChange(str); }, [str, onChange]);
  return null;
}

/**
 * Motor de la guía: estado persistente (`turnup-demo:guide:v1`), navegación entre pantallas y avance por resultados reales.
 * Un paso con `done` solo avanza cuando el estado de la demo muestra el resultado (reserva creada, pago verificado, saldo cobrado…).
 */
export function GuideProvider({ children }: { children: React.ReactNode }) {
  const { view, now } = useDemo();
  const router = useRouter();
  const path = usePathname();
  const [searchStr, setSearchStr] = useState("");
  const [state, setState] = useState<GuideState>(initialGuideState);
  const [hydrated, setHydrated] = useState(false);
  const [exported, setExported] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const focusRef = useRef(false);

  // Carga el estado guardado una sola vez (solo existe en el cliente).
  useEffect(() => {
    setState(loadGuideState());
    setHydrated(true);
  }, []);

  // Guarda cada cambio; si el estado es el inicial, no deja la clave escrita.
  useEffect(() => {
    if (!hydrated) return;
    if (JSON.stringify(state) === JSON.stringify(initialGuideState())) clearGuideState(); else saveGuideState(state);
  }, [state, hydrated]);

  const tour = useMemo(() => (state.tour ? getTour(state.tour) : null), [state.tour]);
  const step = tour?.steps[Math.min(state.step, (tour?.steps.length ?? 1) - 1)] ?? null;
  const running = state.mode === "running" && !!tour && !!step;
  const search = useMemo(() => new URLSearchParams(searchStr), [searchStr]);
  const ctx = useMemo<GuideCtx>(() => ({ view, now, refs: state.refs, path, search, exported }), [view, now, state.refs, path, search, exported]);
  const blocked = running && step?.blocked ? step.blocked(ctx) : null;

  const stepKey = `${state.tour}#${state.step}`;
  const enteredKey = useRef<string | null>(null);
  const navKey = useRef<string | null>(null);

  // Al entrar en un paso: reinicia la señal de descarga y guarda las referencias de entrada.
  useEffect(() => {
    if (!running || !step) { enteredKey.current = null; return; }
    if (enteredKey.current === stepKey) return;
    enteredKey.current = stepKey;
    // La señal de descarga se reinicia al cambiar de paso (la guía sincroniza con el estado externo de la demo).
    setExported(false);
    const patch = step.onEnter?.(ctx);
    if (patch) setState((s) => mergeRefs(s, patch));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al entrar en un paso
  }, [running, stepKey]);

  const navigateToStep = useCallback(() => {
    if (!step) return;
    const target = step.route?.(ctx);
    if (!target) return;
    const want = new URL(target, "https://example.com");
    const sameBase = want.pathname === path;
    const cur = new URLSearchParams(searchStr);
    let sameQuery = true;
    want.searchParams.forEach((v, k) => { if (cur.get(k) !== v) sameQuery = false; });
    if (!sameBase || !sameQuery) router.push(target);
  }, [step, ctx, path, searchStr, router]);

  // Navega a la pantalla del paso una sola vez por paso (después el visitante es libre de moverse).
  useEffect(() => {
    if (!running || !step || blocked) return;
    if (navKey.current === stepKey) return;
    navKey.current = stepKey;
    navigateToStep();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una sola navegación por paso
  }, [running, stepKey, blocked]);

  const advance = useCallback((kind: "next" | "skip", patch?: Partial<import("@/demo/guide/types").GuideRefs> | null) => {
    setState((s) => {
      const t = s.tour ? getTour(s.tour) : null;
      if (!t) return s;
      const cur = t.steps[s.step];
      let n = mergeRefs(s, patch ?? null);
      const nextStep = t.steps[s.step + 1];
      if (kind === "next" && t.id === "main" && cur?.stage && (!nextStep || nextStep.stage !== cur.stage)) n = markStage(n, cur.stage);
      if (!nextStep) {
        n = t.id === "main" ? { ...n, mode: "idle", finished: true } : { ...markModule(n, t.id.slice(7)), mode: "idle", tour: null };
        return n;
      }
      return goToStep(n, s.step + 1);
    });
  }, []);

  // Avance automático cuando se detecta el resultado real del paso.
  useEffect(() => {
    if (!running || !step || blocked || !step.done) return;
    if (!step.done(ctx)) return;
    const patch = step.onDone?.(ctx) ?? null;
    advance("next", patch);
  }, [running, step, blocked, ctx, advance]);

  // Llegar a la pantalla final del recorrido principal cuenta como terminado.
  useEffect(() => {
    if (running && step?.id === "fin-end") setState((s) => (s.finished && s.completed.includes("final") ? s : markStage({ ...s, finished: true }, "final")));
  }, [running, step?.id]);

  useEffect(() => {
    const onExport = () => setExported(true);
    window.addEventListener(GUIDE_EXPORT_EVENT, onExport);
    return () => window.removeEventListener(GUIDE_EXPORT_EVENT, onExport);
  }, []);

  const withFocus = (fn: () => void) => () => { focusRef.current = true; setFocusToken((n) => n + 1); fn(); };

  const api = useMemo<GuideApi>(() => ({
    state, tour, step, ctx, blocked, running, resumable: canResume(state) || (state.tour !== null && state.mode === "paused"),
    stageLabel: tour?.id === "main" && step?.stage ? MAIN_STAGES.find((x) => x.id === step.stage)?.label ?? null : null,
    startMain: (opts) => { focusRef.current = true; navKey.current = null; setState((s) => startTour(opts?.fresh ? { ...resetGuideOnly(s), free: false } : s, "main", 0)); },
    startModule: (id) => { focusRef.current = true; navKey.current = null; setState((s) => startTour(s, `module:${id}` as TourId, 0)); },
    resume: () => { focusRef.current = true; navKey.current = null; setState((s) => (s.tour ? setMode(s, "running") : s)); },
    pause: () => setState((s) => setMode(s, "paused")),
    exit: () => setState((s) => exitTour(s)),
    next: withFocus(() => advance("next")),
    prev: withFocus(() => setState((s) => (s.step > 0 ? goToStep(s, s.step - 1) : s))),
    skip: withFocus(() => advance("skip")),
    useAlternative: () => {
      const alt = step?.alternative;
      if (!alt) return;
      if (alt.refs) { const p = alt.refs(ctx); if (p) { setState((s) => mergeRefs(s, p)); navKey.current = null; return; } }
      if (alt.go) { router.push(alt.go); setState((s) => setMode(s, "paused")); }
    },
    goToStepRoute: () => navigateToStep(),
    resetGuide: () => { navKey.current = null; setState((s) => resetGuideOnly(s)); },
    setFree: () => setState((s) => ({ ...s, free: true })),
    requestFullReset: () => window.dispatchEvent(new Event(GUIDE_RESET_REQUEST_EVENT)),
    afterFullReset: () => { navKey.current = null; setState(initialGuideState()); },
    keepExploring: () => setState((s) => ({ ...s, mode: "idle", tour: null, free: true })),
    focusToken,
    consumeFocus: () => { const v = focusRef.current; focusRef.current = false; return v; },
  }), [state, tour, step, ctx, blocked, running, focusToken, advance, navigateToStep, router]);

  return (
    <Ctx.Provider value={api}>
      <Suspense fallback={null}><SearchWatcher onChange={setSearchStr} /></Suspense>
      {children}
    </Ctx.Provider>
  );
}
