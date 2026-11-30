/**
 * Estados DERIVADOS de una reserva (V2 etapa C). No se guardan: se calculan con el estado
 * persistido, las fechas y los pagos registrados, así cualquier corrección posterior se refleja sola.
 *
 *  - Operativo: qué pasa con el turno (pendiente, confirmado, en curso, finalizado…).
 *  - Financiero: cuánto se registró como cobrado respecto del precio (sin pagos, seña, parcial, pagada).
 *
 * El paso del tiempo cambia el estado operativo (un turno confirmado pasa a "Finalizado" al terminar),
 * pero NUNCA registra dinero: el estado financiero solo cambia cuando alguien registra un pago.
 */

export type OperationalKey = "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "FINISHED" | "CANCELLED" | "EXPIRED" | "REJECTED" | "NO_SHOW";
export type FinancialKey = "NO_PRICE" | "UNPAID" | "DEPOSIT" | "PARTIAL" | "PAID";

export const OPERATIONAL_LABEL: Record<OperationalKey, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmada",
  IN_PROGRESS: "En curso",
  FINISHED: "Finalizada",
  CANCELLED: "Cancelada",
  EXPIRED: "Vencida",
  REJECTED: "Rechazada",
  NO_SHOW: "No se presentó",
};

export const FINANCIAL_LABEL: Record<FinancialKey, string> = {
  NO_PRICE: "Precio a confirmar",
  UNPAID: "Sin pagos",
  DEPOSIT: "Seña abonada",
  PARTIAL: "Pago parcial",
  PAID: "Totalmente pagada",
};

/** Estados que cuentan como turno realizado o a realizarse (los que se facturan). */
export const BILLABLE_STATUSES = ["CONFIRMED", "COMPLETED"] as const;

export function operationalState(b: { status: string; startsAt: Date; endsAt: Date; expiresAt?: Date | null }, now: Date = new Date()): OperationalKey {
  switch (b.status) {
    case "PENDING":
      return b.expiresAt && b.expiresAt <= now ? "EXPIRED" : "PENDING";
    case "CONFIRMED":
      if (b.endsAt <= now) return "FINISHED";
      if (b.startsAt <= now) return "IN_PROGRESS";
      return "CONFIRMED";
    case "COMPLETED":
      return "FINISHED";
    case "CANCELLED":
    case "EXPIRED":
    case "REJECTED":
    case "NO_SHOW":
      return b.status;
    default:
      return "PENDING";
  }
}

/** Totales de pagos de una reserva (centavos). net = señas + pagos − devoluciones. */
export type PaidTotals = { deposits: number; payments: number; refunds: number; net: number };
export const NO_PAYMENTS: PaidTotals = { deposits: 0, payments: 0, refunds: 0, net: 0 };

export type Financial = {
  key: FinancialKey;
  label: string;
  price: number | null;
  paid: number;
  /** Seña abonada: neto de lo registrado como seña (devoluciones se descuentan primero de los pagos). */
  deposit: number;
  /** Pagos adicionales a la seña. */
  extra: number;
  /** Saldo hasta el precio (0 si está pagada; null si no hay precio). */
  due: number | null;
  /** Si el saldo es exigible: no lo es en inasistencias (no hay política de cargo) ni en reservas cerradas. */
  enforceable: boolean;
};

export function financialState(price: number | null, t: PaidTotals, status: string): Financial {
  const paid = t.net;
  const extra = Math.max(0, t.payments - t.refunds);
  const deposit = Math.max(0, paid - extra);
  const due = price === null ? null : Math.max(0, price - paid);
  const enforceable = (BILLABLE_STATUSES as readonly string[]).includes(status);
  let key: FinancialKey;
  if (paid <= 0) key = price === null ? "NO_PRICE" : "UNPAID";
  else if (price !== null && paid >= price) key = "PAID";
  else if (t.payments === 0) key = "DEPOSIT";
  else key = "PARTIAL";
  return { key, label: FINANCIAL_LABEL[key], price, paid: Math.max(0, paid), deposit, extra, due, enforceable };
}

/** ¿Se puede ofrecer "Marcar como totalmente pagado"? (El servidor lo vuelve a validar.) */
export function canSettle(f: Financial): boolean {
  return f.enforceable && f.due !== null && f.due > 0;
}
