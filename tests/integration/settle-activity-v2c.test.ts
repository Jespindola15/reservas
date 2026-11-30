import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { withTenant } from "@/lib/db/tenant-context";
import { hasPermission } from "@/modules/access/authorize";
import { getBookingPayments, paidTotalsByBooking, recordPayment, settleBalance, voidPayment } from "@/modules/booking/payments";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { financialState, operationalState } from "@/modules/booking/states";
import { getActivity, listFinishedWithBalance, resolvePeriod } from "@/modules/dashboard/activity";
import { getFinance } from "@/modules/dashboard/finance";
import { DateTime } from "luxon";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, TZ, type Fixture } from "../support/fixtures";

/**
 * V2 etapa C: "Marcar como totalmente pagado" sobre el servicio de pagos de la etapa B,
 * y la actividad diaria según fecha del turno (proyectado, finalizado, abonado, saldo).
 * Precios del fixture: 90 min nocturnos = $ 1.350 (135.000 centavos).
 */
const opts = { now: NOW };
let f: Fixture;
let actor: { type: "USER"; userId: string };
const key = () => `settle-${randomUUID()}`;
const local = (date: string, hhmm: string) => DateTime.fromISO(`${date}T${hhmm}`, { zone: TZ }).toJSDate();

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("c2v");
  const u = await makeUser("dueno@c2v.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
});

async function booking(hhmm: string, n: number, courtId = f.court.id, date = DAY) {
  const { booking: b } = await createBooking(f.ctx, onlineInput(courtId, at(date, hhmm), 90, n), publicActor, opts);
  expect(b.status).toBe("CONFIRMED");
  return b;
}

describe("Marcar como totalmente pagado", () => {
  it("registra exactamente el saldo calculado por el servidor y deja la reserva pagada", async () => {
    const b = await booking("20:00", 1);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "TRANSFER", amount: "400" }, actor);
    const r = await settleBalance(f.ctx, { bookingId: b.id, method: "CASH", expectedDue: 95_000, idempotencyKey: key() }, actor);
    expect(r).toMatchObject({ replayed: false, amount: 95_000 });
    const pay = await getBookingPayments(f.ctx, b.id);
    expect(pay.balance).toMatchObject({ total: 135_000, paid: 135_000, due: 0 });
    expect(pay.payments.at(-1)).toMatchObject({ kind: "PAYMENT", method: "CASH", amount: 95_000 });
    const log = await owner.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "booking.payment.settled" } });
    expect(log.actorUserId).toBe(actor.userId);
    expect(log.metadata).toMatchObject({ amount: 95_000, method: "CASH", dueBefore: 95_000 });
    const totals = await withTenant(f.ctx, (tx) => paidTotalsByBooking(tx, f.tenant.id, [b.id]));
    expect(financialState(135_000, totals.get(b.id)!, "CONFIRMED")).toMatchObject({ key: "PAID", deposit: 40_000, extra: 95_000, due: 0 });
  });

  it("sin pagos previos cobra el total; los pagos parciales siguen funcionando", async () => {
    const a = await booking("20:00", 1);
    await settleBalance(f.ctx, { bookingId: a.id, method: "TRANSFER", expectedDue: 135_000, idempotencyKey: key() }, actor);
    expect((await getBookingPayments(f.ctx, a.id)).balance.due).toBe(0);
    const b = await booking("18:00", 2);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: "300" }, actor);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "500" }, actor);
    const r = await settleBalance(f.ctx, { bookingId: b.id, method: "CASH", expectedDue: 55_000, idempotencyKey: key() }, actor);
    expect(r.amount).toBe(55_000);
  });

  it("una reserva ya pagada no registra nada; si el saldo cambió, tampoco", async () => {
    const b = await booking("20:00", 1);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "1350" }, actor);
    await expect(settleBalance(f.ctx, { bookingId: b.id, method: "CASH", expectedDue: 1, idempotencyKey: key() }, actor)).rejects.toMatchObject({ code: "BOOKING_ALREADY_PAID" });
    const c = await booking("18:00", 2);
    // La pantalla mostraba $ 1.350, pero otra persona registró una seña de $ 300 entretanto.
    await recordPayment(f.ctx, { bookingId: c.id, kind: "DEPOSIT", method: "CASH", amount: "300" }, actor);
    await expect(settleBalance(f.ctx, { bookingId: c.id, method: "CASH", expectedDue: 135_000, idempotencyKey: key() }, actor)).rejects.toMatchObject({ code: "BALANCE_CHANGED" });
    expect((await getBookingPayments(f.ctx, c.id)).payments).toHaveLength(1);
  });

  it("reintentos con la misma clave no duplican; dos cobros simultáneos registran uno solo", async () => {
    const b = await booking("20:00", 1);
    const k = key();
    const rs = await Promise.all(Array.from({ length: 4 }, () => settleBalance(f.ctx, { bookingId: b.id, method: "CASH", expectedDue: 135_000, idempotencyKey: k }, actor)));
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await owner.bookingPayment.count({ where: { bookingId: b.id } })).toBe(1);

    const c = await booking("18:00", 2);
    const both = await Promise.allSettled([
      settleBalance(f.ctx, { bookingId: c.id, method: "CASH", expectedDue: 135_000, idempotencyKey: key() }, actor),
      settleBalance(f.ctx, { bookingId: c.id, method: "TRANSFER", expectedDue: 135_000, idempotencyKey: key() }, actor),
    ]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = both.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(["BOOKING_ALREADY_PAID", "BALANCE_CHANGED"]).toContain(rejected.reason.code);
    expect((await getBookingPayments(f.ctx, c.id)).balance).toMatchObject({ paid: 135_000, due: 0 });
  });

  it("no aplica a inasistencias, canceladas, pendientes ni reservas sin precio", async () => {
    const past = await createBooking(f.ctx, { ...onlineInput(f.court.id, local("2030-03-04", "10:00"), 60, 3), source: "MANUAL" as const }, actor, { now: local("2030-03-04", "08:30") });
    await changeBookingStatus(f.ctx, { bookingId: past.booking.id, to: "NO_SHOW", expectedVersion: past.booking.version }, actor, { now: local("2030-03-04", "11:30") });
    const cancelled = await booking("20:00", 1);
    await changeBookingStatus(f.ctx, { bookingId: cancelled.id, to: "CANCELLED", reason: "lluvia", expectedVersion: cancelled.version }, actor, opts);
    const noPrice = await booking("18:00", 2);
    await owner.booking.update({ where: { id: noPrice.id }, data: { priceAmount: null } });
    for (const id of [past.booking.id, cancelled.id, noPrice.id]) {
      await expect(settleBalance(f.ctx, { bookingId: id, method: "CASH", expectedDue: 1, idempotencyKey: key() }, actor)).rejects.toMatchObject({ code: "SETTLE_NOT_ALLOWED" });
    }
    expect(await owner.bookingPayment.count()).toBe(0);
  });

  it("aislamiento, permisos y validación del servidor", async () => {
    const b = await booking("20:00", 1);
    const g = await makeTenant("otroc2v");
    await expect(settleBalance(g.ctx, { bookingId: b.id, method: "CASH", expectedDue: 135_000, idempotencyKey: key() }, actor)).rejects.toMatchObject({ code: "BOOKING_NOT_FOUND" });
    for (const bad of [{ expectedDue: 0 }, { expectedDue: -5 }, { idempotencyKey: "x" }, { method: "BITCOIN" }]) {
      await expect(settleBalance(f.ctx, { bookingId: b.id, method: "CASH", expectedDue: 135_000, idempotencyKey: key(), ...bad } as never, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(await owner.bookingPayment.count()).toBe(0);
    // Registrar: dueño, administrador y personal. Anular: solo dueño y administrador.
    expect(["OWNER", "ADMIN", "STAFF"].map((r) => hasPermission(r as never, "payment.record"))).toEqual([true, true, true]);
    expect(hasPermission("STAFF", "payment.void")).toBe(false);
  });
});

describe("Estados derivados", () => {
  it("operativo según la hora; financiero según lo registrado (el tiempo nunca registra dinero)", () => {
    const b = { status: "CONFIRMED", startsAt: local(DAY, "20:00"), endsAt: local(DAY, "21:30"), expiresAt: null };
    expect(operationalState(b, local(DAY, "19:59"))).toBe("CONFIRMED");
    expect(operationalState(b, local(DAY, "20:00"))).toBe("IN_PROGRESS");
    expect(operationalState(b, local(DAY, "21:30"))).toBe("FINISHED");
    expect(operationalState({ ...b, status: "PENDING", expiresAt: local(DAY, "10:00") }, local(DAY, "10:01"))).toBe("EXPIRED");
    expect(operationalState({ ...b, status: "NO_SHOW" }, local(DAY, "23:00"))).toBe("NO_SHOW");
    const t = (deposits: number, payments: number, refunds = 0) => ({ deposits, payments, refunds, net: deposits + payments - refunds });
    expect(financialState(4_000_000, t(0, 0), "CONFIRMED")).toMatchObject({ key: "UNPAID", due: 4_000_000, enforceable: true });
    expect(financialState(4_000_000, t(1_000_000, 0), "CONFIRMED")).toMatchObject({ key: "DEPOSIT", deposit: 1_000_000, due: 3_000_000 });
    expect(financialState(4_000_000, t(1_000_000, 500_000), "CONFIRMED")).toMatchObject({ key: "PARTIAL", deposit: 1_000_000, extra: 500_000, due: 2_500_000 });
    expect(financialState(4_000_000, t(1_000_000, 3_000_000), "COMPLETED")).toMatchObject({ key: "PAID", due: 0 });
    expect(financialState(4_000_000, t(1_000_000, 0), "NO_SHOW")).toMatchObject({ key: "DEPOSIT", enforceable: false });
    expect(financialState(null, t(0, 0), "CONFIRMED")).toMatchObject({ key: "NO_PRICE", due: null });
  });

  it("períodos rápidos en la zona del complejo (cambio de día a medianoche local)", () => {
    // 2030-03-06 02:30 UTC = 05/03 23:30 en Buenos Aires: "hoy" sigue siendo el 5.
    const late = new Date("2030-03-06T02:30:00Z");
    expect(resolvePeriod({ periodo: "hoy" }, TZ, late)).toMatchObject({ from: "2030-03-05", to: "2030-03-05", days: 1 });
    expect(resolvePeriod({ periodo: "ayer" }, TZ, late)).toMatchObject({ from: "2030-03-04", to: "2030-03-04" });
    expect(resolvePeriod({ periodo: "semana" }, TZ, late)).toMatchObject({ from: "2030-03-04", to: "2030-03-10", days: 7 });
    expect(resolvePeriod({ periodo: "semana-anterior" }, TZ, late)).toMatchObject({ from: "2030-02-25", to: "2030-03-03" });
    expect(resolvePeriod({ periodo: "mes" }, TZ, late)).toMatchObject({ from: "2030-03-01", to: "2030-03-31" });
    expect(resolvePeriod({ periodo: "mes-anterior" }, TZ, late)).toMatchObject({ from: "2030-02-01", to: "2030-02-28" });
    expect(resolvePeriod({ periodo: "anio" }, TZ, late)).toMatchObject({ from: "2030-01-01", to: "2030-12-31", days: 365 });
    expect(resolvePeriod({ desde: "2030-03-20", hasta: "2030-03-10" }, TZ, late)).toMatchObject({ preset: "rango", from: "2030-03-10", to: "2030-03-20" });
    const long = resolvePeriod({ periodo: "rango", desde: "2029-01-01", hasta: "2030-12-31" }, TZ, late);
    expect(long.days).toBe(366);
    expect(long.error).toMatch(/366/);
    expect(resolvePeriod({ periodo: "x'; drop" }, TZ, late).preset).toBe("hoy");
  });
});

describe("Actividad diaria según fecha del turno", () => {
  it("proyectado, finalizado, abonado y saldo a lo largo del día, sin duplicar ingresos", async () => {
    const b1 = await booking("18:00", 1); // termina 19:30
    const b2 = await booking("19:30", 2); // 19:30 a 21:00
    const b3 = await booking("23:30", 3, f.court2.id); // cruza la medianoche: es del día 5
    const b4 = await booking("21:00", 4); // se cancela con seña retenida
    // Seña de b1 cobrada el 1/3 (días antes del turno); b3 pagado completo; b4 con seña y cancelada.
    await recordPayment(f.ctx, { bookingId: b1.id, kind: "DEPOSIT", method: "TRANSFER", amount: "300" }, actor);
    await recordPayment(f.ctx, { bookingId: b3.id, kind: "PAYMENT", method: "CASH", amount: "1350" }, actor);
    await recordPayment(f.ctx, { bookingId: b4.id, kind: "DEPOSIT", method: "CASH", amount: "100" }, actor);
    await owner.bookingPayment.updateMany({ where: { bookingId: b1.id }, data: { paidAt: local("2030-03-01", "10:00") } });
    await owner.bookingPayment.updateMany({ where: { bookingId: { in: [b3.id, b4.id] } }, data: { paidAt: local(DAY, "12:00") } });
    await changeBookingStatus(f.ctx, { bookingId: b4.id, to: "CANCELLED", reason: "lluvia", expectedVersion: b4.version }, actor, opts);

    const day = { from: DAY, to: DAY };
    // 20:00: terminó b1, b2 está en curso.
    let a = await getActivity(f.ctx, TZ, day, {}, local(DAY, "20:00"));
    expect(a.totals).toMatchObject({
      billable: 3, projected: 405_000, finished: 1, finishedValue: 135_000, finishedDue: 105_000, finishedPaidFull: 0,
      inProgress: 1, paid: 30_000 + 135_000, due: 105_000 + 135_000, closed: 1, closedPaid: 10_000,
    });
    // 02:00 del día siguiente: los tres terminaron (b3, que cruzó la medianoche, sigue siendo del día 5).
    const after = local("2030-03-06", "02:00");
    a = await getActivity(f.ctx, TZ, day, {}, after);
    expect(a.totals).toMatchObject({ finished: 3, finishedValue: 405_000, finishedDue: 105_000 + 135_000, finishedPaidFull: 1 });
    expect((await getActivity(f.ctx, TZ, { from: "2030-03-06", to: "2030-03-06" }, {}, after)).totals.projected).toBe(0);

    // Se cobra el saldo de b1: el valor finalizado no cambia; abonado sube y saldo baja (no se duplica).
    await settleBalance(f.ctx, { bookingId: b1.id, method: "CASH", expectedDue: 105_000, idempotencyKey: key() }, actor);
    a = await getActivity(f.ctx, TZ, day, {}, after);
    expect(a.totals).toMatchObject({ finishedValue: 405_000, paid: 405_000 - 135_000, finishedDue: 135_000, finishedPaidFull: 2 });

    // Perspectiva de cobros por fecha de pago: la seña está el 1/3, no el 5/3.
    const marzo1 = await getFinance(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-01" }, after);
    expect(marzo1.total).toBe(30_000);
    const marzo5 = await getFinance(f.ctx, TZ, { from: DAY, to: DAY }, after);
    expect(marzo5.total).toBe(135_000 + 10_000);

    // Inasistencia: sale de lo facturable; lo cobrado se ve aparte y no genera deuda.
    await changeBookingStatus(f.ctx, { bookingId: b2.id, to: "NO_SHOW", expectedVersion: b2.version }, actor, { now: after });
    a = await getActivity(f.ctx, TZ, day, {}, after);
    expect(a.totals).toMatchObject({ billable: 2, projected: 270_000, noShow: 1, noShowValue: 135_000, noShowPaid: 0, due: 0 });

    // Anular un pago se refleja en el acto.
    const pay = await getBookingPayments(f.ctx, b3.id);
    await voidPayment(f.ctx, pay.payments[0]!.id, actor);
    a = await getActivity(f.ctx, TZ, day, {}, after);
    expect(a.totals).toMatchObject({ paid: 135_000, due: 135_000, finishedDue: 135_000 });
  });

  it("finalizados con saldo: lista corta, total completo; filtros por cancha y deporte; otro complejo aparte", async () => {
    await owner.court.update({ where: { id: f.court2.id }, data: { sport: "FOOTBALL_5" } });
    const a = await booking("18:00", 1);
    const b = await booking("20:00", 2, f.court2.id);
    await recordPayment(f.ctx, { bookingId: a.id, kind: "DEPOSIT", method: "CASH", amount: "350" }, actor);
    const g = await makeTenant("otroc2v");
    await createBooking(g.ctx, onlineInput(g.court.id, at(DAY, "20:00")), publicActor, opts);
    const after = local("2030-03-06", "09:00");
    const all = await listFinishedWithBalance(f.ctx, TZ, { from: DAY, to: DAY }, {}, after, 1);
    expect(all).toMatchObject({ count: 2, amount: 100_000 + 135_000 });
    expect(all.rows).toHaveLength(1);
    const padel = await listFinishedWithBalance(f.ctx, TZ, { from: DAY, to: DAY }, { sport: "PADEL" }, after);
    expect(padel.rows.map((r) => r.id)).toEqual([a.id]);
    const c2 = await getActivity(f.ctx, TZ, { from: DAY, to: DAY }, { courtId: f.court2.id }, after);
    expect(c2.totals).toMatchObject({ billable: 1, projected: 135_000 });
    expect(b.id).toBeTruthy();
    // Antes de que terminen, no hay recordatorio.
    expect((await listFinishedWithBalance(f.ctx, TZ, { from: DAY, to: DAY }, {}, local(DAY, "18:30"))).count).toBe(0);
  });

  it("agrega más de 500 turnos sin límite de filas y muestra los días vacíos en cero", async () => {
    const customer = await owner.customer.create({ data: { tenantId: f.tenant.id, name: "Masivo", phone: "1100000000", contactKey: "p:1100000000" } });
    const base = local("2030-04-01", "00:00").getTime();
    const rows = Array.from({ length: 540 }, (_, i) => {
      const startsAt = new Date(base + i * 60 * 60_000);
      return {
        tenantId: f.tenant.id, courtId: i % 2 ? f.court.id : f.court2.id, customerId: customer.id, code: `M${String(i).padStart(7, "0")}`,
        status: "CONFIRMED" as const, source: "MANUAL" as const, startsAt, endsAt: new Date(startsAt.getTime() + 60 * 60_000), durationMinutes: 60,
        priceAmount: 1_000, currency: "ARS", customerName: "Masivo",
      };
    });
    await owner.booking.createMany({ data: rows });
    const a = await getActivity(f.ctx, TZ, { from: "2030-03-31", to: "2030-04-30" }, {}, local("2030-05-01", "00:00"));
    expect(a.totals).toMatchObject({ billable: 540, projected: 540_000, finished: 540, due: 540_000 });
    expect(a.days).toHaveLength(31);
    expect(a.days[0]).toMatchObject({ day: "2030-03-31", billable: 0 });
    const list = await listFinishedWithBalance(f.ctx, TZ, { from: "2030-04-01", to: "2030-04-30" }, {}, local("2030-05-01", "00:00"), 20);
    expect(list).toMatchObject({ count: 540, amount: 540_000 });
    expect(list.rows).toHaveLength(20);
  });
});
