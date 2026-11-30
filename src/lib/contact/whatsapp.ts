/**
 * Enlace a WhatsApp (wa.me, click-to-chat oficial y gratuito) para escribirle al cliente DESDE
 * el teléfono del complejo. Nunca envía nada automáticamente: abre la conversación con un
 * texto sugerido y la persona decide si lo envía.
 *
 * Normalización (V2 etapa B), sin adivinar destinos:
 *  - Con prefijo internacional explícito ("+" o "00"): se respeta el código de país. Solo si es
 *    54 (Argentina) se normaliza al formato móvil 54 9 + característica + número.
 *  - Sin prefijo: se interpreta según el país del complejo. Hoy solo hay reglas para Argentina
 *    (0 de larga distancia, "15" de celular, con o sin 9). Un número que empieza con 54 y tiene
 *    12 o 13 dígitos se toma como argentino con código de país (ninguna característica argentina
 *    empieza con 5).
 *  - Si el país no se conoce o el número no tiene la cantidad de dígitos esperada, el resultado
 *    es inválido o ambiguo y NO se arma el enlace (mejor no mostrar el botón que escribirle a
 *    un desconocido).
 */
export type PhoneCountry = "AR";

const COUNTRY_CODE: Record<PhoneCountry, string> = { AR: "54" };

export type PhoneParse =
  | { ok: true; number: string; country: PhoneCountry | null }
  | { ok: false; reason: "empty" | "invalid" | "ambiguous" };

/** País de un complejo para interpretar teléfonos locales. Null = no se asume ninguno. */
export function countryForTenant(t: { timezone?: string | null; currency?: string | null }): PhoneCountry | null {
  if (t.timezone?.startsWith("America/Argentina/") || t.currency === "ARS") return "AR";
  return null;
}

/** Número argentino nacional (sin el 54) → 549 + 10 dígitos, o null si no es válido. */
function argentinaMobile(national: string): string | null {
  let n = national.replace(/^0/, ""); // 0 de larga distancia
  if (n.length === 11 && n.startsWith("9")) n = n.slice(1); // 9 de móvil en formato internacional
  if (n.length === 12) {
    // característica (2 a 4 dígitos) + "15" + número: 11 15 1234-5678 → 11 1234-5678
    for (const len of [4, 3, 2]) {
      if (n.slice(len, len + 2) === "15") { n = n.slice(0, len) + n.slice(len + 2); break; }
    }
  }
  // 10 dígitos y característica válida (en Argentina empiezan con 1, 2 o 3).
  if (!/^[123]\d{9}$/.test(n)) return null;
  return `549${n}`;
}

export function parsePhone(raw: string | null | undefined, country: PhoneCountry | null = "AR"): PhoneParse {
  // Un interno ("int. 22", "ext 5") no forma parte del número de WhatsApp.
  // NFKC convierte dígitos de ancho completo ("１１") en dígitos comunes; se quitan las marcas
  // invisibles de dirección que agregan los contactos copiados del celular (V2 etapa D).
  const text = (raw ?? "")
    .normalize("NFKC")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .trim()
    .replace(/\s*(ext|int|interno)\.?\s*\d+\s*$/i, "");
  if (!text) return { ok: false, reason: "empty" };
  if (/[a-zA-Z]/.test(text)) return { ok: false, reason: "invalid" };
  const explicit = /^(\+|00)/.test(text.replace(/[\s()-]/g, ""));
  // "+44 (0)20 …": el (0) es el prefijo nacional y no se marca desde el exterior.
  let digits = (explicit ? text.replace(/\(0\)/g, "") : text).replace(/\D/g, "");
  if (!digits) return { ok: false, reason: "empty" };

  if (explicit) {
    if (text.replace(/[\s()-]/g, "").startsWith("00")) digits = digits.slice(2);
    if (digits.startsWith("54")) {
      const ar = argentinaMobile(digits.slice(2));
      return ar ? { ok: true, number: ar, country: "AR" } : { ok: false, reason: "invalid" };
    }
    // Otro país: E.164 (código de país sin 0 inicial, 8 a 15 dígitos en total). Se respeta tal cual.
    return /^[1-9]\d{7,14}$/.test(digits) ? { ok: true, number: digits, country: null } : { ok: false, reason: "invalid" };
  }

  if (country === null) return { ok: false, reason: "ambiguous" };
  if (country === "AR") {
    const withCode = digits.startsWith(COUNTRY_CODE.AR) && (digits.length === 12 || digits.length === 13);
    const ar = argentinaMobile(withCode ? digits.slice(2) : digits);
    if (ar) return { ok: true, number: ar, country: "AR" };
    return { ok: false, reason: digits.length > 10 ? "ambiguous" : "invalid" };
  }
  return { ok: false, reason: "ambiguous" };
}

/** Número listo para wa.me (solo dígitos, con código de país) o null si no es seguro armarlo. */
export function whatsappNumber(raw: string | null | undefined, country: PhoneCountry | null = "AR"): string | null {
  const p = parsePhone(raw, country);
  return p.ok ? p.number : null;
}

/** Enlace wa.me con el texto codificado (acentos, emojis y saltos de línea incluidos). */
export function whatsappLink(raw: string | null | undefined, text?: string, country: PhoneCountry | null = "AR"): string | null {
  const n = whatsappNumber(raw, country);
  if (!n) return null;
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
