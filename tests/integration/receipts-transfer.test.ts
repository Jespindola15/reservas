import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getBookingDetail } from "@/modules/booking/admin-queries";
import { attachReceiptByLink, bookingAccessToken, getPublicBooking, reportTransferByLink } from "@/modules/booking/public-access";
import { createBooking } from "@/modules/booking/service";
import { prepareReceipt, readReceipt, RECEIPT_MAX_PDF_BYTES, setReceiptStoreForTests } from "@/modules/payments/receipts";
import { confirmTransfer, listTransferQueue, rejectTransfer, updatePaymentSettings } from "@/modules/payments/transfers";
import type { ObjectStore } from "@/lib/storage/images";
import { DAY, NOW, at, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

const opts = { now: NOW };
const later = new Date(NOW.getTime() + 10 * 60_000);
let f: Fixture;
let actor: { type: "USER"; userId: string };

const pdf = (extra = 0) => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n${"x".repeat(extra)}`);
async function png() {
  return sharp({ create: { width: 640, height: 900, channels: 3, background: { r: 240, g: 240, b: 240 } } }).png().toBuffer();
}
async function newBooking(hh = "20:00", n = 1) {
  const { booking } = await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, hh), 60, n), publicActor, opts);
  return { booking, token: bookingAccessToken(booking.id) };
}

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("rcpt");
  const u = await makeUser("dueno@rcpt.test", { tenantId: f.tenant.id, role: "OWNER" });
  actor = { type: "USER", userId: u.id };
  await updatePaymentSettings(f.ctx, { alias: "complejo.mp", holderName: "Complejo SRL", transferWindowMinutes: 30, reviewWindowMinutes: 120, depositType: "FIXED", depositValue: 500 }, actor);
});
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); });

describe("comprobante opcional de la transferencia", () => {
  it("se adjunta al informar, NO acredita el pago y el administrador lo ve desde la reserva", async () => {
    const { booking, token } = await newBooking();
    const receipt = await prepareReceipt(await png(), "../../captura banco.png");
    expect(receipt).toMatchObject({ contentType: "image/webp", fileName: "captura banco.png" });
    await reportTransferByLink(f.tenant.slug, booking.code, token, "OP-77", publicActor, later, receipt);

    // Adjuntar no confirma ni registra dinero.
    const row = await owner.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row).toMatchObject({ status: "PENDING", paymentStatus: "TRANSFER_REPORTED", paymentVerifiedAt: null, paymentReceivedAmount: null });
    expect(await owner.bookingPayment.count({ where: { bookingId: booking.id } })).toBe(0);

    // El jugador solo sabe que adjuntó uno (nunca recibe el archivo).
    const view = await getPublicBooking(f.tenant.slug, booking.code, token, later);
    expect(view.hasReceipt).toBe(true);
    expect(JSON.stringify(view)).not.toContain("data");

    // El detalle devuelve metadatos (sin bytes) y los bytes salen por el servicio privado.
    const detail = await getBookingDetail(f.ctx, booking.id);
    expect(detail.receipt).toMatchObject({ contentType: "image/webp" });
    expect(detail.receipt).not.toHaveProperty("data");
    expect(detail.booking).toMatchObject({ transferReference: "OP77", paymentStatus: "TRANSFER_REPORTED" });
    const bytes = await readReceipt(f.ctx, booking.id);
    expect(bytes?.contentType).toBe("image/webp");
    expect(bytes!.data.length).toBe(bytes!.sizeBytes);
  });

  it("acepta PDF; rechaza archivos disfrazados, vacíos o demasiado pesados", async () => {
    await expect(prepareReceipt(pdf())).resolves.toMatchObject({ contentType: "application/pdf" });
    await expect(prepareReceipt(Buffer.from("<script>alert(1)</script>"), "comprobante.png")).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    await expect(prepareReceipt(Buffer.from("MZ\x90\x00 programa"), "x.pdf")).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    await expect(prepareReceipt(new Uint8Array(0))).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    await expect(prepareReceipt(pdf(RECEIPT_MAX_PDF_BYTES))).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    await expect(prepareReceipt(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("no es una imagen")]))).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
  });

  it("se puede adjuntar o reemplazar después de informar (un solo comprobante por reserva)", async () => {
    const { booking, token } = await newBooking();
    await reportTransferByLink(f.tenant.slug, booking.code, token, null, publicActor, later);
    expect((await getBookingDetail(f.ctx, booking.id)).receipt).toBeNull();
    await attachReceiptByLink(f.tenant.slug, booking.code, token, await prepareReceipt(pdf()), publicActor);
    await attachReceiptByLink(f.tenant.slug, booking.code, token, await prepareReceipt(await png()), publicActor);
    expect(await owner.bookingReceipt.count({ where: { bookingId: booking.id } })).toBe(1);
    expect((await getBookingDetail(f.ctx, booking.id)).receipt?.contentType).toBe("image/webp");
    // Un enlace inválido no sirve para adjuntar.
    await expect(attachReceiptByLink(f.tenant.slug, booking.code, "x".repeat(43), await prepareReceipt(pdf()), publicActor)).rejects.toMatchObject({ code: "INVALID_LINK" });
  });

  it("verificar sigue siendo manual y UNA sola vez; después ya no se puede cambiar el comprobante", async () => {
    const { booking, token } = await newBooking();
    await reportTransferByLink(f.tenant.slug, booking.code, token, "OP-1", publicActor, later, await prepareReceipt(pdf()));
    const row = await owner.booking.findUniqueOrThrow({ where: { id: booking.id } });
    // Dos administradores a la vez: solo uno gana; no hay pago duplicado.
    const attempts = await Promise.allSettled([1, 2].map(() => confirmTransfer(f.ctx, { bookingId: booking.id, expectedVersion: row.version, receivedAmount: String(booking.amountDue! / 100) }, actor, later)));
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find((a) => a.status === "rejected")).toMatchObject({ reason: { code: "ALREADY_PROCESSED" } });
    expect(await owner.bookingPayment.count({ where: { bookingId: booking.id, method: "TRANSFER" } })).toBe(1);
    const detail = await getBookingDetail(f.ctx, booking.id);
    expect(detail.booking).toMatchObject({ status: "CONFIRMED", paymentStatus: "VERIFIED", paymentReceivedAmount: booking.amountDue });
    expect(detail.verifiedByName).toBeTruthy();
    await expect(attachReceiptByLink(f.tenant.slug, booking.code, token, await prepareReceipt(pdf()), publicActor)).rejects.toMatchObject({ code: "RECEIPT_NOT_ALLOWED" });
  });

  it("al rechazar, el motivo queda en la reserva y el comprobante se conserva para la incidencia", async () => {
    const { booking, token } = await newBooking();
    await reportTransferByLink(f.tenant.slug, booking.code, token, "OP-2", publicActor, later, await prepareReceipt(pdf()));
    const row = await owner.booking.findUniqueOrThrow({ where: { id: booking.id } });
    await rejectTransfer(f.ctx, { bookingId: booking.id, expectedVersion: row.version, reason: "No recibimos la transferencia", moneyReceived: true, receivedAmount: "5" }, actor, later);
    const detail = await getBookingDetail(f.ctx, booking.id);
    expect(detail.booking).toMatchObject({ status: "REJECTED", cancelReason: "No recibimos la transferencia" });
    expect(detail.receipt).not.toBeNull();
    expect(detail.incidents.map((i) => i.kind)).toContain("PAID_BUT_REJECTED");
  });

  it("transferencia informada fuera de plazo: queda la incidencia y el comprobante, sin reconfirmar", async () => {
    const { booking, token } = await newBooking();
    const after = new Date(NOW.getTime() + 31 * 60_000);
    const r = await reportTransferByLink(f.tenant.slug, booking.code, token, "TARDE", publicActor, after, await prepareReceipt(pdf()));
    expect(r.status).toBe("late");
    const detail = await getBookingDetail(f.ctx, booking.id);
    expect(detail.receipt).not.toBeNull();
    expect(detail.incidents.map((i) => i.kind)).toContain("LATE_TRANSFER");
    expect(detail.booking.status).not.toBe("CONFIRMED");
  });
});

describe("aislamiento y privacidad", () => {
  it("otro complejo no puede leer el comprobante ni ver la reserva en su cola", async () => {
    const { booking, token } = await newBooking();
    await reportTransferByLink(f.tenant.slug, booking.code, token, null, publicActor, later, await prepareReceipt(pdf()));
    const other = await makeTenant("rcpt2");
    expect(await readReceipt(other.ctx, booking.id)).toBeNull();
    await expect(getBookingDetail(other.ctx, booking.id)).rejects.toMatchObject({ code: "BOOKING_NOT_FOUND" });
    const q = await listTransferQueue(other.ctx, { reserva: booking.id }, later);
    expect(q.bookings).toHaveLength(0);
    // El rol de la aplicación, sin contexto de complejo, no ve ningún comprobante (RLS).
    const { appRole } = await import("../support/fixtures");
    expect(await appRole.bookingReceipt.count()).toBe(0);
  });

  it("la base impone el tipo y el tamaño aunque el código se equivoque", async () => {
    const { booking } = await newBooking();
    const base = { tenantId: f.tenant.id, bookingId: booking.id, sizeBytes: 4, data: Buffer.from("test") };
    await expect(owner.bookingReceipt.create({ data: { ...base, contentType: "text/html" } })).rejects.toThrow();
    await expect(owner.bookingReceipt.create({ data: { ...base, contentType: "application/pdf", sizeBytes: 3 } })).rejects.toThrow();
  });
});

describe("enlace directo desde la reserva", () => {
  it("?reserva= muestra solo esa transferencia, en cualquier estado, y un valor inválido se ignora", async () => {
    const a = await newBooking("20:00", 1);
    const b = await newBooking("21:30", 2);
    await reportTransferByLink(f.tenant.slug, a.booking.code, a.token, null, publicActor, later);
    const direct = await listTransferQueue(f.ctx, { reserva: a.booking.id }, later);
    expect(direct.bookings.map((x) => x.id)).toEqual([a.booking.id]);
    // La que está en otro estado (esperando) también se encuentra directo, sin cambiar de pestaña.
    expect((await listTransferQueue(f.ctx, { reserva: b.booking.id }, later)).bookings.map((x) => x.id)).toEqual([b.booking.id]);
    const ignored = await listTransferQueue(f.ctx, { reserva: "no-es-un-id" }, later);
    expect(ignored.reserva).toBeNull();
    expect(ignored.bookings.map((x) => x.id)).toEqual([a.booking.id]);
  });
});

describe("comprobantes en el bucket privado (opcional)", () => {
  function memStore() {
    const m = new Map<string, { data: Uint8Array; contentType: string }>();
    const store: ObjectStore = {
      async put(k, d, c) { m.set(k, { data: d, contentType: c }); },
      async get(k) { return m.get(k) ?? null; },
      async delete(k) { m.delete(k); },
    };
    return { m, store };
  }
  afterAll(() => setReceiptStoreForTests(undefined));

  it("guarda solo metadatos en PostgreSQL, sirve el archivo con permiso y no lo expone a otro complejo", async () => {
    const { m, store } = memStore();
    setReceiptStoreForTests(store);
    const { booking, token } = await newBooking();
    await reportTransferByLink(f.tenant.slug, booking.code, token, "OP-9", publicActor, later, await prepareReceipt(await png(), "c.png"));
    const row = await owner.bookingReceipt.findFirstOrThrow({ where: { bookingId: booking.id } });
    expect(row.data).toBeNull();
    expect(row.storageKey).toMatch(new RegExp(`^receipts/${f.tenant.id}/[0-9a-f-]{36}$`));
    expect(m.size).toBe(1);
    const read = await readReceipt(f.ctx, booking.id);
    expect(read!.data.length).toBe(row.sizeBytes);
    // otro complejo no lo ve (RLS) aunque conozca el id
    const other = await makeTenant("rcpt-otro");
    expect(await readReceipt(other.ctx, booking.id)).toBeNull();
    // reemplazar conserva el objeto anterior (no se borra documentación financiera)
    await attachReceiptByLink(f.tenant.slug, booking.code, token, await prepareReceipt(pdf()), publicActor);
    expect(m.size).toBe(2);
    expect((await readReceipt(f.ctx, booking.id))!.contentType).toBe("application/pdf");
  });

  it("si el bucket falla no cae a PostgreSQL ni confirma nada", async () => {
    setReceiptStoreForTests({ put: async () => { throw new Error("caído"); }, get: async () => null, delete: async () => {} });
    const { booking, token } = await newBooking("21:00", 2);
    await expect(reportTransferByLink(f.tenant.slug, booking.code, token, "OP-10", publicActor, later, await prepareReceipt(pdf()))).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    expect(await owner.bookingReceipt.count({ where: { bookingId: booking.id } })).toBe(0);
    expect((await owner.booking.findUniqueOrThrow({ where: { id: booking.id } })).paymentStatus).toBe("AWAITING_TRANSFER");
  });
});
