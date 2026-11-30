import { describe, expect, it } from "vitest";
import { countryForTenant, parsePhone, whatsappLink, whatsappNumber } from "@/lib/contact/whatsapp";

describe("WhatsApp: números argentinos", () => {
  it.each([
    ["11 5555-1234", "5491155551234"],
    ["011 15 5555-1234", "5491155551234"],
    ["(0351) 15 412-3456", "5493514123456"],
    ["+54 9 11 5555-1234", "5491155551234"],
    ["2615123456", "5492615123456"],
    // con código de país y SIN el 9 de móvil: se agrega
    ["+54 336 442-1234", "5493364421234"],
    ["54 11 1234-5678", "5491112345678"],
    ["541112345678", "5491112345678"],
    ["5491112345678", "5491112345678"],
    ["0054 9 11 1234 5678", "5491112345678"],
    ["+54 0336 15 442-1234", "5493364421234"],
    ["336 15 400-1234", "5493364001234"],
    ["(0336) 442-1234", "5493364421234"],
    ["11 5555-1234 int. 22", "5491155551234"],
  ])("%s → %s", (raw, expected) => expect(whatsappNumber(raw)).toBe(expected));
});

describe("WhatsApp: números internacionales (no se les antepone 54)", () => {
  it.each([
    ["+1 415 555 1234", "14155551234"],
    ["+34 612 345 678", "34612345678"],
    ["+598 94 123 456", "59894123456"],
    ["+55 11 91234-5678", "5511912345678"],
    ["0034 612 345 678", "34612345678"],
    ["+44 (0)20 7946 0958", "442079460958"],
  ])("%s → %s", (raw, expected) => expect(whatsappNumber(raw)).toBe(expected));

  it("un extranjero escrito sin + no se adivina: no se arma el enlace", () => {
    expect(parsePhone("1 415 555 1234")).toEqual({ ok: false, reason: "ambiguous" });
    expect(parsePhone("598 94 123 456")).toEqual({ ok: false, reason: "ambiguous" });
    expect(whatsappNumber("34 612 345 678")).toBeNull();
  });
});

describe("WhatsApp: inválidos, ambiguos y país desconocido", () => {
  it.each(["", "   ", "123", "15 400-1234", "4123456", "+54 15 400-1234", "+0 123 4567 8901", "+1 23", "llamar al complejo", "11 5555 abcd"])(
    "«%s» no genera enlace",
    (raw) => expect(whatsappNumber(raw)).toBeNull(),
  );
  it("sin país configurado, un número local es ambiguo; uno con + sigue funcionando", () => {
    expect(parsePhone("11 5555-1234", null)).toEqual({ ok: false, reason: "ambiguous" });
    expect(whatsappNumber("+54 9 11 5555-1234", null)).toBe("5491155551234");
    expect(whatsappNumber("+1 415 555 1234", null)).toBe("14155551234");
  });
  it("el país del complejo sale de su zona horaria o moneda; si no, no se asume", () => {
    expect(countryForTenant({ timezone: "America/Argentina/Buenos_Aires", currency: "ARS" })).toBe("AR");
    expect(countryForTenant({ timezone: "America/Montevideo", currency: "UYU" })).toBeNull();
  });
});

describe("WhatsApp: enlace", () => {
  it("arma el enlace con texto codificado, sin enviar nada", () => {
    expect(whatsappLink("11 5555-1234", "Hola & chau")).toBe("https://wa.me/5491155551234?text=Hola%20%26%20chau");
  });
  it("codifica acentos, ñ, emojis y saltos de línea", () => {
    const url = whatsappLink("+34 612 345 678", "¡Hola, Íñigo! ⚽\nCancha 2 · 13:00");
    expect(url).toBe(`https://wa.me/34612345678?text=${encodeURIComponent("¡Hola, Íñigo! ⚽\nCancha 2 · 13:00")}`);
    expect(decodeURIComponent(new URL(url!).searchParams.get("text")!)).toBe("¡Hola, Íñigo! ⚽\nCancha 2 · 13:00");
  });
  it("sin teléfono válido no hay enlace (no se inventa número)", () => {
    expect(whatsappLink(null, "Hola")).toBeNull();
    expect(whatsappLink("15 400-1234", "Hola")).toBeNull();
  });
});

describe("WhatsApp: texto copiado del celular (V2 etapa D)", () => {
  it("dígitos de ancho completo y marcas invisibles de dirección se normalizan", () => {
    expect(whatsappNumber("１１ ５５５５ １２３４")).toBe("5491155551234");
    expect(whatsappNumber("‭+1 415 555 1234‬")).toBe("14155551234");
    expect(whatsappNumber("⁦+598 94 123 456⁩")).toBe("59894123456");
    expect(whatsappNumber("+54 9 11 5555-1234\n")).toBe("5491155551234");
  });
  it("dos números juntos, un enlace o un prefijo tel: no se adivinan", () => {
    expect(whatsappNumber("11 5555 1234 / 11 4444 3333")).toBeNull();
    expect(whatsappNumber("wa.me/5491155551234")).toBeNull();
    expect(whatsappNumber("tel:+5491155551234")).toBeNull();
  });
  it("el texto codifica acentos, emojis, saltos de línea y símbolos de URL", () => {
    const url = whatsappLink("+54 9 11 5555-1234", "¡Hola, Ñandú! ⚽\nTotal: $ 40.000 & más?#")!;
    expect(url.startsWith("https://wa.me/5491155551234?text=")).toBe(true);
    expect(decodeURIComponent(url.split("?text=")[1]!)).toBe("¡Hola, Ñandú! ⚽\nTotal: $ 40.000 & más?#");
    expect(url.split("?text=")[1]).not.toMatch(/[\n#& ?]/);
  });
});
