import { ActionForm } from "@/components/ActionForm";
import ui from "@/components/ui.module.css";
import type { ActionResult } from "@/lib/actions";
import { formatMoney } from "@/modules/booking/pricing";
import styles from "./TransferDecision.module.css";

type Action = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

const pesos = (cents: number | null) => (cents === null ? "" : String(Math.round(cents / 100)));

/**
 * Verificar o rechazar una transferencia. Lo usan el detalle de la reserva y la lista de Transferencias,
 * así hay UNA sola definición de los formularios (mismos campos, mismos textos, misma confirmación).
 * Las acciones llegan ya ligadas (slug, reserva, versión): el servidor revalida permiso, estado y versión.
 */
export function TransferDecision({
  confirmAction, rejectAction, code, amountDue, currency, reference, quick = true,
}: {
  confirmAction: Action;
  rejectAction: Action;
  code: string;
  amountDue: number | null;
  currency: string;
  /** N.º de operación que informó el jugador (se precarga). */
  reference: string | null;
  /** Mostrar el botón de un toque «Confirmar pago y reserva» cuando se conoce el importe. */
  quick?: boolean;
}) {
  const confirmCopy = { title: `¿Confirmar ${code}?`, body: "Confirmá solo si verificaste el dinero en tu cuenta. La reserva quedará confirmada y se avisará al jugador.", confirmLabel: "Sí, verifiqué el pago" };
  return (
    <div className={styles.wrap}>
      <div className={styles.primary}>
        {quick && amountDue ? (
          // Camino corto: el importe coincide. Mismo servicio y mismas validaciones que el formulario completo.
          <ActionForm action={confirmAction} submitLabel={`Confirmar pago de ${formatMoney(amountDue, currency)} y reserva`} confirm={confirmCopy}>
            <input type="hidden" name="receivedAmount" value={pesos(amountDue)} />
            <input type="hidden" name="reference" value={reference ?? ""} />
            <input type="hidden" name="difference" value="" />
          </ActionForm>
        ) : null}
        <details className={styles.action}>
          <summary className={`${ui.button} ${ui.buttonSmall} ${quick && amountDue ? ui.buttonSecondary : ""}`}>{quick && amountDue ? "El importe es otro…" : "Confirmar pago"}</summary>
          <ActionForm action={confirmAction} submitLabel="Confirmar: el dinero llegó" className={ui.stack} confirm={confirmCopy}>
            <label className={ui.field}>
              <span className={ui.label}>Importe recibido (pesos)</span>
              <input className={ui.input} name="receivedAmount" inputMode="decimal" required defaultValue={pesos(amountDue)} pattern="\d{1,9}([.,]\d{1,2})?" />
            </label>
            <label className={ui.field}>
              <span className={ui.label}>N.º de operación verificado (opcional)</span>
              <input className={ui.input} name="reference" maxLength={60} defaultValue={reference ?? ""} autoComplete="off" />
              <span className={ui.hint}>Un mismo número no puede confirmar dos reservas.</span>
            </label>
            <label className={ui.field}>
              <span className={ui.label}>Si el importe no coincide</span>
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
          <ActionForm action={rejectAction} submitLabel="Rechazar reserva" variant="danger" className={ui.stack}
            confirm={{ title: `¿Rechazar ${code}?`, body: "El horario quedará libre y se avisará al jugador con el motivo.", confirmLabel: "Sí, rechazar" }}>
            <label className={ui.field}><span className={ui.label}>Motivo (lo ve el jugador)</span><input className={ui.input} name="reason" required minLength={3} maxLength={300} placeholder="No recibimos la transferencia" /></label>
            <label className={ui.checkbox}><input type="checkbox" name="moneyReceived" /> Recibí dinero igual (queda una incidencia para gestionar la devolución)</label>
            <label className={ui.field}><span className={ui.label}>Importe recibido (opcional)</span><input className={ui.input} name="receivedAmount" inputMode="decimal" /></label>
          </ActionForm>
        </details>
      </div>
    </div>
  );
}
