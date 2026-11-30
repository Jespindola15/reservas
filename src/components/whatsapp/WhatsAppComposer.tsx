"use client";

import { useId, useMemo, useRef, useState } from "react";
import ui from "@/components/ui.module.css";
import styles from "./composer.module.css";

export type ComposerMessage = { kind: string; label: string; text: string };

const MAX = 1200;

const PHONE_PROBLEM: Record<string, string> = {
  empty: "La reserva no tiene teléfono cargado.",
  invalid: "El teléfono cargado no parece válido.",
  ambiguous: "No se puede saber de qué país es el teléfono: cargalo con el código de país (por ejemplo +598…).",
};

/**
 * Prepara un mensaje de WhatsApp (click-to-chat oficial, wa.me) para el cliente.
 * TURNUP no envía nada: se abre WhatsApp con el texto y la persona del complejo pulsa Enviar.
 * Si no hay un número seguro, solo se ofrece copiar el mensaje (nunca se inventa un número).
 */
export function WhatsAppComposer(props: {
  customerName: string;
  /** Número normalizado (solo dígitos con código de país) o null si no es seguro. */
  number: string | null;
  rawPhone: string | null;
  phoneProblem?: "empty" | "invalid" | "ambiguous";
  messages: ComposerMessage[];
  suggested: string;
  /** Texto del botón que abre la ventana. */
  triggerLabel?: string;
  small?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();
  const initial = props.messages.find((m) => m.kind === props.suggested) ?? props.messages[0];
  const [kind, setKind] = useState(initial?.kind ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const original = props.messages.find((m) => m.kind === kind)?.text ?? "";
  const edited = text !== original;
  const href = useMemo(
    () => (props.number && text.trim() ? `https://wa.me/${props.number}?text=${encodeURIComponent(text.slice(0, MAX))}` : null),
    [props.number, text],
  );

  const choose = (k: string) => {
    if (edited && !window.confirm("Cambiaste el texto. ¿Reemplazarlo por el otro mensaje?")) return;
    setKind(k);
    setText(props.messages.find((m) => m.kind === k)?.text ?? "");
    setCopied(null);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      // Sin permiso de portapapeles: se selecciona el texto para copiarlo a mano.
      const el = document.getElementById(textId) as HTMLTextAreaElement | null;
      el?.select();
      setCopied("fail");
    }
  };

  if (!initial) return null;
  return (
    <>
      <button
        type="button"
        className={`${ui.button} ${ui.buttonSecondary} ${props.small ? ui.buttonSmall : ""}`}
        onClick={() => { setCopied(null); dialogRef.current?.showModal(); }}
        aria-label={`Preparar mensaje de WhatsApp para ${props.customerName}`}
      >
        {props.triggerLabel ?? "WhatsApp"}
      </button>
      <dialog ref={dialogRef} className={`${ui.dialog} ${ui.dialogWide}`} aria-labelledby={titleId}>
        <div className={ui.dialogHead}>
          <h2 id={titleId}>Mensaje para {props.customerName}</h2>
          <button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={() => dialogRef.current?.close()}>×</button>
        </div>
        {props.number ? (
          <p className={ui.muted}>Se abre WhatsApp con el texto para <strong>+{props.number}</strong>. Revisalo y tocá Enviar en WhatsApp.</p>
        ) : (
          <p role="status" className={`${ui.alert} ${ui.alertWarn}`}>
            {PHONE_PROBLEM[props.phoneProblem ?? "invalid"]}{props.rawPhone ? ` (${props.rawPhone})` : ""} Podés copiar el mensaje y enviarlo vos.
          </p>
        )}
        {props.messages.length > 1 ? (
          <div className={`${ui.chips} ${styles.kinds}`} role="radiogroup" aria-label="Tipo de mensaje">
            {props.messages.map((m) => (
              <button key={m.kind} type="button" role="radio" aria-checked={m.kind === kind} className={ui.chip} onClick={() => choose(m.kind)}>
                {m.label}
              </button>
            ))}
          </div>
        ) : null}
        <label className={ui.field} htmlFor={textId}>
          <span className={ui.label}>Mensaje {edited ? <span className={ui.faint}>(editado)</span> : null}</span>
          <textarea
            id={textId}
            className={`${ui.textarea} ${styles.text}`}
            value={text}
            maxLength={MAX}
            rows={8}
            onChange={(e) => { setText(e.target.value); setCopied(null); }}
          />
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
        <div className={ui.dialogActions}>
          <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={copy} disabled={!text.trim()}>Copiar mensaje</button>
          {href ? (
            <a className={ui.button} href={href} target="_blank" rel="noopener noreferrer" onClick={() => dialogRef.current?.close()}>Abrir WhatsApp</a>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
