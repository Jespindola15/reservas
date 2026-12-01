import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { prisma } from "@/lib/db/prisma";
import { changeBookingStatus, createBooking, rescheduleBooking } from "@/modules/booking/service";
import { DAY, NOW, at, appRole, makeTenant, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

// Alcance del candado transaccional por cancha (pg_advisory_xact_lock en createBooking):
// serializa SOLO las altas de la MISMA cancha, funciona entre conexiones independientes y NO bloquea
// reprogramaciones ni cancelaciones. La restricción EXCLUDE sigue siendo la garantía de fondo.
const opts = { now: NOW };
let f: Fixture;
let other: Fixture;

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("lock-a");
  other = await makeTenant("lock-b");
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

/** Sesión independiente que retiene el candado de una cancha (misma expresión que usa la aplicación). */
async function holdCourtLock(courtId: string) {
  const c = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await c.connect();
  await c.query("SELECT pg_advisory_lock(hashtextextended($1::text, 0))", [courtId]);
  return {
    release: async () => {
      await c.query("SELECT pg_advisory_unlock(hashtextextended($1::text, 0))", [courtId]);
      await c.end();
    },
  };
}

const settledWithin = (p: Promise<unknown>, ms: number) =>
  Promise.race([p.then(() => true, () => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

describe("candado por cancha", () => {
  it("una sesión independiente que lo retiene frena las altas de ESA cancha, y no las de otra cancha ni otro complejo", async () => {
    const held = await holdCourtLock(f.court.id);
    let released = false;
    try {
      const blocked = createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
      expect(await settledWithin(blocked, 900)).toBe(false); // sigue esperando el candado
      // Otra cancha del mismo complejo y una cancha de otro complejo: no esperan.
      const t0 = Date.now();
      await createBooking(f.ctx, onlineInput(f.court2.id, at(DAY, "20:00"), 90, 2), publicActor, opts);
      await createBooking(other.ctx, onlineInput(other.court.id, at(DAY, "20:00"), 90, 3), publicActor, opts);
      expect(Date.now() - t0).toBeLessThan(5000);
      await held.release();
      released = true;
      await expect(blocked).resolves.toBeTruthy(); // al soltarlo, avanza y se crea normalmente
    } finally {
      if (!released) await held.release();
    }
  });

  it("reprogramar y cancelar NO esperan el candado de la cancha", async () => {
    const r = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    const r2 = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "22:00"), 60, 2), publicActor, opts);
    const held = await holdCourtLock(f.court.id);
    try {
      const moved = rescheduleBooking(
        f.ctx,
        { bookingId: r.booking.id, startsAt: at(DAY, "18:00"), durationMinutes: 90, expectedVersion: 1 },
        publicActor,
        opts,
      );
      const cancelled = changeBookingStatus(f.ctx, { bookingId: r2.booking.id, to: "CANCELLED", expectedVersion: 1 }, publicActor, opts);
      expect(await settledWithin(Promise.all([moved, cancelled]), 4000)).toBe(true);
      await expect(moved).resolves.toBeTruthy();
      await expect(cancelled).resolves.toBeTruthy();
    } finally {
      await held.release();
    }
  });

  it("el candado es transaccional: no queda retenido después de crear (ni tras un rechazo)", async () => {
    await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    await expect(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 2), publicActor, opts)).rejects.toBeTruthy();
    const rows = await owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_locks WHERE locktype = 'advisory'`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it("la restricción EXCLUDE sigue siendo la garantía: un INSERT directo que se superpone es rechazado sin pasar por el candado", async () => {
    await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    const err = await owner
      .$executeRaw`INSERT INTO court_allocations (id, tenant_id, court_id, booking_id, starts_at, ends_at)
        SELECT gen_random_uuid(), tenant_id, court_id, NULL, starts_at + interval '30 minutes', ends_at + interval '30 minutes' FROM court_allocations LIMIT 1`
      .then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
  });
});
