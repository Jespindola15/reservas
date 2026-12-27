"use client";

import type { DemoBooking } from "@/demo/types";
import ui from "@/components/ui.module.css";
import { formatMoney } from "@/modules/booking/pricing";
import styles from "./detail.module.css";
import { useFmt } from "./kit";

/** Muestra el comprobante adjunto: la imagen del jugador o, si es de ejemplo, una ficha dibujada con los datos de la reserva. */
export function ReceiptView({ b, tz }: { b: DemoBooking; tz: string }) {
  const { dt } = useFmt(tz, b.currency);
  const r = b.receipt;
  if (!r) return null;
  if (r.sample) {
    return (
      <div className={styles.sampleReceipt} data-testid="receipt-sample" role="img" aria-label={`Comprobante de ejemplo de ${b.transferPayerName ?? b.customerName}`}>
        <strong>Banco Ficticio</strong>
        <span className={ui.faint}>Transferencia realizada</span>
        <span className={styles.sampleAmount}>{formatMoney(b.amountDue, b.currency)}</span>
        <dl><dt>Titular</dt><dd>{b.transferPayerName ?? b.customerName}</dd><dt>Fecha</dt><dd>{dt(b.transferReportedAt ?? r.uploadedAt)}</dd><dt>N.º de operación</dt><dd>{b.transferReference ?? "—"}</dd></dl>
        <em>COMPROBANTE DE EJEMPLO · FICTICIO · NO ES UN PAGO REAL</em>
      </div>
    );
  }
  return (
    <a href={r.dataUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir el comprobante en una pestaña nueva">
      {/* eslint-disable-next-line @next/next/no-img-element -- imagen local de la demo (data URL) */}
      <img src={r.dataUrl} alt={`Comprobante de transferencia de ${b.customerName}`} data-testid="receipt-image" />
    </a>
  );
}
