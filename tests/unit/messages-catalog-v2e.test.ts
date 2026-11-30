import { describe, expect, it } from "vitest";
import {
  availableKinds, buildGeneralMessage, buildMessage, generalKinds, MESSAGE_KINDS, MESSAGE_LABEL, pickSuggested, type MessageData,
} from "@/modules/messaging/booking-messages";

/** V2 etapa E: catálogo completo de mensajes y reglas de coherencia con el estado real. */
const NOW = new Date("2026-12-01T15:00:00Z"); // martes 12:00 en Buenos Aires
const LINK = "https://turnup.example/central/reserva/ABCD2345?t=" + "x".repeat(43);
const PUBLIC = "https://turnup.example/central";
const MAPS = "https://www.google.com/maps/dir/?api=1&destination=-34.6,-58.4";

function data(over: Partial<MessageData> = {}): MessageData {
  return {
    customerName: "Nicolás Gómez", complexName: "Complejo Central", courtName: "Cancha 2", sportLabel: "Pádel",
    startsAt: new Date("2026-12-02T16:00:00Z"), endsAt: new Date("2026-12-02T17:00:00Z"),
    timezone: "America/Argentina/Buenos_Aires", currency: "ARS",
    total: 40_000_00, depositRequested: null, paid: 0, due: 40_000_00, alias: null, address: null,
    privateUrl: LINK, operational: "CONFIRMED", financial: "UNPAID", transferReported: false,
    publicUrl: PUBLIC, ...over,
  };
}
const kinds = (over: Partial<MessageData>) => availableKinds(data(over));

describe("catálogo de la Etapa E", () => {
  it("cada tipo tiene etiqueta y no hay duplicados", () => {
    expect(new Set(MESSAGE_KINDS).size).toBe(MESSAGE_KINDS.length);
    for (const k of MESSAGE_KINDS) expect(MESSAGE_LABEL[k]).toBeTruthy();
  });

  it("reserva recibida: solicitud por aprobar y aviso de transferencia (sin afirmar aprobación)", () => {
    expect(kinds({ operational: "PENDING", due: null })).toEqual(["recibida", "contacto"]);
    const r = buildMessage("recibida", data({ operational: "PENDING", due: null }), NOW);
    expect(r).toContain("Recibimos tu solicitud de reserva en Complejo Central: Cancha 2, mañana de 13:00 a 14:00.");
    expect(r).toContain("Te avisamos cuando la confirmemos.");
    const t = buildMessage("recibida", data({ operational: "PENDING", due: null, transferReported: true, transfer: "reported" }), NOW);
    expect(t).toContain("Recibimos el aviso de tu transferencia");
    expect(t).toContain("Vamos a verificar el pago");
    expect(t).not.toMatch(/verificamos|aprobad|confirmada/i);
  });

  it("recordatorio de seña con plazo real; no se ofrece si la transferencia ya fue informada ni si se pagó", () => {
    const pend = { operational: "PENDING" as const, depositRequested: 10_000_00, due: null, alias: "central.mp", expiresAt: new Date("2026-12-01T15:30:00Z"), transfer: "awaiting" as const };
    const m = buildMessage("sena-recordatorio", data(pend), NOW);
    expect(m).toContain("todavía espera la seña de $ 10.000.");
    expect(m).toContain("Tenés tiempo hasta hoy a las 12:30 para informar la transferencia; si no, la reserva vence y el horario se libera.");
    expect(m).toContain("Alias: central.mp.");
    expect(kinds({ ...pend, transferReported: true, transfer: "reported" })).not.toContain("sena-recordatorio");
    expect(kinds({ ...pend, transferReported: true, transfer: "reported" })).not.toContain("sena");
    expect(kinds({ operational: "CONFIRMED", paid: 10_000_00, due: 30_000_00, financial: "DEPOSIT", transfer: "verified", verifiedTransfer: 10_000_00 })).not.toContain("sena");
  });

  it("transferencia aprobada solo con la transferencia verificada; incluye importe verificado, total y saldo", () => {
    const ok = { operational: "CONFIRMED" as const, paid: 10_000_00, due: 30_000_00, financial: "DEPOSIT" as const, transfer: "verified" as const, verifiedTransfer: 10_000_00 };
    expect(kinds(ok)).toContain("transferencia-aprobada");
    // Lo único abonado es esa transferencia: no se duplica como "pago parcial"
    expect(kinds({ ...ok, lastPayment: 10_000_00 })).not.toContain("pago-parcial");
    expect(kinds({ ...ok, paid: 15_000_00, due: 25_000_00, lastPayment: 5_000_00 })).toContain("pago-parcial");
    expect(buildMessage("transferencia-aprobada", data(ok), NOW)).toBe([
      "¡Hola, Nicolás! Verificamos tu transferencia de $ 10.000 y tu reserva en Complejo Central está confirmada.",
      "Cancha 2, mañana de 13:00 a 14:00.",
      "Total: $ 40.000. Abonado: $ 10.000. Restante: $ 30.000.",
      `Consultá el estado de tu reserva acá: ${LINK}`,
    ].join("\n"));
    // Pendiente de verificación: nunca "aprobada"
    expect(kinds({ operational: "PENDING", due: null, transferReported: true, transfer: "reported", depositRequested: 10_000_00 })).not.toContain("transferencia-aprobada");
  });

  it("transferencia rechazada ≠ cancelación: otro mensaje, con el motivo del complejo", () => {
    const rej = { operational: "REJECTED" as const, due: null, transfer: "reported" as const, reason: "No llegó el dinero" };
    expect(kinds(rej)).toEqual(["transferencia-rechazada", "contacto"]);
    const m = buildMessage("transferencia-rechazada", data(rej), NOW);
    expect(m).toContain("No pudimos verificar la transferencia de tu reserva");
    expect(m).toContain("la reserva no quedó confirmada");
    expect(m).toContain("Motivo: No llegó el dinero.");
    expect(m).not.toMatch(/cancelad|devoluci|reintegr/i);
    expect(kinds({ operational: "REJECTED", due: null, transfer: null })).toEqual(["rechazada", "contacto"]);
  });

  it("cancelación: sin confirmar nada; devolución solo si hay un registro real; motivo solo si se pasa", () => {
    expect(kinds({ operational: "CANCELLED", due: null })).toEqual(["cancelada", "contacto"]);
    const sin = buildMessage("cancelada", data({ operational: "CANCELLED", due: null, paid: 10_000_00 }), NOW);
    expect(sin).toContain("quedó cancelada.");
    expect(sin).not.toMatch(/devoluci|reintegr|Motivo/);
    const con = buildMessage("cancelada", data({ operational: "CANCELLED", due: null, refunds: 10_000_00, reason: "Lluvia" }), NOW);
    expect(con).toContain("Motivo: Lluvia.");
    expect(con).toContain("Registramos una devolución de $ 10.000.");
    for (const k of ["confirmacion", "recordatorio", "saldo", "sena", "pago-completo"] as const) expect(kinds({ operational: "CANCELLED", due: null })).not.toContain(k);
  });

  it("reprogramación: anterior y nuevo horario, cancha nueva si cambió; sin datos anteriores no los inventa", () => {
    const prev = { startsAt: new Date("2026-12-01T22:00:00Z"), endsAt: new Date("2026-12-01T23:00:00Z"), courtName: "Cancha 1" };
    expect(kinds({ previous: prev })).toContain("reprogramada");
    expect(buildMessage("reprogramada", data({ previous: prev, paid: 10_000_00, due: 30_000_00, financial: "DEPOSIT" }), NOW)).toBe([
      "¡Hola, Nicolás! Reprogramamos tu reserva en Complejo Central.",
      "Antes: Cancha 1, hoy de 19:00 a 20:00.",
      "Ahora: Cancha 2, mañana de 13:00 a 14:00.",
      "Total: $ 40.000. Abonado: $ 10.000. Restante: $ 30.000.",
      `Consultá el estado de tu reserva acá: ${LINK}`,
    ].join("\n"));
    expect(buildMessage("reprogramada", data({ previous: { ...prev, courtName: "Cancha 2" } }), NOW)).toContain("Antes: hoy de 19:00 a 20:00.");
    const sinAntes = buildMessage("reprogramada", data({ previous: null }), NOW);
    expect(sinAntes).not.toContain("Antes:");
    expect(kinds({ previous: null })).not.toContain("reprogramada");
  });

  it("vencida y rechazada", () => {
    expect(kinds({ operational: "EXPIRED", due: null })).toEqual(["vencida", "contacto"]);
    const v = buildMessage("vencida", data({ operational: "EXPIRED", due: null }), NOW);
    expect(v).toContain("venció porque no se completó a tiempo");
    expect(v).toContain(`podés volver a reservar acá: ${PUBLIC}`);
    expect(buildMessage("rechazada", data({ operational: "REJECTED", due: null, reason: "Cancha en mantenimiento" }), NOW)).toContain("Motivo: Cancha en mantenimiento.");
  });

  it("pago parcial: informa lo abonado y el restante, sin presentarlo como completo", () => {
    const p = { paid: 25_000_00, due: 15_000_00, financial: "PARTIAL" as const, lastPayment: 15_000_00 };
    expect(kinds(p)).toContain("pago-parcial");
    const m = buildMessage("pago-parcial", data(p), NOW);
    expect(m).toContain("Registramos tu pago de $ 15.000 para tu turno mañana a las 13:00 en Cancha 2.");
    expect(m).toContain("Abonado: $ 25.000. Restante: $ 15.000.");
    expect(m).not.toMatch(/totalmente|completo/i);
    expect(kinds({ paid: 40_000_00, due: 0, financial: "PAID", lastPayment: 30_000_00 })).not.toContain("pago-parcial");
    expect(kinds({ paid: 40_000_00, due: 0, financial: "PAID", lastPayment: 30_000_00 })).not.toContain("saldo");
  });

  it("ubicación de la reserva solo con dirección o mapa; sin enlace privado", () => {
    expect(kinds({})).not.toContain("ubicacion");
    const u = buildMessage("ubicacion", data({ address: "Av. Siempre Viva 742, Rosario", locationUrl: MAPS }), NOW);
    expect(u).toContain("Av. Siempre Viva 742, Rosario");
    expect(u).toContain(MAPS);
    expect(u).not.toContain(LINK);
    expect(kinds({ address: "Av. 1", operational: "FINISHED" })).not.toContain("ubicacion");
  });

  it("sugerencia: la operación recién hecha si es válida para el estado; si no, la del estado", () => {
    const k = kinds({ operational: "CONFIRMED" });
    expect(pickSuggested(k, "confirmacion")).toBe("confirmacion");
    expect(pickSuggested(k, "recordatorio")).toBe("recordatorio");
    // Una URL o un botón viejo no pueden forzar un mensaje que contradice el estado
    expect(pickSuggested(kinds({ operational: "CANCELLED", due: null }), "confirmacion")).toBe("cancelada");
    expect(pickSuggested(k, "transferencia-aprobada")).toBe("confirmacion");
    expect(pickSuggested(k, "<script>")).toBe("confirmacion");
  });

  it("mensajes generales: sin datos ni enlaces privados de reservas", () => {
    const g = { customerName: "Nicolás Gómez", complexName: "Complejo Central", address: "Av. 1, Rosario", locationUrl: MAPS, publicUrl: PUBLIC };
    expect(generalKinds(g)).toEqual(["contacto-general", "enlace-publico", "ubicacion-general"]);
    expect(generalKinds({ ...g, address: null, locationUrl: null })).toEqual(["contacto-general", "enlace-publico"]);
    for (const k of generalKinds(g)) {
      const m = buildGeneralMessage(k, g);
      expect(m).not.toMatch(/reserva\/|\?t=|Cancha|\$/);
    }
    expect(buildGeneralMessage("enlace-publico", g)).toContain(PUBLIC);
    expect(buildGeneralMessage("ubicacion-general", g)).toContain(MAPS);
    expect(buildGeneralMessage("contacto-general", g)).toBe("Hola, Nicolás. Te escribimos de Complejo Central.");
  });

  it("datos faltantes: sin precio no hay importes en ningún mensaje de la reserva", () => {
    const d = data({ total: null, due: null, financial: "NO_PRICE" });
    for (const k of availableKinds(d)) expect(buildMessage(k, d, NOW)).not.toMatch(/\$ \d/);
  });
});
