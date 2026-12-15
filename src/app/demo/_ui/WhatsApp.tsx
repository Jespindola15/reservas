"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import ui from "@/components/ui.module.css";
import { Icon } from "@/components/shell/icons";
import composer from "@/components/whatsapp/composer.module.css";
import { prepareBookingMessages, prepareCustomerMessages, recordMessageEvent, EVENT_STATUS_DEMO_LABEL, MESSAGE_LABEL, type BookingComposer } from "@/demo/domain/comms";
import { indexOf } from "@/demo/domain/view-index";
import type { MessageKind } from "@/modules/messaging/booking-messages";
import { useDemo } from "../_state/DemoProvider";

const EVENT = "turnup-demo:whatsapp";
type Detail = { bookingId: string; prefer?: string } | { customerId: string };
const MAX = 1200;
export const openDemoWhatsApp = (d: Detail) => window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail: d }));

/** Botón «WhatsApp»: abre el redactor LOCAL. No abre chats reales ni usa wa.me / tel: con teléfonos ficticios. */
export function WhatsAppButton(props: ({ bookingId: string; prefer?: string } | { customerId: string }) & { name: string; label?: string; small?: boolean; iconOnly?: boolean; variant?: "secondary" | "primary" | "ghost" }) {
  const variant = props.variant === "primary" ? "" : props.variant === "ghost" ? ui.buttonGhost : ui.buttonSecondary;
  return (
    <button type="button" className={`${ui.button} ${variant} ${props.small || props.iconOnly ? ui.buttonSmall : ""}`}
      aria-label={props.label ? `${props.label}: ${props.name}` : `Preparar mensaje de WhatsApp para ${props.name}`} title={props.iconOnly ? "WhatsApp (simulado)" : undefined}
      onClick={() => openDemoWhatsApp("bookingId" in props ? { bookingId: props.bookingId, prefer: props.prefer } : { customerId: props.customerId })}>
      <Icon name="chat" />{props.iconOnly ? null : (props.label ?? "WhatsApp")}
    </button>
  );
}

type Loaded = { recipient: string; phone: string; booking: { id: string; code: string; label: string } | null; customerId: string | null; suggested: string; messages: { kind: MessageKind; label: string; text: string }[]; last: { kind: string; status: string; at: string } | null };

/** Redactor único de la demo. Prepara el texto con las plantillas reales; «Marcar como enviado» es un registro manual SIMULADO. */
export function WhatsAppHost() {
  const { view, now, run } = useDemo();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId(); const textId = useId(); const aboutId = useId();
  const [data, setData] = useState<Loaded | null>(null);
  const [customer, setCustomer] = useState<string | null>(null);
  const [about, setAbout] = useState("general");
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const showBooking = useCallback((p: BookingComposer) => {
    setData({ recipient: p.customerName, phone: p.phone, booking: { id: p.bookingId, code: p.code, label: p.label }, customerId: null, suggested: p.suggested, messages: p.messages, last: p.last });
    const m = p.messages.find((x) => x.kind === p.suggested) ?? p.messages[0];
    setKind(m?.kind ?? ""); setText(m?.text ?? ""); setNote(null);
  }, []);
  const showCustomer = useCallback((id: string) => {
    const p = prepareCustomerMessages(view, id);
    setData({ recipient: p.customerName, phone: p.phone, booking: null, customerId: id, suggested: p.messages[0]?.kind ?? "", messages: p.messages, last: p.last });
    setKind(p.messages[0]?.kind ?? ""); setText(p.messages[0]?.text ?? ""); setNote(null);
  }, [view]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<Detail>).detail;
      setError(null); setAbout("general"); setNote(null);
      try {
        if ("customerId" in d) { setCustomer(d.customerId); showCustomer(d.customerId); } else { setCustomer(null); showBooking(prepareBookingMessages(view, d.bookingId, now, d.prefer)); }
        ref.current?.showModal();
      } catch { setError("No se pudo preparar el mensaje."); ref.current?.showModal(); }
    };
    window.addEventListener(EVENT, onOpen);
    return () => window.removeEventListener(EVENT, onOpen);
  }, [view, now, showBooking, showCustomer]);

  const original = data?.messages.find((m) => m.kind === kind)?.text ?? "";
  const edited = !!data && text !== original;
  const log = async (status: "PREPARED" | "MARKED_SENT") => {
    if (!data) return;
    await run((ov, v, ctx) => recordMessageEvent(ov, v, ctx, { bookingId: data.booking?.id ?? null, customerId: data.customerId, kind, status }));
  };
  const choose = (k: string) => {
    if (k === kind) return;
    if (edited && !window.confirm("Cambiaste el texto. ¿Reemplazarlo por el otro mensaje?")) return;
    setKind(k); setText(data?.messages.find((m) => m.kind === k)?.text ?? ""); setNote(null);
  };
  const changeAbout = (v: string) => {
    if (edited && !window.confirm("Cambiaste el texto. ¿Descartarlo?")) return;
    setAbout(v);
    if (v === "general" && customer) showCustomer(customer);
    else if (v !== "general") showBooking(prepareBookingMessages(view, v, now));
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setNote("Mensaje copiado. Quedó registrado como preparado."); }
    catch { (document.getElementById(textId) as HTMLTextAreaElement | null)?.select(); setNote("No se pudo copiar automáticamente: el texto quedó seleccionado. Quedó registrado como preparado."); }
    await log("PREPARED");
  };
  const customerBookings = customer ? (indexOf(view).bookingsByCustomer.get(customer) ?? []).slice(-8).reverse() : [];

  return (
    <dialog ref={ref} className={`${ui.dialog} ${ui.dialogWide}`} aria-labelledby={titleId} data-testid="wa-composer">
      <div className={ui.dialogHead}>
        <h2 id={titleId}>{data ? `Mensaje para ${data.recipient}` : "Mensaje de WhatsApp"}</h2>
        <button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={() => ref.current?.close()}>×</button>
      </div>
      {customer ? (
        <label className={ui.field} htmlFor={aboutId}><span className={ui.label}>Mensaje sobre</span>
          <select id={aboutId} className={ui.select} value={about} onChange={(e) => changeAbout(e.target.value)}>
            <option value="general">General (sin datos de reservas)</option>
            {customerBookings.map((b) => <option key={b.id} value={b.id}>Reserva {b.code}</option>)}
          </select></label>
      ) : null}
      {error ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{error}</p> : null}
      {data ? (
        <>
          <p className={`${ui.alert} ${ui.alertInfo} ${composer.note}`} role="note">Demostración: el destinatario es ficticio ({data.phone}). No se abre WhatsApp ni se envía ningún mensaje.</p>
          {data.booking ? <p className={`${ui.faint} ${composer.note}`}>Reserva {data.booking.code} · {data.booking.label}</p> : null}
          {data.last ? <p className={`${ui.alert} ${ui.alertInfo} ${composer.note}`}>Último registro: {EVENT_STATUS_DEMO_LABEL[data.last.status as keyof typeof EVENT_STATUS_DEMO_LABEL] ?? data.last.status} · {MESSAGE_LABEL[data.last.kind as MessageKind] ?? data.last.kind}</p> : null}
          {data.messages.length > 1 ? (
            <div className={`${ui.chips} ${composer.kinds}`} role="radiogroup" aria-label="Tipo de mensaje">
              {data.messages.map((m) => <button key={m.kind} type="button" role="radio" aria-checked={m.kind === kind} className={ui.chip} onClick={() => choose(m.kind)}>{m.label}</button>)}
            </div>
          ) : null}
          <label className={ui.field} htmlFor={textId}>
            <span className={ui.label}>Mensaje {edited ? <span className={ui.faint}>(editado)</span> : null}</span>
            <textarea id={textId} className={`${ui.textarea} ${composer.text}`} value={text} maxLength={MAX} rows={8} onChange={(e) => { setText(e.target.value); setNote(null); }} />
            <span className={composer.meta}><span className={ui.hint}>{text.length}/{MAX}</span>{edited ? <button type="button" className={composer.link} onClick={() => { setText(original); setNote(null); }}>Restaurar texto</button> : null}</span>
          </label>
          {note ? <p role="status" className={`${ui.alert} ${ui.alertOk} ${composer.note}`}>{note}</p> : null}
          <p className={`${ui.faint} ${composer.note}`}>TURNUP no envía mensajes. «Marcar como enviado» es un registro manual y simulado: nada se entrega ni se lee.</p>
        </>
      ) : null}
      <div className={ui.dialogActions}>
        {data ? <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={copy} disabled={!text.trim()}>Copiar mensaje</button> : null}
        {data ? <button type="button" className={ui.button} disabled={!text.trim()} onClick={async () => { await log("MARKED_SENT"); setNote("Marcado como enviado (simulado). Es un registro manual: no se envió ningún mensaje."); }}>Marcar como enviado (simulado)</button> : null}
      </div>
    </dialog>
  );
}
