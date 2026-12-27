/** Listas para generar personas FICTICIAS. Los contactos usan el dominio reservado example.com y el prefijo telefónico 5550. */
export const FIRST_NAMES = [
  "Lucas", "Martina", "Mateo", "Sofía", "Tomás", "Valentina", "Joaquín", "Camila", "Nicolás", "Julieta",
  "Santiago", "Agustina", "Facundo", "Luciana", "Federico", "Milagros", "Gonzalo", "Florencia", "Matías", "Carolina",
  "Ezequiel", "Rocío", "Leandro", "Paula", "Maximiliano", "Daniela", "Franco", "Belén", "Ignacio", "Micaela",
  "Bruno", "Natalia", "Diego", "Lucía", "Emiliano", "Antonella", "Sebastián", "Candela", "Pablo", "Victoria",
  "Hernán", "Romina", "Alejandro", "Gabriela", "Rodrigo", "Marina", "Damián", "Celeste", "Esteban", "Noelia",
];

export const LAST_NAMES = [
  "González", "Rodríguez", "Gómez", "Fernández", "López", "Díaz", "Martínez", "Pérez", "García", "Sánchez",
  "Romero", "Sosa", "Álvarez", "Torres", "Ruiz", "Ramírez", "Flores", "Benítez", "Acosta", "Medina",
  "Herrera", "Suárez", "Aguirre", "Giménez", "Gutiérrez", "Pereyra", "Rojas", "Molina", "Castro", "Ortiz",
  "Silva", "Núñez", "Luna", "Juárez", "Cabrera", "Ríos", "Morales", "Domínguez", "Moreno", "Peralta",
];

export const TEAM_NAMES = ["Los Halcones", "Deportivo Norte", "Amigos del Jueves", "Los Pibes", "Equipo Oficina", "Club del Barrio"];

export const CANCEL_REASONS = [
  "No consiguió equipo", "Lluvia", "Cambio de planes", "Lesión de un jugador", "Se reprogramó con otro complejo",
];
export const REJECT_REASONS = ["No se recibió la transferencia", "El importe no coincide", "Datos de la transferencia incorrectos"];

export const REVIEW_COMMENTS: Record<number, readonly string[]> = {
  5: ["Excelentes canchas y muy buena atención.", "Todo impecable, vuelvo seguro.", "La reserva online fue rapidísima.", "Cancha en perfecto estado, buena iluminación."],
  4: ["Muy buen lugar, el vestuario podría mejorar.", "Buenas canchas, se paga fácil.", "Todo bien, un poco de demora para entrar."],
  3: ["Cumple, aunque la iluminación podría ser mejor.", "Correcto, sin más."],
  2: ["Empezamos tarde por un problema con el turno."],
  1: ["Tuvimos un inconveniente con la reserva."],
};
export const REVIEW_REPLIES = ["¡Gracias por tu comentario! Te esperamos pronto.", "Gracias por elegirnos, tomamos nota para mejorar.", "¡Gracias! Nos alegra que lo hayan disfrutado."];

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}
