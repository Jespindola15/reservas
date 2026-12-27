"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/shell/icons";
import { MAIN_STAGES, MODULES, moduleForPath } from "@/demo/guide/tours";
import { useGuide } from "./GuideProvider";
import g from "./guide.module.css";

/** Acceso «Guía interactiva» de la barra de la demo: recorrido completo, continuar, guías por apartado y reinicio de la guía. */
export function GuideMenu({ btnClass, labelClass }: { btnClass?: string; labelClass?: string }) {
  const guide = useGuide();
  const { state } = guide;
  const [open, setOpen] = useState(false);
  const [mods, setMods] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    const onDown = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    wrap.current?.querySelector<HTMLElement>("button[data-first]")?.focus();
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]);

  const act = (fn: () => void) => () => { setOpen(false); fn(); };
  const done = (id: string) => state.completed.includes(id);

  return (
    <div className={g.menuWrap} ref={wrap}>
      <button ref={btn} type="button" className={btnClass ?? ""} aria-expanded={open} aria-controls="guide-menu" onClick={() => setOpen((v) => !v)} data-testid="guide-menu-button" title="Guía interactiva">
        <Icon name="book" size={14} /><span className={labelClass ?? ""}>Guía interactiva</span>
      </button>
      {open ? (
        <div id="guide-menu" className={g.menu} role="region" aria-label="Guía interactiva" data-testid="guide-menu">
          <h2>Guía interactiva</h2>
          <button type="button" data-first className={`${g.menuBtn} ${g.menuBtnMain}`} onClick={act(() => guide.startMain())} data-testid="guide-start">Iniciar recorrido completo</button>
          <button type="button" className={g.menuBtn} onClick={act(guide.resume)} disabled={!guide.resumable} style={guide.resumable ? undefined : { opacity: 0.45, cursor: "default" }} data-testid="guide-continue">Continuar recorrido pendiente</button>
          <h3>Etapas</h3>
          <ol className={g.stageList} aria-label="Etapas del recorrido" data-testid="guide-stages">
            {MAIN_STAGES.map((x) => <li key={x.id} data-done={done(x.id)}><span aria-hidden>{done(x.id) ? "✓" : "·"}</span>{x.label}{done(x.id) ? <span className="sr-only"> (completada)</span> : null}</li>)}
          </ol>
          <button type="button" className={g.menuBtn} aria-expanded={mods} onClick={() => setMods((v) => !v)}>Explorar guías por apartado<span aria-hidden>{mods ? "−" : "+"}</span></button>
          {mods ? (
            <ul className={g.modList} aria-label="Guías por apartado">
              {MODULES.map((m) => <li key={m.id}><button type="button" onClick={act(() => guide.startModule(m.id))} data-testid={`guide-module-${m.id}`}>{m.label}{state.modulesDone.includes(m.id) ? <span className={g.tick} aria-label="vista">✓</span> : null}</button></li>)}
            </ul>
          ) : null}
          <button type="button" className={g.menuBtn} onClick={act(guide.resetGuide)} data-testid="guide-reset">Reiniciar progreso de la guía</button>
          <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--text-muted)" }}>Reiniciar la guía no borra tus reservas ni cambios.</p>
        </div>
      ) : null}
    </div>
  );
}

/** «?» discreto: explica la pantalla actual (solo si existe una guía para ella). */
export function HelpButton({ btnClass }: { btnClass?: string }) {
  const guide = useGuide();
  const path = usePathname();
  const id = moduleForPath(path);
  if (!id) return null;
  const label = MODULES.find((m) => m.id === id)?.label ?? "esta pantalla";
  return (
    <button type="button" className={`${btnClass ?? ""} ${g.helpBtn}`} onClick={() => { const q = new URLSearchParams(window.location.search); guide.startModule(moduleForPath(path, q) ?? id); }} aria-label={`Ayuda sobre ${label}`} title={`Ayuda sobre ${label}`} data-testid="guide-help">
      <span aria-hidden>?</span>
    </button>
  );
}
