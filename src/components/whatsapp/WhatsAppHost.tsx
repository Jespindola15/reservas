"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import ui from "@/components/ui.module.css";
import { logMessageEventAction, prepareWhatsAppAction, type WhatsAppResult } from "@/app/panel/[slug]/whatsapp-actions";
import { MESSAGE_LABEL, type MessageKind } from "@/modules/messaging/booking-messages";
import { EVENT_STATUS_LABEL, type EventStatus } from "@/modules/messaging/event-labels";
import { OPEN_WHATSAPP_EVENT, type OpenWhatsAppDetail } from "./events";
import styles from "./composer.module.css";

const MAX = 1200;

const PHONE_PROBLEM: Record<string, string> = {
  empty: "No hay teléfono cargado.",
  invalid: "El teléfono cargado no parece válido.",
  ambiguous: "No se puede saber de qué país es el teléfono: cargalo con el código de país (por ejemplo +598…).",
};

type Payload = Extract<WhatsAppResult, { ok: true }>["payload"];
type CustomerPayload = Extract<Payload, { customerId: string }>;

/**
 * Redactor único de WhatsApp del panel (V2 etapa E). Se monta una vez en el panel; cualquier
 * botón o aviso lo abre con `openWhatsApp({ slug, bookingId | customerId, prefer? })`.
 * Siempre pide los mensajes al servidor al abrir: nunca usa datos viejos de la página.
 * TURNUP no envía nada: "Abrir WhatsApp" abre wa.me con el texto y la persona pulsa Enviar.
 */
export function WhatsAppHost() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();
  const aboutId = useId();
  const reqSeq = useRef(0);
  const [slug, setSlug] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<Payload | null>(null);
  /** Datos del cliente cuando el redactor se abrió desde su ficha (para volver a "General"). */
  const [customer, setCustomer] = useState<CustomerPayload | null>(null);
  const [about, setAbout] = useState("general");
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  /** Después de abrir WhatsApp: ofrecer marcarlo como enviado (nunca se asume). */
  const [opened, setOpened] = useState<"opened" | "marked" | null>(null);

  const show = useCallback((p: Payload) => {
    setPayload(p);
    setOpened(null);
    const m = p.messages.find((x) => x.kind === p.suggested) ?? p.messages[0];
    setKind(m?.kind ?? "");
    setText(m?.text ?? "");
    setCopied(null);
  }, []);

  const load = useCallback(async (s: string, req: { bookingId: string; prefer?: string } | { customerId: string }) => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    try {
      const r = await prepareWhatsAppAction(s, req);
      if (seq !== reqSeq.current) return null;
      if (!r.ok) { setError(r.message); setPayload(null); return null; }
      show(r.payload);
      return r.payload;
    } catch {
      if (seq === reqSeq.current) setError("No se pudo preparar el mensaje. Probá de nuevo.");
      return null;
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [show]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<OpenWhatsAppDetail>).detail;
      setSlug(d.slug);
      setPayload(null);
      setCustomer(null);
      setAbout("general");
      setText("");
      dialogRef.current?.showModal();
      if ("customerId" in d) {
        void load(d.slug, { customerId: d.customerId }).then((p) => { if (p && "bookings" in p) setCustomer(p as CustomerPayload); });
      } else {
        void load(d.slug, { bookingId: d.bookingId, prefer: d.prefer });
      }
    };
    window.addEventListener(OPEN_WHATSAPP_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_WHATSAPP_EVENT, onOpen);
  }, [load]);

  const original = payload?.messages.find((m) => m.kind === kind)?.text ?? "";
  const edited = !!payload && text !== original;
  const number = payload?.recipient.number ?? null;
  const href = useMemo(
    () => (number && text.trim() ? `https://wa.me/${number}?text=${encodeURIComponent(text.slice(0, MAX))}` : null),
    [number, text],
  );

  // Historial (V2-F): a qué se refiere el mensaje — la reserva o, en "General", el cliente.
  const target = payload?.booking ? { bookingId: payload.booking.id } : customer ? { customerId: customer.customerId } : null;
  const log = (status: EventStatus) => {
    if (target) void logMessageEventAction(slug, { ...target, kind, status }).catch(() => undefined);
  };

  const choose = (k: string) => {
    if (k === kind) return;
    if (edited && !window.confirm("Cambiaste el texto. ¿Reemplazarlo por el otro mensaje?")) return;
    setKind(k);
    setText(payload?.messages.find((m) => m.kind === k)?.text ?? "");
    setCopied(null);
  };

  const changeAbout = (v: string) => {
    if (edited && !window.confirm("Cambiaste el texto. ¿Descartarlo?")) return;
    setAbout(v);
    if (v === "general") { if (customer) show(customer); }
    else void load(slug, { bookingId: v });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
      log("PREPARED");
    } catch {
      (document.getElementById(textId) as HTMLTextAreaElement | null)?.select();
      setCopied("fail");
      log("PREPARED");
    }
  };

  const close = () => dialogRef.current?.close();
  const r = payload?.recipient;

  return (
    <dialog ref={dialogRef} className={`${ui.dialog} ${ui.dialogWide}`} aria-labelledby={titleId} onClose={() => { reqSeq.current++; setLoading(false); }}>
      <div className={ui.dialogHead}>
        <h2 id={titleId}>{r ? `Mensaje para ${r.name}` : "Mensaje de WhatsApp"}</h2>
        <button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={close}>×</button>
      </div>

      {customer ? (
        <label className={ui.field} htmlFor={aboutId}>
          <span className={ui.label}>Mensaje sobre</span>
          <select id={aboutId} className={ui.select} value={about} onChange={(e) => changeAbout(e.target.value)}>
            <option value="general">General (sin datos de reservas)</option>
            {customer.bookings.map((b) => <option key={b.id} value={b.id}>Reserva: {b.label}</option>)}
          </select>
        </label>
      ) : null}

      {loading ? <p role="status" className={ui.muted}>Preparando el mensaje…</p> : null}
      {error ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{error}</p> : null}

      {payload && r && !loading ? (
        <>
          {payload.booking ? <p className={`${ui.faint} ${styles.note}`}>Reserva {payload.booking.code} · {payload.booking.label}</p> : null}
          {"last" in payload && payload.last ? (
            <p className={`${ui.alert} ${ui.alertInfo} ${styles.note}`}>
              Último registro: {EVENT_STATUS_LABEL[payload.last.status as EventStatus] ?? payload.last.status} · {MESSAGE_LABEL[payload.last.kind as MessageKind] ?? payload.last.kind} · {new Date(payload.last.at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
            </p>
          ) : null}
          {r.number ? (
            <p className={ui.muted}>Se abre WhatsApp con el texto para <strong>+{r.number}</strong>. Revisalo y tocá Enviar en WhatsApp.</p>
          ) : (
            <p role="status" className={`${ui.alert} ${ui.alertWarn}`}>
              {PHONE_PROBLEM[r.problem ?? "invalid"]}{r.raw ? ` (${r.raw})` : ""} Podés copiar el mensaje y enviarlo vos.
            </p>
          )}
          {payload.messages.length > 1 ? (
            <div className={`${ui.chips} ${styles.kinds}`} role="radiogroup" aria-label="Tipo de mensaje">
              {payload.messages.map((m) => (
                <button key={m.kind} type="button" role="radio" aria-checked={m.kind === kind} className={ui.chip} onClick={() => choose(m.kind)}>
                  {m.label}
                </button>
              ))}
            </div>
          ) : null}
          <label className={ui.field} htmlFor={textId}>
            <span className={ui.label}>Mensaje {edited ? <span className={ui.faint}>(editado)</span> : null}</span>
            <textarea id={textId} className={`${ui.textarea} ${styles.text}`} value={text} maxLength={MAX} rows={8}
              onChange={(e) => { setText(e.target.value); setCopied(null); }} />
            <span className={styles.meta}>
              <span className={ui.hint}>{text.length}/{MAX}</span>
              {edited ? <button type="button" className={styles.link} onClick={() => { setText(original); setCopied(null); }}>Restaurar texto</button> : null}
            </span>
          </label>
          {copied ? (
            <p role="status" className={`${ui.alert} ${copied === "ok" ? ui.alertOk : ui.alertInfo} ${styles.note}`}>
              {copied === "ok" ? "Mensaje copiado." : "No se pudo copiar automáticamente: el texto quedó seleccionado para copiarlo."}
            </p>
          ) : null}
          <p className={`${ui.faint} ${styles.note}`}>TURNUP no envía mensajes: abrir WhatsApp no significa que se haya enviado.</p>
          {opened ? (
            <p role="status" className={`${ui.alert} ${opened === "marked" ? ui.alertOk : ui.alertInfo} ${styles.notice}`}>
              {opened === "marked" ? <span>Marcado como enviado. Es un registro manual tuyo: WhatsApp no confirma el envío.</span> : <>
                <span>Se abrió WhatsApp. Si lo enviaste, podés dejarlo registrado.</span>
                <button type="button" className={`${ui.button} ${ui.buttonSmall} ${ui.buttonSecondary}`} onClick={() => { log("MARKED_SENT"); setOpened("marked"); }}>Marcar como enviado</button>
              </>}
            </p>
          ) : null}
        </>
      ) : null}

      <div className={ui.dialogActions}>
        {payload && !loading ? <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={copy} disabled={!text.trim()}>Copiar mensaje</button> : null}
        {href && !loading ? <a className={ui.button} href={href} target="_blank" rel="noopener noreferrer" onClick={() => { log("OPENED"); setOpened("opened"); }}>Abrir WhatsApp</a> : null}
      </div>
    </dialog>
  );
}
