import { DateTime } from "luxon";
import type { FinancialKey, OperationalKey } from "@/modules/booking/states";

/**
 * Catálogo de mensajes de WhatsApp (V2 etapas D y E).
 *
 * Se arman SIEMPRE con datos actuales del servidor y se entregan como texto plano para wa.me:
 * el complejo los revisa, puede editarlos y los envía a mano. TURNUP no envía nada.
 *
 *  - Cada tipo se ofrece solo si coincide con el estado real de la reserva: no se pide una seña
 *    ya abonada, no se recuerda un saldo pagado, no se confirma una reserva cancelada y no se
 *    afirma que una transferencia fue aprobada mientras está pendiente.
 *  - Cada línea con un dato que no existe (precio, alias, dirección, horario anterior, motivo) se
 *    omite: nunca se inventa. No se mencionan devoluciones sin un registro real de devolución.
 *  - Los mensajes de una reserva llevan el enlace privado del correo; los generales (contacto,
 *    ubicación, enlace público) no llevan datos ni enlaces privados de ninguna reserva.
 *
 * Las plantillas editables por complejo son de la Etapa F; acá están los textos predeterminados.
 */

export const BOOKING_KINDS = [
  "recibida",
  "confirmacion",
  "sena",
  "sena-recordatorio",
  "transferencia-aprobada",
  "transferencia-rechazada",
  "recordatorio",
  "saldo",
  "pago-parcial",
  "pago-completo",
  "cancelada",
  "reprogramada",
  "vencida",
  "rechazada",
  "ubicacion",
  "contacto",
] as const;
export const GENERAL_KINDS = ["contacto-general", "enlace-publico", "ubicacion-general"] as const;
/** V2-G: mensajes para compartir (sin destinatario ni datos de clientes). */
export const SHARE_KINDS = ["disponibilidad"] as const;
export const MESSAGE_KINDS = [...BOOKING_KINDS, ...GENERAL_KINDS, ...SHARE_KINDS] as const;
export type BookingMessageKind = (typeof BOOKING_KINDS)[number];
export type GeneralMessageKind = (typeof GENERAL_KINDS)[number];
export type ShareMessageKind = (typeof SHARE_KINDS)[number];
export type MessageKind = BookingMessageKind | GeneralMessageKind | ShareMessageKind;

export const MESSAGE_LABEL: Record<MessageKind, string> = {
  recibida: "Reserva recibida",
  confirmacion: "Confirmación",
  sena: "Pedido de seña",
  "sena-recordatorio": "Recordatorio de seña",
  "transferencia-aprobada": "Transferencia aprobada",
  "transferencia-rechazada": "Transferencia rechazada",
  recordatorio: "Recordatorio del turno",
  saldo: "Recordatorio de saldo",
  "pago-parcial": "Pago parcial",
  "pago-completo": "Pago completo",
  cancelada: "Cancelación",
  reprogramada: "Reprogramación",
  vencida: "Reserva vencida",
  rechazada: "Solicitud rechazada",
  ubicacion: "Ubicación",
  contacto: "Contacto",
  "contacto-general": "Contacto general",
  "enlace-publico": "Enlace para reservar",
  "ubicacion-general": "Ubicación",
  disponibilidad: "Disponibilidad de horarios",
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
  // ---- Etapa E (opcionales: si faltan, el mensaje que los usa no se ofrece o omite esa línea) ----
  /** Flujo de transferencia de la reserva, si lo tuvo. */
  transfer?: "awaiting" | "reported" | "verified" | null;
  /** Importe de transferencia verificado por el complejo (señas por transferencia registradas). */
  verifiedTransfer?: number | null;
  /** Plazo para informar la transferencia (reservas pendientes). */
  expiresAt?: Date | null;
  /** Último cobro registrado (seña o pago), para "pago parcial". */
  lastPayment?: number | null;
  /** Devoluciones registradas (centavos). */
  refunds?: number;
  /** Motivo comunicable al cliente (el mismo criterio que el correo); null si no corresponde. */
  reason?: string | null;
  /** Horario anterior, tomado de la auditoría de la reprogramación que dejó la reserva como está. */
  previous?: { startsAt: Date; endsAt: Date; courtName: string | null } | null;
  /** Enlace de mapas del complejo (sin datos de la reserva). */
  locationUrl?: string | null;
  /** Enlace público del complejo para reservar. */
  publicUrl?: string | null;
};

export type GeneralData = {
  customerName: string;
  complexName: string;
  address: string | null;
  locationUrl: string | null;
  publicUrl: string;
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

function whenOf(startsAt: Date, endsAt: Date, tz: string, now: Date) {
  const s = DateTime.fromJSDate(startsAt).setZone(tz).setLocale("es-AR");
  const e = DateTime.fromJSDate(endsAt).setZone(tz);
  const n = DateTime.fromJSDate(now).setZone(tz);
  const today = n.toISODate() === s.toISODate();
  const tomorrow = n.plus({ days: 1 }).toISODate() === s.toISODate();
  const day = today ? "hoy" : tomorrow ? "mañana" : `el ${s.toFormat("cccc d/LL")}`;
  return { day, from: s.toFormat("HH:mm"), to: e.toFormat("HH:mm"), today };
}

const isActiveBeforeStart = (op: OperationalKey) => op === "PENDING" || op === "CONFIRMED";

/**
 * Mensajes que tienen sentido en el estado actual de la reserva. El orden es el de sugerencia
 * cuando no hay una operación que indique otro (ver `pickSuggested`).
 */
export function availableKinds(d: Pick<MessageData, "operational" | "financial" | "depositRequested" | "due" | "transferReported"> & Partial<MessageData>): BookingMessageKind[] {
  const out: BookingMessageKind[] = [];
  const op = d.operational;
  const due = d.due ?? 0;
  const paid = d.paid ?? 0;
  const transfer = d.transfer ?? (d.transferReported ? "reported" : null);
  switch (op) {
    case "PENDING":
      if (d.depositRequested && !d.transferReported) out.push("sena", "sena-recordatorio");
      else out.push("recibida");
      break;
    case "EXPIRED":
      out.push("vencida");
      break;
    case "REJECTED":
      out.push(transfer === "awaiting" || transfer === "reported" ? "transferencia-rechazada" : "rechazada");
      break;
    case "CANCELLED":
      out.push("cancelada");
      break;
    case "CONFIRMED":
      out.push("confirmacion", "recordatorio");
      if (transfer === "verified" && d.verifiedTransfer) out.push("transferencia-aprobada");
      if (d.previous) out.push("reprogramada");
      break;
    default:
      break; // En curso, finalizada o inasistencia: solo mensajes de dinero y contacto.
  }
  const billable = op === "CONFIRMED" || op === "IN_PROGRESS" || op === "FINISHED";
  if (billable && due > 0) out.push("saldo");
  // Si lo único abonado es la transferencia verificada, ya la cubre "Transferencia aprobada".
  const onlyVerifiedTransfer = transfer === "verified" && !!d.verifiedTransfer && d.verifiedTransfer === paid;
  if (billable && due > 0 && paid > 0 && d.lastPayment && !onlyVerifiedTransfer) out.push("pago-parcial");
  if (billable && d.financial === "PAID") out.push("pago-completo");
  if (isActiveBeforeStart(op) && (d.address || d.locationUrl)) out.push("ubicacion");
  out.push("contacto");
  // Con saldo y turno terminado, lo primero es el saldo.
  if (op === "FINISHED" && out.includes("saldo")) return ["saldo", ...out.filter((k) => k !== "saldo")];
  return out;
}

/** El mensaje pedido por la operación recién hecha, si es válido para el estado real; si no, el primero. */
export function pickSuggested<K extends string>(kinds: readonly K[], prefer?: string | null): K {
  return (prefer && (kinds as readonly string[]).includes(prefer) ? prefer : kinds[0]) as K;
}

export function buildMessage(kind: BookingMessageKind, d: MessageData, now: Date = new Date()): string {
  const name = firstName(d.customerName);
  const hola = name ? `¡Hola, ${name}!` : "¡Hola!";
  const holaCorto = name ? `Hola, ${name}.` : "Hola.";
  const complex = cleanText(d.complexName);
  const court = cleanText(d.courtName);
  const w = whenOf(d.startsAt, d.endsAt, d.timezone, now);
  const diaTurno = w.day === "hoy" ? "de hoy" : w.day;
  const turno = `${court}, ${w.day} de ${w.from} a ${w.to}`;
  const link = `Consultá el estado de tu reserva acá: ${d.privateUrl}`;
  const linkCorto = `Consultá tu reserva: ${d.privateUrl}`;
  const reason = cleanText(d.reason, 200);
  const $ = (c: number) => money(c, d.currency);
  const lines: string[] = [];
  const amounts = (): string[] => {
    if (d.total === null) return [];
    const a = [`Total: ${$(d.total)}.`];
    if (d.paid > 0) {
      a.push(`Abonado: ${$(Math.min(d.paid, d.total))}.`);
      if (d.due !== null && d.due > 0) a.push(`Restante: ${$(d.due)}.`);
    }
    return [a.join(" ")];
  };

  switch (kind) {
    case "recibida":
      if (d.transferReported) {
        lines.push(`${hola} Recibimos el aviso de tu transferencia para la reserva en ${complex}: ${turno}.`, "Vamos a verificar el pago y te confirmamos la reserva.", link);
      } else {
        lines.push(`${hola} Recibimos tu solicitud de reserva en ${complex}: ${turno}.`, "Te avisamos cuando la confirmemos.", link);
      }
      break;
    case "confirmacion":
      lines.push(`${hola} Tu reserva en ${complex} está confirmada.`, `${turno}.`, ...amounts(), link, "¡Te esperamos!");
      break;
    case "sena": {
      const amount = d.depositRequested ? $(d.depositRequested) : null;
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
    case "sena-recordatorio": {
      const amount = d.depositRequested ? ` de ${$(d.depositRequested)}` : "";
      lines.push(holaCorto, `Tu reserva en ${complex} (${turno}) todavía espera la seña${amount}.`);
      if (d.expiresAt) {
        const x = whenOf(d.expiresAt, d.expiresAt, d.timezone, now);
        lines.push(`Tenés tiempo hasta ${x.day === "hoy" ? "hoy" : x.day} a las ${x.from} para informar la transferencia; si no, la reserva vence y el horario se libera.`);
      }
      const alias = cleanText(d.alias, 60);
      lines.push(alias ? `Alias: ${alias}. Reportá el pago desde tu enlace: ${d.privateUrl}` : `Los datos para transferir y el botón para reportar el pago están en tu enlace: ${d.privateUrl}`);
      break;
    }
    case "transferencia-aprobada":
      lines.push(`${hola} Verificamos tu transferencia${d.verifiedTransfer ? ` de ${$(d.verifiedTransfer)}` : ""} y tu reserva en ${complex} está confirmada.`, `${turno}.`, ...amounts(), link);
      break;
    case "transferencia-rechazada":
      lines.push(holaCorto, `No pudimos verificar la transferencia de tu reserva en ${complex} (${turno}), por eso la reserva no quedó confirmada.`);
      if (reason) lines.push(`Motivo: ${reason}.`);
      lines.push("Si tenés dudas, respondé este mensaje.", linkCorto);
      break;
    case "recordatorio":
      lines.push(holaCorto, `Te esperamos ${w.day} a las ${w.from} en ${court} (${complex}).`);
      if (d.due !== null && d.due > 0) lines.push(`Saldo pendiente: ${$(d.due)}.`);
      if (d.address) lines.push(`Dirección: ${cleanText(d.address, 140)}.`);
      lines.push(linkCorto);
      break;
    case "saldo":
      lines.push(holaCorto, `Te escribimos de ${complex} por tu turno ${diaTurno} a las ${w.from} (${court}).`);
      if (d.due !== null && d.due > 0) lines.push(`Queda un saldo de ${$(d.due)}${d.total !== null ? ` sobre un total de ${$(d.total)}` : ""}.`);
      lines.push(linkCorto);
      break;
    case "pago-parcial":
      lines.push(holaCorto, `Registramos tu pago${d.lastPayment ? ` de ${$(d.lastPayment)}` : ""} para tu turno ${diaTurno} a las ${w.from} en ${court}.`);
      if (d.total !== null) lines.push(`Abonado: ${$(Math.min(d.paid, d.total))}.${d.due !== null && d.due > 0 ? ` Restante: ${$(d.due)}.` : ""}`);
      lines.push(linkCorto);
      break;
    case "pago-completo":
      lines.push(`${hola} 👋`, `Confirmamos que tu reserva en ${complex} está totalmente abonada.`);
      if (d.total !== null) lines.push(`Total abonado: ${$(Math.min(d.paid, d.total))}.`, `Saldo pendiente: ${$(0)}.`);
      lines.push("Podés consultar los detalles de tu reserva acá:", d.privateUrl, "¡Muchas gracias!");
      break;
    case "cancelada":
      lines.push(holaCorto, `Tu reserva en ${complex} (${turno}) quedó cancelada.`);
      if (reason) lines.push(`Motivo: ${reason}.`);
      if (d.refunds && d.refunds > 0) lines.push(`Registramos una devolución de ${$(d.refunds)}.`);
      lines.push(linkCorto);
      break;
    case "reprogramada": {
      lines.push(`${hola} Reprogramamos tu reserva en ${complex}.`);
      if (d.previous) {
        const p = whenOf(d.previous.startsAt, d.previous.endsAt, d.timezone, now);
        const prevCourt = d.previous.courtName ? cleanText(d.previous.courtName) : null;
        lines.push(`Antes: ${prevCourt && prevCourt !== court ? `${prevCourt}, ` : ""}${p.day} de ${p.from} a ${p.to}.`);
      }
      lines.push(`Ahora: ${turno}.`, ...amounts(), link);
      break;
    }
    case "vencida":
      lines.push(holaCorto, `Tu solicitud de reserva en ${complex} (${turno}) venció porque no se completó a tiempo, y el horario quedó libre.`);
      if (d.publicUrl) lines.push(`Si querés, podés volver a reservar acá: ${d.publicUrl}`);
      lines.push(linkCorto);
      break;
    case "rechazada":
      lines.push(holaCorto, `No pudimos confirmar tu solicitud de reserva en ${complex} (${turno}).`);
      if (reason) lines.push(`Motivo: ${reason}.`);
      lines.push(linkCorto);
      break;
    case "ubicacion":
      lines.push(`${hola} Te pasamos la ubicación de ${complex} para tu turno ${diaTurno} a las ${w.from}:`);
      if (d.address) lines.push(cleanText(d.address, 140));
      if (d.locationUrl) lines.push(d.locationUrl);
      break;
    case "contacto":
      lines.push(holaCorto, `Te escribimos de ${complex} por tu reserva: ${turno}.`, linkCorto);
      break;
  }
  return lines.join("\n").slice(0, MESSAGE_MAX_LENGTH);
}

/** Mensajes generales para un cliente: no mencionan ninguna reserva ni llevan enlaces privados. */
export function generalKinds(d: GeneralData): GeneralMessageKind[] {
  const out: GeneralMessageKind[] = ["contacto-general", "enlace-publico"];
  if (d.address || d.locationUrl) out.push("ubicacion-general");
  return out;
}

export function buildGeneralMessage(kind: GeneralMessageKind, d: GeneralData): string {
  const name = firstName(d.customerName);
  const hola = name ? `¡Hola, ${name}!` : "¡Hola!";
  const complex = cleanText(d.complexName);
  const lines: string[] = [];
  switch (kind) {
    case "contacto-general":
      lines.push(`${name ? `Hola, ${name}.` : "Hola."} Te escribimos de ${complex}.`);
      break;
    case "enlace-publico":
      lines.push(`${hola} Podés ver los horarios disponibles y reservar en ${complex} desde acá:`, d.publicUrl);
      break;
    case "ubicacion-general":
      lines.push(`${hola} Te pasamos la ubicación de ${complex}:`);
      if (d.address) lines.push(cleanText(d.address, 140));
      if (d.locationUrl) lines.push(d.locationUrl);
      break;
  }
  return lines.join("\n").slice(0, MESSAGE_MAX_LENGTH);
}
