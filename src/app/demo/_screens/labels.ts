/** Etiquetas de actividad reciente (equivalentes a `actionLabel` del producto real, solo las que la demo genera). */
export function activityLabel(status: string): string {
  switch (status) {
    case "CONFIRMED": return "Reserva confirmada";
    case "CANCELLED": return "Reserva cancelada";
    case "REJECTED": return "Reserva rechazada";
    case "PENDING": return "Solicitud de reserva recibida";
    case "COMPLETED": return "Reserva marcada como jugada";
    case "NO_SHOW": return "Inasistencia registrada";
    case "EXPIRED": return "Solicitud vencida";
    default: return "Reserva actualizada";
  }
}
