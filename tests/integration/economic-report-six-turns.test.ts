import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { prisma } from "@/lib/db/prisma";
import { AppError } from "@/lib/errors";
import { getBookingPayments, recordPayment, settleBalance, voidPayment } from "@/modules/booking/payments";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { getActivity } from "@/modules/dashboard/activity";
import { getFinance } from "@/modules/dashboard/finance";
import { DAY, TZ, appRole, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

/**
 * Reporte económico del dueño (cierre de QA): cuánto generan sus turnos por día y cuánto cobró de verdad.
 * Fixture del pedido: seis turnos confirmados de $40.000 (13 a 19 h), cada uno con seña verificada de $10.000.
 * Importes en centavos: $40.000 = 4_000_000.
 */
const P = 100;
const PRICE = 40_000 * P;
const DEPOSIT = 10_000 * P;
const day = { from: DAY, to: DAY };
const at24 = (hhmm: string, date = DAY) => at(date, hhmm);
const key = () => `eco-${randomUUID()}`;

let f: Fixture;
let actor: { type: "USER"; userId: string };
let ids: string[];
const opts = { now: DateTime.fromISO("2030-03-04T09:00", { zone: TZ }).toJSDate() };

async function openAllDay(fx: Fixture) {
  for (const court of [fx.court.id, fx.court2.id]) {
    await owner.courtScheduleRule.deleteMany({ where: { courtId: court } });
    await owner.courtPriceRule.deleteMany({ where: { courtId: court } });
    await owner.courtScheduleRule.createMany({ data: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ tenantId: fx.tenant.id, courtId: court, weekday, openMinute: 0, closeMinute: 1440 })) });
    await owner.courtPriceRule.create({ data: { tenantId: fx.tenant.id, courtId: court, durationMinutes: 60, amount: PRICE } });
  }
}

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("eco-seis");
  await openAllDay(f);
  const u = await makeUser("dueno@eco.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
  ids = [];
  for (let h = 13; h <= 18; h++) {
    const { booking } = await createBooking(f.ctx, onlineInput(f.court.id, at24(`${h}:00`), 60, h), publicActor, opts);
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.priceAmount).toBe(PRICE);
    ids.push(booking.id);
    await recordPayment(f.ctx, { bookingId: booking.id, kind: "DEPOSIT", method: "TRANSFER", amount: "10000", idempotencyKey: key() }, actor);
  }
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

const totals = async (now: Date, filters = {}) => (await getActivity(f.ctx, TZ, day, filters, now)).totals;

describe("seis turnos de $40.000 con seña de $10.000", () => {
  it("proyectado $240.000, abonado $60.000, saldo $180.000, finalizado $0 antes del primer turno", async () => {
    expect(await totals(at24("12:00"))).toMatchObject({ billable: 6, projected: 6 * PRICE, paid: 6 * DEPOSIT, due: 6 * (PRICE - DEPOSIT), finished: 0, finishedValue: 0 });
  });

  it("al finalizar cada turno el valor finalizado sube SIN inventar cobros; al cobrar solo se registra el saldo (no se suma la seña otra vez)", async () => {
    let paid = 6 * DEPOSIT;
    for (let i = 0; i < 6; i++) {
      const endOfTurn = at24(`${14 + i}:00`);
      // Pasa el tiempo: el valor finalizado sube y NADA más cambia (sin cron, sin sesión abierta, sin estado nuevo).
      let t = await totals(endOfTurn);
      expect(t).toMatchObject({ finished: i + 1, finishedValue: (i + 1) * PRICE, paid, due: 6 * PRICE - paid, projected: 6 * PRICE });
      expect(await owner.bookingPayment.count({ where: { bookingId: ids[i]! } })).toBe(1); // solo la seña
      // Marcar totalmente pagado: registra únicamente $30.000.
      const r = await settleBalance(f.ctx, { bookingId: ids[i]!, method: "CASH", expectedDue: PRICE - DEPOSIT, idempotencyKey: key() }, actor);
      expect(r).toMatchObject({ replayed: false, amount: 30_000 * P });
      paid += 30_000 * P;
      t = await totals(endOfTurn);
      expect(t).toMatchObject({ paid, due: 6 * PRICE - paid, finishedValue: (i + 1) * PRICE, finishedPaidFull: i + 1, finishedDue: 0 });
    }
    expect(await totals(at24("19:00"))).toMatchObject({ finished: 6, finishedValue: 240_000 * P, paid: 240_000 * P, due: 0, finishedPaidFull: 6 });
  });

  it("pasos intermedios del pedido: tras el 1.º → finalizado $40.000; tras cobrarlo, abonado $90.000 y saldo $150.000", async () => {
    expect(await totals(at24("14:00"))).toMatchObject({ finishedValue: 40_000 * P, paid: 60_000 * P, due: 180_000 * P });
    await settleBalance(f.ctx, { bookingId: ids[0]!, method: "CASH", expectedDue: 30_000 * P, idempotencyKey: key() }, actor);
    expect(await totals(at24("14:00"))).toMatchObject({ finishedValue: 40_000 * P, paid: 90_000 * P, due: 150_000 * P });
  });

  it("el valor finalizado se deriva del reloj: nadie conectado, ningún estado ni fila cambia", async () => {
    const before = await owner.booking.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, version: true, updatedAt: true }, orderBy: { id: "asc" } });
    const payments = await owner.bookingPayment.count();
    await totals(at24("14:00"));
    await totals(at24("19:30"));
    expect(await owner.booking.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, version: true, updatedAt: true }, orderBy: { id: "asc" } })).toEqual(before);
    expect(await owner.bookingPayment.count()).toBe(payments);
  });

  it("doble clic y reintentos: un solo movimiento de $30.000; ya pagado no registra nada; saldo cambiado tampoco", async () => {
    const k = key();
    const rs = await Promise.allSettled(Array.from({ length: 8 }, () => settleBalance(f.ctx, { bookingId: ids[0]!, method: "CASH", expectedDue: 30_000 * P, idempotencyKey: k }, actor)));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(8);
    expect(await owner.bookingPayment.count({ where: { bookingId: ids[0]!, kind: "PAYMENT" } })).toBe(1);
    await expect(settleBalance(f.ctx, { bookingId: ids[0]!, method: "CASH", expectedDue: 30_000 * P, idempotencyKey: key() }, actor)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "BOOKING_ALREADY_PAID");
    await recordPayment(f.ctx, { bookingId: ids[1]!, kind: "PAYMENT", method: "CASH", amount: "5000", idempotencyKey: key() }, actor);
    await expect(settleBalance(f.ctx, { bookingId: ids[1]!, method: "CASH", expectedDue: 30_000 * P, idempotencyKey: key() }, actor)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "BALANCE_CHANGED");
    expect((await getBookingPayments(f.ctx, ids[0]!)).balance).toMatchObject({ paid: PRICE, due: 0 });
  });

  it("pago parcial, devolución, anulación, cancelación y ausencia: nunca se duplica la seña ni se inventan ingresos", async () => {
    const later = at24("20:00");
    // Parcial: +$10.000 al turno 1 → abonado 20k; el saldo total baja 10k.
    await recordPayment(f.ctx, { bookingId: ids[0]!, kind: "PAYMENT", method: "CASH", amount: "10000", idempotencyKey: key() }, actor);
    expect(await totals(later)).toMatchObject({ paid: 6 * DEPOSIT + 10_000 * P, due: 6 * (PRICE - DEPOSIT) - 10_000 * P });
    // Devolución de $5.000 del turno 1 → neto 15k.
    await recordPayment(f.ctx, { bookingId: ids[0]!, kind: "REFUND", method: "CASH", amount: "5000", idempotencyKey: key() }, actor);
    expect(await totals(later)).toMatchObject({ paid: 6 * DEPOSIT + 5_000 * P });
    // No se puede devolver más de lo cobrado.
    await expect(recordPayment(f.ctx, { bookingId: ids[5]!, kind: "REFUND", method: "CASH", amount: "10001", idempotencyKey: key() }, actor)).rejects.toBeInstanceOf(AppError);
    // Anular la seña del turno 6 → se descuenta en el acto.
    const p6 = (await getBookingPayments(f.ctx, ids[5]!)).payments[0]!;
    await voidPayment(f.ctx, p6.id, actor);
    expect(await totals(later)).toMatchObject({ paid: 5 * DEPOSIT + 5_000 * P });
    // Cancelar el turno 5: sale de lo proyectado; su seña queda informada aparte (no es ingreso del día ni deuda).
    const b5 = (await owner.booking.findUniqueOrThrow({ where: { id: ids[4]! } }));
    await changeBookingStatus(f.ctx, { bookingId: ids[4]!, to: "CANCELLED", reason: "lluvia", expectedVersion: b5.version }, actor, { now: opts.now });
    // Ausencia del turno 4: no es deuda (no hay política de cargo) y su valor se informa aparte.
    const b4 = (await owner.booking.findUniqueOrThrow({ where: { id: ids[3]! } }));
    await changeBookingStatus(f.ctx, { bookingId: ids[3]!, to: "NO_SHOW", expectedVersion: b4.version }, actor, { now: later });
    const t = await totals(later);
    expect(t).toMatchObject({ billable: 4, projected: 4 * PRICE, closed: 1, closedPaid: DEPOSIT, noShow: 1, noShowValue: PRICE, noShowPaid: DEPOSIT });
    expect(t.paid).toBe(3 * DEPOSIT + 5_000 * P); // turnos 1,2,3 (con +10k −5k en el 1); el 4 y el 5 ya no son facturables; el 6 sin seña
    expect(t.due).toBe(t.projected - t.paid); // sin sobrecuenta ni saldo negativo
  });
});

describe("atribución: fecha del turno vs fecha de cobro vs zona horaria", () => {
  it("una seña de días anteriores suma al turno de su día y al cobro de SU fecha de pago, nunca a los dos en la misma perspectiva", async () => {
    await owner.bookingPayment.updateMany({ where: { bookingId: ids[0]! }, data: { paidAt: at24("10:00", "2030-03-01") } });
    expect((await totals(at24("20:00"))).paid).toBe(6 * DEPOSIT); // por turno: sigue contando en el día del turno
    const mar1 = await getFinance(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-01" }, at24("20:00"));
    expect(mar1.total).toBe(DEPOSIT);
    const eco = await getFinance(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-31" }, at24("20:00"));
    const hoy = await getFinance(f.ctx, TZ, day, at24("20:00"));
    expect(hoy.total).toBe(0); // las otras cinco señas se registraron "ahora" (fecha real), no el día del turno
    expect(eco.total + 0).toBeGreaterThanOrEqual(DEPOSIT);
  });

  it("zona horaria del complejo: el mismo turno cae en otro día si se mide en otra zona; el que cruza la medianoche es del día en que EMPIEZA", async () => {
    await owner.courtScheduleRule.updateMany({ where: { courtId: f.court2.id }, data: { openMinute: 720, closeMinute: 1560 } }); // abierta de 12:00 a 02:00
    const { booking } = await createBooking(f.ctx, onlineInput(f.court2.id, at24("23:30"), 60, 99), publicActor, opts);
    const arg = await getActivity(f.ctx, TZ, day, { courtId: f.court2.id }, at24("23:59"));
    expect(arg.totals.projected).toBe(PRICE);
    const next = await getActivity(f.ctx, TZ, { from: "2030-03-06", to: "2030-03-06" }, { courtId: f.court2.id }, at("2030-03-06", "10:00"));
    expect(next.totals.projected).toBe(0);
    // Mismo instante medido en Tokio (UTC+9): pertenece al día siguiente.
    const tokyo = await getActivity(f.ctx, "Asia/Tokyo", { from: "2030-03-06", to: "2030-03-06" }, { courtId: f.court2.id }, at("2030-03-07", "10:00"));
    expect(tokyo.totals.projected).toBe(PRICE);
    expect(booking.endsAt.getTime() - booking.startsAt.getTime()).toBe(3_600_000);
  });
});

describe("agregaciones completas, filtros y aislamiento", () => {
  it("más de 500 movimientos: los totales cubren TODAS las filas; el listado es lo único paginado", async () => {
    const rows = Array.from({ length: 520 }, (_, i) => ({ tenantId: f.tenant.id, bookingId: ids[i % 6]!, kind: "PAYMENT" as const, method: "CASH" as const, amount: 100, paidAt: at24("21:00", "2030-04-01") }));
    await owner.bookingPayment.createMany({ data: rows });
    const fin = await getFinance(f.ctx, TZ, { from: "2030-04-01", to: "2030-04-01" }, at24("22:00", "2030-04-02"));
    expect(fin.movements).toBe(520);
    expect(fin.total).toBe(520 * 100);
    expect(fin.pages).toBe(Math.ceil(520 / fin.pageSize));
    expect(fin.payments).toHaveLength(fin.pageSize);
    const act = await totals(at24("20:00"));
    expect(act.paid).toBe(6 * DEPOSIT + 520 * 100);
  });

  it("filtro por cancha y aislamiento entre complejos", async () => {
    const other = await makeTenant("eco-otro");
    await openAllDay(other);
    const { booking } = await createBooking(other.ctx, onlineInput(other.court.id, at24("15:00"), 60, 7), publicActor, opts);
    await settleBalance(other.ctx, { bookingId: booking.id, method: "CASH", expectedDue: PRICE, idempotencyKey: key() }, actor).catch(() => {});
    expect(await totals(at24("20:00"), { courtId: f.court.id })).toMatchObject({ billable: 6, projected: 6 * PRICE });
    expect(await totals(at24("20:00"), { courtId: f.court2.id })).toMatchObject({ billable: 0, projected: 0 });
    expect((await getActivity(other.ctx, TZ, day, {}, at24("20:00"))).totals.projected).toBe(PRICE);
    expect((await getActivity(f.ctx, TZ, day, {}, at24("20:00"))).totals.projected).toBe(6 * PRICE);
  });
});
