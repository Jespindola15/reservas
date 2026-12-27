"use client";

import { useEffect, useRef, type ReactNode } from "react";
import ui from "@/components/ui.module.css";

/**
 * Tarjeta plegable: abierta en pantallas anchas y cerrada en el celular, para que lo importante
 * (p. ej. cobros) no quede enterrado bajo un formulario largo. Se abre sola al tocar el título.
 * Sin JavaScript queda cerrada, pero se puede abrir (es un <details> nativo).
 */
export function CollapsibleCard({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (window.matchMedia("(min-width: 900px)").matches && ref.current) ref.current.open = true;
  }, []);
  return (
    <details ref={ref} className={`${ui.card} ${ui.collapsibleCard}`} aria-labelledby={id}>
      <summary className={ui.collapsibleSummary}>
        <h2 id={id}>{title}</h2>
        {hint ? <span className={ui.muted}>{hint}</span> : null}
      </summary>
      <div className={ui.collapsibleBody}>{children}</div>
    </details>
  );
}
