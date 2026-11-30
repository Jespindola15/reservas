import { DateTime } from "luxon";
import {
  BOOKING_KINDS,
  cleanText,
  firstName,
  GENERAL_KINDS,
  money,
  SHARE_KINDS,
  type GeneralData,
  type MessageData,
  type MessageKind,
} from "./booking-messages";

/**
 * Plantillas de mensajes por complejo (V2 etapa F).
 *
 * Formato: texto plano con variables `{nombre}` y segmentos opcionales `[ … ]`.
 *  - Una variable sin valor (p. ej. no hay alias) hace desaparecer su segmento opcional; si está
 *    fuera de un segmento, desaparece la línea entera. Nunca se muestra "{alias}" ni un dato inventado.
 *  - No hay código, condiciones, HTML ni fórmulas: solo reemplazo de texto en UNA pasada (los valores
 *    nunca se vuelven a interpretar, así que un nombre con llaves no puede inyectar variables).
 *  - Cada tipo de mensaje admite solo sus variables: los mensajes generales no pueden incluir el
 *    enlace privado ni datos de una reserva.
 * Este módulo es puro (sin servidor) para que el editor muestre la vista previa con las mismas reglas.
 */

export const TEMPLATE_MAX_LENGTH = 1000;

export const VARIABLES = {
  saludo: "¡Hola, Nombre! (o ¡Hola! si no hay nombre)",
  saludo_corto: "Hola, Nombre. (o Hola.)",
  nombre: "Nombre de pila del cliente",
  complejo: "Nombre del complejo",
  cancha: "Cancha",
  turno: "Cancha, día y horario (Cancha 2, mañana de 13:00 a 14:00)",
  dia: "hoy, mañana o el sábado 5/12",
  hora: "Hora de inicio",
  hora_fin: "Hora de fin",
  total: "Precio total",
  abonado: "Total abonado",
  saldo: "Saldo pendiente (vacío si no hay)",
  importes: "Línea con total, abonado y restante",
  sena: "Seña a transferir",
  alias: "Alias para transferir",
  vence: "Plazo para informar la transferencia",
  transferencia: "Importe de transferencia verificado",
  ultimo_pago: "Último pago registrado",
  devolucion: "Devolución registrada",
  motivo: "Motivo indicado por el complejo",
  antes: "Horario anterior (reprogramación)",
  direccion: "Dirección del complejo",
  mapa: "Enlace al mapa",
  enlace: "Enlace privado de la reserva",
  enlace_publico: "Enlace para reservar",
  emoji: "Emoji del deporte elegido",
  fecha: "Hoy, Mañana o Sábado 5/12",
  horarios: "Horarios elegidos, agrupados por cancha",
  duracion: "Duración de los turnos",
} as const;
export type VariableName = keyof typeof VARIABLES;

const COMMON: VariableName[] = ["saludo", "saludo_corto", "nombre", "complejo"];
const BOOKING: VariableName[] = [...COMMON, "cancha", "turno", "dia", "hora", "hora_fin", "total", "abonado", "saldo", "importes", "direccion", "mapa", "enlace", "enlace_publico"];

/** Variables admitidas por tipo de mensaje. */
export const KIND_VARIABLES: Record<MessageKind, VariableName[]> = {
  recibida: [...BOOKING],
  confirmacion: [...BOOKING],
  sena: [...BOOKING, "sena", "alias", "vence"],
  "sena-recordatorio": [...BOOKING, "sena", "alias", "vence"],
  "transferencia-aprobada": [...BOOKING, "transferencia"],
  "transferencia-rechazada": [...BOOKING, "motivo"],
  recordatorio: [...BOOKING],
  saldo: [...BOOKING],
  "pago-parcial": [...BOOKING, "ultimo_pago"],
  "pago-completo": [...BOOKING],
  cancelada: [...BOOKING, "motivo", "devolucion"],
  reprogramada: [...BOOKING, "antes"],
  vencida: [...BOOKING],
  rechazada: [...BOOKING, "motivo"],
  // Ubicación: aunque sea de una reserva, no lleva el enlace privado.
  ubicacion: [...COMMON, "cancha", "turno", "dia", "hora", "direccion", "mapa"],
  contacto: [...BOOKING],
  "contacto-general": [...COMMON, "enlace_publico"],
  "enlace-publico": [...COMMON, "enlace_publico"],
  "ubicacion-general": [...COMMON, "direccion", "mapa"],
  // Para compartir con cualquiera (también grupos): sin datos de clientes ni enlaces privados.
  disponibilidad: ["complejo", "emoji", "fecha", "horarios", "duracion", "direccion", "mapa", "enlace_publico"],
};

/** Texto inicial del editor: equivalente editable del mensaje predeterminado. */
export const DEFAULT_TEMPLATES: Record<MessageKind, string> = {
  recibida: "{saludo} Recibimos tu solicitud de reserva en {complejo}: {turno}.\nTe avisamos cuando la confirmemos.\nConsultá el estado de tu reserva acá: {enlace}",
  confirmacion: "{saludo} Tu reserva en {complejo} está confirmada.\n{turno}.\n{importes}\nConsultá el estado de tu reserva acá: {enlace}\n¡Te esperamos!",
  sena: "{saludo} Recibimos tu reserva en {complejo}: {turno}.\nPara confirmar tu turno, transferí {sena}[ al alias {alias}] y reportá el pago desde tu enlace: {enlace}\nLa confirmación queda sujeta a que verifiquemos el pago.",
  "sena-recordatorio": "{saludo_corto}\nTu reserva en {complejo} ({turno}) todavía espera la seña[ de {sena}].\nTenés tiempo hasta {vence} para informar la transferencia; si no, la reserva vence y el horario se libera.\n[Alias: {alias}. ]Reportá el pago desde tu enlace: {enlace}",
  "transferencia-aprobada": "{saludo} Verificamos tu transferencia[ de {transferencia}] y tu reserva en {complejo} está confirmada.\n{turno}.\n{importes}\nConsultá el estado de tu reserva acá: {enlace}",
  "transferencia-rechazada": "{saludo_corto}\nNo pudimos verificar la transferencia de tu reserva en {complejo} ({turno}), por eso la reserva no quedó confirmada.\nMotivo: {motivo}.\nSi tenés dudas, respondé este mensaje.\nConsultá tu reserva: {enlace}",
  recordatorio: "{saludo_corto}\nTe esperamos {dia} a las {hora} en {cancha} ({complejo}).\nSaldo pendiente: {saldo}.\nDirección: {direccion}.\nConsultá tu reserva: {enlace}",
  saldo: "{saludo_corto}\nTe escribimos de {complejo} por tu turno {dia} a las {hora} ({cancha}).\nQueda un saldo de {saldo}[ sobre un total de {total}].\nConsultá tu reserva: {enlace}",
  "pago-parcial": "{saludo_corto}\nRegistramos tu pago[ de {ultimo_pago}] para tu turno {dia} a las {hora} en {cancha}.\nAbonado: {abonado}.[ Restante: {saldo}.]\nConsultá tu reserva: {enlace}",
  "pago-completo": "{saludo} 👋\nConfirmamos que tu reserva en {complejo} está totalmente abonada.\nTotal abonado: {abonado}.\nSaldo pendiente: $ 0.\nPodés consultar los detalles de tu reserva acá:\n{enlace}\n¡Muchas gracias!",
  cancelada: "{saludo_corto}\nTu reserva en {complejo} ({turno}) quedó cancelada.\nMotivo: {motivo}.\nRegistramos una devolución de {devolucion}.\nConsultá tu reserva: {enlace}",
  reprogramada: "{saludo} Reprogramamos tu reserva en {complejo}.\nAntes: {antes}.\nAhora: {turno}.\n{importes}\nConsultá el estado de tu reserva acá: {enlace}",
  vencida: "{saludo_corto}\nTu solicitud de reserva en {complejo} ({turno}) venció porque no se completó a tiempo, y el horario quedó libre.\nSi querés, podés volver a reservar acá: {enlace_publico}\nConsultá tu reserva: {enlace}",
  rechazada: "{saludo_corto}\nNo pudimos confirmar tu solicitud de reserva en {complejo} ({turno}).\nMotivo: {motivo}.\nConsultá tu reserva: {enlace}",
  ubicacion: "{saludo} Te pasamos la ubicación de {complejo} para tu turno {dia} a las {hora}:\n{direccion}\n{mapa}",
  contacto: "{saludo_corto}\nTe escribimos de {complejo} por tu reserva: {turno}.\nConsultá tu reserva: {enlace}",
  "contacto-general": "{saludo_corto} Te escribimos de {complejo}.",
  "enlace-publico": "{saludo} Podés ver los horarios disponibles y reservar en {complejo} desde acá:\n{enlace_publico}",
  "ubicacion-general": "{saludo} Te pasamos la ubicación de {complejo}:\n{direccion}\n{mapa}",
  disponibilidad: "{emoji} ¡Turnos disponibles en {complejo}!\n📅 {fecha}[ · turnos de {duracion}]\n\n{horarios}\n\nLa disponibilidad puede cambiar: el turno queda confirmado recién al reservarlo.\nReservá tu turno acá:\n{enlace_publico}",
};

export const EDITABLE_KINDS: MessageKind[] = [...BOOKING_KINDS, ...GENERAL_KINDS, ...SHARE_KINDS];

export type TemplateIssue = { code: "EMPTY" | "TOO_LONG" | "UNKNOWN_VARIABLE" | "NOT_ALLOWED" | "BRACKETS" | "CONTROL_CHARS"; detail?: string };

/** Normaliza el texto que escribe la persona: saltos de línea \n, sin caracteres de control. */
export function normalizeTemplate(body: string): string {
  return body.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g, "").replace(/[ \t]+$/gm, "").trim();
}

/** Valida una plantilla para un tipo de mensaje. Devuelve la lista de problemas (vacía = válida). */
export function validateTemplate(kind: MessageKind, raw: string): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(raw.replace(/\r/g, ""))) issues.push({ code: "CONTROL_CHARS" });
  const body = normalizeTemplate(raw);
  if (!body) return [{ code: "EMPTY" }];
  if (body.length > TEMPLATE_MAX_LENGTH) issues.push({ code: "TOO_LONG", detail: String(body.length) });
  // Corchetes: sin anidar y siempre cerrados.
  let depth = 0;
  for (const ch of body) {
    if (ch === "[") { depth++; if (depth > 1) break; }
    else if (ch === "]") { depth--; if (depth < 0) break; }
  }
  if (depth !== 0) issues.push({ code: "BRACKETS" });
  const allowed = new Set<string>(KIND_VARIABLES[kind]);
  for (const m of body.matchAll(/\{([^{}\n]*)\}/g)) {
    const name = m[1]!;
    if (!(name in VARIABLES)) issues.push({ code: "UNKNOWN_VARIABLE", detail: name.slice(0, 30) });
    else if (!allowed.has(name)) issues.push({ code: "NOT_ALLOWED", detail: name });
  }
  // Llaves sueltas (sin formar una variable): no se permiten.
  if (/[{}]/.test(body.replace(/\{([^{}\n]*)\}/g, ""))) issues.push({ code: "BRACKETS", detail: "{" });
  return issues;
}

export const ISSUE_MESSAGE: Record<TemplateIssue["code"], (d?: string) => string> = {
  EMPTY: () => "El mensaje no puede quedar vacío.",
  TOO_LONG: (d) => `El mensaje es demasiado largo (${d} de ${TEMPLATE_MAX_LENGTH} caracteres).`,
  UNKNOWN_VARIABLE: (d) => `La variable {${d}} no existe.`,
  NOT_ALLOWED: (d) => `La variable {${d}} no se puede usar en este mensaje.`,
  BRACKETS: () => "Hay corchetes o llaves sin cerrar.",
  CONTROL_CHARS: () => "El mensaje tiene caracteres no permitidos.",
};

export type Values = Partial<Record<VariableName, string | null>>;

/**
 * Arma el mensaje: reemplaza variables en una sola pasada; un segmento [ … ] con alguna variable
 * vacía desaparece; una línea con una variable vacía fuera de segmentos desaparece.
 */
export function renderTemplate(body: string, values: Values, max = 1200): string {
  const val = (name: string) => {
    const v = (values as Record<string, string | null | undefined>)[name];
    return v === undefined || v === null || v === "" ? null : v;
  };
  const fill = (text: string): string | null => {
    let missing = false;
    const out = text.replace(/\{([a-z_]+)\}/g, (_, n: string) => {
      const v = val(n);
      if (v === null) { missing = true; return ""; }
      return v;
    });
    return missing ? null : out;
  };
  const lines: string[] = [];
  for (const line of normalizeTemplate(body).split("\n")) {
    // Segmentos opcionales primero (se resuelven por separado), luego el resto de la línea.
    const parts: string[] = [];
    let missingOutside = false;
    const re = /\[([^\[\]]*)\]/g;
    let last = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      const before = fill(line.slice(last, m.index));
      if (before === null) missingOutside = true; else parts.push(before);
      const seg = fill(m[1]!);
      if (seg !== null) parts.push(seg);
      last = m.index + m[0].length;
    }
    const tail = fill(line.slice(last));
    if (tail === null) missingOutside = true; else parts.push(tail);
    if (missingOutside) continue;
    const text = parts.join("").replace(/[ \t]+$/g, "");
    if (line.trim() === "" || text.trim() !== "") lines.push(text);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

function when(startsAt: Date, endsAt: Date, tz: string, now: Date) {
  const s = DateTime.fromJSDate(startsAt).setZone(tz).setLocale("es-AR");
  const e = DateTime.fromJSDate(endsAt).setZone(tz);
  const n = DateTime.fromJSDate(now).setZone(tz);
  const day = n.toISODate() === s.toISODate() ? "hoy" : n.plus({ days: 1 }).toISODate() === s.toISODate() ? "mañana" : `el ${s.toFormat("cccc d/LL")}`;
  return { day, from: s.toFormat("HH:mm"), to: e.toFormat("HH:mm") };
}

/** Valores de las variables para una reserva (todos salen de datos del servidor). */
export function bookingValues(d: MessageData, now: Date): Values {
  const name = firstName(d.customerName);
  const court = cleanText(d.courtName);
  const w = when(d.startsAt, d.endsAt, d.timezone, now);
  const $ = (c: number) => money(c, d.currency);
  const paid = d.total !== null ? Math.min(d.paid, d.total) : d.paid;
  const due = d.due !== null && d.due > 0 ? d.due : null;
  let importes: string | null = null;
  if (d.total !== null) {
    importes = `Total: ${$(d.total)}.`;
    if (d.paid > 0) importes += ` Abonado: ${$(paid)}.${due ? ` Restante: ${$(due)}.` : ""}`;
  }
  let antes: string | null = null;
  if (d.previous) {
    const p = when(d.previous.startsAt, d.previous.endsAt, d.timezone, now);
    const pc = d.previous.courtName ? cleanText(d.previous.courtName) : null;
    antes = `${pc && pc !== court ? `${pc}, ` : ""}${p.day} de ${p.from} a ${p.to}`;
  }
  const vence = d.expiresAt ? (() => { const x = when(d.expiresAt!, d.expiresAt!, d.timezone, now); return `${x.day} a las ${x.from}`; })() : null;
  return {
    saludo: name ? `¡Hola, ${name}!` : "¡Hola!",
    saludo_corto: name ? `Hola, ${name}.` : "Hola.",
    nombre: name || null,
    complejo: cleanText(d.complexName),
    cancha: court,
    turno: `${court}, ${w.day} de ${w.from} a ${w.to}`,
    dia: w.day,
    hora: w.from,
    hora_fin: w.to,
    total: d.total !== null ? $(d.total) : null,
    abonado: d.total !== null || d.paid > 0 ? $(paid) : null,
    saldo: due ? $(due) : null,
    importes,
    sena: d.depositRequested ? $(d.depositRequested) : null,
    alias: cleanText(d.alias, 60) || null,
    vence,
    transferencia: d.verifiedTransfer ? $(d.verifiedTransfer) : null,
    ultimo_pago: d.lastPayment ? $(d.lastPayment) : null,
    devolucion: d.refunds && d.refunds > 0 ? $(d.refunds) : null,
    motivo: cleanText(d.reason, 200) || null,
    antes,
    direccion: d.address ? cleanText(d.address, 140) : null,
    mapa: d.locationUrl ?? null,
    enlace: d.privateUrl,
    enlace_publico: d.publicUrl ?? null,
  };
}

/** Valores para mensajes generales: sin datos ni enlaces de reservas. */
export function generalValues(g: GeneralData): Values {
  const name = firstName(g.customerName);
  return {
    saludo: name ? `¡Hola, ${name}!` : "¡Hola!",
    saludo_corto: name ? `Hola, ${name}.` : "Hola.",
    nombre: name || null,
    complejo: cleanText(g.complexName),
    direccion: g.address ? cleanText(g.address, 140) : null,
    mapa: g.locationUrl,
    enlace_publico: g.publicUrl,
  };
}

/** Solo se pasan al armado las variables que el tipo admite (defensa adicional). */
export function renderForKind(kind: MessageKind, body: string, values: Values, max = 1200): string {
  const allowed = new Set<string>(KIND_VARIABLES[kind]);
  const filtered: Values = {};
  for (const [k, v] of Object.entries(values)) if (allowed.has(k)) (filtered as Record<string, string | null | undefined>)[k] = v;
  return renderTemplate(body, filtered, max);
}
