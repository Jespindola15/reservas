"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import ui from "@/components/ui.module.css";
import { formatMoney } from "@/modules/booking/pricing";
import styles from "./settle.module.css";
import { flash } from "@/components/shell/FlashHost";

import type { ActionResult } from "@/lib/actions";

const METHODS = [
  ["CASH", "Efectivo"],
  ["TRANSFER", "Transferencia"],
  ["MERCADOPAGO_MANUAL", "Mercado Pago"],
  ["CARD", "Tarjeta"],
  ["OTHER", "Otro"],
] as const;

/**
 * Botón "Marcar como totalmente pagado". Abre una confirmación breve con el importe que calculó
 * el servidor y el medio de pago (efectivo por defecto). Al confirmar, el servidor vuelve a
 * calcular el saldo con la reserva bloqueada: si cambió, no registra nada y lo avisa.
 * La clave de idempotencia evita duplicados si se toca dos veces o se reintenta.
 */
export function SettleBalance(props: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  due: number;
  currency: string;
  customerName: string;
  idempotencyKey: string;
  /** Versión corta para filas y tarjetas. */
  compact?: boolean;
}) {
  // El aviso de éxito se emite apenas responde el servidor (antes de que la página actualizada
  // deje de dibujar este botón, porque la reserva ya quedó saldada).
  const [state, formAction, pending] = useActionState(async (prev: ActionResult, fd: FormData) => {
    const r = await props.action(prev, fd);
    if (r?.ok) flash(r.message, r.whatsapp);
    return r;
  }, null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [method, setMethod] = useState<string>("CASH");
  const titleId = useId();
  const amount = formatMoney(props.due, props.currency);

  useEffect(() => {
    if (state) dialogRef.current?.close();
  }, [state]);

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={`${ui.button} ${props.compact ? `${ui.buttonSmall} ${ui.buttonSecondary}` : ""} ${styles.btn}`}
        onClick={() => dialogRef.current?.showModal()}
        disabled={pending || Boolean(state?.ok)}
        aria-label={`Marcar como totalmente pagado: registrar ${amount} de ${props.customerName}`}
      >
        {props.compact ? `Cobrar ${amount}` : "Marcar como totalmente pagado"}
      </button>
      {state && !state.ok ? (
        <p role={state.ok ? "status" : "alert"} className={`${ui.alert} ${state.ok ? ui.alertOk : ui.alertError} ${styles.msg}`}>{state.message}</p>
      ) : null}
      <dialog ref={dialogRef} className={ui.dialog} aria-labelledby={titleId}>
        <form action={formAction}>
          <h2 id={titleId}>¿Registrar el saldo de {amount}?</h2>
          <p className={ui.muted}>Se registra como pago de {props.customerName} y la reserva queda totalmente pagada.</p>
          <input type="hidden" name="expectedDue" value={props.due} />
          <input type="hidden" name="idempotencyKey" value={props.idempotencyKey} />
          <input type="hidden" name="method" value={method} />
          <fieldset className={styles.methods}>
            <legend className={ui.label}>Medio de pago</legend>
            <div className={ui.chips} role="radiogroup" aria-label="Medio de pago">
              {METHODS.map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={method === value} className={ui.chip} onClick={() => setMethod(value)}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <div className={ui.dialogActions}>
            <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => dialogRef.current?.close()}>Volver</button>
            <button type="submit" className={ui.button} disabled={pending}>
              {pending ? <span className={ui.spinner} aria-hidden /> : null}
              {pending ? "Registrando…" : `Registrar ${amount}`}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
