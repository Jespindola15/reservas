"use client";

import { useEffect, useRef, useState } from "react";
import Link from "@/components/Link";
import { Icon } from "@/components/shell/icons";
import ui from "@/components/ui.module.css";
import { DEMO_BANNER_TEXT } from "@/demo/constants";
import { useDemo } from "../_state/DemoProvider";
import { GuideMenu, HelpButton } from "../_guide/GuideMenu";
import { GUIDE_RESET_REQUEST_EVENT, useGuide } from "../_guide/GuideProvider";
import s from "./demo.module.css";

/** Barra persistente: deja claro que es una demostración y da las tres salidas (inicio, jugador, reiniciar). */
export function DemoBar({ mode }: { mode: "admin" | "player" }) {
  const { reset, snap } = useDemo();
  const guide = useGuide();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // La guía (pantalla final, pasos bloqueados) puede pedir el reinicio: se abre este mismo diálogo de confirmación.
  useEffect(() => {
    const open = () => setConfirm(true);
    window.addEventListener(GUIDE_RESET_REQUEST_EVENT, open);
    return () => window.removeEventListener(GUIDE_RESET_REQUEST_EVENT, open);
  }, []);
  useEffect(() => {
    if (!confirm) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setConfirm(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm]);

  return (
    <>
      <div className={s.bar} role="region" aria-label="Modo demostración">
        <span className={s.barTag}><i aria-hidden /><span>{DEMO_BANNER_TEXT}</span></span>
        <span className={s.barSpacer} />
        <HelpButton btnClass={s.barBtn} />
        <GuideMenu btnClass={s.barBtn} labelClass={s.barLabel} />
        <Link href="/demo" className={s.barBtn} aria-label="Inicio de la demo" title="Inicio de la demo"><Icon name="home" size={14} /><span className={s.barLabel}>Inicio de la demo</span></Link>
        {mode === "admin"
          ? <Link href="/demo/complejo" className={s.barBtn} aria-label="Ver como jugador" title="Ver como jugador"><Icon name="user" size={14} /><span className={s.barLabel}>Ver como jugador</span></Link>
          : <Link href="/demo/panel" className={s.barBtn} aria-label="Ver como administrador" title="Ver como administrador"><Icon name="dashboard" size={14} /><span className={s.barLabel}>Ver como administrador</span></Link>}
        <button type="button" className={`${s.barBtn} ${s.barBtnDanger}`} onClick={() => setConfirm(true)} aria-label="Reiniciar demo" title="Reiniciar demo"><Icon name="trash" size={14} /><span className={s.barLabel}>Reiniciar demo</span></button>
      </div>
      {confirm ? (
        <div className={s.scrim} onClick={(e) => e.target === e.currentTarget && setConfirm(false)}>
          <div className={s.sheet} role="dialog" aria-modal="true" aria-labelledby="reset-title">
            <h2 id="reset-title">¿Reiniciar la demo?</h2>
            <p className={ui.muted}>Se borran las reservas, clientes y cambios que hiciste y vuelven los datos de ejemplo. Solo afecta a esta demostración en este navegador: no toca ningún dato real.</p>
            {snap.persistedBytes > 0 ? <p className={ui.faint}>Datos de demostración guardados: {(snap.persistedBytes / 1024).toFixed(1)} KB.</p> : null}
            <div className={ui.formActions}>
              <button ref={cancelRef} type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => setConfirm(false)}>Cancelar</button>
              <button type="button" className={`${ui.button} ${ui.buttonDanger}`} disabled={busy} onClick={async () => { setBusy(true); await reset(); guide.afterFullReset(); setBusy(false); setConfirm(false); }}>Sí, reiniciar</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
