import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as bookRoute } from "@/app/api/public/[slug]/bookings/route";
import { GET as availRoute } from "@/app/api/public/[slug]/availability/route";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/db/prisma";
import { getBookingDetail, listBookings } from "@/modules/booking/admin-queries";
import { getDayAvailability } from "@/modules/booking/availability";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { getBookingPayments, recordPayment } from "@/modules/booking/payments";
import { getStats } from "@/modules/dashboard/stats";
import { addCourtImage, getCourtAdmin, setCourtActive } from "@/modules/courts/service";
import { getPublicTenantProfile } from "@/modules/tenant/public";
import { DAY, NOW, TZ, appRole, at, makeTenant, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

const opts = { now: NOW };
const admin = { type: "USER" as const, userId: null };
const ORIGIN = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const AFTER = new Date("2030-03-10T12:00:00Z");
const RANGE = { period: "custom", from: "2030-03-01", to: "2030-03-31" };

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}
let f: Fixture;
let g: Fixture;
beforeEach(async () => {
  await resetDb();
  f = await makeTenant("aud-a");
  g = await makeTenant("aud-b");
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

async function seed() {
  const b1 = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "18:00"), 60, 1), publicActor, opts);
  const b2 = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 2), publicActor, opts);
  const b3 = await createBooking(f.ctx, onlineInput(f.court2.id, at(DAY, "18:00"), 60, 3), publicActor, opts);
  await owner.booking.update({ where: { id: b1.booking.id }, data: { status: "COMPLETED" } });
  await recordPayment(f.ctx, { bookingId: b1.booking.id, kind: "PAYMENT", method: "CASH", amount: 900, idempotencyKey: "pay-aaaaaaaaaaaaaaaa-1" }, admin);
  await recordPayment(f.ctx, { bookingId: b2.booking.id, kind: "DEPOSIT", method: "TRANSFER", amount: 500, idempotencyKey: "pay-aaaaaaaaaaaaaaaa-2" }, admin);
  await recordPayment(f.ctx, { bookingId: b3.booking.id, kind: "DEPOSIT", method: "CASH", amount: 100, idempotencyKey: "pay-aaaaaaaaaaaaaaaa-3" }, admin);
  return { b1, b2, b3 };
}
async function snapshot() {
  const stats = (await getStats(f.ctx, TZ, RANGE, AFTER)).stats;
  const payments = await owner.bookingPayment.findMany({ where: { tenantId: f.tenant.id }, orderBy: { id: "asc" }, select: { id: true, kind: true, amount: true, bookingId: true } });
  const bookings = await owner.booking.findMany({ where: { tenantId: f.tenant.id }, orderBy: { id: "asc" }, select: { id: true, status: true, priceAmount: true, customerId: true, courtId: true, version: true } });
  const customers = await owner.customer.count({ where: { tenantId: f.tenant.id } });
  const list = await listBookings(f.ctx, TZ, {} as never, AFTER);
  const { courts: _courts, occupancy, ...money } = stats; // la capacidad cambia a propósito al archivar (ver stats-capacity)
  return { occupancy, money, payments, bookings, customers, listTotal: (list as { total?: number }).total ?? null };
}

describe("auditoría: finanzas e historial antes/después del archivado", () => {
  it("ingresos, pagos, señas, saldos, reservas y clientes quedan idénticos tras archivar", async () => {
    await seed();
    const before = await snapshot();
    expect(before.payments).toHaveLength(3);
    await setCourtActive(f.ctx, f.court.id, false, admin);
    const after = await snapshot();
    const { occupancy: occBefore, ...restBefore } = before;
    const { occupancy: occAfter, ...restAfter } = after;
    expect(restAfter).toEqual(restBefore); // dinero, pagos, reservas y clientes idénticos
    expect(occAfter.openMinutes).toBeLessThan(occBefore.openMinutes); // la archivada ya no cuenta como capacidad
    expect(occAfter.bookedMinutes).toBeLessThanOrEqual(occBefore.bookedMinutes);
  });

  it("las reservas de una cancha archivada siguen consultables y gestionables (pago, cancelación)", async () => {
    const { b2 } = await seed();
    await setCourtActive(f.ctx, f.court.id, false, admin);
    const detail = await getBookingDetail(f.ctx, b2.booking.id);
    expect(detail.booking?.courtId ?? (detail as { courtId?: string }).courtId).toBe(f.court.id);
    // cobrar saldo sobre una reserva en cancha archivada
    await recordPayment(f.ctx, { bookingId: b2.booking.id, kind: "PAYMENT", method: "CASH", amount: 100, idempotencyKey: "pay-aaaaaaaaaaaaaaaa-9" }, admin);
    const pays = await getBookingPayments(f.ctx, b2.booking.id);
    expect(pays.payments).toHaveLength(2);
    // cancelar
    const cur = await owner.booking.findUniqueOrThrow({ where: { id: b2.booking.id } });
    await changeBookingStatus(f.ctx, { bookingId: b2.booking.id, to: "CANCELLED", expectedVersion: cur.version, reason: "prueba" }, admin, opts);
    expect((await owner.booking.findUniqueOrThrow({ where: { id: b2.booking.id } })).status).toBe("CANCELLED");
    expect(await owner.bookingPayment.count({ where: { bookingId: b2.booking.id } })).toBe(2); // pagos no se pierden
  });
});

describe("auditoría: ciclo de archivado/restauración x5", () => {
  it("5 ciclos conservan horarios, precios, imágenes y reservas; sin superposiciones", async () => {
    const sharp = (await import("sharp")).default;
    const img = new Uint8Array(await sharp({ create: { width: 400, height: 300, channels: 3, background: "#225588" } }).jpeg().toBuffer());
    await addCourtImage(f.ctx, f.court.id, img, admin);
    const base = await getCourtAdmin(f.ctx, f.court.id);
    const booked = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00"), 90, 1), publicActor, opts);
    for (let i = 1; i <= 5; i++) {
      await setCourtActive(f.ctx, f.court.id, false, admin);
      expect((await getPublicTenantProfile(f.tenant.slug)).courts.map((c) => c.id)).not.toContain(f.court.id);
      await expectCode(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "21:00"), 60, 50 + i), publicActor, opts), "COURT_NOT_FOUND");
      await setCourtActive(f.ctx, f.court.id, true, admin);
      const prof = await getPublicTenantProfile(f.tenant.slug);
      const c = prof.courts.find((x) => x.id === f.court.id)!;
      expect(c).toBeTruthy();
      expect(c.images.length).toBe(1);
      expect(c.fromPrice).not.toBeNull();
    }
    const after = await getCourtAdmin(f.ctx, f.court.id);
    expect(after.scheduleRules).toEqual(base.scheduleRules);
    expect(after.priceRules).toEqual(base.priceRules);
    expect(after.allowedDurations).toEqual(base.allowedDurations);
    expect(await owner.courtImage.count({ where: { courtId: f.court.id } })).toBe(1);
    // reserva existente respetada: ni duplicar ni superponer
    await expectCode(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:30"), 60, 70), publicActor, opts), "SLOT_UNAVAILABLE");
    await expectCode(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00"), 90, 71), publicActor, opts), "SLOT_UNAVAILABLE");
    expect((await owner.booking.findUniqueOrThrow({ where: { id: booked.booking.id } })).status).not.toBe("CANCELLED");
    expect(await owner.auditLog.count({ where: { entityId: f.court.id, action: "court.deactivated" } })).toBe(5);
    expect(await owner.auditLog.count({ where: { entityId: f.court.id, action: "court.activated" } })).toBe(5);
  });
});

describe("auditoría: aislamiento entre complejos y respuestas HTTP", () => {
  it("archivar/restaurar en un complejo no toca otro; no se puede manipular canchas ajenas", async () => {
    const gBefore = await owner.court.findMany({ where: { tenantId: g.tenant.id }, orderBy: { id: "asc" } });
    await setCourtActive(f.ctx, f.court.id, false, admin);
    await setCourtActive(f.ctx, f.court.id, true, admin);
    expect(await owner.court.findMany({ where: { tenantId: g.tenant.id }, orderBy: { id: "asc" } })).toEqual(gBefore);
    // administrador de A contra canchas de B
    await expectCode(setCourtActive(f.ctx, g.court.id, false, admin), "COURT_NOT_FOUND");
    await expectCode(setCourtActive(f.ctx, g.court.id, true, admin), "COURT_NOT_FOUND");
    await expectCode(createBooking(f.ctx, onlineInput(g.court.id, at(DAY, "19:00"), 90, 80), publicActor, opts), "COURT_NOT_FOUND");
    expect((await owner.court.findUniqueOrThrow({ where: { id: g.court.id } })).isActive).toBe(true);
    // por HTTP: slug de A con cancha de B
    const body = { ...onlineInput(g.court.id, at(DAY, "19:00")), startsAt: at(DAY, "19:00").toISOString() };
    const res = await bookRoute(new Request(`${ORIGIN}/api/public/aud-a/bookings`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "203.0.113.81" }, body: JSON.stringify(body) }), { params: Promise.resolve({ slug: "aud-a" }) });
    expect(res.status).toBe(404);
    expect(await owner.booking.count({ where: { courtId: g.court.id } })).toBe(0);
  });

  it("ninguna operación sobre cancha archivada devuelve 5xx (HTTP 4xx controlado)", async () => {
    await setCourtActive(f.ctx, f.court.id, false, admin);
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const body = { ...onlineInput(f.court.id, at(DAY, "19:00"), 90, 90 + i), startsAt: at(DAY, "19:00").toISOString() };
      const r = await bookRoute(new Request(`${ORIGIN}/api/public/aud-a/bookings`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": `203.0.113.${90 + i}` }, body: JSON.stringify(body) }), { params: Promise.resolve({ slug: "aud-a" }) });
      statuses.push(r.status);
    }
    const av = await availRoute(new Request(`${ORIGIN}/api/public/aud-a/availability?date=${DAY}&duration=60&courtId=${f.court.id}`), { params: Promise.resolve({ slug: "aud-a" }) });
    statuses.push(av.status);
    expect(statuses.every((s) => s < 500)).toBe(true);
  });

  it("disponibilidad no ofrece horarios de la archivada y sí de la activa", async () => {
    await setCourtActive(f.ctx, f.court.id, false, admin);
    const day = await getDayAvailability(f.ctx, { operatingDate: DAY, durationMinutes: 60 }, opts);
    expect(day.courts.map((c) => c.id)).toEqual([f.court2.id]);
    expect(day.courts[0]!.slots.some((s) => s.available)).toBe(true);
  });
});
