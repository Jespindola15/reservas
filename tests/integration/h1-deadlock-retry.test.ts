import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { AppError } from "@/lib/errors";
import { isTransientTxConflict } from "@/lib/db/errors";
import { prisma } from "@/lib/db/prisma";
import { createBooking, withTransientRetry } from "@/modules/booking/service";
import { NOW, TZ, appRole, at, makeTenant, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

/**
 * H-1 (QA 30/11/2026): con un turno retenido por una solicitud YA VENCIDA y dos pedidos simultáneos,
 * una de las transacciones caía por deadlock (40P01 → P2034) y el cliente recibía HTTP 500.
 * Corrección: reintento acotado de la operación completa; 409 solo ante conflicto comprobado.
 */
const opts = { now: NOW };
const day = (n: number) => DateTime.fromJSDate(NOW, { zone: TZ }).plus({ days: n }).toFormat("yyyy-MM-dd");
const pg = (code: string) => ({ meta: { driverAdapterError: { cause: { originalCode: code } } } });
const p2034 = Object.assign(new Error("Transaction failed due to a write conflict or a deadlock"), { code: "P2034" });

describe("clasificación del error transitorio", () => {
  it("40P01, 40001 y P2034 son transitorios; el resto (incluida la exclusión 23P01) no", () => {
    expect(isTransientTxConflict(pg("40P01"))).toBe(true);
    expect(isTransientTxConflict(pg("40001"))).toBe(true);
    expect(isTransientTxConflict(p2034)).toBe(true);
    expect(isTransientTxConflict(pg("23P01"))).toBe(false);
    expect(isTransientTxConflict(pg("23505"))).toBe(false);
    expect(isTransientTxConflict(new Error("otro"))).toBe(false);
    expect(isTransientTxConflict(null)).toBe(false);
  });
});

describe("withTransientRetry (determinista)", () => {
  it("reintenta la operación completa y devuelve el resultado cuando el conflicto cede", async () => {
    const fn = vi.fn().mockRejectedValueOnce(p2034).mockRejectedValueOnce(pg("40P01")).mockResolvedValue("ok");
    await expect(withTransientRetry("t", fn)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("un error que no es transitorio NO se reintenta ni se disfraza", async () => {
    const boom = new AppError("SLOT_UNAVAILABLE");
    const fn = vi.fn().mockRejectedValue(boom);
    await expect(withTransientRetry("t", fn)).rejects.toBe(boom);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("si el conflicto persiste y el turno NO está comprobadamente ocupado → 503 recuperable (nunca 409)", async () => {
    const fn = vi.fn().mockRejectedValue(p2034);
    await expect(withTransientRetry("t", fn, async () => {})).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "TEMPORARILY_BUSY" && e.status === 503);
    expect(fn).toHaveBeenCalledTimes(6);
  });

  it("si el conflicto persiste pero el turno está comprobadamente ocupado → 409", async () => {
    const fn = vi.fn().mockRejectedValue(p2034);
    await expect(
      withTransientRetry("t", fn, async () => {
        throw new AppError("SLOT_UNAVAILABLE");
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "SLOT_UNAVAILABLE");
  });
});

let f: Fixture;
beforeEach(async () => {
  await resetDb();
  f = await makeTenant("h1-retry", { requiresApproval: true });
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

async function round(n: number, d: number, hhmm: string) {
  const start = at(day(d), hhmm);
  const held = await createBooking(f.ctx, onlineInput(f.court.id, start, 60, 900 + d), publicActor, opts);
  await owner.$executeRaw`UPDATE bookings SET expires_at = now() - interval '1 minute' WHERE id = ${held.booking.id}::uuid`;
  const results = await Promise.allSettled(Array.from({ length: n }, (_, i) => createBooking(f.ctx, onlineInput(f.court.id, start, 60, 1000 + d * 20 + i), publicActor, opts)));
  const wins = results.filter((r) => r.status === "fulfilled").length;
  const errs = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason);
  // Todo rechazo debe ser un conflicto de disponibilidad comprobado: jamás 500, P2034 ni 503 con turno libre.
  for (const e of errs) expect(e).toSatisfy((x: unknown) => x instanceof AppError && x.code === "SLOT_UNAVAILABLE");
  expect(wins).toBe(1);
  const active = await owner.booking.count({ where: { courtId: f.court.id, startsAt: start, status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] } } });
  expect(active).toBe(1);
  expect((await owner.booking.findUniqueOrThrow({ where: { id: held.booking.id } })).status).toBe("EXPIRED");
  const rows = await owner.$queryRaw<{ orphans: number }[]>`
    SELECT (SELECT count(*) FROM bookings b WHERE b.status IN ('PENDING','CONFIRMED','COMPLETED','NO_SHOW') AND NOT EXISTS (SELECT 1 FROM court_allocations a WHERE a.booking_id = b.id))::int
         + (SELECT count(*) FROM court_allocations a WHERE a.booking_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.id = a.booking_id AND b.status IN ('PENDING','CONFIRMED','COMPLETED','NO_SHOW')))::int AS orphans`;
  expect(rows[0]!.orphans).toBe(0);
}

describe("S11: turno retenido por una solicitud vencida + pedidos simultáneos", () => {
  it("2 pedidos × 30 rondas: siempre 1 ganadora, el resto 409; sin 500, sin huérfanas, turno vencido liberado", async () => {
    for (let r = 0; r < 30; r++) await round(2, 1 + (r % 15), r < 15 ? "10:00" : "11:00");
  }, 120_000);

  it("10 pedidos × 6 rondas: mismo resultado", async () => {
    for (let r = 0; r < 6; r++) await round(10, 1 + r, "19:00");
  }, 120_000);
});
