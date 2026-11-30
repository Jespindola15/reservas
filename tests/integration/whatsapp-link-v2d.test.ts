import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { withSystem } from "@/lib/db/tenant-context";
import { appBaseUrl } from "@/lib/public-url";
import { recordPayment } from "@/modules/booking/payments";
import { bookingAccessToken, getPublicBooking, trackingPath, trackingUrl } from "@/modules/booking/public-access";
import { changeBookingStatus, createBooking } from "@/modules/booking/service";
import { prepareBookingMessages } from "@/modules/messaging/service";
import { confirmTransfer, updatePaymentSettings } from "@/modules/payments/transfers";
import { renderNotification } from "@/modules/notifications/render";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, TZ, type Fixture } from "../support/fixtures";

/**
 * V2 etapa D: mensajes de WhatsApp armados en el servidor con el MISMO enlace privado del correo.
 * Turnos del fixture: 90 min nocturnos = $ 1.350; NOW = lunes 04/03/2030 09:00, DAY = martes 05/03.
 */
const opts = { now: NOW };
let f: Fixture;
let actor: { type: "USER"; userId: string };
const tenantOf = (fx: Fixture) => ({ slug: fx.tenant.slug, name: `Complejo ${fx.tenant.slug}`, timezone: TZ, currency: "ARS" });

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("wa4d");
  const u = await makeUser("dueno@wa4d.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
});

describe("enlace privado en los mensajes", () => {
  it("es exactamente el enlace del correo y abre la reserva sin sesión", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
    const url = trackingUrl(f.tenant.slug, b.code, b.id);
    expect(url).toBe(`${appBaseUrl()}${trackingPath(f.tenant.slug, b.code, b.id)}`);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    for (const m of p.messages) expect(m.text).toContain(url);
    // El correo de confirmación lleva exactamente el mismo enlace
    const mail = await withSystem((tx) => renderNotification(tx, { id: "x", tenantId: f.tenant.id, kind: "booking_confirmed", recipient: "a@example.com", bookingId: b.id, payload: null }, NOW));
    expect(mail.send).toBe(true);
    const html = JSON.stringify(mail);
    expect(html.includes(url) || html.includes(url.replace(/&/g, "&amp;"))).toBe(true);
    // El token del mensaje es el mismo que valida la página privada (sin tokens nuevos)
    const token = new URL(url).searchParams.get("t")!;
    expect(token).toBe(bookingAccessToken(b.id));
    const view = await getPublicBooking(f.tenant.slug, b.code, token, NOW);
    expect(view).toMatchObject({ code: b.code, status: "CONFIRMED", paid: 0, live: true });
  });

  it("número del cliente normalizado; sin teléfono válido no se inventa", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 2), publicActor, opts);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    expect(p.phone.parsed).toEqual({ ok: true, number: "5491155550002", country: "AR" });
    await owner.booking.update({ where: { id: b.id }, data: { customerPhone: "llamar al complejo" } });
    const q = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    expect(q.phone.parsed).toEqual({ ok: false, reason: "invalid" });
    expect(q.messages.length).toBeGreaterThan(0);
  });

  it("aislamiento: otro complejo no puede preparar mensajes (ni ver el enlace) de esta reserva", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 3), publicActor, opts);
    const other = await makeTenant("wa4x");
    await expect(prepareBookingMessages(other.ctx, tenantOf(other), b.id, NOW)).rejects.toMatchObject({ code: "BOOKING_NOT_FOUND" });
    await expect(prepareBookingMessages(f.ctx, tenantOf(f), "no-es-uuid", NOW)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("mensajes según el estado, con datos actuales", () => {
  it("transferencia: pide la seña con el alias congelado; al verificarla pasa a confirmación con lo abonado", async () => {
    await updatePaymentSettings(f.ctx, { alias: "complejo.wa4d", holderName: "Complejo SRL", transferWindowMinutes: 30, reviewWindowMinutes: 120, depositType: "FIXED", depositValue: 400 }, actor);
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 4), publicActor, opts);
    expect(b).toMatchObject({ status: "PENDING", paymentStatus: "AWAITING_TRANSFER", amountDue: 40_000 });
    // El complejo cambia el alias después: el mensaje usa el que vio el jugador al reservar
    await updatePaymentSettings(f.ctx, { alias: "otro.alias", holderName: "Complejo SRL", transferWindowMinutes: 30, reviewWindowMinutes: 120, depositType: "FIXED", depositValue: 400 }, actor);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    expect(p.suggested).toBe("sena");
    const sena = p.messages.find((m) => m.kind === "sena")!.text;
    expect(sena).toContain("transferí $ 400 al alias complejo.wa4d");
    expect(sena).toContain("sujeta a que verifiquemos el pago");
    expect(sena).not.toContain("otro.alias");
    expect(p.messages.map((m) => m.kind)).not.toContain("confirmacion");

    const row = await owner.booking.findUniqueOrThrow({ where: { id: b.id }, select: { version: true } });
    await confirmTransfer(f.ctx, { bookingId: b.id, expectedVersion: row.version, receivedAmount: "400" }, actor, NOW);
    const q = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    expect(q.suggested).toBe("confirmacion");
    expect(q.messages.map((m) => m.kind)).not.toContain("sena");
    expect(q.messages.find((m) => m.kind === "confirmacion")!.text).toContain("Total: $ 1.350. Abonado: $ 400. Restante: $ 950.");
  });

  it("después del turno con saldo sugiere el saldo; pagado sugiere 'pago completo'; la página privada lo refleja", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 5), publicActor, opts);
    await recordPayment(f.ctx, { bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: "350" }, actor);
    const after = at(DAY, "23:00");
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, after);
    expect(p.suggested).toBe("saldo");
    expect(p.messages.find((m) => m.kind === "saldo")!.text).toContain("Queda un saldo de $ 1.000 sobre un total de $ 1.350.");
    const token = bookingAccessToken(b.id);
    expect(await getPublicBooking(f.tenant.slug, b.code, token, after)).toMatchObject({ paid: 35_000, balanceDue: 100_000, fullyPaid: false, live: false });

    await recordPayment(f.ctx, { bookingId: b.id, kind: "PAYMENT", method: "CASH", amount: "1000" }, actor);
    const q = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, after);
    expect(q.suggested).toBe("pago-completo");
    expect(await getPublicBooking(f.tenant.slug, b.code, token, after)).toMatchObject({ paid: 135_000, balanceDue: 0, fullyPaid: true });
  });

  it("cancelada: aviso de cancelación y contacto, sin importes exigibles", async () => {
    const { booking: b } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 6), publicActor, opts);
    await changeBookingStatus(f.ctx, { bookingId: b.id, to: "CANCELLED", expectedVersion: b.version, reason: "lluvia" }, actor, opts);
    const p = await prepareBookingMessages(f.ctx, tenantOf(f), b.id, NOW);
    // V2-E: se agrega el aviso de cancelación (antes solo había contacto general); sigue sin
    // ofrecer confirmación, recordatorios ni importes exigibles.
    expect(p.messages.map((m) => m.kind)).toEqual(["cancelada", "contacto"]);
    const v = await getPublicBooking(f.tenant.slug, b.code, bookingAccessToken(b.id), NOW);
    expect(v).toMatchObject({ status: "CANCELLED", balanceDue: null, live: false });
  });
});
