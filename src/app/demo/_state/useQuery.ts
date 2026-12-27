"use client";

import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let patched = false;
/** El router de Next navega con history.pushState/replaceState (que no emiten eventos): se avisa a los suscriptores. */
function patchHistory() {
  if (patched || typeof window === "undefined") return;
  patched = true;
  for (const m of ["pushState", "replaceState"] as const) {
    const orig = window.history[m].bind(window.history);
    window.history[m] = (...a: Parameters<History["pushState"]>) => {
      orig(...a);
      queueMicrotask(() => listeners.forEach((l) => l()));
    };
  }
}
const subscribe = (fn: () => void) => {
  patchHistory();
  listeners.add(fn);
  window.addEventListener("popstate", fn);
  return () => { listeners.delete(fn); window.removeEventListener("popstate", fn); };
};
const getSearch = () => window.location.search;

/**
 * Filtros en la URL SIN pedir nada al servidor: se lee `location.search` y se escribe con
 * `history.replaceState` (los enlaces compartibles funcionan, pero no hay navegación de red).
 */
export function useQuery(): [URLSearchParams, (patch: Record<string, string | null | undefined>, opts?: { push?: boolean }) => void] {
  const search = useSyncExternalStore(subscribe, getSearch, () => "");
  const set = useCallback((patch: Record<string, string | null | undefined>, opts?: { push?: boolean }) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined || v === "") p.delete(k); else p.set(k, v); }
    const url = `${window.location.pathname}${p.toString() ? `?${p}` : ""}`;
    if (opts?.push) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
    listeners.forEach((l) => l());
  }, []);
  return [new URLSearchParams(search), set];
}
