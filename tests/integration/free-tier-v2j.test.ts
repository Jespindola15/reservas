import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createBooking } from "@/modules/booking/service";
import { checkUsageAlerts, usageLevel } from "@/modules/jobs/runner";
import { tickStaleMs } from "@/modules/jobs/schedule";
import { reminderChoice, scheduleTimedNotifications } from "@/modules/notifications/processor";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

/** V2 etapa J: funcionamiento dentro de los planes gratuitos. */
const limit = { bytes: 1024 * 1024 * 1024 };
vi.mock("@/modules/platform/billing", async (orig) => ({ ...(await orig<typeof import("@/modules/platform/billing")>()), dbLimitBytes: () => limit.bytes }));

let f: Fixture;
const kinds = async () => (await owner.notification.findMany({ select: { kind: true } })).map((n) => n.kind).sort();

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("free7j");
  await owner.tenant.update({ where: { id: f.tenant.id }, data: { contactEmail: "dueno@free7j.test", notifyOwner: true } });
  limit.bytes = 1024 * 1024 * 1024;
});
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); });

describe("recordatorios configurables (sin migración)", () => {
  it("0 = ninguno, 1 = 24 h, 2 = 2 h, 3 o valores anteriores = ambos", () => {
    expect(reminderChoice(0)).toEqual({ h24: false, h2: false });
    expect(reminderChoice(1)).toEqual({ h24: true, h2: false });
    expect(reminderChoice(2)).toEqual({ h24: false, h2: true });
    expect(reminderChoice(3)).toEqual({ h24: true, h2: true });
    expect(reminderChoice(24)).toEqual({ h24: true, h2: true });
  });

  for (const [value, expected] of [[1, ["booking_reminder_24h"]], [2, ["booking_reminder_2h"]], [0, []], [3, ["booking_reminder_24h", "booking_reminder_2h"]]] as const) {
    it(`reminder_hours_before=${value} encola ${expected.join(" + ") || "nada"}`, async () => {
      await owner.tenant.update({ where: { id: f.tenant.id }, data: { reminderHoursBefore: value } });
      const { booking } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00")), publicActor, { now: NOW });
      const start = booking.startsAt.getTime();
      await owner.booking.update({ where: { id: booking.id }, data: { createdAt: new Date(start - 3 * 86_400_000) } });
      await owner.notification.deleteMany();
      await scheduleTimedNotifications(new Date(start - 23 * 3_600_000));
      await scheduleTimedNotifications(new Date(start - 90 * 60_000));
      expect((await kinds()).filter((k) => k.startsWith("booking_reminder"))).toEqual([...expected]);
    });
  }
});

describe("tarea cada hora y sin madrugada", () => {
  it("el resumen diario de una hora sin tarea (06) sale en la primera de la mañana, una sola vez", async () => {
    await owner.tenant.update({ where: { id: f.tenant.id }, data: { digestEnabled: true, digestHour: 6, notifyPlayers: false } });
    const local = (h: number) => new Date(`2030-03-05T${String(h).padStart(2, "0")}:05:00-03:00`);
    await scheduleTimedNotifications(local(1));
    expect(await kinds()).not.toContain("owner_digest");
    await scheduleTimedNotifications(local(7));
    await scheduleTimedNotifications(local(8));
    expect((await kinds()).filter((k) => k === "owner_digest")).toHaveLength(1);
  });

  it("salud: atraso tolerado de noche (7 h) y de día (80 min)", () => {
    expect(tickStaleMs(new Date("2030-03-05T07:00:00Z"))).toBe(7 * 3_600_000); // 04:00 en Argentina
    expect(tickStaleMs(new Date("2030-03-05T10:20:00Z"))).toBe(7 * 3_600_000); // antes de la 1.ª de la mañana
    expect(tickStaleMs(new Date("2030-03-05T15:00:00Z"))).toBe(80 * 60_000);
  });
});

describe("alertas de consumo 70/85/95 %", () => {
  it("niveles", () => {
    expect([usageLevel(69, 100), usageLevel(70, 100), usageLevel(85, 100), usageLevel(95, 100), usageLevel(120, 100)]).toEqual([0, 70, 85, 95, 95]);
  });

  it("avisa una vez por recurso, nivel y mes; sin superar el umbral, nada", async () => {
    await makeUser("root@free7j.test", { platformRole: "SUPERADMIN" });
    expect((await checkUsageAlerts(NOW)).alerts).toEqual([]);
    const db = (await owner.$queryRaw<{ b: bigint }[]>`SELECT pg_database_size(current_database())::bigint AS b`)[0]!.b;
    limit.bytes = Math.ceil(Number(db) / 0.9); // ≈ 90 % → nivel 85
    expect((await checkUsageAlerts(NOW)).alerts).toEqual(["db:85"]);
    expect((await checkUsageAlerts(NOW)).alerts).toEqual([]); // misma alerta del mes: no se repite
    const n = await owner.notification.findMany({ where: { kind: "admin_quota_warning" }, select: { recipient: true, payload: true } });
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ recipient: "root@free7j.test", payload: { resource: "db", level: 85 } });
  });
});
