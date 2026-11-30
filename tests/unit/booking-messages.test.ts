import { describe, expect, it } from "vitest";
import { availableKinds, buildMessage, cleanText, MESSAGE_MAX_LENGTH, type MessageData } from "@/modules/messaging/booking-messages";

const NOW = new Date("2026-12-01T15:00:00Z"); // 12:00 en Buenos Aires
const LINK = "https://turnup.example/complejo-central/reserva/ABCD2345?t=" + "x".repeat(43);

function data(over: Partial<MessageData> = {}): MessageData {
  return {
    customerName: "Lucas Pérez",
    complexName: "Complejo Central",
    courtName: "Cancha 2",
    sportLabel: "Pádel",
    startsAt: new Date("2026-12-02T16:00:00Z"), // miércoles 13:00
    endsAt: new Date("2026-12-02T17:00:00Z"),
    timezone: "America/Argentina/Buenos_Aires",
    currency: "ARS",
    total: 40_000_00,
    depositRequested: null,
    paid: 10_000_00,
    due: 30_000_00,
    alias: null,
    address: null,
    privateUrl: LINK,
    operational: "CONFIRMED",
    financial: "DEPOSIT",
    transferReported: false,
    ...over,
  };
}

describe("mensajes de WhatsApp de una reserva", () => {
  it("confirmación con total, abonado, restante y el enlace privado", () => {
    const m = buildMessage("confirmacion", data(), NOW);
    expect(m).toBe([
      "¡Hola, Lucas! Tu reserva en Complejo Central está confirmada.",
      "Cancha 2, mañana de 13:00 a 14:00.",
      "Total: $ 40.000. Abonado: $ 10.000. Restante: $ 30.000.",
      `Consultá el estado de tu reserva acá: ${LINK}`,
      "¡Te esperamos!",
    ].join("\n"));
  });

  it("sin pagos no inventa 'abonado'; sin precio no muestra importes", () => {
    expect(buildMessage("confirmacion", data({ paid: 0, due: 40_000_00, financial: "UNPAID" }), NOW)).toContain("Total: $ 40.000.\n");
    expect(buildMessage("confirmacion", data({ paid: 0, due: 40_000_00, financial: "UNPAID" }), NOW)).not.toContain("Abonado");
    const noPrice = buildMessage("confirmacion", data({ total: null, paid: 0, due: null, financial: "NO_PRICE" }), NOW);
    expect(noPrice).not.toMatch(/Total|Abonado|Restante|\$/);
  });

  it("la fecha usa la zona del complejo: hoy, mañana o el día con nombre", () => {
    expect(buildMessage("recordatorio", data({ startsAt: new Date("2026-12-01T22:00:00Z"), endsAt: new Date("2026-12-01T23:00:00Z") }), NOW)).toContain("Te esperamos hoy a las 19:00");
    // 01:30 del 2/12 en Buenos Aires es 04:30 UTC: es "mañana" aunque en UTC sea otro horario
    expect(buildMessage("contacto", data({ startsAt: new Date("2026-12-02T04:30:00Z"), endsAt: new Date("2026-12-02T05:30:00Z") }), NOW)).toContain("mañana de 01:30 a 02:30");
    expect(buildMessage("contacto", data({ startsAt: new Date("2026-12-05T16:00:00Z"), endsAt: new Date("2026-12-05T17:00:00Z") }), NOW)).toContain("el sábado 5/12 de 13:00 a 14:00");
  });

  it("pedido de seña: distingue seña pedida, con alias o remitiendo al enlace, sujeta a verificación", () => {
    const base = { operational: "PENDING" as const, depositRequested: 10_000_00, paid: 0, due: null, financial: "UNPAID" as const };
    const withAlias = buildMessage("sena", data({ ...base, alias: "complejo.central.mp" }), NOW);
    expect(withAlias).toContain("transferí $ 10.000 al alias complejo.central.mp y reportá el pago desde tu enlace: " + LINK);
    expect(withAlias).toContain("La confirmación queda sujeta a que verifiquemos el pago.");
    expect(withAlias).not.toContain("Abonado");
    const noAlias = buildMessage("sena", data({ ...base, alias: null }), NOW);
    expect(noAlias).not.toContain("alias");
    expect(noAlias).toContain("En tu enlace están los datos para transferir");
  });

  it("recordatorio y saldo muestran el saldo exigible; la dirección solo si existe", () => {
    const r = buildMessage("recordatorio", data({ address: "Av. Siempre Viva 742" }), NOW);
    expect(r).toContain("Saldo pendiente: $ 30.000.");
    expect(r).toContain("Dirección: Av. Siempre Viva 742.");
    expect(buildMessage("recordatorio", data({ due: 0, paid: 40_000_00, financial: "PAID" }), NOW)).not.toContain("Saldo");
    expect(buildMessage("recordatorio", data(), NOW)).not.toContain("Dirección");
    expect(buildMessage("saldo", data(), NOW)).toContain("Queda un saldo de $ 30.000 sobre un total de $ 40.000.");
  });

  it("pago completo", () => {
    // V2-E: texto según el ejemplo aprobado en la Etapa E (antes: "Registramos el pago completo…").
    expect(buildMessage("pago-completo", data({ paid: 40_000_00, due: 0, financial: "PAID" }), NOW)).toBe([
      "¡Hola, Lucas! 👋",
      "Confirmamos que tu reserva en Complejo Central está totalmente abonada.",
      "Total abonado: $ 40.000.",
      "Saldo pendiente: $ 0.",
      "Podés consultar los detalles de tu reserva acá:",
      LINK,
      "¡Muchas gracias!",
    ].join("\n"));
  });

  it("datos cargados por personas: sin saltos de línea, controles ni marcas invisibles inyectadas", () => {
    const m = buildMessage("contacto", data({ customerName: "  Ana\nMaría‮  ", courtName: "Cancha\t1\n\nVIP" }), NOW);
    expect(m.split("\n")[0]).toBe("Hola, Ana.");
    expect(m).toContain("Cancha 1 VIP, mañana");
    expect(cleanText("a\u0000b​c")).toBe("a b c");
    expect(buildMessage("contacto", data({ customerName: "   " }), NOW).startsWith("Hola.")).toBe(true);
  });

  it("nunca supera la longitud máxima", () => {
    expect(buildMessage("recordatorio", data({ address: "x".repeat(5000) }), NOW).length).toBeLessThanOrEqual(MESSAGE_MAX_LENGTH);
  });

  it("los tipos disponibles dependen del estado; el primero es el sugerido", () => {
    // V2-E: catálogo ampliado (recordatorio de seña, reserva recibida, cancelación). Lo que no
    // corresponde al estado sigue sin ofrecerse.
    expect(availableKinds({ operational: "PENDING", financial: "UNPAID", depositRequested: 10_000_00, due: null, transferReported: false })).toEqual(["sena", "sena-recordatorio", "contacto"]);
    expect(availableKinds({ operational: "PENDING", financial: "UNPAID", depositRequested: 10_000_00, due: null, transferReported: true })).toEqual(["recibida", "contacto"]);
    expect(availableKinds({ operational: "CONFIRMED", financial: "DEPOSIT", depositRequested: null, due: 30_000_00, transferReported: false })).toEqual(["confirmacion", "recordatorio", "saldo", "contacto"]);
    expect(availableKinds({ operational: "IN_PROGRESS", financial: "DEPOSIT", depositRequested: null, due: 30_000_00, transferReported: false })).toEqual(["saldo", "contacto"]);
    expect(availableKinds({ operational: "FINISHED", financial: "PARTIAL", depositRequested: null, due: 5_000_00, transferReported: false })).toEqual(["saldo", "contacto"]);
    expect(availableKinds({ operational: "FINISHED", financial: "PAID", depositRequested: null, due: 0, transferReported: false })).toEqual(["pago-completo", "contacto"]);
    expect(availableKinds({ operational: "CANCELLED", financial: "UNPAID", depositRequested: null, due: null, transferReported: false })).toEqual(["cancelada", "contacto"]);
    expect(availableKinds({ operational: "NO_SHOW", financial: "DEPOSIT", depositRequested: null, due: null, transferReported: false })).toEqual(["contacto"]);
  });
});
