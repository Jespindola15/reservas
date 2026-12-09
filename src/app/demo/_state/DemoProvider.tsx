"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { flash } from "@/components/shell/FlashHost";
import { demoErrorMessage } from "@/demo/domain/errors";
import { DemoStore, type DemoSnapshot } from "@/demo/store/store";
import type { DemoDataset, DemoOverlay } from "@/demo/types";

export type RunResult<R> = { ok: true; result: R } | { ok: false; error: string };
type Mutator<R> = (overlay: DemoOverlay, view: DemoDataset, ctx: { now: Date }) => R;

export type DemoApi = {
  snap: DemoSnapshot;
  view: DemoDataset;
  /** "Ahora" de la demo (se actualiza cada 30 s). */
  now: Date;
  /** Aplica un cambio local. Los errores de negocio vuelven como `{ ok: false, error }` (nunca lanzan). */
  run: <R>(fn: Mutator<R>, okMessage?: string | ((r: R) => string)) => Promise<RunResult<R>>;
  reset: () => Promise<void>;
};

const Ctx = createContext<DemoApi | null>(null);

export function useDemo(): DemoApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDemo fuera de DemoProvider");
  return v;
}

/**
 * Único dueño del estado de la demo en el navegador. Todo ocurre en memoria + localStorage (`turnup-demo:v1`):
 * no hay peticiones, sesión ni cookies. Hasta que el estado se carga (solo en el cliente) se muestra un esqueleto.
 */
export function DemoProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(() => new DemoStore());
  const [snap, setSnap] = useState<DemoSnapshot | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    // Sincroniza con un sistema externo (localStorage), que solo existe en el cliente.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSnap(store.init());
    const off = store.subscribe(() => setSnap(store.getSnapshot()));
    const detach = store.attach(window);
    const tick = window.setInterval(() => { setNow(new Date()); store.refreshClock(); }, 30_000);
    return () => { off(); detach(); window.clearInterval(tick); };
  }, [store]);

  const run = useCallback<DemoApi["run"]>(async (fn, okMessage) => {
    try {
      const { result } = await store.commit(fn);
      setNow(new Date());
      if (okMessage) flash(typeof okMessage === "function" ? okMessage(result) : okMessage);
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: demoErrorMessage(e) };
    }
  }, [store]);

  const reset = useCallback(async () => {
    await store.reset();
    setNow(new Date());
    flash("Demo reiniciada: volvieron los datos de ejemplo.");
  }, [store]);

  const api = useMemo<DemoApi | null>(() => (snap ? { snap, view: snap.dataset, now, run, reset } : null), [snap, now, run, reset]);
  if (!api) return <div aria-busy="true" aria-live="polite" style={{ minHeight: "100vh", display: "grid", placeItems: "center", color: "var(--text-faint)" }}>Cargando la demo…</div>;
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
