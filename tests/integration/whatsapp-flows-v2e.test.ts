import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { withWhatsApp } from "@/lib/actions";
import { authorizeTenantAccess, type AuthUser } from "@/modules/access/authorize";
import { recordPayment } from "@/modules/booking/payments";
import { bookingAccessToken, cancelBookingPublic, reportTransferByLink, trackingUrl } from "@/modules/booking/public-access";
import { changeBookingStatus, createBooking, rescheduleBooking } from "@/modules/booking/service";
import { prepareBookingMessages, prepareCustomerMessages } from "@/modules/messaging/service";
import { confirmTransfer, rejectTransfer, updatePaymentSettings } from "@/modules/payments/transfers";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, TZ, type Fixture } from "../support/fixtures";

/**
 * V2 etapa E: mensajes de WhatsApp después de cada operación, con datos del servidor.
 * Turnos del fixture: 90 min nocturnos = $ 1.350; NOW = lunes 04/03/2030 09:00, DAY = martes 05/03.
 */

// Sesión simulada para probar las acciones del panel con la autorización real.
let sessionUser: AuthUser | null = null;
vi.mock("@/lib/auth/dal", () => ({
  requireTenant: async (slug: string, permission: Parameters<typeof authorizeTenantAccess>[2]) => {
    if (!sessionUser) throw Object.assign(new Error("UNAUTHENTICATED"), {});
    return { ...(await authorizeTenantAccess(sessionUser, slug, permission)), user: sessionUser };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const opts = { now: NOW };
let f: Fixture;
let ownerUser: AuthUser;
let actor: { type: "USER"; userId: string };
const tenantOf = (fx: Fixture) => ({ slug: fx.tenant.slug, name: `Complejo ${fx.tenant.slug}`, timezone: TZ, currency: "ARS" });
const textOf = (p: { messages: { kind: string; text: string }[] }, k: string) => p.messages.find((m) => m.kind === k)?.text ?? "";
const kindsOf = (p: { messages: { kind: string }[] }) => p.messages.map((m) => m.kind);

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("wa5e");
  ownerUser = await makeUser("dueno@wa5e.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: ownerUser.id };
  sessionUser = ownerUser;
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
});

async function transferSetup() {
  await updatePaymentSettings(f.ctx, { alias: "complejo.wa5e", holderName: "Complejo SRL", transferWindowMinutes: 30, reviewWindowMinutes: 120, depositType: "FIXED", depositValue: 400 }, actor);
}

describe("después de cada operación, el mensaje coincide con el resultado", () => {
  it("confirmar: sugiere la confirmación; los datos y el enlace son los del servidor", async () => {
    // Complejo que aprueba a mano: la reserva queda pendiente
    f = await makeTenant("wa5p", { requiresApproval: true });
    await makeUser("dueno@wa5p.test", { tenantId: f.tenant.id, role: "OWNER" });
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    expect(b.status).toBe("PENDING");
    const before = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "confirmacion");
    expect(kindsOf(before)).not.toContain("confirmacion"); // todavía pendiente: no se puede "confirmar"
    expect(before.suggested).toBe("recibida");
    const row = await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { version: true } });
    await changeBookingStatus(f.ctx, { bookingId: b.id, to: "CONFIRMED", expectedVersion: row.version }, actor, opts);
    const after = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "confirmacion");
    expect(after.suggested).toBe("confirmacion");
    expect(textOf(after, "confirmacion")).toContain("está confirmada.");
    expect(textOf(after, "confirmacion")).toContain(trackingUrl(f.tenant.slug, b.code, b.id));
  });

  it("transferencia aprobada: importe verificado, total, saldo y estado; rechazada: mensaje propio con motivo", async () => {
    await transferSetup();
    const { booking: a } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 2), publicActor, opts);
    await reportTransferByLink(f.tenant.slug, a.code, bookingAccessToken(a.id), "OP-1", publicActor, NOW);
    const reported = await prepareBookingMessages(f.ctx, tenantOf(f), a.id, NOW, "transferencia-aprobada");
    expect(kindsOf(reported)).not.toContain("transferencia-aprobada"); // pendiente: nunca "aprobada"
    expect(textOf(reported, "recibida")).toContain("Recibimos el aviso de tu transferencia");
    const ra = await owner.booking.findUniqueOrThrow({ where: { id: a.id }, select: { version: true } });
    await confirmTransfer(f.ctx, { bookingId: a.id, expectedVersion: ra.version, receivedAmount: "400" }, actor, NOW);
    const ok = await prepareBookingMessages(f.ctx, tenantOf(f), a.id, NOW, "transferencia-aprobada");
    expect(ok.suggested).toBe("transferencia-aprobada");
    expect(textOf(ok, "transferencia-aprobada")).toContain("Verificamos tu transferencia de $ 400 y tu reserva en Complejo wa5e está confirmada.");
    expect(textOf(ok, "transferencia-aprobada")).toContain("Total: $ 1.350. Abonado: $ 400. Restante: $ 950.");

    const { booking: r } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "22:00"), 90, 3), publicActor, opts);
    await reportTransferByLink(f.tenant.slug, r.code, bookingAccessToken(r.id), "OP-2", publicActor, NOW);
    const rr = await owner.booking.findUniqueOrThrow({ where: { id: r.id }, select: { version: true } });
    await rejectTransfer(f.ctx, { bookingId: r.id, expectedVersion: rr.version, reason: "No llegó el dinero", moneyReceived: false }, actor, NOW);
    const rej = await prepareBookingMessages(f.ctx, tenantOf(f), r.id, NOW, "transferencia-rechazada");
    expect(kindsOf(rej)).toEqual(["transferencia-rechazada", "contacto"]);
    expect(textOf(rej, "transferencia-rechazada")).toContain("Motivo: No llegó el dinero.");
    expect(textOf(rej, "transferencia-rechazada")).not.toMatch(/cancelad/i);
  });

  it("reprogramar: horario y cancha anteriores salen de la auditoría de esa reprogramación; el enlace no cambia", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 4), publicActor, opts);
    const link = trackingUrl(f.tenant.slug, b.code, b.id);
    await rescheduleBooking(f.ctx, { bookingId: b.id, startsAt: at(DAY, "18:00"), durationMinutes: 90, courtId: f.court2.id, expectedVersion: b.version }, actor, opts);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "reprogramada");
    expect(p.suggested).toBe("reprogramada");
    const m = textOf(p, "reprogramada");
    expect(m).toContain("Antes: Cancha 1, mañana de 20:00 a 21:30.");
    expect(m).toContain("Ahora: Cancha 2, mañana de 18:00 a 19:30.");
    expect(m).toContain(link);
    // Si la reserva se mueve por fuera de lo auditado (dato inconsistente), no se inventa el "antes"
    await owner.booking.update({ where: { id: b.id }, data: { startsAt: at(DAY, "16:00"), endsAt: at(DAY, "17:30") } });
    const q = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "reprogramada");
    expect(kindsOf(q)).not.toContain("reprogramada");
  });

  it("cancelar: motivo solo si canceló el complejo; nunca habla de devoluciones sin registro", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 5), publicActor, opts);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: "300" }, actor);
    const row = await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { version: true } });
    await changeBookingStatus(f.ctx, { bookingId: b.id, to: "CANCELLED", expectedVersion: row.version, reason: "Cancha inundada" }, actor, opts);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "cancelada");
    expect(kindsOf(p)).toEqual(["cancelada", "contacto"]);
    expect(textOf(p, "cancelada")).toContain("Motivo: Cancha inundada.");
    expect(textOf(p, "cancelada")).not.toMatch(/devoluci/i);
    // Con un registro real de devolución, el mensaje lo informa (y solo entonces)
    await owner.bookingPayment.create({ data: { tenantId: f.tenant.id, bookingId: b.id, kind: "REFUND", method: "CASH", amount: 30_000 } });
    const q = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    expect(textOf(q, "cancelada")).toContain("Registramos una devolución de $ 300.");

    // Cancelada por el jugador desde su enlace: el motivo no se repite como si fuera del complejo
    const { booking: c } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "22:00"), 90, 6), publicActor, opts);
    await owner.booking.update({ where: { id: c.id }, data: { cancelReason: "texto interno" } });
    await cancelBookingPublic(f.tenant.slug, c.code, bookingAccessToken(c.id), publicActor, NOW);
    const pc = await prepareBookingMessages(f.ctx, tenantOf(f), c.id, NOW);
    expect(textOf(pc, "cancelada")).not.toContain("Motivo");
  });

  it("pago parcial y pago completo: importes actualizados; nada se presenta como completo si no lo es", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 7), publicActor, opts);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: "350" }, actor);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "TRANSFER", amount: "500" }, actor);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "pago-parcial");
    expect(p.suggested).toBe("pago-parcial");
    expect(textOf(p, "pago-parcial")).toContain("Registramos tu pago de $ 500");
    expect(textOf(p, "pago-parcial")).toContain("Abonado: $ 850. Restante: $ 500.");
    expect(kindsOf(p)).not.toContain("pago-completo");
    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "500" }, actor);
    const q = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW, "pago-parcial");
    expect(kindsOf(q)).not.toContain("pago-parcial");
    expect(kindsOf(q)).not.toContain("saldo");
    expect(q.suggested).toBe("confirmacion"); // el pedido ya no corresponde: se sugiere el del estado
    expect(textOf(q, "pago-completo")).toContain("Total abonado: $ 1.350.\nSaldo pendiente: $ 0.");
  });
});

describe("clientes con varias reservas y mensajes generales", () => {
  it("lista sus reservas para elegir; los mensajes generales no llevan datos ni enlaces privados", async () => {
    const { booking: a } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 8), publicActor, opts);
    const { booking: b } = await createBooking(f.ctx, { ...onlineInput(f.court.id, at(DAY, "22:00"), 90, 8) }, publicActor, opts);
    const cust = await owner.booking.findUniqueOrThrow({ where: { id: a.id }, select: { customerId: true } });
    expect((await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { customerId: true } })).customerId).toBe(cust.customerId);
    await owner.tenant.update({ where: { id: f.tenant.id }, data: { address: "Av. Pellegrini 1000", city: "Rosario", latitude: -32.95, longitude: -60.65 } });
    const p = await prepareCustomerMessages(f.ctx, tenantOf(f), cust.customerId, NOW);
    expect(p.booking).toBeNull();
    expect(p.bookings.map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
    expect(p.messages.map((m) => m.kind)).toEqual(["contacto-general", "enlace-publico", "ubicacion-general"]);
    for (const m of p.messages) {
      expect(m.text).not.toMatch(/\?t=|reserva\/|\$/);
      expect(m.text).not.toContain(a.code);
    }
    expect(p.messages.find((m) => m.kind === "ubicacion-general")!.text).toContain("Av. Pellegrini 1000, Rosario");
    expect(p.messages.find((m) => m.kind === "ubicacion-general")!.text).toContain("destination=-32.95,-60.65");
    expect(p.recipient.number).toBe("5491155550008");
  });

  it("aislamiento: otro complejo no ve clientes ni reservas ajenas", async () => {
    const { booking: a } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 9), publicActor, opts);
    const cust = await owner.booking.findUniqueOrThrow({ where: { id: a.id }, select: { customerId: true } });
    const other = await makeTenant("wa5x");
    await expect(prepareCustomerMessages(other.ctx, tenantOf(other), cust.customerId, NOW)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(prepareBookingMessages(other.ctx, tenantOf(other), a.id, NOW)).rejects.toMatchObject({ code: "BOOKING_NOT_FOUND" });
  });
});

describe("acciones del panel (autorización real, sesión simulada)", () => {
  it("preparar mensajes: valida, autoriza por complejo y no acepta datos del navegador", async () => {
    const { prepareWhatsAppAction } = await import("@/app/panel/[slug]/whatsapp-actions");
    const { booking: a } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 10), publicActor, opts);
    const ok = await prepareWhatsAppAction(f.tenant.slug, { bookingId: a.id, prefer: "confirmacion" });
    expect(ok.ok).toBe(true);
    // Identificador manipulado, campos extra o tipo inventado: rechazado o ignorado
    expect(await prepareWhatsAppAction(f.tenant.slug, { bookingId: "../../x" })).toMatchObject({ ok: false });
    expect(await prepareWhatsAppAction(f.tenant.slug, { bookingId: a.id, amount: 1 } as never)).toMatchObject({ ok: false });
    const odd = await prepareWhatsAppAction(f.tenant.slug, { bookingId: a.id, prefer: "inventado" });
    expect(odd.ok && odd.payload.suggested).toBe("confirmacion");
    // Usuario de otro complejo: no puede preparar mensajes de esta reserva ni usando el slug ajeno
    const other = await makeTenant("wa5y");
    sessionUser = await makeUser("intruso@wa5y.test", { tenantId: other.tenant.id, role: "OWNER" });
    expect(await prepareWhatsAppAction(f.tenant.slug, { bookingId: a.id })).toMatchObject({ ok: false });
    expect(await prepareWhatsAppAction(other.tenant.slug, { bookingId: a.id })).toMatchObject({ ok: false });
    // Personal del complejo (rol con menos permisos) sí puede, porque ve la reserva
    sessionUser = await makeUser("personal@wa5e.test", { tenantId: f.tenant.id, role: "STAFF" });
    expect((await prepareWhatsAppAction(f.tenant.slug, { bookingId: a.id })).ok).toBe(true);
  });

  it("cobro: solo un cobro exitoso ofrece WhatsApp; uno fallido no genera confirmación ni oferta", async () => {
    const { settleBalanceAction, recordPaymentAction } = await import("@/app/panel/[slug]/actions");
    const { booking: a } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 11), publicActor, opts);
    const fd = (o: Record<string, string>) => { const x = new FormData(); for (const [k, v] of Object.entries(o)) x.set(k, v); return x; };
    const bad = await settleBalanceAction(f.tenant.slug, a.id, null, fd({ method: "CASH", expectedDue: "100", idempotencyKey: "k".repeat(20) }));
    expect(bad).toMatchObject({ ok: false });
    expect(bad?.whatsapp).toBeUndefined();
    const part = await recordPaymentAction(f.tenant.slug, a.id, null, fd({ kind: "DEPOSIT", method: "CASH", amount: "350", idempotencyKey: "p".repeat(20) }));
    expect(part).toMatchObject({ ok: true, whatsapp: { slug: f.tenant.slug, bookingId: a.id, prefer: "pago-parcial" } });
    const again = await recordPaymentAction(f.tenant.slug, a.id, null, fd({ kind: "DEPOSIT", method: "CASH", amount: "350", idempotencyKey: "p".repeat(20) }));
    expect(again).toMatchObject({ ok: true });
    expect(again?.whatsapp).toBeUndefined(); // reintento: no hubo un cobro nuevo que comunicar
    const good = await settleBalanceAction(f.tenant.slug, a.id, null, fd({ method: "CASH", expectedDue: "100000", idempotencyKey: "s".repeat(20) }));
    expect(good).toMatchObject({ ok: true, whatsapp: { bookingId: a.id, prefer: "pago-completo" } });
    // Cerrar el redactor o no enviar el mensaje no toca el registro financiero
    expect(await owner.bookingPayment.count({ where: { bookingId: a.id } })).toBe(2);
    expect(withWhatsApp({ ok: false, message: "x" }, { slug: "s", bookingId: a.id })).toEqual({ ok: false, message: "x" });
    expect(withWhatsApp(null, { slug: "s", bookingId: a.id })).toBeNull();
  });
});
