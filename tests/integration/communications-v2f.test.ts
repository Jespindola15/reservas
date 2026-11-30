import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { withTenant } from "@/lib/db/tenant-context";
import { authorizeTenantAccess, type AuthUser } from "@/modules/access/authorize";
import { recordPayment } from "@/modules/booking/payments";
import { trackingUrl } from "@/modules/booking/public-access";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { listContactQueue, listMessageEvents, listTemplates, logMessageEvent, resetTemplate, saveTemplate } from "@/modules/messaging/communications";
import { prepareBookingMessages, prepareCustomerMessages } from "@/modules/messaging/service";
import { DEFAULT_TEMPLATES } from "@/modules/messaging/templates";
import { updatePaymentSettings } from "@/modules/payments/transfers";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, TZ, type Fixture } from "../support/fixtures";

/** V2 etapa F: plantillas por complejo, historial y "Para contactar". NOW = 04/03/2030 09:00; DAY = 05/03. */
let sessionUser: AuthUser | null = null;
vi.mock("@/lib/auth/dal", () => ({
  requireTenant: async (slug: string, permission: Parameters<typeof authorizeTenantAccess>[2]) => {
    if (!sessionUser) throw new Error("UNAUTHENTICATED");
    return { ...(await authorizeTenantAccess(sessionUser, slug, permission)), user: sessionUser };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const opts = { now: NOW };
let f: Fixture;
let ownerUser: AuthUser;
let actor: { type: "USER"; userId: string };
const T = (fx: Fixture) => ({ slug: fx.tenant.slug, name: "Complejo Central", timezone: TZ, currency: "ARS" });
const textOf = (p: { messages: { kind: string; text: string }[] }, k: string) => p.messages.find((m) => m.kind === k)?.text ?? "";

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("com6f");
  ownerUser = await makeUser("dueno@com6f.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: ownerUser.id };
  sessionUser = ownerUser;
});
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); });

describe("plantillas por complejo", () => {
  it("guardar valida, se usa con datos reales y el mismo enlace del correo; restaurar vuelve al sistema", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    await expect(saveTemplate(f.ctx, { kind: "confirmacion", body: "Hola {telefono}" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(saveTemplate(f.ctx, { kind: "inventado", body: "Hola" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await saveTemplate(f.ctx, { kind: "confirmacion", body: "¡Listo, {nombre}! {turno}.\nDirección: {direccion}\nSaldo: {saldo}\n{enlace}" }, actor);
    const p = await prepareBookingMessages(f.ctx, T(f), b.id, NOW);
    expect(textOf(p, "confirmacion")).toBe(`¡Listo, Jugador! Cancha 1, mañana de 20:00 a 21:30.\nSaldo: $ 1.350\n${trackingUrl(f.tenant.slug, b.code, b.id)}`);
    // Los demás tipos siguen con el texto del sistema
    expect(textOf(p, "recordatorio")).toContain("Te esperamos mañana a las 20:00");
    expect((await listTemplates(f.ctx)).find((t) => t.kind === "confirmacion")).toMatchObject({ custom: true });
    expect(await owner.auditLog.count({ where: { tenantId: f.tenant.id, action: "message.template.updated" } })).toBe(1);
    await resetTemplate(f.ctx, "confirmacion", actor);
    expect(textOf(await prepareBookingMessages(f.ctx, T(f), b.id, NOW), "confirmacion")).toContain("está confirmada.");
    // Guardar exactamente el texto predeterminado no crea una personalización
    await saveTemplate(f.ctx, { kind: "recordatorio", body: DEFAULT_TEMPLATES.recordatorio }, actor);
    expect(await owner.messageTemplate.count({ where: { tenantId: f.tenant.id } })).toBe(0);
  });

  it("mensajes generales: no se puede guardar el enlace privado ni datos de reservas", async () => {
    await expect(saveTemplate(f.ctx, { kind: "contacto-general", body: "Hola {enlace}" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(saveTemplate(f.ctx, { kind: "enlace-publico", body: "Saldo {saldo}" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await saveTemplate(f.ctx, { kind: "enlace-publico", body: "{saludo} Reservá en {enlace_publico}" }, actor);
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 2), publicActor, opts);
    const cust = await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { customerId: true } });
    const p = await prepareCustomerMessages(f.ctx, T(f), cust.customerId, NOW);
    expect(textOf(p, "enlace-publico")).toMatch(/^¡Hola, Jugador! Reservá en http.*\/com6f$/);
  });

  it("aislamiento: las plantillas de un complejo no se ven ni se usan en otro", async () => {
    await saveTemplate(f.ctx, { kind: "contacto", body: "Mensaje propio de com6f {enlace}" }, actor);
    const g = await makeTenant("com6g");
    expect(await withTenant(g.ctx, (tx) => tx.messageTemplate.count())).toBe(0);
    const { booking: b } = await createBooking(g.ctx, onlineInput(g.court.id, at(DAY, "20:00"), 90, 3), publicActor, opts);
    expect(textOf(await prepareBookingMessages(g.ctx, T(g), b.id, NOW), "contacto")).not.toContain("com6f");
  });
});

describe("historial de comunicaciones", () => {
  it("distingue preparado, abierto y marcado como enviado; valida destino, tipo y complejo", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 4), publicActor, opts);
    for (const status of ["PREPARED", "OPENED", "MARKED_SENT"]) await logMessageEvent(f.ctx, { bookingId: b.id, kind: "confirmacion", status }, actor);
    await expect(logMessageEvent(f.ctx, { bookingId: b.id, kind: "confirmacion", status: "SENT" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(logMessageEvent(f.ctx, { bookingId: b.id, kind: "contacto-general", status: "OPENED" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(logMessageEvent(f.ctx, { bookingId: b.id, kind: "confirmacion", status: "OPENED", text: "x" }, actor)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const g = await makeTenant("com6h");
    await expect(logMessageEvent(g.ctx, { bookingId: b.id, kind: "confirmacion", status: "OPENED" }, actor)).rejects.toMatchObject({ code: "BOOKING_NOT_FOUND" });
    // RLS: aun escribiendo directo con el contexto de otro complejo, no se puede apuntar a este
    await expect(withTenant(g.ctx, (tx) => tx.messageEvent.create({ data: { tenantId: f.tenant.id, bookingId: b.id, kind: "contacto", status: "OPENED" } }))).rejects.toBeTruthy();
    const h = await listMessageEvents(f.ctx, TZ, {});
    expect(h.rows.map((r) => r.status)).toEqual(["MARKED_SENT", "OPENED", "PREPARED"]);
    expect(h.rows[0]).toMatchObject({ kind: "confirmacion", actorName: "dueno", booking: { code: b.code } });
    expect((await listMessageEvents(f.ctx, TZ, { estado: "OPENED" })).total).toBe(1);
    expect((await listMessageEvents(f.ctx, TZ, { tipo: "saldo" })).total).toBe(0);
    expect((await listMessageEvents(f.ctx, TZ, { cancha: f.court2.id })).total).toBe(0);
    expect((await listMessageEvents(g.ctx, TZ, {})).total).toBe(0);
    // El redactor muestra el último registro
    expect((await prepareBookingMessages(f.ctx, T(f), b.id, NOW)).last).toMatchObject({ kind: "confirmacion", status: "MARKED_SENT" });
    // No se guarda texto ni teléfono
    const cols = Object.keys((await owner.messageEvent.findFirstOrThrow()) as object);
    expect(cols).not.toEqual(expect.arrayContaining(["text", "body", "phone"]));
  });

  it("acción del panel: solo identificadores y autorización real; un intruso no registra nada", async () => {
    const { logMessageEventAction } = await import("@/app/panel/[slug]/whatsapp-actions");
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 5), publicActor, opts);
    expect(await logMessageEventAction(f.tenant.slug, { bookingId: b.id, kind: "confirmacion", status: "OPENED" })).toEqual({ ok: true });
    const other = await makeTenant("com6i");
    sessionUser = await makeUser("intruso@com6i.test", { tenantId: other.tenant.id, role: "OWNER" });
    expect(await logMessageEventAction(f.tenant.slug, { bookingId: b.id, kind: "confirmacion", status: "MARKED_SENT" })).toEqual({ ok: false });
    expect(await logMessageEventAction(other.tenant.slug, { bookingId: b.id, kind: "confirmacion", status: "MARKED_SENT" })).toEqual({ ok: false });
    expect(await owner.messageEvent.count()).toBe(1);
  });

  it("plantillas: solo quien configura el complejo puede guardarlas", async () => {
    const { saveTemplateAction } = await import("@/app/panel/[slug]/configuracion/mensajes/actions");
    const fd = new FormData(); fd.set("kind", "contacto"); fd.set("body", "Hola {nombre} {enlace}");
    sessionUser = await makeUser("personal@com6f.test", { tenantId: f.tenant.id, role: "STAFF" });
    expect(await saveTemplateAction(f.tenant.slug, null, fd)).toMatchObject({ ok: false });
    sessionUser = ownerUser;
    expect(await saveTemplateAction(f.tenant.slug, null, fd)).toMatchObject({ ok: true });
    const bad = new FormData(); bad.set("kind", "contacto"); bad.set("body", "Hola {nombre");
    expect(await saveTemplateAction(f.tenant.slug, null, bad)).toMatchObject({ ok: false, message: "Hay corchetes o llaves sin cerrar." });
  });
});

describe("para contactar", () => {
  it("agrupa por motivo con el último registro; filtra por cancha y motivo", async () => {
    const appr = await makeTenant("com6a", { requiresApproval: true });
    await makeUser("d@com6a.test", { tenantId: appr.tenant.id, role: "OWNER" });
    const { booking: p } = await createBooking(appr.ctx, onlineInput(appr.court.id, at(DAY, "20:00"), 90, 6), publicActor, opts);
    expect((await listContactQueue(appr.ctx, TZ, {}, NOW)).find((g) => g.type === "aprobacion")!.rows.map((r) => r.id)).toEqual([p.id]);

    const { booking: c } = await createBooking(f.ctx, onlineInput(f.court2.id, at(DAY, "20:00"), 90, 8), publicActor, opts);
    await updatePaymentSettings(f.ctx, { alias: "complejo.com6f", holderName: "Com SRL", transferWindowMinutes: 30, reviewWindowMinutes: 120, depositType: "FIXED", depositValue: 400 }, actor);
    const { booking: s } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "18:00"), 90, 7), publicActor, opts);
    // Terminado con saldo: reserva que ya pasó
    const later = new Date(at(DAY, "23:30").getTime());
    await recordPayment(f.ctx, { bookingId: c.id, kind: "DEPOSIT", method: "CASH", amount: "100" }, actor);
    await logMessageEvent(f.ctx, { bookingId: c.id, kind: "saldo", status: "MARKED_SENT" }, actor);

    const q = await listContactQueue(f.ctx, TZ, {}, NOW);
    const ids = (t: string) => q.find((g) => g.type === t)!.rows.map((r) => r.id);
    expect(ids("sena")).toEqual([s.id]);
    expect(ids("recordatorio")).toEqual(expect.arrayContaining([c.id]));
    const after = await listContactQueue(f.ctx, TZ, { tipo: "saldo" }, later);
    expect(after.map((g) => g.type)).toEqual(["saldo"]);
    const owed = after[0]!.rows.find((r) => r.id === c.id)!;
    expect(owed).toMatchObject({ prefer: "saldo", due: 125_000, last: { status: "MARKED_SENT", kind: "saldo" } });
    expect((await listContactQueue(f.ctx, TZ, { cancha: f.court.id, tipo: "saldo" }, later))[0]!.rows.map((r) => r.id)).not.toContain(c.id);

    const row = await owner.booking.findUniqueOrThrow({ where: { id: s.id }, select: { version: true } });
    await changeBookingStatus(f.ctx, { bookingId: s.id, to: "CANCELLED", expectedVersion: row.version, reason: "x" }, actor, opts);
    expect((await listContactQueue(f.ctx, TZ, { tipo: "avisos" }, NOW))[0]!.rows.map((r) => r.id)).toEqual([s.id]);
  });
});
