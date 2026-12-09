"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "@/components/Link";
import { Icon } from "@/components/shell/icons";
import settle from "@/components/payments/settle.module.css";
import ui from "@/components/ui.module.css";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime, formatLocalTime } from "@/modules/booking/time";
import type { DemoPaymentMethod } from "@/demo/types";

export const BASE = "/demo/panel";
export const STATUS_LABEL: Record<string, string> = { PENDING: "Pendiente", CONFIRMED: "Confirmada", CANCELLED: "Cancelada", REJECTED: "Rechazada", COMPLETED: "Jugada", NO_SHOW: "No se presentó", EXPIRED: "Vencida" };
export const SPORT_LABEL: Record<string, string> = { PADEL: "Pádel", FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7" };
export const METHODS: readonly [DemoPaymentMethod, string][] = [["CASH", "Efectivo"], ["TRANSFER", "Transferencia"], ["MERCADOPAGO_MANUAL", "Mercado Pago"], ["CARD", "Tarjeta"], ["OTHER", "Otro"]];
export const WEEKDAYS = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export const useFmt = (tz: string, currency: string) => ({
  money: (c: number | null) => formatMoney(c, currency),
  dt: (iso: string) => formatLocalDateTime(new Date(iso), tz),
  tm: (iso: string) => formatLocalTime(new Date(iso), tz),
});

/** Barra de búsqueda y filtros: mismo marcado y estilos que `FilterBar` real, pero SIN enviar un formulario (todo local). */
export function FilterBar(props: {
  label: string; placeholder: string; q: string; onSearch: (v: string) => void; active?: boolean; onClear: () => void; children?: React.ReactNode;
}) {
  const [text, setText] = useState(props.q);
  // Mantiene el campo sincronizado cuando cambia la URL (atrás/adelante).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setText(props.q), [props.q]);
  const any = Boolean(props.active || props.q);
  return (
    <form role="search" aria-label={props.label} className={ui.filterBar} onSubmit={(e) => { e.preventDefault(); props.onSearch(text.trim()); }}>
      <label className={ui.filterSearch}>
        <span className="sr-only">Buscar</span>
        <Icon name="search" className={ui.filterSearchIcon} />
        <input className={ui.input} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={props.placeholder} maxLength={80} />
      </label>
      {props.children ? (
        <details className={ui.filterMore} open={props.active || undefined}>
          <summary className={`${ui.button} ${ui.buttonSecondary}`}><Icon name="filters" /> Filtros{props.active ? <span className={ui.filterDot} aria-label="(con filtros aplicados)" /> : null}</summary>
          <div className={ui.filterPanel}>{props.children}</div>
        </details>
      ) : null}
      <button className={ui.button} type="submit">Buscar</button>
      {any ? <button type="button" className={`${ui.button} ${ui.buttonGhost}`} onClick={props.onClear}>Limpiar</button> : null}
    </form>
  );
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className={ui.row} style={{ marginTop: "1rem", justifyContent: "flex-end" }} aria-label="Paginación">
      {page > 1 ? <button type="button" className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} onClick={() => onPage(page - 1)}>← Anterior</button> : null}
      {page < pages ? <button type="button" className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} onClick={() => onPage(page + 1)}>Siguiente →</button> : null}
    </nav>
  );
}

/** Modal nativo (`<dialog>`) como el del producto real. */
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className={`${ui.dialog} ${wide ? ui.dialogWide : ""}`} aria-labelledby={id} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open ? (
        <>
          <div className={ui.dialogHead}><h2 id={id}>{title}</h2><button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={onClose}>×</button></div>
          {children}
        </>
      ) : null}
    </dialog>
  );
}

/** "Cobrar saldo": confirma y registra el saldo completo como PAGO (la seña previa no se duplica). */
export function SettleButton({ due, customerName, currency, onSettle, compact }: { due: number; customerName: string; currency: string; onSettle: (method: DemoPaymentMethod, expectedDue: number) => Promise<string | null>; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<DemoPaymentMethod>("CASH");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amount = formatMoney(due, currency);
  return (
    <div className={settle.wrap}>
      <button type="button" className={`${ui.button} ${compact ? `${ui.buttonSmall} ${ui.buttonSecondary}` : ""} ${settle.btn}`} onClick={() => { setErr(null); setOpen(true); }} aria-label={`Marcar como totalmente pagado: registrar ${amount} de ${customerName}`}>
        {compact ? `Cobrar ${amount}` : "Marcar como totalmente pagado"}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`¿Registrar el saldo de ${amount}?`}>
        <p className={ui.muted}>Se registra como pago de {customerName} y la reserva queda totalmente pagada.</p>
        <fieldset className={settle.methods}>
          <legend className={ui.label}>Medio de pago</legend>
          <div className={ui.chips} role="radiogroup" aria-label="Medio de pago">
            {METHODS.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={method === v} className={ui.chip} onClick={() => setMethod(v)}>{l}</button>)}
          </div>
        </fieldset>
        {err ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{err}</p> : null}
        <div className={ui.dialogActions}>
          <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => setOpen(false)}>Volver</button>
          <button type="button" className={ui.button} disabled={busy} onClick={async () => { setBusy(true); const e = await onSettle(method, due); setBusy(false); if (e) setErr(e); else setOpen(false); }}>
            {busy ? <span className={ui.spinner} aria-hidden /> : null}{busy ? "Registrando…" : `Registrar ${amount}`}
          </button>
        </div>
      </Modal>
    </div>
  );
}

export type Result = { ok: boolean; message: string } | null;

/** Mismo formulario que `ActionForm` real (estado de carga, mensaje accesible y modal de confirmación), pero con una acción LOCAL. */
export function ActionForm(props: {
  onSubmit: (data: FormData) => Promise<Result> | Result;
  submitLabel: string; pendingLabel?: string; variant?: "primary" | "secondary" | "danger" | "ghost"; small?: boolean; className?: string;
  confirm?: { title: string; body?: string; confirmLabel?: string }; quietSuccess?: boolean; resetOnSuccess?: boolean; disabled?: boolean; ariaLabel?: string;
  children?: React.ReactNode;
}) {
  const [state, setState] = useState<Result>(null);
  const [pending, setPending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmedRef = useRef(false);
  const titleId = useId();
  const variant = props.variant === "danger" ? ui.buttonDanger : props.variant === "secondary" ? ui.buttonSecondary : props.variant === "ghost" ? ui.buttonGhost : "";
  return (
    <form
      ref={formRef}
      className={props.className}
      onSubmit={async (e) => {
        e.preventDefault();
        if (props.confirm && !confirmedRef.current) { dialogRef.current?.showModal(); return; }
        confirmedRef.current = false;
        const fd = new FormData(e.currentTarget);
        setPending(true);
        const r = await props.onSubmit(fd);
        setPending(false);
        setState(r);
        if (r?.ok && props.resetOnSuccess) formRef.current?.reset();
      }}
    >
      {props.children}
      <button type="submit" disabled={pending || props.disabled} aria-label={props.ariaLabel} className={`${ui.button} ${variant} ${props.small ? ui.buttonSmall : ""}`}>
        {pending ? <span className={ui.spinner} aria-hidden /> : null}
        {pending ? (props.pendingLabel ?? "Guardando…") : props.submitLabel}
      </button>
      {state && !(state.ok && props.quietSuccess) ? <p role={state.ok ? "status" : "alert"} className={`${ui.alert} ${state.ok ? ui.alertOk : ui.alertError}`}>{state.message}</p> : null}
      {props.confirm ? (
        <dialog ref={dialogRef} className={ui.dialog} aria-labelledby={titleId}>
          <h2 id={titleId}>{props.confirm.title}</h2>
          {props.confirm.body ? <p className={ui.muted}>{props.confirm.body}</p> : null}
          <div className={ui.dialogActions}>
            <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => dialogRef.current?.close()}>Volver</button>
            <button type="button" className={`${ui.button} ${props.variant === "danger" ? ui.buttonDanger : ""}`} onClick={() => { dialogRef.current?.close(); confirmedRef.current = true; formRef.current?.requestSubmit(); }}>
              {props.confirm.confirmLabel ?? props.submitLabel}
            </button>
          </div>
        </dialog>
      ) : null}
    </form>
  );
}

export { Link, Icon, ui };
