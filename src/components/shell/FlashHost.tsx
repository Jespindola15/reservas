"use client";

import { useEffect, useState } from "react";
import ui from "@/components/ui.module.css";
import styles from "./flash.module.css";

const EVENT = "turnup:flash";

/**
 * Muestra un aviso breve que sobrevive a la actualización de la página. Lo usan acciones
 * cuyo botón desaparece al terminar (p. ej. "Marcar como totalmente pagado": al quedar la
 * reserva saldada, el botón ya no se dibuja y su mensaje se perdería).
 */
export function flash(message: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: message }));
}

export function FlashHost() {
  const [msg, setMsg] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setMsg((m) => ({ text: String((e as CustomEvent).detail), n: (m?.n ?? 0) + 1 }));
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(null), 8000);
    return () => window.clearTimeout(t);
  }, [msg]);
  return (
    <div className={styles.host} aria-live="polite">
      {msg ? (
        <p key={msg.n} role="status" className={`${ui.alert} ${ui.alertOk} ${styles.toast}`}>
          <span>{msg.text}</span>
          <button type="button" className={styles.close} aria-label="Cerrar aviso" onClick={() => setMsg(null)}>×</button>
        </p>
      ) : null}
    </div>
  );
}
