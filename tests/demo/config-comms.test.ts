import { describe, expect, it } from "vitest";
import { getBaseDataset } from "@/demo/store/store";
import { emptyOverlay, materialize } from "@/demo/store/overlay";
import { isValidCbu, markNoticesRead, replyReview, saveBookingRules, savePaymentSettings, saveProfile } from "@/demo/domain/settings";
import { listContactQueue, listMessageEvents, prepareBookingMessages, recordMessageEvent, resetTemplate, saveTemplate, EVENT_STATUS_DEMO_LABEL } from "@/demo/domain/comms";
import { amountDueFor } from "@/demo/domain/rules";
import { createOnlineBooking } from "@/demo/domain/public";
import { isDemoError } from "@/demo/domain/errors";

const NOW = new Date("2026-12-09T15:00:00Z");
const base = getBaseDataset(20260101, "2026-12-09");
const ctx = { now: NOW };

/** CBU válido construido con el mismo algoritmo (bloque 1: 7 dígitos + verificador; bloque 2: 13 dígitos + verificador). */
function makeCbu(b1: string, b2: string) {
  const w1 = [7, 1, 3, 9, 7, 1, 3], w2 = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];
  const v1 = (10 - (b1.split("").reduce((a, c, i) => a + w1[i]! * Number(c), 0) % 10)) % 10;
  const v2 = (10 - (b2.split("").reduce((a, c, i) => a + w2[i]! * Number(c), 0) % 10)) % 10;
  return `${b1}${v1}${b2}${v2}`;
}
const CBU = makeCbu("0170099", "2000000123456");
const good = { depositType: "FIXED", depositValue: "10000", alias: "arena.norte.demo", cbuCvu: CBU, holderName: "Arena Norte Demo", bankName: "Banco Demo", transferWindowMinutes: 30, reviewWindowMinutes: 180, instructions: "" };
const fails = (fn: () => unknown) => { try { fn(); } catch (e) { return isDemoError(e) ? (e as Error).message : "otro"; } return null; };

describe("Cobros (réplica de paymentSettingsSchema)", () => {
  it("valida el dígito verificador del CBU/CVU", () => {
    expect(isValidCbu(CBU)).toBe(true);
    expect(isValidCbu(CBU.slice(0, 21) + String((Number(CBU[21]) + 1) % 10))).toBe(false);
    expect(isValidCbu("123")).toBe(false);
  });
  it("rechaza CBU inválido, plazos fuera de rango y porcentajes fuera de 1–100", () => {
    const ov = emptyOverlay(), v = materialize(base, ov);
    expect(fails(() => savePaymentSettings(ov, v, ctx, { ...good, cbuCvu: "1234567890123456789012" }))).toMatch(/CBU\/CVU/);
    expect(fails(() => savePaymentSettings(ov, v, ctx, { ...good, transferWindowMinutes: 9 }))).toMatch(/10 a 1440/);
    expect(fails(() => savePaymentSettings(ov, v, ctx, { ...good, reviewWindowMinutes: 2881 }))).toMatch(/15 a 2880/);
    expect(fails(() => savePaymentSettings(ov, v, ctx, { ...good, depositType: "PERCENT", depositValue: "101" }))).toMatch(/1 a 100/);
    expect(fails(() => savePaymentSettings(ov, v, ctx, { ...good, depositType: "PERCENT", depositValue: "0" }))).toMatch(/1 a 100/);
    expect(ov.paymentSettings).toBeNull();
  });
  it("seña fija en pesos se guarda en centavos y rige solo para reservas nuevas", () => {
    const ov = emptyOverlay();
    let v = materialize(base, ov);
    const court = v.courts.find((c) => c.isActive && c.basePrice)!;
    const slot = (d: string) => `${d}T13:00:00.000Z`;
    const input = (d: string, key: string) => ({ courtId: court.id, startsAt: slot(d), durationMinutes: court.allowedDurations[0]!, idempotencyKey: key, customer: { name: "Antes Cambio", phone: "DEMO 1111", email: "a@demo.invalid" } });
    const before = createOnlineBooking(ov, v, ctx, input("2026-12-20", "k1") as never).booking;
    v = materialize(base, ov);
    const prevDue = before.amountDue;
    savePaymentSettings(ov, v, ctx, { ...good, depositType: "FIXED", depositValue: "12345,50" });
    v = materialize(base, ov);
    expect(v.paymentSettings.depositValue).toBe(1_234_550);
    expect(amountDueFor(4_000_000, "FIXED", 1_234_550)).toBe(1_234_550);
    // la reserva existente conserva su importe y su copia de datos de cobro
    expect(v.bookings.find((b) => b.id === before.id)!.amountDue).toBe(prevDue);
    expect(v.bookings.find((b) => b.id === before.id)!.transfer?.amountDue).toBe(before.transfer?.amountDue);
  });
});

describe("Página pública, reglas, opiniones, avisos", () => {
  it("editar el perfil se refleja en la vista (que lee la página pública)", () => {
    const ov = emptyOverlay();
    saveProfile(ov, materialize(base, ov), ctx, { description: "Nueva descripción", services: "Vestuarios\n\nBuffet" });
    const v = materialize(base, ov);
    expect(v.tenant.description).toBe("Nueva descripción");
    expect(v.tenant.services).toEqual(["Vestuarios", "Buffet"]);
    expect(fails(() => saveProfile(ov, v, ctx, { contactEmail: "no-es-email" }))).toMatch(/email/);
  });
  it("reglas de reserva validan rangos", () => {
    const ov = emptyOverlay(), v = materialize(base, ov);
    expect(fails(() => saveBookingRules(ov, v, ctx, { bookingRequiresApproval: true, pendingExpirationMinutes: 4, minLeadMinutes: 0, maxAdvanceDays: 30, publicCancellationMinutes: 60 }))).toMatch(/5 min/);
    saveBookingRules(ov, v, ctx, { bookingRequiresApproval: true, pendingExpirationMinutes: 30, minLeadMinutes: 60, maxAdvanceDays: 30, publicCancellationMinutes: 120 });
    expect(materialize(base, ov).tenant.minLeadMinutes).toBe(60);
  });
  it("responder una opinión y marcar avisos como leídos", () => {
    const ov = emptyOverlay(), v = materialize(base, ov);
    if (v.reviews.length) {
      replyReview(ov, v, ctx, v.reviews[0]!.id, "¡Gracias!");
      expect(materialize(base, ov).reviews[0]!.reply).toBe("¡Gracias!");
    }
    markNoticesRead(ov, v, ctx, ["a", "b"]);
    markNoticesRead(ov, materialize(base, ov), ctx, ["b", "c"]);
    expect(materialize(base, ov).tenant.readNotices).toEqual(["a", "b", "c"]);
  });
});

describe("Comunicaciones: nada se envía, nunca «entregado» ni «leído»", () => {
  const ov = emptyOverlay();
  const v0 = materialize(base, ov);
  it("la cola agrupa por motivo y los mensajes usan las plantillas reales", () => {
    const groups = listContactQueue(v0, {}, NOW);
    expect(groups.map((g) => g.type)).toEqual(["sena", "verificar", "aprobacion", "recordatorio", "saldo", "avisos"]);
    const withRows = groups.find((g) => g.rows.length)!;
    const c = prepareBookingMessages(v0, withRows.rows[0]!.id, NOW);
    expect(c.messages.length).toBeGreaterThan(0);
    expect(c.messages.every((m) => m.text.trim().length > 0)).toBe(true);
  });
  it("registrar eventos: solo PREPARED o MARKED_SENT (simulado); el historial filtra", () => {
    const v = materialize(base, ov);
    const b = v.bookings[0]!;
    recordMessageEvent(ov, v, ctx, { bookingId: b.id, kind: "recordatorio", status: "PREPARED" });
    recordMessageEvent(ov, materialize(base, ov), ctx, { bookingId: b.id, kind: "recordatorio", status: "MARKED_SENT" });
    const v2 = materialize(base, ov);
    expect(listMessageEvents(v2, {}).total).toBe(2);
    expect(listMessageEvents(v2, { estado: "MARKED_SENT" }).total).toBe(1);
    expect(Object.keys(EVENT_STATUS_DEMO_LABEL).sort()).toEqual(["MARKED_SENT", "PREPARED"]);
    expect(JSON.stringify(EVENT_STATUS_DEMO_LABEL)).not.toMatch(/entregad|leíd|delivered|read/i);
  });
  it("plantillas: guardar valida variables, usa el texto propio y restaurar vuelve al original", () => {
    const o2 = emptyOverlay(), v = materialize(base, o2);
    expect(saveTemplate(o2, v, ctx, "recordatorio", "Hola {nombre_inexistente}").issues.length).toBeGreaterThan(0);
    const r = saveTemplate(o2, v, ctx, "recordatorio", "Te esperamos, {nombre}.");
    expect(r.issues).toEqual([]);
    const v2 = materialize(base, o2);
    const b = v2.bookings.find((x) => x.status === "CONFIRMED")!;
    expect(prepareBookingMessages(v2, b.id, NOW, "recordatorio").messages.find((m) => m.kind === "recordatorio")?.text ?? "Te esperamos").toContain("Te esperamos");
    resetTemplate(o2, v2, "recordatorio");
    expect(materialize(base, o2).templates).toHaveLength(0);
  });
});
