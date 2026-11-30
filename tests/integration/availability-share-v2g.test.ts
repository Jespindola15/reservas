import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { authorizeTenantAccess, type AuthUser } from "@/modules/access/authorize";
import { createBlock, createBooking } from "@/modules/booking/service";
import { prepareAvailabilityShare } from "@/modules/messaging/availability-share";
import { buildAvailabilityMessage, slotKey, type ShareData } from "@/modules/messaging/availability-message";
import { listContactQueue, QUEUE_PAGE_SIZE, QUEUE_PREVIEW, saveTemplate } from "@/modules/messaging/communications";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, TZ, type Fixture } from "../support/fixtures";

/** V2 etapa G: compartir horarios libres. NOW = 04/03/2030 09:00; DAY = 05/03 ("Mañana"). */
let sessionUser: AuthUser | null = null;
vi.mock("@/lib/auth/dal", () => ({
  requireTenant: async (slug: string, permission: Parameters<typeof authorizeTenantAccess>[2]) => {
    if (!sessionUser) throw new Error("UNAUTHENTICATED");
    return { ...(await authorizeTenantAccess(sessionUser, slug, permission)), user: sessionUser };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let f: Fixture;
let ownerUser: AuthUser;
const T = (fx: Fixture) => ({ slug: fx.tenant.slug, name: "Complejo Central", timezone: TZ, currency: "ARS" });
const times = (d: ShareData, courtId: string) => d.courts.find((c) => c.id === courtId)?.slots.map((s) => s.time) ?? [];
const allKeys = (d: ShareData) => new Set(d.courts.flatMap((c) => c.slots.map((s) => slotKey(c.id, s.startsAt))));

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("com7g");
  ownerUser = await makeUser("dueno@com7g.test", { tenantId: f.tenant.id, role: "OWNER" });
  sessionUser = ownerUser;
});
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); });

describe("disponibilidad para compartir", () => {
  it("refleja reservas y bloqueos reales, filtra por franja y no bloquea nada", async () => {
    await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, { now: NOW });
    await createBlock(f.ctx, { courtId: f.court2.id, startsAt: at(DAY, "18:00"), endsAt: at(DAY, "19:00"), reason: "Mantenimiento" }, { type: "USER", userId: ownerUser.id }, { now: NOW });
    const before = await owner.booking.count();
    const { data } = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, from: "18:00", to: "22:00" }, NOW);
    expect(data.durationMinutes).toBe(60);
    expect(times(data, f.court.id)).toEqual(["18:00", "18:30", "19:00", "21:30"]);
    expect(times(data, f.court2.id)).toEqual(["19:00", "19:30", "20:00", "20:30", "21:00", "21:30"]);
    expect(data.dateLabel).toBe("Mañana");
    // Compartir no crea reservas ni retenciones: el horario sigue reservable.
    expect(await owner.booking.count()).toBe(before);
    await expect(createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "18:00"), 60, 2), publicActor, { now: NOW })).resolves.toBeTruthy();
    const again = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, from: "18:00", to: "22:00" }, NOW);
    expect(times(again.data, f.court.id)).toEqual(["19:00", "21:30"]); // 18:00 ya ocupado y 18:30 se solapa
  });

  it("concurrencia: dos personas reservan el mismo horario compartido; gana una y deja de ofrecerse", async () => {
    const { data } = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, courtId: f.court.id, from: "20:00", to: "21:00" }, NOW);
    expect(times(data, f.court.id)).toEqual(["20:00", "20:30"]);
    const r = await Promise.allSettled([1, 2].map((n) => createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 60, 10 + n), publicActor, { now: NOW })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const after = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, courtId: f.court.id, from: "20:00", to: "21:00" }, NOW);
    expect(times(after.data, f.court.id)).toEqual([]);
  });

  it("duración automática por cancha: una cancha sin turnos de 60 min igual aparece", async () => {
    await owner.court.update({ where: { id: f.court2.id }, data: { allowedDurations: [90] } });
    const { data } = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, from: "08:00", to: "10:00" }, NOW);
    expect(times(data, f.court.id)).toEqual(["08:00", "08:30", "09:00", "09:30"]);
    expect(times(data, f.court2.id)).toEqual(["08:00", "08:30", "09:00", "09:30"]);
    expect(data.durationMinutes).toBeNull();
    expect(buildAvailabilityMessage(data, allKeys(data), true)).toContain("📅 Mañana\n");
    const fixed = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, from: "08:00", to: "10:00" }, NOW);
    expect(fixed.data.courts.map((c) => c.id)).toEqual([f.court.id]);
    expect((await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, courtId: f.court2.id, from: "11:00" }, NOW)).data).toMatchObject({ durationMinutes: 90 });
  });

  it("turnos de madrugada cuentan dentro del día operativo; validación estricta", async () => {
    const { data } = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, courtId: f.court.id, from: "23:30" }, NOW);
    expect(times(data, f.court.id)).toEqual(["23:30", "00:00", "00:30", "01:00"]);
    await expect(prepareAvailabilityShare(f.ctx, T(f), { date: DAY, from: "20:00", to: "19:00" }, NOW)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(prepareAvailabilityShare(f.ctx, T(f), { date: DAY, phone: "+5491100000000" }, NOW)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 45 }, NOW)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const none = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, sport: "FOOTBALL_5" }, NOW);
    expect(none.data.courts).toEqual([]);
  });

  it("el mensaje lleva complejo, fecha, horarios y enlace público; sin clientes ni enlaces privados", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 3), publicActor, { now: NOW });
    const { data } = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, from: "18:00", to: "20:00" }, NOW);
    const text = buildAvailabilityMessage(data, allKeys(data), false);
    expect(text).toContain("🎾 ¡Turnos disponibles en Complejo Central!");
    expect(text).toContain("📅 Mañana · turnos de 60 min");
    expect(text).toContain("Cancha 1:\n• 18:00\n• 18:30\n• 19:00");
    expect(text).toMatch(/Reservá tu turno acá:\nhttp\S*\/com7g$/);
    expect(text).toContain("La disponibilidad puede cambiar");
    expect(text).not.toContain("Jugador");
    expect(text).not.toContain(b.code);
    expect(text).not.toMatch(/\/reserva\/|[?&]t=/);
    expect(text).not.toContain("$");
    const priced = buildAvailabilityMessage(data, new Set([slotKey(f.court.id, data.courts[0]!.slots[0]!.startsAt)]), true);
    expect(priced).toContain("Cancha 1:\n• 18:00 — $ 900");
    expect(priced).not.toContain("Cancha 2");
  });

  it("plantilla propia del complejo: valida variables privadas y no se usa en otro complejo", async () => {
    const actor = { type: "USER" as const, userId: ownerUser.id };
    await expect(saveTemplate(f.ctx, { kind: "disponibilidad", body: "{horarios} {enlace}" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(saveTemplate(f.ctx, { kind: "disponibilidad", body: "{nombre}: {horarios}" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await saveTemplate(f.ctx, { kind: "disponibilidad", body: "Libres {fecha} en com7g:\n{horarios}\n{enlace_publico}" }, actor);
    const { data } = await prepareAvailabilityShare(f.ctx, T(f), { date: DAY, duration: 60, courtId: f.court.id, from: "08:00", to: "09:00" }, NOW);
    expect(buildAvailabilityMessage(data, allKeys(data), false)).toMatch(/^Libres Mañana en com7g:\nCancha 1:\n• 08:00\n• 08:30\nhttp\S*\/com7g$/);

    const g = await makeTenant("com7h");
    const other = await prepareAvailabilityShare(g.ctx, T(g), { date: DAY }, NOW);
    expect(other.data.template).not.toContain("com7g");
    // Una cancha de otro complejo no devuelve nada
    const cross = await prepareAvailabilityShare(g.ctx, T(g), { date: DAY, courtId: f.court.id }, NOW);
    expect(cross.data.courts).toEqual([]);
    expect(other.data.publicUrl).toMatch(/\/com7h$/);
  });

  it("acción del panel: requiere sesión y pertenecer al complejo", async () => {
    const { prepareAvailabilityShareAction } = await import("@/app/panel/[slug]/whatsapp-actions");
    const ok = await prepareAvailabilityShareAction(f.tenant.slug, { date: DAY });
    expect(ok.ok).toBe(true);
    const g = await makeTenant("com7i");
    sessionUser = await makeUser("intruso@com7i.test", { tenantId: g.tenant.id, role: "OWNER" });
    expect(await prepareAvailabilityShareAction(f.tenant.slug, { date: DAY })).toMatchObject({ ok: false });
    sessionUser = null;
    expect(await prepareAvailabilityShareAction(f.tenant.slug, { date: DAY })).toMatchObject({ ok: false });
  });
});

describe("para contactar: sin límite oculto (ajuste de F)", () => {
  it("vista general con total y «ver todos»; por tipo, páginas completas (también saldos)", async () => {
    const slots: [string, string][] = [];
    for (const d of ["2030-03-04", DAY]) for (const h of ["18:00", "19:00", "20:00", "21:00", "22:00", "23:00"]) slots.push([d, h]);
    for (const h of ["08:00", "09:00", "10:00", "11:00"]) slots.push([DAY, h]);
    slots.push(["2030-03-04", "10:00"], ["2030-03-04", "11:00"], [DAY, "00:00"], [DAY, "01:00"], ["2030-03-06", "00:00"]);
    let n = 0;
    for (const [d, h] of slots) for (const c of [f.court.id, f.court2.id]) if (n < QUEUE_PAGE_SIZE + 1) await createBooking(f.ctx, onlineInput(c, at(d, h), 60, ++n), publicActor, { now: NOW });
    expect(n).toBe(41);
    const overview = (await listContactQueue(f.ctx, TZ, {}, NOW)).find((g) => g.type === "recordatorio")!;
    expect(overview).toMatchObject({ total: 41 });
    expect(overview.rows).toHaveLength(QUEUE_PREVIEW);
    const p1 = (await listContactQueue(f.ctx, TZ, { tipo: "recordatorio" }, NOW))[0]!;
    const p2 = (await listContactQueue(f.ctx, TZ, { tipo: "recordatorio", page: 2 }, NOW))[0]!;
    expect([p1.rows.length, p2.rows.length, p2.page, p2.total]).toEqual([40, 1, 2, 41]);
    expect(new Set([...p1.rows, ...p2.rows].map((r) => r.id)).size).toBe(41);
    // Saldos (SQL propio): mismo total y paginado, incluso en una página vacía
    const later = at("2030-03-07", "12:00");
    const s1 = (await listContactQueue(f.ctx, TZ, { tipo: "saldo" }, later))[0]!;
    const s2 = (await listContactQueue(f.ctx, TZ, { tipo: "saldo", page: 2 }, later))[0]!;
    const s3 = (await listContactQueue(f.ctx, TZ, { tipo: "saldo", page: 3 }, later))[0]!;
    expect([s1.rows.length, s1.total, s2.rows.length, s2.total, s3.rows.length, s3.total]).toEqual([40, 41, 1, 41, 0, 41]);
    expect((await listContactQueue(f.ctx, TZ, {}, later)).find((g) => g.type === "saldo")).toMatchObject({ total: 41 });
  });
});
