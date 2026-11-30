import { describe, expect, it } from "vitest";
import { availableKinds, buildGeneralMessage, buildMessage, generalKinds, MESSAGE_KINDS, type MessageData } from "@/modules/messaging/booking-messages";
import {
  bookingValues, DEFAULT_TEMPLATES, generalValues, KIND_VARIABLES, normalizeTemplate, renderForKind, renderTemplate, TEMPLATE_MAX_LENGTH, validateTemplate, VARIABLES,
} from "@/modules/messaging/templates";

const NOW = new Date("2026-12-01T15:00:00Z");
const LINK = "https://turnup.example/central/reserva/ABCD2345?t=" + "x".repeat(43);
const d = (o: Partial<MessageData> = {}): MessageData => ({
  customerName: "Nicolás Gómez", complexName: "Complejo Central", courtName: "Cancha 2", sportLabel: "Pádel",
  startsAt: new Date("2026-12-02T16:00:00Z"), endsAt: new Date("2026-12-02T17:00:00Z"), timezone: "America/Argentina/Buenos_Aires",
  currency: "ARS", total: 40_000_00, depositRequested: null, paid: 10_000_00, due: 30_000_00, alias: "central.mp",
  address: "Av. 1 100, Rosario", privateUrl: LINK, operational: "CONFIRMED", financial: "DEPOSIT", transferReported: false,
  publicUrl: "https://turnup.example/central", locationUrl: "https://maps.example/x", expiresAt: new Date("2026-12-01T15:30:00Z"),
  verifiedTransfer: 10_000_00, lastPayment: 10_000_00, refunds: 5_000_00, reason: "Lluvia", transfer: "verified",
  previous: { startsAt: new Date("2026-12-01T22:00:00Z"), endsAt: new Date("2026-12-01T23:00:00Z"), courtName: "Cancha 1" },
  ...o,
});

describe("plantillas: el texto editable predeterminado equivale al mensaje del sistema", () => {
  const scenarios: [string, Partial<MessageData>][] = [
    ["confirmada con seña", {}],
    ["pendiente con seña pedida", { operational: "PENDING", depositRequested: 10_000_00, paid: 0, due: null, transfer: "awaiting", verifiedTransfer: null, lastPayment: null }],
    ["cancelada", { operational: "CANCELLED", due: null }],
    ["rechazada por transferencia", { operational: "REJECTED", due: null, transfer: "reported" }],
    ["vencida", { operational: "EXPIRED", due: null }],
    ["terminada con saldo", { operational: "FINISHED", paid: 25_000_00, due: 15_000_00, financial: "PARTIAL", transfer: null, verifiedTransfer: null, lastPayment: 15_000_00 }],
    ["pagada", { paid: 40_000_00, due: 0, financial: "PAID" }],
  ];
  for (const [name, o] of scenarios) {
    it(name, () => {
      const data = d(o);
      for (const k of availableKinds(data)) {
        expect(renderForKind(k, DEFAULT_TEMPLATES[k], bookingValues(data, NOW)), k).toBe(buildMessage(k, data, NOW));
      }
    });
  }
  it("generales", () => {
    const g = { customerName: "Ana", complexName: "Complejo Central", address: "Av. 1", locationUrl: "https://maps.example/x", publicUrl: "https://turnup.example/central" };
    for (const k of generalKinds(g)) expect(renderForKind(k, DEFAULT_TEMPLATES[k], generalValues(g))).toBe(buildGeneralMessage(k, g));
  });
  it("todas las plantillas predeterminadas son válidas para su tipo", () => {
    for (const k of MESSAGE_KINDS) expect(validateTemplate(k, DEFAULT_TEMPLATES[k]), k).toEqual([]);
  });
});

describe("plantillas: armado seguro", () => {
  it("dato faltante: desaparece el segmento opcional o la línea; nunca queda {variable}", () => {
    expect(renderTemplate("Transferí {sena}[ al alias {alias}].\nAlias: {alias}\nFin", { sena: "$ 10", alias: null })).toBe("Transferí $ 10.\nFin");
    expect(renderTemplate("A {x}", {})).toBe("");
  });
  it("una sola pasada: un valor con llaves no inyecta otras variables", () => {
    expect(renderTemplate("Hola {nombre}", { nombre: "{enlace}", enlace: LINK })).toBe("Hola {enlace}");
  });
  it("texto plano: HTML y caracteres de control no se interpretan; largo máximo", () => {
    expect(renderTemplate("<b>{nombre}</b>", { nombre: "<script>" })).toBe("<b><script></b>"); // se muestra como texto, nunca como HTML
    expect(normalizeTemplate("a\r\nb\u0007c‮")).toBe("a\nbc");
    expect(renderTemplate("x".repeat(2000), {}).length).toBe(1200);
  });
  it("validación: vacío, largo, variables desconocidas o no permitidas, llaves y corchetes", () => {
    expect(validateTemplate("confirmacion", "   ")).toEqual([{ code: "EMPTY" }]);
    expect(validateTemplate("confirmacion", "a".repeat(TEMPLATE_MAX_LENGTH + 1))[0]!.code).toBe("TOO_LONG");
    expect(validateTemplate("confirmacion", "Hola {telefono}")).toEqual([{ code: "UNKNOWN_VARIABLE", detail: "telefono" }]);
    expect(validateTemplate("confirmacion", "Hola {nombre")).toEqual([{ code: "BRACKETS", detail: "{" }]);
    expect(validateTemplate("confirmacion", "Hola [a [b]]")[0]!.code).toBe("BRACKETS");
    expect(validateTemplate("confirmacion", "Hola {{nombre}}")[0]!.code).toBe("BRACKETS");
    expect(validateTemplate("confirmacion", "Hola\u0007")[0]!.code).toBe("CONTROL_CHARS");
  });
  it("los mensajes generales y la ubicación no pueden llevar el enlace privado ni datos de la reserva", () => {
    for (const k of ["contacto-general", "enlace-publico", "ubicacion-general", "ubicacion"] as const) {
      expect(validateTemplate(k, "Mirá {enlace}")).toEqual([{ code: "NOT_ALLOWED", detail: "enlace" }]);
      expect(KIND_VARIABLES[k]).not.toContain("enlace");
    }
    expect(validateTemplate("contacto-general", "Saldo {saldo}")).toEqual([{ code: "NOT_ALLOWED", detail: "saldo" }]);
    // Aunque llegara una plantilla con {enlace}, el armado por tipo no tiene ese valor
    expect(renderForKind("contacto-general", "Hola {saludo_corto}\n{enlace}", { saludo_corto: "Hola.", enlace: LINK } as never)).toBe("Hola Hola.");
  });
  it("cada variable tiene descripción", () => {
    for (const k of Object.keys(VARIABLES)) expect(VARIABLES[k as keyof typeof VARIABLES].length).toBeGreaterThan(3);
  });
});
