import { describe, expect, it } from "vitest";
import { buildAvailabilityMessage, horariosBlock, slotKey, type ShareData } from "@/modules/messaging/availability-message";
import { DEFAULT_TEMPLATES, validateTemplate } from "@/modules/messaging/templates";

const data = (over: Partial<ShareData> = {}): ShareData => ({
  complexName: "Complejo Central", currency: "ARS", dateLabel: "Hoy", durationMinutes: 60, template: DEFAULT_TEMPLATES.disponibilidad,
  courts: [
    { id: "a", name: "Cancha 1", sport: "PADEL", slots: [{ startsAt: "1", time: "17:00", priceAmount: 2_000_000 }, { startsAt: "2", time: "19:00", priceAmount: 2_000_000 }] },
    { id: "b", name: "Cancha 2", sport: "FOOTBALL_5", slots: [{ startsAt: "1", time: "18:00", priceAmount: null }] },
  ],
  publicUrl: "https://turnup.example/central", address: null, locationUrl: null, ...over,
});

describe("mensaje de disponibilidad (V2-G)", () => {
  it("formato del ejemplo, en orden, con el aviso y el enlace público", () => {
    const d = data();
    const text = buildAvailabilityMessage(d, new Set([slotKey("a", "1"), slotKey("a", "2")]), false);
    expect(text).toBe("🎾 ¡Turnos disponibles en Complejo Central!\n📅 Hoy · turnos de 60 min\n\nCancha 1:\n• 17:00\n• 19:00\n\nLa disponibilidad puede cambiar: el turno queda confirmado recién al reservarlo.\nReservá tu turno acá:\nhttps://turnup.example/central");
  });
  it("deportes mezclados usan un emoji neutro; precios opcionales solo donde hay tarifa", () => {
    const d = data();
    const all = new Set([slotKey("a", "1"), slotKey("b", "1")]);
    expect(buildAvailabilityMessage(d, all, true)).toMatch(/^🏟️ /);
    expect(horariosBlock(d, all, true)).toBe("Cancha 1:\n• 17:00 — $ 20.000\n\nCancha 2:\n• 18:00");
    expect(horariosBlock(d, new Set(), true)).toBeNull();
  });
  it("la plantilla no admite datos de clientes ni el enlace privado", () => {
    expect(validateTemplate("disponibilidad", DEFAULT_TEMPLATES.disponibilidad)).toEqual([]);
    for (const v of ["{nombre}", "{enlace}", "{telefono}", "{saldo}"]) expect(validateTemplate("disponibilidad", `{horarios} ${v}`).length).toBeGreaterThan(0);
  });
});
