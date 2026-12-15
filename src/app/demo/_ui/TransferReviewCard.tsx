"use client";

import { hasTransferFlow, transferReviewActions, transferReviewHint, transferReviewKey, TRANSFER_REVIEW_LABEL } from "@/modules/booking/transfer-review";
import { INCIDENT_LABEL } from "@/demo/domain/incidents";
import type { DemoBooking } from "@/demo/types";
import { useDemo } from "../_state/DemoProvider";
import styles from "./detail.module.css";
import { BASE, Link, ui, useFmt } from "./kit";
import { ReceiptView } from "./ReceiptView";
import { TransferDecision } from "./TransferDecision";

/** «Pago por transferencia» dentro de la reserva. Misma estructura y textos que el producto real (modelo puro compartido). */
export function TransferReviewCard({ b, balanceDue, onDone }: { b: DemoBooking; balanceDue: number | null; onDone: (message: string) => void }) {
  const { view, now } = useDemo();
  const { money: fm, dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  if (!hasTransferFlow(b)) return null;
  const key = transferReviewKey({ status: b.status, paymentStatus: b.paymentStatus, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }, now);
  const actions = transferReviewActions(key, true);
  const open = key === "AWAITING" || key === "REPORTED";
  const incidents = view.incidents.filter((i) => i.bookingId === b.id).sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
  const snap = b.transfer;
  const receipt = b.receipt;
  return (
    <section className={`${ui.card} ${open ? styles.transferOpen : ""}`} aria-labelledby="transferencia-titulo" id="transferencia" data-testid="transfer-review" data-tour="booking-transfer">
      <div className={ui.cardHeader}>
        <h2 id="transferencia-titulo">Pago por transferencia</h2>
        <span className={`${ui.badge} ${key === "VERIFIED" ? ui.badgeCONFIRMED : key === "REPORTED" ? ui.badgePENDING : ""}`} data-testid="transfer-review-state">{TRANSFER_REVIEW_LABEL[key]}</span>
      </div>
      <p className={ui.muted}>{transferReviewHint(key)}</p>
      <dl className={styles.dl}>
        <dt>Seña requerida</dt><dd><strong>{fm(b.amountDue)}</strong></dd>
        <dt>Importe verificado</dt><dd>{b.paymentReceivedAmount !== null ? fm(b.paymentReceivedAmount) : <span className={ui.faint}>Todavía no verificado</span>}</dd>
        <dt>Saldo pendiente</dt><dd>{balanceDue === null ? "Precio a confirmar" : balanceDue === 0 ? <span className={`${ui.badge} ${ui.badgeCONFIRMED}`}>Saldado</span> : b.status === "CONFIRMED" || b.status === "COMPLETED" ? <strong>{fm(balanceDue)}</strong> : <span>{fm(Math.max(0, (b.priceAmount ?? 0) - (b.amountDue ?? 0)))} <span className={ui.cellSub}>a pagar en el complejo</span></span>}</dd>
        <dt>Titular que transfiere</dt><dd>{b.transferPayerName ?? <span className={ui.faint}>El mismo jugador ({b.customerName})</span>}</dd>
        <dt>N.º de operación</dt><dd>{b.transferReference ?? <span className={ui.faint}>No informado</span>}</dd>
        <dt>Informada</dt><dd>{b.transferReportedAt ? dt(b.transferReportedAt) : <span className={ui.faint}>El jugador todavía no avisó</span>}</dd>
        {open && b.expiresAt ? (<><dt>{key === "REPORTED" ? "Plazo para revisar" : "Plazo para transferir"}</dt><dd>hasta {dt(b.expiresAt)}</dd></>) : null}
        {snap ? (<><dt>Cuenta mostrada al jugador</dt><dd>{[snap.alias, snap.cbuCvu, snap.holderName].filter(Boolean).join(" · ")} (ficticia)</dd></>) : null}
        {b.paymentVerifiedAt ? (<><dt>Verificada</dt><dd>{dt(b.paymentVerifiedAt)}{b.paymentReference ? ` · ref. ${b.paymentReference}` : ""}</dd></>) : null}
        {key === "REJECTED" && b.cancelReason ? (<><dt>Motivo del rechazo</dt><dd>{b.cancelReason}</dd></>) : null}
      </dl>

      <div className={styles.receipt}>
        <h3>Comprobante</h3>
        {receipt ? (
          <>
            <ReceiptView b={b} tz={view.tenant.timezone} />
            <p className={ui.faint}>{receipt.sample ? "Comprobante de ejemplo (ficticio). " : ""}Adjuntado por el jugador el {dt(receipt.uploadedAt)}. Es solo un dato para revisar: no acredita el pago.</p>
          </>
        ) : (
          <p className={ui.muted} data-testid="receipt-none">El jugador no adjuntó comprobante. Podés verificar igual con el n.º de operación y el importe.</p>
        )}
      </div>

      {incidents.length ? (
        <div className={styles.receipt}>
          <h3>Incidencias de pago</h3>
          <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {incidents.map((i) => (
              <li key={i.id}>
                <strong>{INCIDENT_LABEL[i.kind]}</strong> · {i.status === "OPEN" ? "Abierta" : "Cerrada"}
                <div className={ui.faint}>{dt(i.createdAt)}{i.amount ? ` · ${fm(i.amount)}` : ""}{i.notes ? ` · ${i.notes}` : ""}</div>
              </li>
            ))}
          </ul>
          <p><Link href={`${BASE}/transferencias?reserva=${b.id}`}>Gestionar en Transferencias</Link></p>
        </div>
      ) : null}

      {actions.verify ? <TransferDecision b={b} onDone={onDone} /> : null}
      <p className={ui.faint} style={{ marginBottom: 0 }}>
        Todos los pagos de esta reserva están en <a href="#pagos">Pagos y señas</a>. <Link href={`${BASE}/transferencias?reserva=${b.id}`}>Ver en Transferencias</Link>
      </p>
    </section>
  );
}
