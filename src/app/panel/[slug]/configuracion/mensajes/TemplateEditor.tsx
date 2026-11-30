"use client";

import { useMemo, useRef, useState } from "react";
import { ActionForm } from "@/components/ActionForm";
import ui from "@/components/ui.module.css";
import { flash } from "@/components/shell/FlashHost";
import type { ActionResult } from "@/lib/actions";
import { GENERAL_KINDS, MESSAGE_LABEL, type MessageData, type MessageKind } from "@/modules/messaging/booking-messages";
import {
  bookingValues, generalValues, ISSUE_MESSAGE, KIND_VARIABLES, renderForKind, TEMPLATE_MAX_LENGTH, validateTemplate, VARIABLES,
} from "@/modules/messaging/templates";
import { availabilityValues, type ShareData } from "@/modules/messaging/availability-message";
import styles from "./templates.module.css";

/** Datos de ejemplo para la vista previa de "Disponibilidad de horarios". */
function sampleShare(complexName: string, slug: string, template: string): ShareData {
  const slots = (...t: string[]) => t.map((time, i) => ({ startsAt: "abc"[i]!, time, priceAmount: 40_000_00 }));
  return {
    complexName, currency: "ARS", dateLabel: "Hoy", durationMinutes: 60, template,
    courts: [{ id: "c1", name: "Cancha 1", sport: "PADEL", slots: slots("17:00", "19:00", "21:00") }, { id: "c2", name: "Cancha 2", sport: "PADEL", slots: slots("18:00", "20:00") }],
    publicUrl: `https://turnup.example/${slug}`, address: "Av. Siempre Viva 742", locationUrl: "https://www.google.com/maps/…",
  };
}

type Row = { kind: MessageKind; body: string; custom: boolean };

/**
 * Editor de plantillas: texto con variables, vista previa con datos de ejemplo (mismas reglas que
 * el servidor) y validación en vivo. Guardar y restaurar pasan siempre por el servidor.
 */
export function TemplateEditor(props: {
  rows: Row[];
  complexName: string;
  slug: string;
  timezone: string;
  save: (p: ActionResult, fd: FormData) => Promise<ActionResult>;
  reset: (kind: string, p: ActionResult, fd: FormData) => Promise<ActionResult>;
}) {
  const [kind, setKind] = useState<MessageKind>(props.rows[0]!.kind);
  const row = props.rows.find((r) => r.kind === kind)!;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const body = drafts[kind] ?? row.body;
  const box = useRef<HTMLTextAreaElement>(null);
  const issues = validateTemplate(kind, body);
  const isGeneral = (GENERAL_KINDS as readonly string[]).includes(kind);

  const preview = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getTime() + 26 * 3_600_000);
    const sample: MessageData = {
      customerName: "Nicolás Gómez", complexName: props.complexName, courtName: "Cancha 2", sportLabel: null,
      startsAt: start, endsAt: new Date(start.getTime() + 90 * 60_000), timezone: props.timezone, currency: "ARS",
      total: 40_000_00, depositRequested: 10_000_00, paid: 10_000_00, due: 30_000_00, alias: "mi.complejo.mp",
      address: "Av. Siempre Viva 742", privateUrl: `https://turnup.example/${props.slug}/reserva/ABCD2345?t=…`,
      operational: "CONFIRMED", financial: "DEPOSIT", transferReported: false, verifiedTransfer: 10_000_00,
      expiresAt: new Date(now.getTime() + 30 * 60_000), lastPayment: 10_000_00, refunds: 0, reason: "Lluvia",
      previous: { startsAt: new Date(start.getTime() - 2 * 3_600_000), endsAt: new Date(start.getTime() - 30 * 60_000), courtName: "Cancha 1" },
      locationUrl: "https://www.google.com/maps/…", publicUrl: `https://turnup.example/${props.slug}`,
    };
    const values = kind === "disponibilidad"
      ? availabilityValues(sampleShare(props.complexName, props.slug, body), new Set(["c1|a", "c1|b", "c1|c", "c2|a", "c2|b"]), false)
      : isGeneral
      ? generalValues({ customerName: sample.customerName, complexName: props.complexName, address: sample.address, locationUrl: sample.locationUrl!, publicUrl: sample.publicUrl! })
      : bookingValues(sample, now);
    return issues.length ? null : renderForKind(kind, body, values);
  }, [body, kind, isGeneral, issues.length, props.complexName, props.slug, props.timezone]);

  const insert = (name: string) => {
    const el = box.current;
    const token = `{${name}}`;
    const at = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? at;
    const next = body.slice(0, at) + token + body.slice(end);
    setDrafts((d) => ({ ...d, [kind]: next }));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  };

  return (
    <div className={styles.layout}>
      <nav aria-label="Mensajes" className={styles.list}>
        <label className={`${ui.field} ${styles.mobileOnly}`}>
          <span className={ui.label}>Mensaje</span>
          <select className={ui.select} value={kind} onChange={(e) => setKind(e.target.value as MessageKind)}>
            {props.rows.map((r) => <option key={r.kind} value={r.kind}>{MESSAGE_LABEL[r.kind]}{r.custom ? " (personalizado)" : ""}</option>)}
          </select>
        </label>
        <ul className={styles.desktopOnly}>
          {props.rows.map((r) => (
            <li key={r.kind}>
              <button type="button" className={styles.item} aria-current={r.kind === kind ? "true" : undefined} onClick={() => setKind(r.kind)}>
                <span>{MESSAGE_LABEL[r.kind]}</span>
                {r.custom ? <span className={ui.badge}>Personalizado</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section className={ui.card} aria-labelledby="tpl-title">
        <div className={ui.cardHeader}>
          <h2 id="tpl-title">{MESSAGE_LABEL[kind]}</h2>
          <span className={ui.faint}>{row.custom ? "Personalizado" : "Texto predeterminado"}</span>
        </div>
        <ActionForm key={kind} action={props.save} submitLabel="Guardar mensaje" pendingLabel="Guardando…" disabled={issues.length > 0} className={ui.stack}>
          <input type="hidden" name="kind" value={kind} />
          <label className={ui.field}>
            <span className={ui.label}>Texto del mensaje</span>
            <textarea ref={box} name="body" className={`${ui.textarea} ${styles.text}`} rows={9} maxLength={TEMPLATE_MAX_LENGTH + 200}
              value={body} onChange={(e) => setDrafts((d) => ({ ...d, [kind]: e.target.value }))} aria-describedby="tpl-help" />
            <span id="tpl-help" className={ui.hint}>
              {body.length}/{TEMPLATE_MAX_LENGTH}. Las variables se reemplazan con datos reales. Lo que está entre corchetes [ … ] se omite si falta un dato; una línea con un dato que no existe no se envía.
            </span>
          </label>
          <div>
            <p className={ui.label}>Variables de este mensaje</p>
            <div className={ui.chips} aria-label="Insertar variable">
              {KIND_VARIABLES[kind].map((v) => (
                <button key={v} type="button" className={ui.chip} title={VARIABLES[v]} onClick={() => insert(v)}>{`{${v}}`}</button>
              ))}
            </div>
          </div>
          {issues.length ? (
            <ul role="alert" className={`${ui.alert} ${ui.alertError}`}>
              {issues.map((i, n) => <li key={n}>{ISSUE_MESSAGE[i.code](i.detail)}</li>)}
            </ul>
          ) : null}
          <div>
            <p className={ui.label}>Vista previa (datos de ejemplo)</p>
            <pre className={styles.preview} aria-live="polite">{preview ?? "Corregí el texto para ver la vista previa."}</pre>
          </div>
        </ActionForm>
        <div className={ui.row} style={{ marginTop: "var(--sp-3)" }}>
          {drafts[kind] !== undefined && drafts[kind] !== row.body ? (
            <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setDrafts((d) => { const n = { ...d }; delete n[kind]; return n; })}>Descartar cambios</button>
          ) : null}
          {row.custom ? (
            <ActionForm key={`r-${kind}`} submitLabel="Restaurar predeterminado" variant="ghost" small quietSuccess
              // El botón desaparece al restaurar: el aviso va al contenedor global y se descarta el borrador.
              action={async (p, fd) => {
                const r = await props.reset(kind, p, fd);
                if (r?.ok) { flash(r.message); setDrafts((d) => { const n = { ...d }; delete n[kind]; return n; }); }
                return r;
              }}
              confirm={{ title: "¿Restaurar el texto predeterminado?", body: "Se pierde el texto personalizado de este mensaje.", confirmLabel: "Sí, restaurar" }} />
          ) : null}
        </div>
      </section>
    </div>
  );
}
