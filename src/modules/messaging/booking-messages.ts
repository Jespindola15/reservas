import { DateTime } from "luxon";
import type { FinancialKey, OperationalKey } from "@/modules/booking/states";

/**
 * Mensajes de WhatsApp sobre una reserva (V2 etapa D).
 *
 * Se arman SIEMPRE con datos actuales del servidor y se entregan como texto plano para wa.me:
 * el complejo los revisa, puede editarlos y los envía a mano. TURNUP no envía nada.
 *
 *  - Cada línea con un dato que no existe (precio, alias, dirección) se omite: nunca se inventa.
 *  - "Seña pedida" (lo que se solicitó transferir) y "seña verificada/abonada" (pagos registrados)
 *    son conceptos distintos y se nombran distinto.
 *  - El enlace privado es exactamente el del correo (mismo token HMAC); el mensaje es estático y la
 *    página del enlace muestra el estado vigente.
 *
 * Las plantillas editables por complejo son de la Etapa F; acá están los textos predeterminados.
 */

export const MESSAGE_KINDS = ["confirmacion", "sena", "recordatorio", "saldo", "pago-completo", "contacto"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const MESSAGE_LABEL: Record<MessageKind, string> = {
  confirmacion: "Confirmación",
  sena: "Pedido de seña",
  recordatorio: "Recordatorio del turno",
  saldo: "Recordatorio de saldo",
  "pago-completo": "Pago completo",
  contacto: "Contacto general",
};

/** Longitud máxima del texto (wa.me acepta más, pero un mensaje largo se corta en algunos clientes). */
export const MESSAGE_MAX_LENGTH = 1200;

export type MessageData = {
  customerName: string;
  complexName: string;
  courtName: string;
  sportLabel: string | null;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  currency: string;
  /** Precio del turno (centavos) o null si no tiene precio. */
  total: number | null;
  /** Seña PEDIDA por transferencia (centavos) mientras la reserva la espera; null si no corresponde. */
  depositRequested: number | null;
  /** Neto registrado (señas + pagos − devoluciones). */
  paid: number;
  /** Saldo exigible o null si no corresponde (reserva no confirmada, sin precio). */
  due: number | null;
  alias: string | null;
  address: string | null;
  privateUrl: string;
  operational: OperationalKey;
  financial: FinancialKey;
  /** El jugador ya informó la transferencia (falta que el complejo la verifique). */
  transferReported: boolean;
};

/** Quita caracteres de control y espacios repetidos de datos cargados por personas. */
export function cleanText(s: string | null | undefined, max = 80): string {
  return (s ?? "").replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function firstName(fullName: string): string {
  return cleanText(fullName, 60).split(" ")[0] ?? "";
}

/** "$ 40.000" con espacio común (Intl usa uno no separable). */
export function money(cents: number, currency: string): string {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 0 }).format(cents / 100).replace(/ /g, " ");
}

function when(d: MessageData, now: Date) {
  const s = DateTime.fromJSDate(d.startsAt).setZone(d.timezone).setLocale("es-AR");
  const e = DateTime.fromJSDate(d.endsAt).setZone(d.timezone);
  const today = DateTime.fromJSDate(now).setZone(d.timezone).toISODate() === s.toISODate();
  const tomorrow = DateTime.fromJSDate(now).setZone(d.timezone).plus({ days: 1 }).toISODate() === s.toISODate();
  const day = today ? "hoy" : tomorrow ? "mañana" : `el ${s.toFormat("cccc d/LL")}`;
  return { day, from: s.toFormat("HH:mm"), to: e.toFormat("HH:mm"), today };
}

/** Mensajes que tienen sentido en el estado actual de la reserva (el primero es el sugerido). */
export function availableKinds(d: Pick<MessageData, "operational" | "financial" | "depositRequested" | "due" | "transferReported">): MessageKind[] {
  const out: MessageKind[] = [];
  const upcoming = d.operational === "CONFIRMED" || d.operational === "IN_PROGRESS";
  if (d.operational === "PENDING" && d.depositRequested && !d.transferReported) out.push("sena");
  // Confirmación y recordatorio solo antes de que empiece el turno.
  if (d.operational === "CONFIRMED") out.push("confirmacion", "recordatorio");
  if (d.due !== null && d.due > 0 && (upcoming || d.operational === "FINISHED")) out.push("saldo");
  if (d.financial === "PAID" && (upcoming || d.operational === "FINISHED")) out.push("pago-completo");
  out.push("contacto");
  // Con saldo y turno terminado, lo primero es el saldo.
  if (d.operational === "FINISHED" && out.includes("saldo")) return ["saldo", ...out.filter((k) => k !== "saldo")];
  return out;
}

export function buildMessage(kind: MessageKind, d: MessageData, now: Date = new Date()): string {
  const name = firstName(d.customerName);
  const hola = name ? `¡Hola, ${name}!` : "¡Hola!";
  const complex = cleanText(d.complexName);
  const court = cleanText(d.courtName);
  const w = when(d, now);
  const turno = `${court}, ${w.day} de ${w.from} a ${w.to}`;
  const link = `Consultá el estado de tu reserva acá: ${d.privateUrl}`;
  const lines: string[] = [];
  const amounts = (): string[] => {
    if (d.total === null) return [];
    const a = [`Total: ${money(d.total, d.currency)}.`];
    if (d.paid > 0) {
      a.push(`Abonado: ${money(Math.min(d.paid, d.total), d.currency)}.`);
      if (d.due !== null && d.due > 0) a.push(`Restante: ${money(d.due, d.currency)}.`);
    }
    return [a.join(" ")];
  };

  switch (kind) {
    case "confirmacion":
      lines.push(`${hola} Tu reserva en ${complex} está confirmada.`, `${turno}.`, ...amounts(), link, "¡Te esperamos!");
      break;
    case "sena": {
      const amount = d.depositRequested ? money(d.depositRequested, d.currency) : null;
      lines.push(`${hola} Recibimos tu reserva en ${complex}: ${turno}.`);
      if (amount) {
        const alias = cleanText(d.alias, 60);
        lines.push(alias
          ? `Para confirmar tu turno, transferí ${amount} al alias ${alias} y reportá el pago desde tu enlace: ${d.privateUrl}`
          : `Para confirmar tu turno, transferí ${amount}. En tu enlace están los datos para transferir y el botón para reportar el pago: ${d.privateUrl}`);
      } else {
        lines.push(link);
      }
      lines.push("La confirmación queda sujeta a que verifiquemos el pago.");
      break;
    }
    case "recordatorio":
      lines.push(name ? `Hola, ${name}.` : "Hola.", `Te esperamos ${w.day} a las ${w.from} en ${court} (${complex}).`);
      if (d.due !== null && d.due > 0) lines.push(`Saldo pendiente: ${money(d.due, d.currency)}.`);
      if (d.address) lines.push(`Dirección: ${cleanText(d.address, 140)}.`);
      lines.push(`Consultá tu reserva: ${d.privateUrl}`);
      break;
    case "saldo":
      lines.push(name ? `Hola, ${name}.` : "Hola.", `Te escribimos de ${complex} por tu turno ${w.day === "hoy" ? "de hoy" : w.day} a las ${w.from} (${court}).`);
      if (d.due !== null && d.due > 0) lines.push(`Queda un saldo de ${money(d.due, d.currency)}${d.total !== null ? ` sobre un total de ${money(d.total, d.currency)}` : ""}.`);
      lines.push(`Consultá tu reserva: ${d.privateUrl}`);
      break;
    case "pago-completo":
      lines.push(name ? `Hola, ${name}.` : "Hola.", `Registramos el pago completo de tu turno ${w.day === "hoy" ? "de hoy" : w.day} a las ${w.from} en ${court}.`);
      if (d.total !== null) lines.push(`Total abonado: ${money(Math.min(d.paid, d.total), d.currency)}. ¡Gracias!`);
      else lines.push("¡Gracias!");
      lines.push(`Consultá tu reserva: ${d.privateUrl}`);
      break;
    case "contacto":
      lines.push(name ? `Hola, ${name}.` : "Hola.", `Te escribimos de ${complex} por tu reserva: ${turno}.`, `Consultá tu reserva: ${d.privateUrl}`);
      break;
  }
  return lines.join("\n").slice(0, MESSAGE_MAX_LENGTH);
}
