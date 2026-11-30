import ui from "@/components/ui.module.css";
import { formatMoney } from "@/modules/booking/pricing";
import { OPERATIONAL_LABEL, type Financial, type OperationalKey } from "@/modules/booking/states";
import { PAYMENT_STATUS_LABEL } from "./StatusBadge";

const OP_CLASS: Record<OperationalKey, string> = {
  PENDING: "badgePENDING", CONFIRMED: "badgeCONFIRMED", IN_PROGRESS: "badgeCONFIRMED", FINISHED: "badgeCOMPLETED",
  CANCELLED: "badgeCANCELLED", EXPIRED: "badgeEXPIRED", REJECTED: "badgeREJECTED", NO_SHOW: "badgeNO_SHOW",
};

/**
 * Los dos estados de una reserva, separados y siempre con texto (nunca solo color):
 *  1. Operativo: Pendiente, Confirmada, En curso, Finalizada, Cancelada, Vencida, Rechazada, No se presentó.
 *     Si está pendiente por una transferencia, se dice cuál es el paso (esperando / informada).
 *  2. Financiero: Sin pagos, Seña abonada, Pago parcial, Totalmente pagada, con el saldo cuando corresponde.
 */
export function BookingStates({ state, paymentStatus, money, currency, compact = false }: {
  state: OperationalKey;
  paymentStatus?: string | null;
  money: Financial;
  currency: string;
  compact?: boolean;
}) {
  const transferStep = state === "PENDING" && paymentStatus && PAYMENT_STATUS_LABEL[paymentStatus] && paymentStatus !== "VERIFIED" ? paymentStatus : null;
  const opLabel = transferStep ? PAYMENT_STATUS_LABEL[transferStep]! : OPERATIONAL_LABEL[state];
  const opClass = transferStep ? `badge${transferStep}` : OP_CLASS[state];
  return (
    <span className={ui.badges}>
      <span className={`${ui.badge} ${ui[opClass] ?? ""}`}>{opLabel}</span>
      <MoneyBadge money={money} currency={currency} compact={compact} />
    </span>
  );
}

export function MoneyBadge({ money, currency, compact = false }: { money: Financial; currency: string; compact?: boolean }) {
  const m = (c: number) => formatMoney(c, currency);
  if (!money.enforceable) {
    // Canceladas, vencidas, inasistencias y pendientes: solo se informa lo efectivamente cobrado.
    return money.paid > 0 ? <span className={ui.moneyBadge}>Cobrado {m(money.paid)}</span> : null;
  }
  if (money.key === "PAID") return <span className={`${ui.moneyBadge} ${ui.moneyPaid}`}>Totalmente pagada</span>;
  if (money.key === "NO_PRICE") return <span className={ui.moneyBadge}>Precio a confirmar</span>;
  const due = money.due ?? 0;
  const head = money.key === "UNPAID" ? "Sin pagos" : money.key === "DEPOSIT" ? "Seña abonada" : "Pago parcial";
  return <span className={`${ui.moneyBadge} ${ui.moneyDue}`}>{head}{compact ? "" : ` · saldo ${m(due)}`}</span>;
}
