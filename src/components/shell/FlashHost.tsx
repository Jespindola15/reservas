"use client";

import { useEffect, useState } from "react";
import ui from "@/components/ui.module.css";
import styles from "./flash.module.css";
import { openWhatsApp, type OpenWhatsAppDetail } from "@/components/whatsapp/events";

const EVENT = "turnup:flash";

/**
 * Muestra un aviso breve que sobrevive a la actualización de la página. Lo usan acciones
 * cuyo botón desaparece al terminar (p. ej. "Marcar como totalmente pagado": al quedar la
 * reserva saldada, el botón ya no se dibuja y su mensaje se perdería).
 */
export function flash(message: string, whatsapp?: OpenWhatsAppDetail | null) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { message, whatsapp: whatsapp ?? null } }));
}

export function FlashHost() {
  const [msg, setMsg] = useState<{ text: string; n: number; whatsapp: OpenWhatsAppDetail | null } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ message: string; whatsapp: OpenWhatsAppDetail | null }>).detail;
      setMsg((m) => ({ text: String(d.message), whatsapp: d.whatsapp, n: (m?.n ?? 0) + 1 }));
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    // Con una acción ofrecida (p. ej. WhatsApp) el aviso queda hasta que la persona lo cierre.
    if (!msg || msg.whatsapp) return;
    const t = window.setTimeout(() => setMsg(null), 8000);
    return () => window.clearTimeout(t);
  }, [msg]);
  return (
    <div className={styles.host} aria-live="polite">
      {msg ? (
        <p key={msg.n} role="status" className={`${ui.alert} ${ui.alertOk} ${styles.toast}`}>
          <span>{msg.text}</span>
          {msg.whatsapp ? (
            <button type="button" className={`${ui.button} ${ui.buttonSmall}`} onClick={() => { openWhatsApp(msg.whatsapp!); setMsg(null); }}>
              Comunicar por WhatsApp
            </button>
          ) : null}
          <button type="button" className={styles.close} aria-label="Cerrar aviso" onClick={() => setMsg(null)}>×</button>
        </p>
      ) : null}
    </div>
  );
}
