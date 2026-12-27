import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { AppError } from "@/lib/errors";
import { getBookingPayments, recordPayment } from "@/modules/booking/payments";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { DAY, NOW, at, appRole, key, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

let f: Fixture;
let actor: { type: "USER"; userId: string };
let bookingId: string;
beforeEach(async () => {
  await resetDb();
  f = await makeTenant("cancel-pay");
  const u = await makeUser("d@cancel-pay.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
  const { booking } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00"), 60, 1), publicActor, { now: NOW });
  bookingId = booking.id;
  const row = await owner.booking.findUniqueOrThrow({ where: { id: bookingId } });
  await changeBookingStatus(f.ctx, { bookingId, to: "CANCELLED", reason: "aviso", expectedVersion: row.version }, actor, { now: NOW });
});
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });

describe("cobro sobre una reserva cancelada", () => {
  it("sin confirmación explícita no se registra nada; con ella sí", async () => {
    const pay = { bookingId, kind: "PAYMENT" as const, method: "CASH" as const, amount: "100", note: "cargo por cancelación" };
    await expect(recordPayment(f.ctx, { ...pay, idempotencyKey: key() }, actor)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "PAYMENT_ON_CANCELLED_CONFIRM");
    expect(await owner.bookingPayment.count({ where: { bookingId } })).toBe(0);
    await recordPayment(f.ctx, { ...pay, idempotencyKey: key(), confirmClosed: true }, actor);
    expect((await getBookingPayments(f.ctx, bookingId)).payments).toHaveLength(1);
  });
  it("la devolución de lo ya cobrado no necesita confirmación", async () => {
    await recordPayment(f.ctx, { bookingId, kind: "PAYMENT", method: "CASH", amount: "100", idempotencyKey: key(), confirmClosed: true }, actor);
    await recordPayment(f.ctx, { bookingId, kind: "REFUND", method: "CASH", amount: "100", idempotencyKey: key() }, actor);
    expect((await getBookingPayments(f.ctx, bookingId)).balance.paid).toBe(0);
  });
});
