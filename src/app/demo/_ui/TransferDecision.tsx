"use client";

import { confirmTransfer, rejectTransfer } from "@/demo/domain/public";
import type { DemoBooking } from "@/demo/types";
import { formatMoney } from "@/modules/booking/pricing";
import { useDemo } from "../_state/DemoProvider";
import { ActionForm, ui } from "./kit";
import styles from "./transfers.module.css";

const pesos = (cents: number | null) => (cents === null ? "" : String(Math.round(cents / 100)));

/**
 * Verificar o rechazar una transferencia SIMULADA. Mismo diseño y mismos campos que `TransferDecision` del producto
 * real; llama a las mismas reglas locales (`confirmTransfer` / `rejectTransfer`). Lo usan el detalle de la reserva y
 * la lista de Transferencias.
 */
export function TransferDecision({ b, quick = true, onDone }: { b: DemoBooking; quick?: boolean; onDone?: (message: string) => void }) {
  const { run } = useDemo();
  const confirmCopy = { title: `¿Confirmar ${b.code}?`, body: "Confirmá solo si verificaste el dinero en tu cuenta. La reserva quedará confirmada y se avisará al jugador (simulado).", confirmLabel: "Sí, verifiqué el pago" };
  const doConfirm = async (receivedAmount: number, fd: FormData) => {
    const msg = `Pago verificado. La reserva ${b.code} quedó confirmada.`;
    const diff = String(fd.get("difference") ?? "") as "" | "ACCEPT_PARTIAL" | "ACCEPT_OVERPAID";
    const r = await run((ov, v, ctx) => confirmTransfer(ov, v, ctx, b.id, { receivedAmount, difference: diff, note: String(fd.get("note") ?? ""), reference: String(fd.get("reference") ?? ""), expectedVersion: b.version }), msg);
    if (r.ok) { onDone?.(msg); return null; }
    return { ok: false as const, message: r.error };
  };
  return (
    <div className={styles.decision}>
      {quick && b.amountDue ? (
        <ActionForm submitLabel={`Confirmar pago de ${formatMoney(b.amountDue, b.currency)} y reserva`} confirm={confirmCopy} quietSuccess onSubmit={(fd) => doConfirm(b.amountDue!, fd)} />
      ) : null}
      <details className={styles.action}>
        <summary className={`${ui.button} ${ui.buttonSmall} ${quick && b.amountDue ? ui.buttonSecondary : ""}`}>{quick && b.amountDue ? "El importe es otro…" : "Confirmar pago"}</summary>
        <ActionForm
          submitLabel="Confirmar: el dinero llegó" className={ui.stack} confirm={confirmCopy} quietSuccess
          onSubmit={async (fd) => {
            const raw = String(fd.get("receivedAmount") ?? "").trim();
            if (!/^\d{1,9}([.,]\d{1,2})?$/.test(raw)) return { ok: false, message: "Importe inválido" };
            return doConfirm(Math.round(Number(raw.replace(",", ".")) * 100), fd);
          }}
        >
          <label className={ui.field}><span className={ui.label}>Importe recibido (pesos)</span><input className={ui.input} name="receivedAmount" inputMode="decimal" required defaultValue={pesos(b.amountDue)} pattern="\d{1,9}([.,]\d{1,2})?" /></label>
          <label className={ui.field}><span className={ui.label}>N.º de operación verificado (opcional)</span><input className={ui.input} name="reference" maxLength={60} defaultValue={b.transferReference ?? ""} autoComplete="off" /><span className={ui.hint}>Un mismo número no puede confirmar dos reservas.</span></label>
          <label className={ui.field}><span className={ui.label}>Si el importe no coincide</span>
            <select className={ui.select} name="difference" defaultValue="">
              <option value="">El importe coincide</option>
              <option value="ACCEPT_PARTIAL">Recibí menos: confirmar igual y registrar la diferencia</option>
              <option value="ACCEPT_OVERPAID">Recibí más: confirmar y devolver la diferencia</option>
            </select>
          </label>
          <label className={ui.field}><span className={ui.label}>Nota (opcional)</span><input className={ui.input} name="note" maxLength={300} /></label>
        </ActionForm>
      </details>
      <details className={styles.action}>
        <summary className={`${ui.button} ${ui.buttonSmall} ${ui.buttonDanger}`}>Rechazar</summary>
        <ActionForm
          submitLabel="Rechazar reserva" variant="danger" className={ui.stack} quietSuccess
          confirm={{ title: `¿Rechazar ${b.code}?`, body: "El horario quedará libre y se avisará al jugador con el motivo (simulado).", confirmLabel: "Sí, rechazar" }}
          onSubmit={async (fd) => {
            const msg = `Reserva ${b.code} rechazada. El horario quedó libre.`;
            const r = await run((ov, v, ctx) => rejectTransfer(ov, v, ctx, b.id, String(fd.get("reason") ?? ""), b.version, fd.get("moneyReceived") === "on" ? { received: true, amount: Math.round(Number(String(fd.get("moneyAmount") ?? "0").replace(",", ".")) * 100) || undefined } : undefined), msg);
            if (r.ok) { onDone?.(msg); return null; }
            return { ok: false, message: r.error };
          }}
        >
          <label className={ui.field}><span className={ui.label}>Motivo (lo ve el jugador)</span><input className={ui.input} name="reason" required minLength={3} maxLength={300} placeholder="No recibimos la transferencia" /></label>
          <label className={ui.field} style={{ flexDirection: "row", gap: "0.5rem", alignItems: "center" }}><input type="checkbox" name="moneyReceived" /><span>Recibí dinero igual (queda una incidencia para gestionar la devolución)</span></label>
          <label className={ui.field}><span className={ui.label}>Importe recibido (pesos, opcional)</span><input className={ui.input} name="moneyAmount" inputMode="decimal" /></label>
        </ActionForm>
      </details>
    </div>
  );
}
