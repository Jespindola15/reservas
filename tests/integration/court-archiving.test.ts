import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as bookRoute } from "@/app/api/public/[slug]/bookings/route";
import { GET as availRoute } from "@/app/api/public/[slug]/availability/route";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/db/prisma";
import { getCalendar } from "@/modules/booking/admin-queries";
import { getDayAvailability } from "@/modules/booking/availability";
import { createBlock, createBooking, rescheduleBooking } from "@/modules/booking/service";
import { createSeries, previewSeries } from "@/modules/booking/series";
import { getStats } from "@/modules/dashboard/stats";
import { createCourt, deleteCourt, setCourtActive } from "@/modules/courts/service";
import { getPublicTenantProfile } from "@/modules/tenant/public";
import { DAY, NOW, TZ, appRole, at, makeTenant, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

const opts = { now: NOW };
const admin = { type: "USER" as const, userId: null };
const ORIGIN = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}
const manual = (courtId: string, start: Date, n: number) => ({
  ...onlineInput(courtId, start, 90, n),
  customer: { name: `Cliente ${n}`, phone: `11 4000-${String(n).padStart(4, "0")}` },
  source: "MANUAL" as const,
});

let f: Fixture;
let g: Fixture;

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("arch-a");
  g = await makeTenant("arch-b");
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

const publicCourtIds = async (fx: Fixture) => {
  const res = await getPublicTenantProfile(fx.tenant.slug);
  return res.courts.map((c) => c.id);
};
const slotsOf = async (fx: Fixture) => (await getDayAvailability(fx.ctx, { operatingDate: DAY, durationMinutes: 60 }, opts)).courts.map((c) => c.id);

describe("archivado de canchas: el backend impide reservas nuevas", () => {
  it("una cancha nueva activa aparece públicamente; archivada desaparece del perfil y de los turnos", async () => {
    const c = await createCourt(f.ctx, { name: "Nueva", sport: "PADEL", description: "", capacity: 4, allowedDurations: [60], slotStepMinutes: 30, basePrice: 1000 }, admin);
    expect(await publicCourtIds(f)).toContain(c.id);
    await setCourtActive(f.ctx, c.id, false, admin);
    expect(await publicCourtIds(f)).not.toContain(c.id);
    expect(await slotsOf(f)).not.toContain(c.id);
    // restaurar la devuelve
    await setCourtActive(f.ctx, c.id, true, admin);
    expect(await publicCourtIds(f)).toContain(c.id);
  });

  it("bloquea reserva online, manual, reprogramación a la cancha, serie y bloqueo", async () => {
    const live = await createBooking(f.ctx, onlineInput(f.court2.id, at(DAY, "10:00")), publicActor, opts);
    await setCourtActive(f.ctx, f.court.id, false, admin);
    await expectCode(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00"), 90, 2), publicActor, opts), "COURT_NOT_FOUND");
    await expectCode(createBooking(f.ctx, manual(f.court.id, at(DAY, "19:00"), 3), admin, opts), "COURT_NOT_FOUND");
    await expectCode(
      rescheduleBooking(f.ctx, { bookingId: live.booking.id, expectedVersion: live.booking.version, startsAt: at(DAY, "11:00"), durationMinutes: 60, courtId: f.court.id }, admin, opts),
      "COURT_NOT_FOUND",
    );
    const serie = { courtId: f.court.id, startsOn: DAY, endsOn: "2030-03-26", startTime: "19:00", durationMinutes: 60, customer: { name: "Fijo", phone: "11 4000-9999" } };
    await expectCode(previewSeries(f.ctx, serie, opts), "COURT_NOT_FOUND");
    await expectCode(createSeries(f.ctx, serie, admin, opts), "COURT_NOT_FOUND");
    expect(await owner.bookingSeries.count({ where: { courtId: f.court.id } })).toBe(0);
    await expectCode(createBlock(f.ctx, { courtId: f.court.id, startsAt: at(DAY, "20:00"), endsAt: at(DAY, "22:00"), reason: "x" }, admin, opts), "COURT_NOT_FOUND");
    expect(await owner.booking.count({ where: { courtId: f.court.id } })).toBe(0);
  });

  it("vía HTTP directa (API pública) también rechaza la cancha archivada", async () => {
    await setCourtActive(f.ctx, f.court.id, false, admin);
    const body = { ...onlineInput(f.court.id, at(DAY, "19:00")), startsAt: at(DAY, "19:00").toISOString() };
    const res = await bookRoute(
      new Request(`${ORIGIN}/api/public/arch-a/bookings`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "203.0.113.77" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ slug: "arch-a" }) },
    );
    expect(res.ok).toBe(false);
    expect((await res.json()).error.code).toBe("COURT_NOT_FOUND");
    expect(await owner.booking.count({ where: { courtId: f.court.id } })).toBe(0);
    const av = await availRoute(new Request(`${ORIGIN}/api/public/arch-a/availability?date=${DAY}&duration=60`), { params: Promise.resolve({ slug: "arch-a" }) });
    const txt = JSON.stringify(await av.json());
    expect(txt).not.toContain(f.court.id);
  });

  it("una pestaña abierta antes del archivado no puede confirmar la reserva", async () => {
    // El jugador "vio" el turno libre…
    const before = await slotsOf(f);
    expect(before).toContain(f.court.id);
    // …el dueño archiva…
    await setCourtActive(f.ctx, f.court.id, false, admin);
    // …y la confirmación posterior es rechazada por el servidor.
    await expectCode(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00")), publicActor, opts), "COURT_NOT_FOUND");
  });

  it("carrera: el archivado en curso espera/bloquea a la reserva y nunca queda una reserva posterior", async () => {
    // Transacción del archivado abierta (sin confirmar): la reserva debe esperarla y fallar al reanudar.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const ready = new Promise<void>((r) => (started = r));
    const archiving = owner.$transaction(async (tx) => {
      await tx.court.update({ where: { id: f.court.id }, data: { isActive: false } });
      started();
      await gate;
    });
    await ready;
    const booking = createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00")), publicActor, opts);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await archiving;
    await expectCode(booking, "COURT_NOT_FOUND");
    expect(await owner.booking.count({ where: { courtId: f.court.id } })).toBe(0);
  });

  it("carrera masiva: toda reserva exitosa es anterior al archivado y después no entra ninguna", async () => {
    const attempts = Array.from({ length: 6 }, (_, i) =>
      createBooking(f.ctx, onlineInput(f.court.id, at(DAY, `${18 + Math.floor(i / 2)}:${i % 2 ? "30" : "00"}`), 60, 10 + i), publicActor, opts).then(
        () => "ok",
        (e: unknown) => (e instanceof AppError ? e.code : "ERR"),
      ),
    );
    const archive = setCourtActive(f.ctx, f.court.id, false, admin);
    const results = await Promise.all([...attempts, archive.then(() => "archived")]);
    expect(results.filter((r) => !["ok", "archived", "COURT_NOT_FOUND", "SLOT_UNAVAILABLE"].includes(r))).toEqual([]);
    const before = await owner.booking.count({ where: { courtId: f.court.id } });
    await expectCode(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "21:00"), 60, 99), publicActor, opts), "COURT_NOT_FOUND");
    expect(await owner.booking.count({ where: { courtId: f.court.id } })).toBe(before);
  });
});

describe("archivado: historial, turnos futuros y restauración", () => {
  it("conserva reservas futuras, historial en estadísticas y las muestra en el calendario; nada se cancela ni borra", async () => {
    const future = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00")), publicActor, opts);
    const paid = await owner.booking.update({ where: { id: future.booking.id }, data: { status: "COMPLETED" }, select: { id: true } });
    const pending = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "21:00"), 60, 2), publicActor, opts);
    await setCourtActive(f.ctx, f.court.id, false, admin);

    const rows = await owner.booking.findMany({ where: { courtId: f.court.id }, select: { id: true, status: true } });
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === paid.id)!.status).toBe("COMPLETED");
    expect(rows.find((r) => r.id === pending.booking.id)!.status).not.toBe("CANCELLED");

    const cal = await getCalendar(f.ctx, TZ, { date: DAY, days: 1 }, NOW);
    const col = cal.courts.find((c) => c.id === f.court.id);
    expect(col).toBeTruthy();
    expect(col!.name).toContain("archivada");
    expect(cal.windows[0]!.courts.find((w) => w.courtId === f.court.id)!.windows).toEqual([]);
    expect(cal.bookings.filter((b) => b.courtId === f.court.id)).toHaveLength(2);

    const st = await getStats(f.ctx, TZ, { period: "custom", from: DAY, to: DAY }, new Date("2030-03-10T12:00:00Z"));
    expect(st.stats.courts.map((c) => c.id)).toContain(f.court.id);

    // Sin turnos en la ventana, la archivada no ocupa columna.
    const empty = await getCalendar(f.ctx, TZ, { date: "2030-03-20", days: 1 }, NOW);
    expect(empty.courts.map((c) => c.id)).not.toContain(f.court.id);
  });

  it("al restaurar vuelve a ofrecer turnos respetando las reservas existentes", async () => {
    await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00")), publicActor, opts);
    await setCourtActive(f.ctx, f.court.id, false, admin);
    await setCourtActive(f.ctx, f.court.id, true, admin);
    const day = await getDayAvailability(f.ctx, { operatingDate: DAY, durationMinutes: 90 }, opts);
    const c = day.courts.find((x) => x.id === f.court.id)!;
    expect(c.slots.find((s) => s.startsAt === at(DAY, "19:00").toISOString())!.available).toBe(false);
    expect(c.slots.some((s) => s.available)).toBe(true);
    await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "21:00"), 90, 5), publicActor, opts);
  });

  it("no se puede borrar una cancha con historial (se conserva)", async () => {
    await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "19:00")), publicActor, opts);
    await setCourtActive(f.ctx, f.court.id, false, admin);
    await expectCode(deleteCourt(f.ctx, f.court.id, admin), "COURT_HAS_HISTORY");
  });

  it("archivar en un complejo no afecta a otros complejos", async () => {
    await setCourtActive(f.ctx, f.court.id, false, admin);
    expect(await publicCourtIds(g)).toEqual(expect.arrayContaining([g.court.id, g.court2.id]));
    await createBooking(g.ctx, onlineInput(g.court.id, at(DAY, "19:00"), 90, 7), publicActor, opts);
    // y la cancha de otro complejo sigue inaccesible desde este contexto
    await expectCode(setCourtActive(f.ctx, g.court.id, false, admin), "COURT_NOT_FOUND");
  });
});
