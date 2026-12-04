import { DateTime } from "luxon";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createBooking } from "@/modules/booking/service";
import { recordPayment } from "@/modules/booking/payments";
import { getDayAvailability } from "@/modules/booking/availability";
import { getStats } from "@/modules/dashboard/stats";
import { setCourtActive } from "@/modules/courts/service";
import { NOW, TZ, appRole, at, makeTenant, onlineInput, owner, publicActor, resetDb } from "../support/fixtures";

const A = new Date("2031-01-01T12:00:00Z"); // "ahora" de las estadísticas
const admin = { type: "USER" as const, userId: null };
const APR = { period: "custom", from: "2030-04-01", to: "2030-04-30" }; // 30 días
const loc = (date: string, hhmm = "00:00", zone = TZ) => DateTime.fromISO(`${date}T${hhmm}`, { zone }).toJSDate();

beforeEach(resetDb);
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

type Court = { id: string };
async function tenant(slug: string, nCourts: number, opts: { tz?: string; open?: number; close?: number; createdAt?: Date } = {}) {
  const t = await owner.tenant.create({ data: { slug, name: slug, timezone: opts.tz ?? TZ }, select: { id: true } });
  const courts: Court[] = [];
  for (let i = 0; i < nCourts; i++) {
    const c = await owner.court.create({
      data: { tenantId: t.id, name: `Cancha ${i + 1}`, sport: "PADEL", slotStepMinutes: 60, allowedDurations: [60], createdAt: opts.createdAt ?? new Date("2029-01-01T00:00:00Z") },
      select: { id: true },
    });
    await owner.courtScheduleRule.createMany({
      data: Array.from({ length: 7 }, (_, d) => ({ tenantId: t.id, courtId: c.id, weekday: d + 1, openMinute: opts.open ?? 540, closeMinute: opts.close ?? 1140 })), // 10 h
    });
    courts.push(c);
  }
  const customer = await owner.customer.create({ data: { tenantId: t.id, contactKey: `k-${slug}`, name: "Cliente", phone: "1111111" }, select: { id: true } });
  return { id: t.id, ctx: { tenantId: t.id, userId: null }, courts, customerId: customer.id, tz: opts.tz ?? TZ };
}
type T = Awaited<ReturnType<typeof tenant>>;
let seq = 0;
async function book(t: T, courtId: string, date: string, hour: number, status: "COMPLETED" | "CONFIRMED" = "COMPLETED") {
  const startsAt = DateTime.fromISO(`${date}T00:00`, { zone: t.tz }).plus({ hours: hour }).toJSDate();
  await owner.booking.create({
    data: {
      tenantId: t.id, courtId, customerId: t.customerId, code: `S${String(++seq).padStart(7, "0")}`, status, source: "MANUAL", startsAt,
      endsAt: new Date(startsAt.getTime() + 3600_000), durationMinutes: 60, priceAmount: 100000, currency: "ARS", customerName: "Cliente", customerPhone: "1111111", idempotencyKey: `idem-${seq}`,
    },
  });
}
const audit = (t: T, courtId: string, action: "court.deactivated" | "court.activated", at: Date) =>
  owner.auditLog.create({ data: { tenantId: t.id, actorType: "USER", action, entityType: "court", entityId: courtId, createdAt: at } });
const archive = async (t: T, courtId: string, at: Date, isActiveNow = false) => {
  await audit(t, courtId, "court.deactivated", at);
  if (!isActiveNow) await owner.court.update({ where: { id: courtId }, data: { isActive: false } });
};
const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `2030-04-${String(from + i).padStart(2, "0")}`);
const stats = async (t: T, range: { period: string; from?: string; to?: string; date?: string } = APR) => (await getStats(t.ctx, t.tz, range, A)).stats;
function assertFinite(x: unknown, path = "stats") {
  if (typeof x === "number") expect(Number.isFinite(x), `${path} no es finito`).toBe(true);
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) assertFinite(v, `${path}.${k}`);
}

describe("capacidad y ocupación con canchas archivadas (matemática exacta)", () => {
  it("A — 4 canchas x 10 h x 30 días; una se archiva al final del día 15: 1200 h → 1050 h, 840 h reservadas, 80 %", async () => {
    const t = await tenant("cap-a", 4);
    const [c1, c2, c3, c4] = t.courts as [Court, Court, Court, Court];
    // 8 turnos de 1 h por cancha activa y día (840 h dentro de los períodos activos)
    for (const c of [c1, c2, c3]) for (const d of days(1, 30)) for (let h = 9; h < 17; h++) await book(t, c.id, d, h);
    for (const d of days(1, 15)) for (let h = 9; h < 17; h++) await book(t, c4.id, d, h);
    // Compromisos posteriores al archivado en la cancha archivada: cuentan como reservas, no como ocupación.
    for (const d of days(20, 22)) await book(t, c4.id, d, 10, "CONFIRMED");
    const before = await stats(t);
    expect(before.occupancy).toEqual({ openMinutes: 72000, bookedMinutes: 50400 + 180, pct: 70 }); // sin archivar: 1200 h
    await archive(t, c4.id, loc("2030-04-16")); // fin del día 15
    const s = await stats(t);
    expect(s.occupancy.openMinutes).toBe(1050 * 60);
    expect(s.occupancy.bookedMinutes).toBe(840 * 60);
    expect(s.occupancy.pct).toBe(80);
    expect(s.bookings.active).toBe(840 + 3); // los compromisos futuros siguen contando como reservas
    const k4 = s.courts.find((c) => c.id === c4.id)!;
    expect(k4).toMatchObject({ bookings: 123, minutes: 123 * 60, occupancyPct: 80, capacityReliable: true }); // 120 h / 150 h
    assertFinite(s);
  });

  it("B — activa 10 días, archivada 10, activa 10: 200 h de capacidad y 50 % con 100 h reservadas", async () => {
    const t = await tenant("cap-b", 1);
    const c = t.courts[0]!;
    await audit(t, c.id, "court.deactivated", loc("2030-04-11"));
    await audit(t, c.id, "court.activated", loc("2030-04-21"));
    for (const d of [...days(1, 10), ...days(21, 30)]) for (let h = 9; h < 14; h++) await book(t, c.id, d, h); // 5 h/día x 20 = 100 h
    for (const h of [9, 10, 11]) await book(t, c.id, "2030-04-15", h); // turnos dentro del hueco archivado
    const s = await stats(t);
    expect(s.occupancy).toEqual({ openMinutes: 200 * 60, bookedMinutes: 100 * 60, pct: 50 });
    expect(s.bookings.active).toBe(103);
    expect(s.courts[0]!.occupancyPct).toBe(50);
  });

  it("C — archivada durante todo el período: capacidad 0, sin NaN/Infinity y con su historial conservado", async () => {
    const t = await tenant("cap-c", 1);
    const c = t.courts[0]!;
    for (const d of days(1, 3)) await book(t, c.id, d, 10);
    const feb = { period: "custom", from: "2030-03-01", to: "2030-03-31" };
    await book(t, c.id, "2030-03-10", 10);
    await book(t, c.id, "2030-03-10", 11);
    const marBefore = await stats(t, feb);
    await archive(t, c.id, loc("2030-04-01"));
    const s = await stats(t);
    expect(s.occupancy).toMatchObject({ openMinutes: 0, bookedMinutes: 0, pct: null });
    expect(s.bookings.active).toBe(3);
    expect(s.money.projected).toBe(300000);
    assertFinite(s);
    expect(s.courts[0]).toMatchObject({ occupancyPct: null, bookings: 3 });
    // El historial de un período anterior al archivado no cambia.
    // (`archived` refleja el estado actual de la cancha, no el historial: se excluye de la comparación)
    const noArch = (x: Awaited<ReturnType<typeof stats>>) => ({ ...x, courts: x.courts.map(({ archived: _a, ...c }) => c) });
    expect(noArch(await stats(t, feb))).toEqual(noArch(marBefore));
    // Archivada antes del período y sin turnos: no aporta capacidad ni aparece.
    const may = await stats(t, { period: "custom", from: "2030-05-01", to: "2030-05-31" });
    expect(may.occupancy).toMatchObject({ openMinutes: 0, pct: null });
    expect(may.courts).toEqual([]);
  });

  it("D — cinco ciclos de archivado/restauración (y uno dentro de la misma jornada) suman exactamente los intervalos activos", async () => {
    const t = await tenant("cap-d", 1);
    const c = t.courts[0]!;
    const off: [number, number][] = [[4, 5], [8, 9], [12, 13], [16, 17], [20, 21]]; // 5 ciclos, 2 días cada uno
    for (const [a, b] of off) {
      await audit(t, c.id, "court.deactivated", loc(`2030-04-${String(a).padStart(2, "0")}`));
      await audit(t, c.id, "court.activated", loc(`2030-04-${String(b + 1).padStart(2, "0")}`));
    }
    // sexto ciclo, misma jornada: 12:00 a 15:00 (ventana 09:00–19:00) → 3 h menos
    await audit(t, c.id, "court.deactivated", loc("2030-04-25", "12:00"));
    await audit(t, c.id, "court.activated", loc("2030-04-25", "15:00"));
    const s = await stats(t);
    expect(s.occupancy.openMinutes).toBe((20 * 600) - 180); // 20 días activos x 10 h - 3 h
    expect(s.courts[0]!.capacityReliable).toBe(true);
    // Cada intervalo, por separado, también es exacto.
    expect((await stats(t, { period: "custom", from: "2030-04-01", to: "2030-04-03" })).occupancy.openMinutes).toBe(3 * 600);
    expect((await stats(t, { period: "custom", from: "2030-04-04", to: "2030-04-05" })).occupancy.openMinutes).toBe(0);
    expect((await stats(t, { period: "custom", from: "2030-04-24", to: "2030-04-26" })).occupancy.openMinutes).toBe(3 * 600 - 180);
    expect((await stats(t, { period: "day", date: "2030-04-25" })).occupancy.openMinutes).toBe(600 - 180);
    expect((await stats(t, { period: "week", date: "2030-04-02" })).occupancy.openMinutes).toBe(5 * 600); // lun 1 a dom 7: activa 1, 2, 3, 6 y 7 (4 y 5 archivada)
  });

  it("cancha creada durante el período: capacidad solo desde su alta", async () => {
    const t = await tenant("cap-new", 1, { createdAt: loc("2030-04-11") });
    expect((await stats(t)).occupancy.openMinutes).toBe(20 * 600);
  });

  it("zona horaria y ventanas que cruzan medianoche: se intersecta en instantes reales", async () => {
    for (const tz of ["America/Argentina/Buenos_Aires", "Asia/Tokyo", "America/Mexico_City"]) {
      await resetDb();
      const t = await tenant(`cap-tz-${tz.slice(-5).toLowerCase().replace(/[^a-z]/g, "")}`, 1, { tz, open: 1080, close: 1560 }); // 18:00–02:00
      const c = t.courts[0]!;
      await archive(t, c.id, loc("2030-04-16", "01:00", tz)); // a mitad de la ventana del día 15
      const s = await stats(t);
      expect(s.occupancy.openMinutes, tz).toBe(15 * 480 - 60); // 15 ventanas de 8 h, la última cortada a 7 h
    }
  });

  it("horarios distintos por cancha y días cerrados se respetan dentro de los intervalos activos", async () => {
    const t = await tenant("cap-hours", 2);
    const [c1, c2] = t.courts as [Court, Court];
    await owner.courtScheduleRule.deleteMany({ where: { courtId: c2.id } });
    await owner.courtScheduleRule.createMany({ data: Array.from({ length: 7 }, (_, d) => ({ tenantId: t.id, courtId: c2.id, weekday: d + 1, openMinute: 600, closeMinute: 780 })) }); // 3 h
    await owner.scheduleException.create({ data: { tenantId: t.id, courtId: null, date: new Date("2030-04-10T00:00:00Z"), kind: "CLOSED", reason: "feriado" } });
    await archive(t, c2.id, loc("2030-04-21")); // activa días 1–20
    const s = await stats(t);
    expect(s.occupancy.openMinutes).toBe(29 * 600 + 19 * 180); // c1: 29 días abiertos; c2: 19 días abiertos hasta el 20
    expect(c1.id).toBeTruthy();
  });

  it("auditoría incompleta: no se inventan fechas y queda marcada como no confiable", async () => {
    const t = await tenant("cap-inc", 3);
    const [a, b, c] = t.courts as [Court, Court, Court];
    await owner.court.update({ where: { id: a.id }, data: { isActive: false } }); // archivada sin ningún evento
    await owner.court.update({ where: { id: b.id }, data: { isActive: false } });
    await book(t, b.id, "2030-04-05", 10); // archivada sin eventos, pero con un turno
    await audit(t, c.id, "court.deactivated", loc("2030-04-10")); // activa pero con un archivado sin restauración
    const s = await stats(t);
    const byId = new Map(s.courts.map((k) => [k.id, k]));
    expect(byId.has(a.id)).toBe(false); // sin capacidad demostrable y sin turnos: no aporta
    expect(byId.get(b.id)).toMatchObject({ capacityReliable: false, bookings: 1 });
    expect(byId.get(c.id)).toMatchObject({ capacityReliable: false });
    assertFinite(s);
  });
});

describe("reservas futuras existentes en canchas archivadas (servicios reales)", () => {
  it("E — no se cancelan, conservan pagos, siguen gestionables y no distorsionan la ocupación", async () => {
    const f = await makeTenant("cap-e");
    const opts = { now: NOW };
    const apr = (n: number) => `2030-03-${String(n).padStart(2, "0")}`; // dentro de los 30 días de anticipación de NOW
    const MAR = { period: "custom", from: "2030-03-01", to: "2030-03-31" };
    const b1 = await createBooking(f.ctx, onlineInput(f.court.id, at(apr(10), "19:00"), 90, 1), publicActor, opts);
    const b2 = await createBooking(f.ctx, onlineInput(f.court.id, at(apr(11), "19:00"), 60, 2), publicActor, opts);
    const keep = await createBooking(f.ctx, onlineInput(f.court2.id, at(apr(10), "19:00"), 60, 3), publicActor, opts);
    await recordPayment(f.ctx, { bookingId: b1.booking.id, kind: "DEPOSIT", method: "TRANSFER", amount: 500, idempotencyKey: "pay-eeeeeeeeeeeeeeee-1" }, admin);
    const snap = async () => ({
      bookings: await owner.booking.findMany({ where: { tenantId: f.tenant.id }, orderBy: { id: "asc" }, select: { id: true, status: true, priceAmount: true, customerId: true } }),
      payments: await owner.bookingPayment.findMany({ where: { tenantId: f.tenant.id }, orderBy: { id: "asc" }, select: { id: true, kind: true, amount: true } }),
    });
    const before = await getStats(f.ctx, TZ, MAR, A);
    const dbBefore = await snap();
    await setCourtActive(f.ctx, f.court.id, false, admin); // archivado real (la auditoría registra la fecha actual, anterior a abril 2030)
    const after = await getStats(f.ctx, TZ, MAR, A);
    // Datos operativos y económicos intactos
    expect(await snap()).toEqual(dbBefore);
    expect(after.stats.money).toEqual(before.stats.money);
    expect(after.stats.bookings).toEqual(before.stats.bookings);
    expect(after.stats.customers).toEqual(before.stats.customers);
    // La ocupación solo mide la capacidad vigente: 1 cancha activa (c2) x 31 días x (4 h + 8 h)
    expect(after.stats.occupancy.openMinutes).toBe(31 * 720);
    expect(after.stats.occupancy.bookedMinutes).toBe(60); // solo el turno de la cancha activa
    expect(before.stats.occupancy.openMinutes).toBe(2 * 31 * 720); // antes de la corrección de capacidad, ambas canchas
    // No ofrece horarios nuevos, pero los compromisos siguen existiendo
    const day = await getDayAvailability(f.ctx, { operatingDate: apr(12), durationMinutes: 60 }, { now: NOW });
    expect(day.courts.map((c) => c.id)).toEqual([f.court2.id]);
    expect((await owner.booking.findUniqueOrThrow({ where: { id: b2.booking.id } })).status).not.toBe("CANCELLED");
    expect(keep.booking.id).toBeTruthy();
  });
});
