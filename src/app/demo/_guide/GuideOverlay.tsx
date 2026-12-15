"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "@/components/Link";
import { commercialHref, COMMERCIAL_CONTACT_URL } from "@/demo/guide/contact";
import { MAIN_STAGES } from "@/demo/guide/tours";
import type { GuideStep } from "@/demo/guide/types";
import { useGuide } from "./GuideProvider";
import g from "./guide.module.css";

type Box = { x: number; y: number; w: number; h: number };
const PAD = 6;
const GAP = 14;
const MOBILE_MQ = "(max-width: 767px)";

/** Primer elemento visible que cumple el selector (en móvil y escritorio puede haber vistas alternativas ocultas). */
function resolveTarget(sel: string | null): HTMLElement | null {
  if (!sel) return null;
  const selector = sel === "@title" ? "main h1, #contenido h1, h1" : sel;
  let list: HTMLElement[] = [];
  try { list = Array.from(document.querySelectorAll<HTMLElement>(selector)); } catch { return null; }
  return list.find((el) => el.getClientRects().length > 0 && !el.closest("[hidden]") && !el.closest("[data-guide-root]")) ?? null;
}
/** Hay un diálogo ajeno a la guía abierto (nativo o `aria-modal`): la guía cede el lugar mientras dure. */
const modalOpen = () => Array.from(document.querySelectorAll("dialog[open], [aria-modal='true']")).some((el) => !el.closest("[data-guide-root]"));
const sameBox = (a: Box | null, b: Box | null) => (!a && !b) || (!!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function GuideOverlay() {
  const guide = useGuide();
  const { step, running, ctx } = guide;
  if (!running || !step) return null;
  if (step.id === "fin-end") return <FinalScreen />;
  return <StepLayer step={step} ctxPath={ctx.path} />;
}

function StepLayer({ step, ctxPath }: { step: GuideStep; ctxPath: string }) {
  const guide = useGuide();
  const { tour, state, ctx, blocked } = guide;
  const selector = useMemo(() => (typeof step.target === "function" ? step.target(ctx) : step.target ?? null), [step, ctx]);
  const [box, setBox] = useState<Box | null>(null);
  const [mobile, setMobile] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [cardH, setCardH] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const scrolledFor = useRef<string | null>(null);
  const frame = useRef(0);
  const stepKey = `${tour?.id}#${state.step}`;

  const total = tour?.steps.length ?? 1;
  const mainStages = tour?.id === "main";
  const wantPath = (() => { const r = step.route?.(ctx); return r ? r.split("?")[0]! : null; })();
  const offRoute = !!wantPath && wantPath !== ctxPath;

  // Mide el elemento resaltado y vigila cambios (DOM, tamaño, scroll) sin temporizadores.
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_MQ);
    const measure = () => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        setMobile(mq.matches);
        setHidden(modalOpen());
        const el = blocked ? null : resolveTarget(selector);
        if (!el) { setBox((b) => (b ? null : b)); return; }
        const r = el.getBoundingClientRect();
        const next = { x: r.left, y: r.top, w: r.width, h: r.height };
        setBox((b) => (sameBox(b, next) ? b : next));
        if (scrolledFor.current !== `${stepKey}|${selector}`) {
          scrolledFor.current = `${stepKey}|${selector}`;
          const vh = window.innerHeight;
          const top = 38 + 56; // barra de la demo + cabecera del panel
          const bottom = mq.matches ? (cardRef.current?.offsetHeight ?? 220) + 20 : 24;
          const tall = r.height > vh - top - bottom;
          if (r.top < top || r.bottom > vh - bottom || tall) {
            const dy = tall || r.top < top ? r.top - top - 8 : r.bottom - (vh - bottom) + 8;
            window.scrollBy({ top: dy, behavior: reducedMotion() ? "auto" : "smooth" });
          }
        }
      });
    };
    measure();
    const mo = new MutationObserver((list) => { if (list.some((m) => !(m.target as Element).closest?.("[data-guide-root]"))) measure(); });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "aria-modal", "hidden", "class", "style", "aria-pressed", "aria-checked"] });
    const ro = new ResizeObserver(measure);
    ro.observe(document.documentElement);
    const el = resolveTarget(selector);
    if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true, capture: true });
    mq.addEventListener("change", measure);
    return () => { cancelAnimationFrame(frame.current); mo.disconnect(); ro.disconnect(); window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); mq.removeEventListener("change", measure); };
  }, [selector, stepKey, blocked, ctxPath]);

  useLayoutEffect(() => { if (cardRef.current) setCardH(cardRef.current.offsetHeight); }, [step, blocked, box, mobile]);
  // En móvil la tarjeta es una hoja inferior: se reserva ese alto al final de la página
  // para que el visitante siempre pueda desplazarse hasta el último botón del formulario.
  useEffect(() => {
    if (!mobile) return;
    const prev = document.body.style.paddingBottom;
    const prevScroll = document.documentElement.style.scrollPaddingBottom;
    document.body.style.paddingBottom = `${cardH + 16}px`;
    // el foco con teclado y scrollIntoView también dejan los controles por encima de la hoja
    document.documentElement.style.scrollPaddingBottom = `${cardH + 16}px`;
    return () => { document.body.style.paddingBottom = prev; document.documentElement.style.scrollPaddingBottom = prevScroll; };
  }, [mobile, cardH]);

  // Mueve el foco a la tarjeta solo cuando el cambio lo pidió el propio visitante con los botones de la guía.
  useEffect(() => { if (guide.consumeFocus()) titleRef.current?.focus({ preventScroll: true }); }, [stepKey, guide]);

  const pos = (() => {
    if (mobile) return null;
    const W = Math.min(360, window.innerWidth - 24);
    const H = cardH || 220;
    const vw = window.innerWidth, vh = window.innerHeight;
    if (!box) return { left: Math.max(12, (vw - W) / 2), top: Math.max(60, (vh - H) / 2), width: W, arrow: null as null | "top" | "bottom" | "left" | "right", ax: 0 };
    const clampX = (x: number) => Math.min(Math.max(12, x), vw - W - 12);
    const clampY = (y: number) => Math.min(Math.max(48, y), vh - H - 12);
    const below = box.y + box.h + PAD + GAP, above = box.y - PAD - GAP - H;
    const order = step.placement && step.placement !== "auto" && step.placement !== "center" ? [step.placement, "bottom", "top", "right", "left"] : ["bottom", "top", "right", "left"];
    for (const p of order) {
      if (p === "bottom" && below + H <= vh - 8) return { left: clampX(box.x + box.w / 2 - W / 2), top: below, width: W, arrow: "top" as const, ax: Math.min(Math.max(24, box.x + box.w / 2 - clampX(box.x + box.w / 2 - W / 2)), W - 24) };
      if (p === "top" && above >= 48) return { left: clampX(box.x + box.w / 2 - W / 2), top: above, width: W, arrow: "bottom" as const, ax: Math.min(Math.max(24, box.x + box.w / 2 - clampX(box.x + box.w / 2 - W / 2)), W - 24) };
      if (p === "right" && box.x + box.w + PAD + GAP + W <= vw - 8) return { left: box.x + box.w + PAD + GAP, top: clampY(box.y + box.h / 2 - H / 2), width: W, arrow: "left" as const, ax: 0 };
      if (p === "left" && box.x - PAD - GAP - W >= 8) return { left: box.x - PAD - GAP - W, top: clampY(box.y + box.h / 2 - H / 2), width: W, arrow: "right" as const, ax: 0 };
    }
    // El elemento ocupa casi toda la pantalla: la tarjeta va abajo a la derecha, sobre el elemento, sin salirse.
    return { left: clampX(vw - W - 16), top: clampY(vh - H - 16), width: W, arrow: null, ax: 0 };
  })();

  const isAction = !!step.done;
  const last = state.step >= total - 1;
  const pct = Math.round(((state.step + 1) / total) * 100);
  const halo = box && !hidden ? { left: box.x - PAD, top: box.y - PAD, width: box.w + PAD * 2, height: box.h + PAD * 2 } : null;

  if (hidden) return <div className="sr-only" aria-live="polite" data-guide-root>La guía está en pausa mientras hay un cuadro de diálogo abierto.</div>;

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.key === "Escape") { e.stopPropagation(); guide.pause(); return; }
    if (t.closest("input, textarea, select")) return;
    if (e.key === "ArrowRight" && !isAction && !blocked) { e.preventDefault(); guide.next(); }
    if (e.key === "ArrowLeft" && state.step > 0) { e.preventDefault(); guide.prev(); }
  };

  return (
    <div data-guide-root className={g.root}>
      {halo ? <div className={g.halo} style={halo} aria-hidden /> : <div className={g.dimAll} aria-hidden />}
      <div
        ref={cardRef}
        className={`${g.card} ${mobile ? g.cardMobile : ""}`}
        style={mobile || !pos ? undefined : { left: pos.left, top: pos.top, width: pos.width }}
        role="dialog" aria-modal="false" aria-labelledby="guide-title" aria-describedby="guide-body" data-testid="guide-card" data-step={step.id} onKeyDown={onKey}
      >
        {!mobile && pos?.arrow ? <i className={`${g.arrow} ${g[`arrow_${pos.arrow}`]}`} style={pos.arrow === "top" || pos.arrow === "bottom" ? { left: pos.ax } : undefined} aria-hidden /> : null}
        <div className={g.meta}>
          <span data-testid="guide-count">Paso {state.step + 1} de {total}</span>
          {mainStages && guide.stageLabel ? <span className={g.stage}>{guide.stageLabel}</span> : <span className={g.stage}>{tour?.title}</span>}
        </div>
        <div className={g.bar} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progreso de la guía"><i style={{ width: `${pct}%` }} /></div>
        <h2 id="guide-title" ref={titleRef} tabIndex={-1} className={g.title}>{step.title}</h2>
        <p id="guide-body" className={g.body}>{step.body}</p>
        {blocked ? (
          <div className={g.note} role="status" data-testid="guide-blocked">
            <p>{blocked}</p>
            <div className={g.noteActions}>
              {step.alternative ? <button type="button" className={g.linkBtn} onClick={guide.useAlternative}>{step.alternative.label}</button> : null}
              <button type="button" className={g.linkBtn} onClick={guide.requestFullReset}>Reiniciar la demostración</button>
            </div>
          </div>
        ) : null}
        {!blocked && offRoute ? (
          <div className={g.note} role="status"><p>Esta explicación es de otra pantalla.</p><div className={g.noteActions}><button type="button" className={g.linkBtn} onClick={guide.goToStepRoute}>Ir a la pantalla del paso</button></div></div>
        ) : null}
        {!blocked && step.waiting && isAction ? <p className={g.waiting} aria-live="polite"><i aria-hidden />{step.waiting}</p> : null}
        {!blocked && step.assist ? <button type="button" className={g.assist} onClick={() => fillManual()}>{step.assist.label}</button> : null}
        <div className={g.actions}>
          <button type="button" className={g.btnGhost} onClick={guide.prev} disabled={state.step === 0}>Anterior</button>
          {isAction || blocked
            ? <button type="button" className={blocked ? g.btnPrimary : g.btnSecondary} onClick={guide.skip}>{last ? "Terminar" : "Omitir paso"}</button>
            : <button type="button" className={g.btnPrimary} onClick={guide.next}>{last ? "Terminar" : "Siguiente"}</button>}
        </div>
        <div className={g.foot}>
          <button type="button" className={g.linkBtn} onClick={guide.pause}>Pausar recorrido</button>
          <button type="button" className={g.linkBtn} onClick={guide.exit}>Salir del recorrido</button>
        </div>
        <span className="sr-only" aria-live="polite">{`Paso ${state.step + 1} de ${total}: ${step.title}`}</span>
      </div>
    </div>
  );
}

/** Completa con datos ficticios el formulario de reserva manual (campos sin control: se escriben directamente). */
function fillManual() {
  const form = document.querySelector<HTMLElement>('[data-tour="manual-form"]');
  if (!form) return;
  const set = (name: string, v: string) => { const i = form.querySelector<HTMLInputElement>(`input[name="${name}"]`); if (i) i.value = v; };
  set("name", "Cliente de ejemplo"); set("phone", "DEMO 4821");
}

function FinalScreen() {
  const guide = useGuide();
  const ref = useRef<HTMLDivElement>(null);
  const [behindModal, setBehindModal] = useState(false);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("h2")?.focus(); }, []);
  // Si se abre otro diálogo (por ejemplo, la confirmación de reinicio), la pantalla final cede el lugar.
  useEffect(() => {
    const check = () => setBehindModal(modalOpen());
    const mo = new MutationObserver(check);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "aria-modal"] });
    return () => mo.disconnect();
  }, []);
  const href = commercialHref();
  const external = COMMERCIAL_CONTACT_URL !== null;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); guide.keepExploring(); return; }
    if (e.key !== "Tab") return;
    const f = Array.from(ref.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? []);
    if (!f.length) return;
    const first = f[0]!, lastEl = f[f.length - 1]!;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
  };
  return (
    <div data-guide-root className={g.finalScrim} hidden={behindModal}>
      <div ref={ref} className={g.final} role="dialog" aria-modal="true" aria-labelledby="guide-final-title" data-testid="guide-final" onKeyDown={onKey}>
        <p className={g.finalEyebrow}>Recorrido completo</p>
        <h2 id="guide-final-title" tabIndex={-1}>¡Ya conocés TURNUP!</h2>
        <p className={g.finalLead}>Imaginá gestionar tu propio complejo de esta manera, todos los días.</p>
        <ul className={g.finalList} aria-label="Etapas del recorrido">
          {MAIN_STAGES.filter((x) => x.id !== "final").map((x) => <li key={x.id} data-done={guide.state.completed.includes(x.id)}><span aria-hidden>{guide.state.completed.includes(x.id) ? "✓" : "·"}</span>{x.label}</li>)}
        </ul>
        {external
          ? <a className={g.btnPrimary} href={href} target="_blank" rel="noopener noreferrer" data-testid="guide-cta">Quiero TURNUP para mi complejo</a>
          : <Link className={g.btnPrimary} href={href} data-testid="guide-cta">Quiero TURNUP para mi complejo</Link>}
        <div className={g.finalRow}>
          <button type="button" className={g.btnSecondary} onClick={guide.keepExploring}>Seguir explorando</button>
          <button type="button" className={g.btnSecondary} onClick={() => guide.startMain({ fresh: true })}>Repetir recorrido</button>
        </div>
        <button type="button" className={g.linkBtn} onClick={guide.requestFullReset}>Reiniciar demostración</button>
      </div>
    </div>
  );
}
