"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import ui from "@/components/ui.module.css";
import styles from "./live.module.css";

const FIRST_MS = 60_000;
const MAX_MS = 5 * 60_000;
const FOCUS_GAP_MS = 30_000;

/**
 * Mantiene al día la página privada de la reserva sin infraestructura en tiempo real:
 *  - al volver a la pestaña (si pasaron 30 s desde la última actualización);
 *  - con la pestaña visible, consulta cada 60 s y espacia de a poco hasta 5 min (backoff);
 *  - se detiene con la pestaña oculta y cuando la reserva ya no puede cambiar;
 *  - botón "Actualizar" para hacerlo a mano.
 * El presupuesto queda muy por debajo del límite de la página (60 consultas cada 10 min por IP).
 */
export function LiveRefresh({ live, updatedLabel }: { live: boolean; updatedLabel: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const last = useRef(0);
  const refresh = () => {
    last.current = Date.now();
    start(() => router.refresh());
  };

  useEffect(() => {
    last.current = Date.now();
    if (!live) return;
    let delay = FIRST_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") refresh();
        delay = Math.min(Math.round(delay * 1.5), MAX_MS);
        schedule();
      }, delay);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") { clearTimeout(timer); return; }
      if (Date.now() - last.current > FOCUS_GAP_MS) { delay = FIRST_MS; refresh(); }
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  return (
    <div className={styles.bar}>
      <span className={ui.faint} aria-live="polite">{pending ? "Actualizando…" : `Actualizado ${updatedLabel}`}</span>
      <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={refresh} disabled={pending}>Actualizar</button>
    </div>
  );
}
