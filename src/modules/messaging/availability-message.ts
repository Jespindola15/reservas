import { money } from "./booking-messages";
import { renderForKind, type Values } from "./templates";

/**
 * Mensaje para compartir horarios libres (V2 etapa G). Puro: lo usan el servidor y la vista previa.
 * No lleva datos de clientes ni enlaces privados; compartir no reserva ni bloquea ningún horario.
 */

export const SHARE_MAX_LENGTH = 2000;

export type ShareSlot = { startsAt: string; time: string; priceAmount: number | null };
export type ShareCourt = { id: string; name: string; sport: string; slots: ShareSlot[] };
export type ShareData = {
  complexName: string;
  currency: string;
  dateLabel: string;
  /** null si las canchas elegidas tienen turnos de distinta duración. */
  durationMinutes: number | null;
  courts: ShareCourt[];
  publicUrl: string;
  address: string | null;
  locationUrl: string | null;
  /** Texto de la plantilla del complejo (o el predeterminado). */
  template: string;
};

export const SPORT_EMOJI: Record<string, string> = { PADEL: "🎾", FOOTBALL_5: "⚽", FOOTBALL_7: "⚽", FOOTBALL_11: "⚽" };

export const slotKey = (courtId: string, startsAt: string) => `${courtId}|${startsAt}`;

/** Bloque "Cancha 1:\n• 17:00\n• 19:00" solo con los horarios elegidos (null si no hay ninguno). */
export function horariosBlock(d: ShareData, selected: ReadonlySet<string>, withPrices: boolean): string | null {
  const parts: string[] = [];
  for (const c of d.courts) {
    const chosen = c.slots.filter((s) => selected.has(slotKey(c.id, s.startsAt)));
    if (!chosen.length) continue;
    const lines = chosen.map((s) => `• ${s.time}${withPrices && s.priceAmount !== null ? ` — ${money(s.priceAmount, d.currency)}` : ""}`);
    parts.push(`${c.name}:\n${lines.join("\n")}`);
  }
  return parts.length ? parts.join("\n\n") : null;
}

export function availabilityValues(d: ShareData, selected: ReadonlySet<string>, withPrices: boolean): Values {
  const sports = new Set(d.courts.filter((c) => c.slots.some((s) => selected.has(slotKey(c.id, s.startsAt)))).map((c) => c.sport));
  const emojis = new Set([...sports].map((s) => SPORT_EMOJI[s] ?? "🏟️"));
  return {
    complejo: d.complexName,
    emoji: emojis.size === 1 ? [...emojis][0]! : "🏟️",
    fecha: d.dateLabel,
    horarios: horariosBlock(d, selected, withPrices),
    duracion: d.durationMinutes ? `${d.durationMinutes} min` : null,
    direccion: d.address,
    mapa: d.locationUrl,
    enlace_publico: d.publicUrl,
  };
}

export function buildAvailabilityMessage(d: ShareData, selected: ReadonlySet<string>, withPrices: boolean): string {
  return renderForKind("disponibilidad", d.template, availabilityValues(d, selected, withPrices), SHARE_MAX_LENGTH);
}
