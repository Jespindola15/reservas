import { describe, expect, it } from "vitest";
import { getBaseDataset } from "@/demo/store/store";
import { emptyOverlay, materialize } from "@/demo/store/overlay";
import { settleBalance, recordPayment, voidPayment } from "@/demo/domain/mutations";
import { activityReport, financeReport, finishedWithBalanceReport } from "@/demo/domain/reports";
import { resolvePeriod } from "@/demo/domain/periods";
import type { DemoBooking, DemoDataset, DemoPayment } from "@/demo/types";

/**
 * Fixture financiero obligatorio (Entrega 4 §5): 6 reservas de $40.000 con seña verificada de $10.000.
 * Día local 2026-12-09, zona America/Argentina/Buenos_Aires (UTC-3). Turnos de 1 h a las 10, 11, 12, 13, 14 y 15 h.
 */
const DAY = "2026-12-09";
const base0 = getBaseDataset(20260101, DAY);
const court = base0.courts.find((c) => c.isActive)!;
const cust = base0.customers[0]!;
const at = (h: number) => new Date(Date.parse(`${DAY}T${String(h).padStart(2, "0")}:00:00-03:00`)).toISOString();

function booking(i: number, over: Partial<DemoBooking> = {}): DemoBooking {
  const h = 10 + i;
  return {
    id: `fx-b${i}`, code: `FX${i}`, courtId: court.id, customerId: cust.id, status: "CONFIRMED", source: "ONLINE", origin: "DIRECT",
    startsAt: at(h), endsAt: at(h + 1), operatingDate: DAY, durationMinutes: 60, priceAmount: 4_000_000, currency: "ARS",
    customerName: cust.name, customerPhone: cust.phone, customerEmail: cust.email, notes: null, internalNotes: null, expiresAt: null,
    confirmedAt: at(8), cancelledAt: null, cancelReason: null, seriesId: null, paymentStatus: "VERIFIED", amountDue: 1_000_000,
    transferPayerName: null, transferReference: null, transferReportedAt: null, paymentVerifiedAt: at(8), paymentReceivedAmount: 1_000_000,
    createdAt: at(7), updatedAt: at(8), version: 1, ...over,
  };
}
const deposit = (i: number, paidAt = at(8)): DemoPayment => ({ id: `fx-p${i}`, bookingId: `fx-b${i}`, kind: "DEPOSIT", method: "TRANSFER", amount: 1_000_000, note: null, paidAt, recordedBy: null });

function fixture(extraB: DemoBooking[] = [], extraP: DemoPayment[] = []): DemoDataset {
  const bs = [0, 1, 2, 3, 4, 5].map((i) => booking(i));
  return { ...base0, bookings: [...bs, ...extraB], payments: [...[0, 1, 2, 3, 4, 5].map((i) => deposit(i)), ...extraP], incidents: [], series: [], exceptions: [], blocks: [] };
}
const tz = base0.tenant.timezone;
const period = (now: Date) => resolvePeriod({ periodo: "hoy" }, tz, now);
const T0 = new Date(`${DAY}T09:00:00-03:00`);   // antes del primer turno
const T1 = new Date(`${DAY}T11:30:00-03:00`);   // terminó el turno de las 10
const T_END = new Date(`${DAY}T20:00:00-03:00`);  // terminaron los seis

function snap(v: DemoDataset, now: Date) {
  const p = period(now);
  const a = activityReport(v, p, {}, now).total;
  const f = financeReport(v, p, {});
  return { projected: a.projected, finishedValue: a.finishedValue, collected: f.total, due: a.due, finished: a.finished, deposits: f.deposits };
}

describe("fixture financiero obligatorio: 6 × $40.000 con seña verificada de $10.000", () => {
  it("estado inicial: proyectado 240.000, cobrado 60.000, saldos pendientes 180.000", () => {
    const s = snap(fixture(), T0);
    expect(s).toMatchObject({ projected: 24_000_000, collected: 6_000_000, due: 18_000_000, finishedValue: 0, finished: 0, deposits: 6_000_000 });
  });

  it("al terminar el primer turno: valor terminado 40.000, cobrado 60.000 (no cambia), saldos 180.000", () => {
    const v = fixture();
    const s = snap(v, T1);
    expect(s).toMatchObject({ finished: 1, finishedValue: 4_000_000, collected: 6_000_000, due: 18_000_000 });
    const w = finishedWithBalanceReport(v, period(T1), {}, T1);
    expect(w.count).toBe(1);
    expect(w.amount).toBe(3_000_000);
  });

  it("al registrar el saldo de $30.000 del primero: cobrado 90.000, saldos 150.000, sin duplicar la seña", () => {
    const base = fixture();
    const ov = emptyOverlay();
    const p = settleBalance(ov, base, { now: T1 }, "fx-b0", "CASH");
    expect(p.amount).toBe(3_000_000);
    expect(p.kind).toBe("PAYMENT");
    const v = materialize(base, ov);
    const s = snap(v, T1);
    expect(s).toMatchObject({ collected: 9_000_000, due: 15_000_000, deposits: 6_000_000, projected: 24_000_000 });
    expect(v.payments.filter((x) => x.bookingId === "fx-b0").map((x) => x.kind).sort()).toEqual(["DEPOSIT", "PAYMENT"]);
  });

  it("tras cobrar todos los saldos: cobrado 240.000 y saldos 0", () => {
    const base = fixture();
    const ov = emptyOverlay();
    let v = base;
    for (let i = 0; i < 6; i++) {
      settleBalance(ov, v, { now: T_END }, `fx-b${i}`, i % 2 ? "TRANSFER" : "CASH");
      v = materialize(base, ov);
    }
    const s = snap(v, T_END);
    expect(s).toMatchObject({ collected: 24_000_000, due: 0, finishedValue: 24_000_000, finished: 6 });
    expect(finishedWithBalanceReport(v, period(T_END), {}, T_END).count).toBe(0);
    const f = financeReport(v, period(T_END), {});
    expect(f.byMethod.reduce((x, m) => x + m.amount, 0)).toBe(24_000_000);
    expect(f.movements).toBe(12);
  });

  it("transferencia informada sin verificar NO se cuenta como cobrada ni como proyectada", () => {
    const pending = booking(6, { id: "fx-pend", code: "FXP", status: "PENDING", paymentStatus: "TRANSFER_REPORTED", expiresAt: at(23), amountDue: 1_000_000, startsAt: at(16), endsAt: at(17) });
    const v = fixture([pending]);
    const p = period(T0);
    const a = activityReport(v, p, {}, T0).total;
    const f = financeReport(v, p, {});
    expect(a.projected).toBe(24_000_000);
    expect(a.pending).toBe(1);
    expect(f.total).toBe(6_000_000);
    expect(f.pendingReviewCount).toBe(1);
    expect(f.pendingReviewAmount).toBe(1_000_000);
  });

  it("transferencia rechazada y reserva cancelada: el dinero no verificado no entra; lo cobrado de una cancelada se informa aparte", () => {
    const rejected = booking(6, { id: "fx-rej", code: "FXR", status: "REJECTED", paymentStatus: "TRANSFER_REPORTED", startsAt: at(16), endsAt: at(17) });
    const cancelled = booking(7, { id: "fx-can", code: "FXC", status: "CANCELLED", startsAt: at(17), endsAt: at(18) });
    const v = fixture([rejected, cancelled], [{ ...deposit(7), id: "fx-p7", bookingId: "fx-can" }]);
    const a = activityReport(v, period(T0), {}, T0).total;
    expect(a.projected).toBe(24_000_000);
    expect(a.closed).toBe(2);
    expect(a.closedPaid).toBe(1_000_000);
    expect(financeReport(v, period(T0), {}).total).toBe(7_000_000);
  });

  it("fecha del turno vs fecha del pago: un pago de otro día no entra en el período del turno y viceversa", () => {
    const yesterdayPay = deposit(0, new Date(`2026-12-08T12:00:00-03:00`).toISOString());
    const v = { ...fixture(), payments: [yesterdayPay, ...fixture().payments.slice(1)] };
    const today = period(T0);
    expect(financeReport(v, today, {}).total).toBe(5_000_000); // el pago de ayer no es de hoy
    expect(activityReport(v, today, {}, T0).total.paid).toBe(6_000_000); // pero la actividad del turno de hoy sí lo incluye
    const yest = resolvePeriod({ periodo: "ayer" }, tz, T0);
    expect(financeReport(v, yest, {}).total).toBe(1_000_000);
    expect(activityReport(v, yest, {}, T0).total.billable).toBe(0);
  });

  it("pago parcial, devolución y anulación mantienen enteros y neto coherentes", () => {
    const base = fixture();
    const ov = emptyOverlay();
    const p1 = recordPayment(ov, base, { now: T1 }, "fx-b1", { kind: "PAYMENT", amount: 1_500_000, method: "CARD" })!;
    let v = materialize(base, ov);
    expect(activityReport(v, period(T1), {}, T1).total.due).toBe(18_000_000 - 1_500_000);
    recordPayment(ov, v, { now: T1 }, "fx-b1", { kind: "REFUND", amount: 500_000, method: "CASH" });
    v = materialize(base, ov);
    const f = financeReport(v, period(T1), {});
    expect(f.total).toBe(6_000_000 + 1_500_000 - 500_000);
    expect(f.refunds).toBe(500_000);
    voidPayment(ov, v, { now: T1 }, "fx-b1", p1.id);
    v = materialize(base, ov);
    expect(Number.isInteger(financeReport(v, period(T1), {}).total)).toBe(true);
  });

  it("filtro por cancha y por deporte; otras monedas no se suman", () => {
    const other = base0.courts.find((c) => c.id !== court.id && c.isActive)!;
    const usd = booking(6, { id: "fx-usd", code: "FXU", currency: "USD", courtId: other.id, startsAt: at(16), endsAt: at(17) });
    const v = fixture([usd], [{ ...deposit(6), id: "fx-p6", bookingId: "fx-usd", amount: 5_000 }]);
    const all = financeReport(v, period(T0), {});
    expect(all.total).toBe(6_000_000);
    expect(all.otherCurrencies).toEqual([{ currency: "USD", collected: 5_000, deposits: 5_000, refunds: 0 }]);
    expect(financeReport(v, period(T0), { courtId: other.id }).total).toBe(0);
    expect(financeReport(v, period(T0), { sport: court.sport }).movements).toBeGreaterThanOrEqual(1);
  });
});
