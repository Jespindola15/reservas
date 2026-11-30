import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { hasPermission } from "@/modules/access/authorize";
import { getBookingPayments, recordPayment, voidPayment } from "@/modules/booking/payments";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { FINANCE_PAGE_SIZE, getFinance } from "@/modules/dashboard/finance";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, TZ, type Fixture } from "../support/fixtures";

/**
 * V2 etapa B: totales de Finanzas sin límite de filas, pagos sin duplicados ni sobrepagos,
 * concurrencia y aislamiento entre complejos.
 */
const opts = { now: NOW };
let f: Fixture;
let actor: { type: "USER"; userId: string };
const k = (s: string) => `pago-${s}-0123456789abcdef`;

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("pb2");
  const u = await makeUser("dueno@pb2.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
});

async function booking(hhmm = "20:00", n = 1) {
  const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, hhmm), 90, n), publicActor, opts);
  return b; // 90 min desde las 18 h = $ 1.350 (135.000 centavos)
}

describe("Finanzas: totales con más de 500 movimientos", () => {
  it("suma los 546 pagos del período (no solo 500), pagina el listado y no mezcla otro complejo", async () => {
    const a = await booking("20:00", 1);
    const b = await booking("18:00", 2);
    const inRange = at("2030-03-10", "12:00");
    // 546 pagos sembrados directo en la base (la carga masiva no pasa por el tope de saldo).
    const rows = Array.from({ length: 545 }, (_, i) => ({ tenantId: f.tenant.id, bookingId: i % 2 ? a.id : b.id, kind: "PAYMENT" as const, method: (i % 3 ? "CASH" : "TRANSFER") as "CASH" | "TRANSFER", amount: 1_000 + i, paidAt: new Date(inRange.getTime() + i * 60_000) }));
    await owner.bookingPayment.createMany({ data: rows });
    await owner.bookingPayment.create({ data: { tenantId: f.tenant.id, bookingId: a.id, kind: "REFUND", method: "CASH", amount: 5_000, paidAt: inRange } });
    // Fuera del período, de otro complejo y anulado: ninguno suma.
    await owner.bookingPayment.create({ data: { tenantId: f.tenant.id, bookingId: a.id, kind: "PAYMENT", method: "CASH", amount: 999_999, paidAt: at("2030-04-02", "12:00") } });
    const g = await makeTenant("otropb2");
    const { booking: gb } = await createBooking(g.ctx, onlineInput(g.court.id, at(DAY, "20:00")), publicActor, opts);
    await owner.bookingPayment.create({ data: { tenantId: g.tenant.id, bookingId: gb.id, kind: "PAYMENT", method: "CASH", amount: 777_777, paidAt: inRange } });
    const voided = await owner.bookingPayment.create({ data: { tenantId: f.tenant.id, bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: 123_456, paidAt: inRange } });
    await voidPayment(f.ctx, voided.id, actor);

    const expected = rows.reduce((s, r) => s + r.amount, 0) - 5_000;
    const fin = await getFinance(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-31" }, NOW);
    expect(fin.movements).toBe(546);
    expect(fin.total).toBe(expected);
    expect(fin.refunds).toBe(5_000);
    expect(fin.byMethod.reduce((s, m) => s + m.amount, 0)).toBe(expected);
    expect(fin.pages).toBe(Math.ceil(546 / FINANCE_PAGE_SIZE));
    expect(fin.payments).toHaveLength(FINANCE_PAGE_SIZE);

    const last = await getFinance(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-31", page: 999 }, NOW);
    expect(last.page).toBe(fin.pages);
    expect(last.payments).toHaveLength(546 - (fin.pages - 1) * FINANCE_PAGE_SIZE);
    // Fechas invertidas se corrigen; basura en la página vuelve a la 1.
    const swapped = await getFinance(f.ctx, TZ, { from: "2030-03-31", to: "2030-03-01", page: "x'; drop" }, NOW);
    expect([swapped.from, swapped.to, swapped.page, swapped.total]).toEqual(["2030-03-01", "2030-03-31", 1, expected]);
    // El otro complejo solo ve lo suyo.
    const other = await getFinance(g.ctx, TZ, { from: "2030-03-01", to: "2030-03-31" }, NOW);
    expect([other.total, other.movements]).toEqual([777_777, 1]);
  });

  it("no mezcla monedas: lo de otra moneda se informa aparte", async () => {
    const a = await booking("20:00", 1);
    const b = await booking("18:00", 2);
    await owner.booking.update({ where: { id: b.id }, data: { currency: "USD" } });
    await owner.bookingPayment.createMany({ data: [
      { tenantId: f.tenant.id, bookingId: a.id, kind: "DEPOSIT", method: "TRANSFER", amount: 40_000, paidAt: at(DAY, "10:00") },
      { tenantId: f.tenant.id, bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: 2_500, paidAt: at(DAY, "10:00") },
    ] });
    const fin = await getFinance(f.ctx, TZ, { from: DAY, to: DAY }, NOW);
    expect(fin.currency).toBe("ARS");
    expect([fin.total, fin.deposits]).toEqual([40_000, 40_000]);
    expect(fin.otherCurrencies).toEqual([{ currency: "USD", total: 2_500, deposits: 0, payments: 2_500, refunds: 0, count: 1 }]);
  });
});

describe("Pagos: idempotencia, concurrencia y tope por saldo", () => {
  it("repetir la misma operación no duplica; la misma clave con otros datos se rechaza", async () => {
    const b = await booking();
    const input = { bookingId: b.id, kind: "DEPOSIT" as const, method: "TRANSFER" as const, amount: "400", idempotencyKey: k("a") };
    const r1 = await recordPayment(f.ctx, input, actor);
    const r2 = await recordPayment(f.ctx, input, actor);
    expect(r2).toMatchObject({ id: r1.id, replayed: true });
    expect(await owner.bookingPayment.count({ where: { bookingId: b.id } })).toBe(1);
    await expect(recordPayment(f.ctx, { ...input, amount: "500" }, actor)).rejects.toMatchObject({ code: "IDEMPOTENCY_MISMATCH" });
  });

  it("envíos simultáneos con la misma clave registran un solo pago", async () => {
    const b = await booking();
    const input = { bookingId: b.id, kind: "PAYMENT" as const, method: "CASH" as const, amount: "300", idempotencyKey: k("same") };
    const rs = await Promise.allSettled(Array.from({ length: 5 }, () => recordPayment(f.ctx, input, actor)));
    expect(rs.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await owner.bookingPayment.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it("cobros distintos simultáneos nunca superan el saldo", async () => {
    const b = await booking(); // $ 1.350
    const rs = await Promise.allSettled([
      recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "900", idempotencyKey: k("c1") }, actor),
      recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "TRANSFER", amount: "900", idempotencyKey: k("c2") }, actor),
      recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CARD", amount: "900", idempotencyKey: k("c3") }, actor),
    ]);
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of rs) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "PAYMENT_EXCEEDS_BALANCE" });
    const pay = await getBookingPayments(f.ctx, b.id);
    expect(pay.balance).toMatchObject({ total: 135_000, paid: 90_000, due: 45_000 });
  });

  it("sobrepago rechazado; el saldo exacto se acepta; una devolución vuelve a abrir saldo", async () => {
    const b = await booking();
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "TRANSFER", amount: "400" }, actor);
    await expect(recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "950.01" }, actor)).rejects.toMatchObject({ code: "PAYMENT_EXCEEDS_BALANCE" });
    const full = await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "950" }, actor);
    expect(full.balance).toMatchObject({ paid: 135_000, due: 0 });
    await expect(recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "1" }, actor)).rejects.toMatchObject({ code: "PAYMENT_EXCEEDS_BALANCE" });
    await expect(recordPayment(f.ctx, { bookingId: b.id, kind: "REFUND", method: "CASH", amount: "1350.01" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await recordPayment(f.ctx, { bookingId: b.id, kind: "REFUND", method: "CASH", amount: "100" }, actor);
    const again = await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "100" }, actor);
    expect(again.balance).toMatchObject({ paid: 135_000, due: 0 });
    // Auditoría de cada registro.
    expect(await owner.auditLog.count({ where: { entityId: b.id, action: "booking.payment.recorded" } })).toBe(4);
  });

  it("el importe y el saldo los calcula el servidor: no se aceptan importes inválidos", async () => {
    const b = await booking();
    for (const amount of ["0", "-10", "abc", "1000001"]) {
      await expect(recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    await expect(recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "10", idempotencyKey: "corta" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("otro complejo no puede registrar pagos en una reserva ajena; las claves son por complejo", async () => {
    const b = await booking();
    const g = await makeTenant("ajenopb2");
    const gu = await makeUser("dueno@ajenopb2.test", { tenantId: g.tenant.id, role: "OWNER" });
    await expect(recordPayment(g.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "10", idempotencyKey: k("x") }, { type: "USER", userId: gu.id })).rejects.toMatchObject({ code: "BOOKING_NOT_FOUND" });
    expect(await owner.bookingPayment.count({ where: { bookingId: b.id } })).toBe(0);
    const { booking: gb } = await createBooking(g.ctx, onlineInput(g.court.id, at(DAY, "20:00")), publicActor, opts);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "10", idempotencyKey: k("shared") }, actor);
    await recordPayment(g.ctx, { bookingId: gb.id, kind: "PAYMENT", method: "CASH", amount: "10", idempotencyKey: k("shared") }, { type: "USER", userId: gu.id });
    expect(await owner.bookingPayment.count({ where: { idempotencyKey: k("shared") } })).toBe(2);
  });

  it("permisos: el personal registra pagos pero no anula ni verifica transferencias", () => {
    expect(hasPermission("STAFF", "payment.record")).toBe(true);
    expect(hasPermission("STAFF", "payment.void")).toBe(false);
    expect(hasPermission("STAFF", "payments.verify")).toBe(false);
    expect(hasPermission("STAFF", "stats.read")).toBe(false);
  });

  it("pagos históricos sin clave siguen siendo válidos junto a los nuevos", async () => {
    const b = await booking();
    await owner.bookingPayment.createMany({ data: [
      { tenantId: f.tenant.id, bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: 10_000 },
      { tenantId: f.tenant.id, bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: 10_000 },
    ] });
    const r = await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "100", idempotencyKey: k("new") }, actor);
    expect(r.balance).toMatchObject({ paid: 30_000, due: 105_000 });
  });

  it("inasistencia sin política: el saldo se muestra pero no es exigible", async () => {
    const { booking: b } = await createBooking(f.ctx, { ...onlineInput(f.court.id, at("2030-03-04", "08:00"), 60, 3), source: "MANUAL" as const }, actor, { now: new Date(at("2030-03-04", "07:00")) });
    await changeBookingStatus(f.ctx, { bookingId: b.id, to: "NO_SHOW", expectedVersion: b.version }, actor, { now: NOW });
    const pay = await getBookingPayments(f.ctx, b.id);
    expect(pay.balance).toMatchObject({ paid: 0, due: b.priceAmount, enforceable: false });
  });
});
