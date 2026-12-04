import type { ExportDialogConfig, ExportFilter } from "./ExportDialog";

/** Configuración de cada modal «Exportar»: períodos, filtros y descripciones propias de cada módulo. */
type Court = { id: string; name: string; isActive: boolean };
type Base = { slug: string; timezone: string };

const SPORTS: [string, string][] = [["", "Todos"], ["FOOTBALL_5", "Fútbol 5"], ["FOOTBALL_7", "Fútbol 7"], ["FOOTBALL_11", "Fútbol 11"], ["PADEL", "Pádel"]];
const courtFilter = (courts: Court[]): ExportFilter => ({ key: "courtId", label: "Cancha", options: [["", "Todas (incluidas archivadas)"], ...courts.map((c): [string, string] => [c.id, `${c.name}${c.isActive ? "" : " (archivada)"}`])] });
const sportFilter: ExportFilter = { key: "deporte", label: "Deporte", options: SPORTS };
const P_ALL: [string, string][] = [["hoy", "Hoy"], ["semana", "Esta semana"], ["mes", "Este mes"], ["mes-anterior", "Mes anterior"], ["historial", "Historial completo"], ["rango", "Rango personalizado"]];
const P_SHORT: [string, string][] = [["hoy", "Hoy"], ["semana", "Esta semana"], ["mes", "Este mes"], ["mes-anterior", "Mes anterior"], ["rango", "Rango personalizado"]];

export const bookingsExport = (b: Base & { courts: Court[] }): ExportDialogConfig => ({
  ...b, kind: "reservas", noun: "reservas", unit: "reservas", periods: P_ALL, defaultPeriod: "mes", internalNotes: true,
  filters: [
    { key: "criterio", label: "Criterio de fecha", defaultValue: "turno", options: [["turno", "Fecha del turno (recomendado)"], ["creacion", "Fecha de creación de la reserva"]] },
    courtFilter(b.courts), sportFilter,
    { key: "status", label: "Estado de la reserva", options: [["", "Todos"], ["PENDING", "Pendiente"], ["CONFIRMED", "Confirmada"], ["COMPLETED", "Jugada"], ["NO_SHOW", "No se presentó"], ["CANCELLED", "Cancelada"], ["REJECTED", "Rechazada"], ["EXPIRED", "Vencida"]] },
    { key: "pago", label: "Estado de pago", options: [["", "Todos"], ["UNPAID", "Sin pagos"], ["DEPOSIT", "Seña abonada"], ["PARTIAL", "Pago parcial"], ["PAID", "Totalmente pagada"], ["NO_PRICE", "Precio a confirmar"]] },
    { key: "origen", label: "Origen", options: [["", "Todos"], ["ONLINE", "Online"], ["MANUAL", "Manual"]] },
  ],
  excelInfo: "5 hojas: Resumen, Reservas, Pagos, Cancelaciones, Por cancha", csvInfo: "solo reservas",
});

export const financeExport = (b: Base & { courts: Court[] }): ExportDialogConfig => ({
  ...b, kind: "finanzas", noun: "finanzas", unit: "movimientos", periods: P_SHORT, defaultPeriod: "mes", maxRangeDays: 366,
  periodHint: "Incluye dos perspectivas que no se suman: por fecha del turno y por fecha de pago.",
  filters: [courtFilter(b.courts), sportFilter],
  excelInfo: "Resumen, Por día (turnos), Movimientos, Por cancha, Por deporte, Por medio de pago y Saldos pendientes", csvInfo: "solo movimientos por fecha de pago",
});

export const customersExport = (b: Base): ExportDialogConfig => ({
  ...b, kind: "clientes", noun: "clientes", unit: "clientes", periods: P_ALL, defaultPeriod: "historial", internalNotes: true,
  periodHint: "El período filtra por fecha de registro del cliente.",
  filters: [{ key: "segmento", label: "Segmento", options: [["todos", "Todos"], ["frecuentes", "Frecuentes (4+ visitas en 90 días)"], ["inactivos", "Sin turnos hace 60 días"], ["ausencias", "Con ausencias"]] }],
  excelInfo: "Resumen y Clientes", csvInfo: "una fila por cliente",
});

export const statsExport = (b: Base): ExportDialogConfig => ({
  ...b, kind: "estadisticas", noun: "estadísticas", unit: "canchas", periods: P_SHORT, defaultPeriod: "mes", maxRangeDays: 92, filters: [],
  excelInfo: "Resumen, Por cancha, Por deporte, Por horario y Por día de la semana", csvInfo: "ocupación por cancha",
});

export const transfersExport = (b: Base & { courts: { id: string; name: string }[] }): ExportDialogConfig => ({
  ...b, kind: "transferencias", noun: "transferencias", unit: "transferencias", periods: P_ALL, defaultPeriod: "mes",
  periodHint: "El período filtra por la fecha en que se informó la transferencia.",
  filters: [
    { key: "estado", label: "Estado de verificación", options: [["todas", "Todas"], ["informadas", "Informadas por verificar"], ["esperando", "Esperando transferencia"], ["verificadas", "Verificadas"], ["rechazadas", "Rechazadas"], ["vencidas", "Vencidas"], ["canceladas", "Canceladas"]], defaultValue: "todas" },
    courtFilter(b.courts.map((c) => ({ ...c, isActive: true }))),
  ],
  excelInfo: "Resumen y Transferencias", csvInfo: "una fila por transferencia",
});
