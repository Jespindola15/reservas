"use client";

import { useEffect, useState } from "react";
import Link from "@/components/Link";
import ui from "@/components/ui.module.css";
import { TransferPanel } from "@/components/transfer/TransferPanel";
import { attachReceipt, bookingByCode, cancelByPlayer, reportTransfer, trackingView } from "@/demo/domain/public";
import { sampleReceipt } from "@/demo/domain/receipt";
import type { DemoReceipt } from "@/demo/types";
import { fileToDemoReceipt } from "../_ui/receipt-file";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime, formatLocalTime } from "@/modules/booking/time";
import { ActionForm } from "../_ui/kit";
import { useDemo } from "../_state/DemoProvider";
import styles from "./public.module.css";

const PAYMENT: Record<string, { label: string; text: string }> = {
  AWAITING_TRANSFER: { label: "Pendiente de transferencia", text: "Tu turno todavía no está confirmado. Realizá la transferencia e informá el pago para que el complejo pueda verificarlo." },
  TRANSFER_REPORTED: { label: "Transferencia informada", text: "Informaste la transferencia. El turno se confirma cuando el complejo verifique el pago." },
};
const STATUS: Record<string, { label: string; text: string }> = {
  PENDING: { label: "Pendiente de aprobación", text: "El complejo todavía no confirmó tu solicitud." },
  CONFIRMED: { label: "Confirmada", text: "¡Listo! Te esperamos en la cancha." },
  CANCELLED: { label: "Cancelada", text: "Esta reserva fue cancelada." },
  REJECTED: { label: "Rechazada", text: "El complejo no pudo aceptar esta solicitud." },
  EXPIRED: { label: "Vencida", text: "La solicitud no se aprobó a tiempo y el turno se liberó." },
  COMPLETED: { label: "Jugada", text: "¡Gracias por venir!" },
  NO_SHOW: { label: "Ausente", text: "El complejo registró que no te presentaste." },
};
const SPORT: Record<string, string> = { PADEL: "Pádel", FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7" };

export const SIMULATED_WARNING = "PAGO SIMULADO — No realices ninguna transferencia bancaria.";

/** Campo opcional de comprobante: un archivo propio (imagen) o uno de ejemplo ficticio. No se sube a ningún servidor. */
function ReceiptField({ label = "Comprobante (opcional)" }: { label?: string }) {
  return (
    <div className={ui.stack}>
      <label className={ui.field}>
        <span className={ui.label}>{label}</span>
        <input className={ui.input} type="file" name="receipt" accept="image/jpeg,image/png,image/webp" />
        <span className={ui.hint}>Foto o captura del comprobante. Es opcional: ayuda al complejo a encontrar tu pago, pero el turno se confirma cuando lo verifique. En la demo se guarda solo en este navegador.</span>
      </label>
      <label className={ui.checkbox}><input type="checkbox" name="sampleReceipt" /> Usar un comprobante de ejemplo (ficticio)</label>
    </div>
  );
}

/** Arma el comprobante a partir del formulario: archivo elegido, o el de ejemplo. Null si no se adjuntó nada. */
async function receiptFromForm(fd: FormData, nowIso: string): Promise<DemoReceipt | null> {
  const file = fd.get("receipt");
  if (file instanceof File && file.size > 0) return fileToDemoReceipt(file, nowIso);
  if (fd.get("sampleReceipt") === "on") return sampleReceipt(nowIso);
  return null;
}

export function Seguimiento({ code }: { code: string }) {
  const { view, now, run, refresh } = useDemo();
  const b = bookingByCode(view, code);
  const [flash, setFlash] = useState<string | null>(null);
  const tz = view.tenant.timezone;
  const t = b ? trackingView(view, b, now) : null;

  // Vence en pantalla justo al llegar el plazo (un único temporizador atado al contador visible; no hay cron).
  const deadline = b?.status === "PENDING" && b.expiresAt ? Date.parse(b.expiresAt) : null;
  useEffect(() => {
    if (deadline === null) return;
    const ms = Math.min(2_147_000_000, Math.max(0, deadline - Date.now()) + 400);
    const id = window.setTimeout(() => { void refresh(); }, ms);
    return () => window.clearTimeout(id);
  }, [deadline, refresh]);

  if (!b || !t) {
    return (
      <section className={ui.card}>
        <h1>No pudimos mostrar la reserva</h1>
        <p className={ui.muted}>No encontramos esa reserva en esta demostración.</p>
        <p className={ui.faint}>El seguimiento funciona solo en el navegador donde se creó la reserva de la demo: los datos no viajan a ningún servidor.</p>
        <Link className={ui.button} href="/demo/complejo">Ir al complejo</Link>
      </section>
    );
  }

  const courtLabel = t.court ? (t.court.name.toLowerCase().includes((SPORT[t.court.sport] ?? "").toLowerCase()) ? t.court.name : `${t.court.name} · ${SPORT[t.court.sport] ?? ""}`) : "";
  const money = (c: number | null) => formatMoney(c, t.currency);
  const when = `${formatLocalDateTime(new Date(t.startsAt), tz)} a ${formatLocalTime(new Date(t.endsAt), tz)} hs`;
  const reportForm = t.paymentStatus === "AWAITING_TRANSFER" ? (
    <ActionForm
      className={ui.stack} submitLabel="Ya realicé la transferencia" pendingLabel="Informando…"
      confirm={{ title: "¿Ya transferiste?", body: "Avisaremos al complejo para que verifique el pago. Informalo solo si la transferencia ya fue enviada. (Simulación: no se movió dinero real.)", confirmLabel: "Sí, ya transferí" }}
      onSubmit={async (fd) => {
        const ref = String(fd.get("reference") ?? "");
        let receipt: DemoReceipt | null = null;
        try { receipt = await receiptFromForm(fd, now.toISOString()); } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "No pudimos leer el comprobante." }; }
        const r = await run((ov, v, ctx) => reportTransfer(ov, v, ctx, b.id, ref || null, receipt), "Transferencia simulada informada. El complejo la va a verificar.");
        if (!r.ok) return { ok: false, message: r.error };
        if (r.result.status === "late") return { ok: false, message: "El plazo para informar la transferencia ya venció. Comunicate con el complejo." };
        return { ok: true, message: "Informaste la transferencia. El complejo la está verificando." };
      }}
    >
      <label className={ui.field}>
        <span className={ui.label}>Número de operación (opcional)</span>
        <input className={ui.input} name="reference" maxLength={40} inputMode="text" autoComplete="off" />
        <span className={ui.hint}>Lo encontrás en el comprobante de tu banco o billetera. Ayuda al complejo a encontrar tu pago.</span>
      </label>
      <ReceiptField />
    </ActionForm>
  ) : null;
  // Después de informar: adjuntar o cambiar el comprobante, mientras el pago no esté verificado.
  const attachForm = t.paymentStatus === "TRANSFER_REPORTED" && b.status === "PENDING" ? (
    <ActionForm
      className={ui.stack} variant="secondary" submitLabel={b.receipt ? "Cambiar comprobante" : "Adjuntar comprobante"} resetOnSuccess
      onSubmit={async (fd) => {
        let receipt: DemoReceipt | null = null;
        try { receipt = await receiptFromForm(fd, now.toISOString()); } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "No pudimos leer el comprobante." }; }
        if (!receipt) return { ok: false, message: "Elegí una imagen o marcá «Usar un comprobante de ejemplo»." };
        const r = await run((ov, v, ctx) => attachReceipt(ov, v, ctx, b.id, receipt!), "Comprobante adjuntado.");
        return r.ok ? { ok: true, message: "Listo, el complejo ya puede ver tu comprobante." } : { ok: false, message: r.error };
      }}
    >
      {b.receipt ? <p className={ui.muted} role="status">Ya adjuntaste un comprobante. Si querés, podés reemplazarlo.</p> : null}
      <ReceiptField label={b.receipt ? "Nuevo comprobante" : "Comprobante"} />
    </ActionForm>
  ) : null;
  const cancelForm = t.canCancel ? (
    <ActionForm
      className={ui.stack} submitLabel="Cancelar mi reserva" variant={t.transfer ? "ghost" : "danger"} small={Boolean(t.transfer)}
      confirm={{ title: "¿Cancelar tu reserva?", body: "El turno quedará libre para otra persona. No se puede deshacer.", confirmLabel: "Sí, cancelar" }}
      onSubmit={async () => {
        const r = await run((ov, v, ctx) => cancelByPlayer(ov, v, ctx, b.id));
        if (!r.ok) return { ok: false, message: r.error };
        setFlash("Tu reserva fue cancelada. El turno quedó libre.");
        return null;
      }}
    >
      {!t.transfer ? <p className={ui.faint}>Podés cancelar online hasta {formatLocalDateTime(new Date(t.cancellationDeadline), tz)}.</p> : null}
    </ActionForm>
  ) : null;
  const receipt = attachForm;

  if (t.transfer && t.amountDue && t.status === "PENDING") {
    return (
      <section className={`${ui.card} ${styles.transferScreen}`} aria-labelledby="t" data-testid="tracking-transfer" data-tour="tracking-transfer">
        <p className={ui.eyebrow}>{view.tenant.name}</p>
        <h1 id="t">{t.paymentStatus === "TRANSFER_REPORTED" ? "Estamos esperando que el complejo verifique tu pago" : "Completá la transferencia"}</h1>
        <p className={`${ui.alert} ${ui.alertWarn}`} role="note"><strong>{SIMULATED_WARNING}</strong> Todos los datos de cobro de esta pantalla son ficticios.</p>
        <dl className={styles.dl} aria-label="Resumen de la reserva">
          <dt>Código</dt><dd><span className={styles.code}>{t.code}</span></dd>
          <dt>Turno</dt><dd>{when}</dd>
          <dt>Cancha</dt><dd>{courtLabel}</dd>
          <dt>Precio del turno</dt><dd>{money(t.price)}</dd>
          {t.price !== null && t.amountDue < t.price ? <><dt>Saldo en el complejo</dt><dd>{money(t.price - t.amountDue)}</dd></> : null}
        </dl>
        <TransferPanel
          transfer={{ alias: t.transfer.alias, cbuCvu: t.transfer.cbuCvu, holderName: t.transfer.holderName, bankName: t.transfer.bankName, instructions: t.transfer.instructions }}
          amountDue={t.amountDue} currency={t.currency} code={t.code} deadline={t.expiresAt} reported={t.paymentStatus === "TRANSFER_REPORTED"} timezone={tz}
        />
        {reportForm}
        {receipt}
        <p className={ui.faint} style={{ marginTop: "var(--sp-4)" }}>
          Este seguimiento vive solo en este navegador (no se envía a ningún servidor).
          {t.canCancel ? <> ¿Te equivocaste de horario? <a href="#cancelar">Cancelar la reserva</a>.</> : null}
        </p>
        {cancelForm ? <div id="cancelar">{cancelForm}</div> : null}
      </section>
    );
  }

  return (
    <section className={ui.card} aria-labelledby="t" data-testid="tracking" data-tour="tracking">
      <p className={ui.eyebrow}>{view.tenant.name}</p>
      <h1 id="t">Hola, {t.firstName}</h1>
      <div className={ui.spread} style={{ margin: "0.75rem 0 1rem" }}>
        <span className={`${ui.badge} ${ui[`badge${t.status}`] ?? ""}`} data-testid="tracking-status">
          {t.status === "PENDING" && PAYMENT[t.paymentStatus ?? ""] ? PAYMENT[t.paymentStatus ?? ""]!.label : STATUS[t.status]?.label}
        </span>
        <span className={styles.code}>{t.code}</span>
      </div>
      {flash && t.status === "CANCELLED" ? <p role="status" className={`${ui.alert} ${ui.alertOk}`}>{flash}</p> : null}
      <p>{t.status === "PENDING" && PAYMENT[t.paymentStatus ?? ""] ? PAYMENT[t.paymentStatus ?? ""]!.text : STATUS[t.status]?.text}</p>
      {t.status === "CONFIRMED" && t.paymentStatus === "VERIFIED" ? <p className={ui.faint}>El complejo verificó tu transferencia.</p> : null}
      {t.status === "EXPIRED" && t.paymentStatus === "TRANSFER_REPORTED" ? (
        <div className={`${ui.alert} ${ui.alertWarn}`} role="status">
          <strong>El complejo no llegó a verificar tu transferencia a tiempo y el turno se liberó.</strong>
          <p style={{ margin: "0.4rem 0 0" }}>Si transferiste, el dinero está en la cuenta del complejo: comunicate con {view.tenant.name} indicando el código {t.code} para que te reprogramen el turno o te devuelvan el importe. TURNUP no recibe ni devuelve dinero.</p>
        </div>
      ) : null}
      {t.status === "EXPIRED" && t.paymentStatus === "AWAITING_TRANSFER" ? <p className={`${ui.alert} ${ui.alertInfo}`}>No se informó la transferencia dentro del plazo. Si igualmente transferiste, comunicate con el complejo.</p> : null}
      <dl className={styles.dl}>
        <dt>Cancha</dt><dd>{courtLabel}</dd>
        <dt>Turno</dt><dd>{when}</dd>
        <dt>Precio</dt><dd>{money(t.price)}</dd>
        {t.paid > 0 || t.balance !== null ? <><dt>Abonado</dt><dd data-testid="tracking-paid">{money(t.price !== null ? Math.min(t.paid, t.price) : t.paid)}{t.fullyPaid ? <span className={ui.faint}> · pagado en su totalidad</span> : null}</dd></> : null}
        {t.balance !== null ? <><dt>Saldo pendiente</dt><dd data-testid="tracking-balance">{t.balance > 0 ? <>{money(t.balance)} <span className={ui.faint}>a pagar en el complejo</span></> : "Sin saldo pendiente"}</dd></> : null}
        {t.amountDue ? <><dt>{t.amountDue === t.price ? "A transferir" : "Seña a transferir"}</dt><dd>{money(t.amountDue)}{t.price !== null && t.amountDue < t.price ? <span className={ui.faint}> · saldo {money(t.price - t.amountDue)} en el complejo</span> : null}</dd></> : null}
        {t.expiresAt && !t.transfer ? <><dt>Aprobación</dt><dd>Si no se confirma antes de {formatLocalDateTime(new Date(t.expiresAt), tz)}, el turno se libera.</dd></> : null}
        <dt>Dirección</dt><dd>{view.tenant.address}, {view.tenant.city} (ficticia)</dd>
      </dl>
      {receipt}
      {cancelForm ?? (t.status === "PENDING" || t.status === "CONFIRMED" ? <p className={`${ui.alert} ${ui.alertInfo}`}>El plazo para cancelar online terminó. Comunicate con el complejo.</p> : null)}
      <p className={ui.faint} style={{ marginTop: "1rem" }}>Este seguimiento vive solo en este navegador. Si el complejo cambia algo desde el panel, lo vas a ver acá.</p>
      <div className={ui.row} style={{ marginTop: "var(--sp-3)" }}><Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href="/demo/complejo">Volver al complejo</Link></div>
    </section>
  );
}
