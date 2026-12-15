"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { flash } from "@/components/shell/FlashHost";
import { demoErrorMessage } from "@/demo/domain/errors";
import { expireOverdue, hasOverdue } from "@/demo/domain/public";
import { DemoStore, type DemoSnapshot } from "@/demo/store/store";
import type { DemoDataset, DemoOverlay } from "@/demo/types";

export type RunResult<R> = { ok: true; result: R } | { ok: false; error: string };
type Mutator<R> = (overlay: DemoOverlay, view: DemoDataset, ctx: { now: Date }) => R;

export type DemoApi = {
  snap: DemoSnapshot;
  view: DemoDataset;
  /** "Ahora" de la demo: se recalcula al iniciar, al navegar, al volver a la pestaña y en cada operación (sin temporizadores en segundo plano). */
  now: Date;
  /** Aplica un cambio local. Los errores de negocio vuelven como `{ ok: false, error }` (nunca lanzan). */
  run: <R>(fn: Mutator<R>, okMessage?: string | ((r: R) => string)) => Promise<RunResult<R>>;
  reset: () => Promise<void>;
  /** Reevalúa vencimientos y la hora de la demo (se usa al llegar a un plazo visible en pantalla). */
  refresh: () => Promise<void>;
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

  const pathname = usePathname();

  /** Vence las solicitudes pendientes cuyo plazo terminó. Solo escribe si hay algo vencido. */
  const sweep = useCallback(async () => {
    const t = new Date();
    setNow(t);
    const cur = store.getSnapshot();
    if (!hasOverdue(cur.dataset, t)) return;
    try { await store.commit((ov, view, ctx) => expireOverdue(ov, view, ctx)); } catch { /* otra pestaña ganó la carrera: se relee solo */ }
  }, [store]);

  useEffect(() => {
    // Sincroniza con un sistema externo (localStorage), que solo existe en el cliente.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSnap(store.init());
    void sweep();
    const off = store.subscribe(() => setSnap(store.getSnapshot()));
    const detach = store.attach(window);
    const onVisible = () => { if (document.visibilityState === "visible") { store.refreshClock(); void sweep(); } };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => { off(); detach(); window.removeEventListener("focus", onVisible); document.removeEventListener("visibilitychange", onVisible); };
  }, [store, sweep]);

  // Al navegar dentro de la demo se reevalúan los vencimientos.
  useEffect(() => {
    // Reevaluar vencimientos al navegar sincroniza el reloj con un sistema externo (almacenamiento local).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (snap) { store.refreshClock(); void sweep(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const run = useCallback<DemoApi["run"]>(async (fn, okMessage) => {
    try {
      if (hasOverdue(store.getSnapshot().dataset, new Date())) await store.commit((ov, view, ctx) => expireOverdue(ov, view, ctx));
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

  const api = useMemo<DemoApi | null>(() => (snap ? { snap, view: snap.dataset, now, run, reset, refresh: sweep } : null), [snap, now, run, reset, sweep]);
  if (!api) return <div aria-busy="true" aria-live="polite" style={{ minHeight: "100vh", display: "grid", placeItems: "center", color: "var(--text-faint)" }}>Cargando la demo…</div>;
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
