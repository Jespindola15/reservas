import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { recordPayment } from "@/modules/booking/payments";
import { bookingAccessToken, getPublicBooking, trackingUrl } from "@/modules/booking/public-access";
import { changeBookingStatus, createBooking, rescheduleBooking } from "@/modules/booking/service";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

/** V2 etapa H: casos del seguimiento privado que no cubrían las etapas anteriores. */
const opts = { now: NOW };
let f: Fixture;
let actor: { type: "USER"; userId: string };

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("seg8h");
  actor = { type: "USER", userId: (await makeUser("d@seg8h.test", { tenantId: f.tenant.id, role: "OWNER" })).id };
});
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); });

describe("seguimiento privado (V2-H)", () => {
  it("el enlace no cambia con reprogramaciones, pagos ni cambios de estado, y la vista los refleja", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    const link = trackingUrl(f.tenant.slug, b.code, b.id);
    const t = bookingAccessToken(b.id);
    // Confirmada sin pagos: abonado 0 y saldo = precio
    expect(await getPublicBooking(f.tenant.slug, b.code, t, NOW)).toMatchObject({ status: "CONFIRMED", paid: 0, balanceDue: 135_000, priceAmount: 135_000 });

    const v = (await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { version: true } })).version;
    await rescheduleBooking(f.ctx, { bookingId: b.id, startsAt: at(DAY, "18:00"), durationMinutes: 60, courtId: f.court2.id, expectedVersion: v }, actor, opts);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: "300" }, actor);
    expect(trackingUrl(f.tenant.slug, b.code, b.id)).toBe(link);
    const moved = await getPublicBooking(f.tenant.slug, b.code, t, NOW);
    expect(moved).toMatchObject({ status: "CONFIRMED", court: { name: "Cancha 2" }, durationMinutes: 60, paid: 30_000, balanceDue: 60_000, fullyPaid: false });
    expect(moved.startsAt).toEqual(at(DAY, "18:00"));

    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "600" }, actor);
    expect(await getPublicBooking(f.tenant.slug, b.code, t, NOW)).toMatchObject({ balanceDue: 0, fullyPaid: true, live: true });

    // Cancelada por el complejo: conserva lo abonado, sin saldo exigible, sin cancelar ni actualizar más
    const v2 = (await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { version: true } })).version;
    await changeBookingStatus(f.ctx, { bookingId: b.id, to: "CANCELLED", expectedVersion: v2, reason: "Lluvia" }, actor, opts);
    expect(await getPublicBooking(f.tenant.slug, b.code, t, NOW)).toMatchObject({ status: "CANCELLED", paid: 90_000, balanceDue: null, canCancel: false, live: false });
    expect(trackingUrl(f.tenant.slug, b.code, b.id)).toBe(link);
  });

  it("enlaces existentes: el token es el HMAC v1 del secreto actual (no se regenera ni depende del estado)", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 2), publicActor, opts);
    const { createHmac } = await import("node:crypto");
    const expected = createHmac("sha256", process.env.BETTER_AUTH_SECRET!).update(`turnup:booking-link:v1:${b.id}`).digest("base64url");
    expect(bookingAccessToken(b.id)).toBe(expected);
    // Código en minúsculas o con espacios sigue funcionando; un token truncado no
    await expect(getPublicBooking(f.tenant.slug, ` ${b.code.toLowerCase()} `, expected, NOW)).resolves.toMatchObject({ code: b.code });
    await expect(getPublicBooking(f.tenant.slug, b.code, expected.slice(0, 42), NOW)).rejects.toMatchObject({ code: "INVALID_LINK" });
    await expect(getPublicBooking("no-existe", b.code, expected, NOW)).rejects.toMatchObject({ code: "INVALID_LINK" });
  });
});
