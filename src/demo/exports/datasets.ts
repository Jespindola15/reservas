import { DateTime } from "luxon";
import { localMidnight, todayIn } from "@/modules/booking/time";
import { financialState, operationalState, FINANCIAL_LABEL, OPERATIONAL_LABEL, type OperationalKey, type FinancialKey } from "@/modules/booking/states";
import { cents, localDate, yesNo, type BuiltExport, type TenantInfo } from "@/modules/exports/common";
import type { CellValue, Column, KeyValue, LocalDate, Table } from "@/modules/exports/types";
import type { DemoBooking, DemoDataset } from "../types";
import { paidTotals } from "../domain/finance";
import { activityReport, financeReport, finishedWithBalanceReport, KIND_LABEL, METHOD_LABEL, movementsInPeriod, periodBounds, BILLABLE } from "../domain/reports";

/** Igual que `METHOD_LABEL` de src/modules/booking/payments.ts (la exportación de Reservas rotula la tarjeta como «Tarjeta (posnet)»). */
const EXPORT_METHOD_LABEL: Record<string, string> = { ...METHOD_LABEL, CARD: "Tarjeta (posnet)" };
/** Quién cargó: nombre del miembro del equipo (el estado de versiones anteriores usaba el id «demo-owner» para la persona dueña). */
const staffName = (view: DemoDataset, id: string | null | undefined): string | null => (id ? view.staff.find((x) => x.id === (id === "demo-owner" ? "st-duenio" : id))?.name ?? null : null);
import { computeStats } from "../domain/stats";
import { resolvePeriod, resolveRange } from "../domain/periods";
import { indexOf } from "../domain/view-index";
import { EXPORT_MAX_ROWS, ExportError, FINANCE_MAX_RANGE_DAYS, GENERIC_MAX_RANGE_DAYS, LIMIT_MESSAGE, STATS_MAX_RANGE_DAYS } from "./limits";

/**
 * Datasets de exportación SOBRE EL ESTADO LOCAL. Mismos nombres de hojas, columnas, definiciones y textos que
 * `src/modules/exports/*` del producto real (que consulta SQL y no se puede importar). Reutiliza las piezas puras reales:
 * `common`, `types`, `safe`, `csv-table` y `xlsx`.
 * Diferencias documentadas (la demo no tiene estos datos): reprogramaciones (sin auditoría), responsable de verificar/rechazar,
 * «Registrada por», tipo de cliente (siempre Invitado: no hay cuentas de jugador) y visitas al perfil público.
 */

export const EXPORT_KINDS = ["reservas", "finanzas", "clientes", "estadisticas", "transferencias"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export const EXPORT_PERIODS = ["hoy", "semana", "mes", "mes-anterior", "historial", "rango"] as const;
export const SPORT_LABEL: Record<string, string> = { FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7", FOOTBALL_11: "Fútbol 11", PADEL: "Pádel" };
export const FREQUENT_MIN_VISITS = 4;

export type ExportParams = {
  periodo?: string; desde?: string; hasta?: string; criterio?: "turno" | "creacion"; courtId?: string; sport?: string; status?: string; pago?: string; origen?: string;
  estado?: string; segmento?: string; formato?: "xlsx" | "csv"; notasInternas?: boolean;
};

const bad = (fields: string[], msg = "Revisá los datos ingresados."): never => { throw new ExportError("VALIDATION_ERROR", msg, fields.join(",")); };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type Range = { label: string; from: string | null; to: string | null; start: number | null; end: number | null; days: number | null };

/** Período de exportación en la zona del complejo, intervalo semiabierto [inicio, fin). Igual que `resolveExportRange`. */
export function resolveExportRange(p: Pick<ExportParams, "periodo" | "desde" | "hasta">, tz: string, now: Date): Range {
  const periodo = p.periodo ?? "mes";
  if (periodo === "historial") return { label: "Historial completo", from: null, to: null, start: null, end: null, days: null };
  if (periodo === "rango") {
    if (!p.desde || !p.hasta || !DATE_RE.test(p.desde) || !DATE_RE.test(p.hasta)) return bad(["desde", "hasta"]);
    const a = localMidnight(p.desde, tz), b = localMidnight(p.hasta, tz);
    if (!a || !b || a > b) return bad(["desde", "hasta"], "Elegí un rango válido: «Desde» no puede ser posterior a «Hasta».");
    const days = Math.round(b.diff(a, "days").days) + 1;
    if (days > GENERIC_MAX_RANGE_DAYS) return bad(["desde", "hasta"], "El rango es demasiado largo.");
    return { label: `${p.desde} a ${p.hasta}`, from: p.desde, to: p.hasta, start: a.toMillis(), end: b.plus({ days: 1 }).toMillis(), days };
  }
  if (!["hoy", "semana", "mes", "mes-anterior"].includes(periodo)) return bad(["periodo"]);
  const r = resolvePeriod({ periodo }, tz, now);
  const label = { hoy: "Hoy", semana: "Esta semana", mes: "Este mes", "mes-anterior": "Mes anterior" }[periodo]!;
  return { label: `${label} (${r.from}${r.from === r.to ? "" : ` a ${r.to}`})`, from: r.from, to: r.to, start: localMidnight(r.from, tz)!.toMillis(), end: localMidnight(r.to, tz)!.plus({ days: 1 }).toMillis(), days: r.days };
}

function guard(rows: number) { if (rows > EXPORT_MAX_ROWS) throw new ExportError("EXPORT_TOO_LARGE", LIMIT_MESSAGE.rows, "rows"); }
const ld = (iso: string | null | undefined, tz: string): LocalDate | null => (iso ? localDate(new Date(iso), tz) : null);
const dateOnly = (v: LocalDate | null): LocalDate | null => (v ? { y: v.y, m: v.m, d: v.d } : null);
const timeOnly = (v: LocalDate | null): LocalDate | null => (v ? { y: 1899, m: 12, d: 30, hh: v.hh, mm: v.mm } : null);
const FICTITIOUS: KeyValue = { label: "DATOS FICTICIOS — TURNUP Demo. Este archivo se generó en tu navegador con datos de ejemplo del complejo ficticio «Arena Norte»; no corresponde a un complejo real.", value: "", bold: true };

/* ───────────── Reservas ───────────── */
const SOURCE_ES: Record<string, string> = { ONLINE: "Online", MANUAL: "Manual" };
const ORIGIN_ES: Record<string, string> = { MARKETPLACE: "Marketplace TURNUP", DIRECT: "Enlace del complejo" };
export const BOOKING_COLUMNS: Column[] = [
  { key: "code", header: "Código", type: "code" }, { key: "createdAt", header: "Creada", type: "datetime" }, { key: "date", header: "Fecha del turno", type: "date" },
  { key: "start", header: "Inicio", type: "time" }, { key: "end", header: "Fin", type: "time" }, { key: "duration", header: "Duración (min)", type: "int" },
  { key: "customer", header: "Cliente", type: "text", width: 26 }, { key: "phone", header: "Teléfono", type: "phone" }, { key: "email", header: "Email", type: "text", width: 28 },
  { key: "customerType", header: "Tipo de cliente", type: "text" }, { key: "sport", header: "Deporte", type: "text" }, { key: "court", header: "Cancha", type: "text", width: 22 },
  { key: "archived", header: "Cancha archivada", type: "text" }, { key: "price", header: "Precio total", type: "money" }, { key: "required", header: "Seña requerida", type: "money" },
  { key: "deposit", header: "Seña abonada", type: "money" }, { key: "extra", header: "Pagos adicionales", type: "money" }, { key: "refunds", header: "Devoluciones", type: "money" },
  { key: "paid", header: "Total abonado", type: "money" }, { key: "due", header: "Saldo pendiente exigible", type: "money" }, { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "state", header: "Estado de la reserva", type: "text", width: 18 }, { key: "payState", header: "Estado de pago", type: "text", width: 18 }, { key: "methods", header: "Medios de pago", type: "text", width: 24 },
  { key: "source", header: "Origen", type: "text" }, { key: "channel", header: "Canal online", type: "text", width: 20 }, { key: "by", header: "Registrada por", type: "text", width: 22 },
  { key: "recurring", header: "Recurrente", type: "text" }, { key: "notes", header: "Notas del cliente", type: "text", width: 30 }, { key: "internal", header: "Notas internas", type: "text", width: 30 },
  { key: "cancelledAt", header: "Fecha de cancelación", type: "datetime" }, { key: "cancelReason", header: "Motivo de cancelación", type: "text", width: 28 },
  { key: "reschedules", header: "Reprogramaciones", type: "int" }, { key: "lastReschedule", header: "Última reprogramación", type: "datetime" },
];
const PAYMENT_COLUMNS: Column[] = [
  { key: "code", header: "Código de reserva", type: "code" }, { key: "paidAt", header: "Fecha de cobro", type: "datetime" }, { key: "kind", header: "Tipo", type: "text" },
  { key: "method", header: "Medio", type: "text", width: 22 }, { key: "amount", header: "Importe", type: "money" }, { key: "signed", header: "Importe con signo", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 }, { key: "note", header: "Nota", type: "text", width: 30 }, { key: "by", header: "Registrado por", type: "text", width: 22 },
];
const CANCELLATION_COLUMNS: Column[] = [
  { key: "code", header: "Código", type: "code" }, { key: "type", header: "Tipo", type: "text", width: 18 }, { key: "when", header: "Fecha del evento", type: "datetime" },
  { key: "turn", header: "Fecha del turno", type: "datetime" }, { key: "court", header: "Cancha", type: "text", width: 22 }, { key: "customer", header: "Cliente", type: "text", width: 26 },
  { key: "price", header: "Precio total", type: "money" }, { key: "paid", header: "Total abonado", type: "money" }, { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "reason", header: "Motivo / detalle", type: "text", width: 36 },
];
const COURT_COLUMNS: Column[] = [
  { key: "court", header: "Cancha", type: "text", width: 24 }, { key: "sport", header: "Deporte", type: "text" }, { key: "archived", header: "Archivada", type: "text" },
  { key: "total", header: "Reservas", type: "int" }, { key: "billable", header: "Confirmadas o jugadas", type: "int" }, { key: "finished", header: "Turnos finalizados", type: "int" },
  { key: "projected", header: "Valor proyectado", type: "money" }, { key: "realized", header: "Valor de turnos realizados", type: "money" },
  { key: "collected", header: "Cobrado (turnos confirmados o jugados)", type: "money" }, { key: "due", header: "Saldo pendiente exigible", type: "money" }, { key: "currency", header: "Moneda", type: "text", width: 9 },
];

function methodsLabel(m: Iterable<string>): string { return [...m].map((x) => EXPORT_METHOD_LABEL[x] ?? x).sort().join(", "); }

export function buildBookingsExport(view: DemoDataset, t: TenantInfo, p: ExportParams, now: Date): BuiltExport {
  const tz = t.timezone, ix = indexOf(view);
  const range = resolveExportRange(p, tz, now);
  const criterio = p.criterio === "creacion" ? "creacion" : "turno";
  const sel: { b: DemoBooking; fs: ReturnType<typeof financialState>; op: OperationalKey; pays: ReturnType<typeof paidTotals> }[] = [];
  for (const b of ix.sorted) {
    const when = Date.parse(criterio === "creacion" ? b.createdAt : b.startsAt);
    if (range.start !== null && when < range.start) continue;
    if (range.end !== null && when >= range.end) continue;
    if (p.courtId && b.courtId !== p.courtId) continue;
    const court = ix.courtsById.get(b.courtId);
    if (p.sport && court?.sport !== p.sport) continue;
    if (p.status && b.status !== p.status) continue;
    if (p.origen && b.source !== p.origen) continue;
    const totals = paidTotals(ix.paymentsByBooking.get(b.id) ?? []);
    const fs = financialState(b.priceAmount, totals, b.status);
    if (p.pago && fs.key !== p.pago) continue;
    sel.push({ b, fs, pays: totals, op: operationalState({ status: b.status, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }, now) });
  }
  if (criterio === "creacion") sel.sort((a, b) => (a.b.createdAt < b.b.createdAt ? -1 : a.b.createdAt > b.b.createdAt ? 1 : a.b.id < b.b.id ? -1 : 1));
  guard(sel.length);
  const bookingRows: CellValue[][] = [], cancelRows: CellValue[][] = [];
  // Los pagos salen ordenados por fecha de pago e id dentro de cada tanda de 2.000 reservas (igual que la exportación real).
  const payBatches: { paidAt: string; id: string; row: CellValue[] }[][] = [];
  let seen = 0;
  const courts = new Map<string, { court: string; sport: string; archived: boolean; currency: string; total: number; billable: number; finished: number; projected: number; realized: number; collected: number; due: number }>();
  const byCurrency: Record<string, { projected: number; realized: number; collected: number; due: number; collectedAll: number; refunds: number }> = {};
  const byState: Record<string, number> = {};
  for (const { b, fs, op, pays } of sel) {
    const court = ix.courtsById.get(b.courtId);
    const startL = ld(b.startsAt, tz), endL = ld(b.endsAt, tz);
    const methods = new Set((ix.paymentsByBooking.get(b.id) ?? []).map((x) => x.method));
    const bi = Math.floor(seen / 2000); seen += 1;
    const batch = (payBatches[bi] ??= []);
    for (const x of ix.paymentsByBooking.get(b.id) ?? []) {
      batch.push({ paidAt: x.paidAt, id: x.id, row: [b.code, ld(x.paidAt, tz), KIND_LABEL[x.kind], EXPORT_METHOD_LABEL[x.method], x.amount / 100, (x.kind === "REFUND" ? -x.amount : x.amount) / 100, b.currency, x.note, staffName(view, x.recordedBy)] });
    }
    byState[op] = (byState[op] ?? 0) + 1;
    bookingRows.push([
      b.code, ld(b.createdAt, tz), dateOnly(startL), timeOnly(startL), timeOnly(endL), b.durationMinutes, b.customerName, b.customerPhone, b.customerEmail, "Invitado",
      SPORT_LABEL[court?.sport ?? ""] ?? court?.sport, court?.name ?? "Cancha", court && !court.isActive ? "Sí" : "No", cents(b.priceAmount), cents(b.amountDue), cents(fs.deposit), cents(fs.extra),
      cents(pays.refunds), cents(fs.paid), fs.enforceable ? cents(fs.due) : null, b.currency, OPERATIONAL_LABEL[op], FINANCIAL_LABEL[fs.key as FinancialKey], methodsLabel(methods),
      SOURCE_ES[b.source] ?? b.source, b.origin ? ORIGIN_ES[b.origin] ?? b.origin : null, staffName(view, b.createdBy), b.seriesId ? "Sí" : "No", b.notes, b.internalNotes, ld(b.cancelledAt, tz), b.cancelReason, b.reschedules ?? 0, ld(b.lastRescheduledAt ?? null, tz),
    ]);
    const cur = (byCurrency[b.currency] ??= { projected: 0, realized: 0, collected: 0, due: 0, collectedAll: 0, refunds: 0 });
    const billable = fs.enforceable, finished = billable && Date.parse(b.endsAt) <= now.getTime();
    cur.collectedAll += fs.paid; cur.refunds += pays.refunds;
    const ck = `${court?.name}|${b.currency}|${court?.sport}`;
    const c = courts.get(ck) ?? { court: court?.name ?? "Cancha", sport: court?.sport ?? "", archived: !!court && !court.isActive, currency: b.currency, total: 0, billable: 0, finished: 0, projected: 0, realized: 0, collected: 0, due: 0 };
    c.total++;
    if (billable) {
      const price = b.priceAmount ?? 0;
      cur.projected += price; cur.collected += fs.paid; cur.due += fs.due ?? 0; c.billable++; c.projected += price; c.collected += fs.paid; c.due += fs.due ?? 0;
      if (finished) { cur.realized += price; c.finished++; c.realized += price; }
    }
    courts.set(ck, c);
    if (["CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"].includes(b.status)) {
      const when = b.status === "CANCELLED" ? b.cancelledAt : b.status === "EXPIRED" ? b.expiresAt : null;
      cancelRows.push([b.code, OPERATIONAL_LABEL[op], ld(when, tz), startL, court?.name, b.customerName, cents(b.priceAmount), cents(fs.paid), b.currency, b.cancelReason]);
    }
    if ((b.reschedules ?? 0) > 0) {
      cancelRows.push([b.code, `Reprogramada (${b.reschedules} vez/veces)`, ld(b.lastRescheduledAt ?? null, tz), startL, court?.name, b.customerName, cents(b.priceAmount), cents(fs.paid), b.currency, "Cambio de fecha, hora o cancha (ver historial de la reserva)"]);
    }
  }
  const payRows: CellValue[][] = payBatches.flatMap((bt) => bt.sort((a, c) => (a.paidAt < c.paidAt ? -1 : a.paidAt > c.paidAt ? 1 : a.id < c.id ? -1 : 1)).map((x) => x.row));
  const drop = p.notasInternas ? -1 : BOOKING_COLUMNS.findIndex((c) => c.key === "internal");
  const bookings: Table = { name: "Reservas", columns: BOOKING_COLUMNS.filter((_, i) => i !== drop), rows: drop < 0 ? bookingRows : bookingRows.map((r) => r.filter((_, i) => i !== drop)) };
  const courtRows: CellValue[][] = [...courts.values()].sort((a, b) => a.court.localeCompare(b.court, "es") || a.currency.localeCompare(b.currency)).map((c) => [c.court, SPORT_LABEL[c.sport] ?? c.sport, yesNo(c.archived), c.total, c.billable, c.finished, c.projected / 100, c.realized / 100, c.collected / 100, c.due / 100, c.currency]);
  const filtros: string[] = [];
  if (p.courtId) filtros.push(`Cancha: ${ix.courtsById.get(p.courtId)?.name ?? "(sin reservas)"}`);
  if (p.sport) filtros.push(`Deporte: ${SPORT_LABEL[p.sport] ?? p.sport}`);
  if (p.status) filtros.push(`Estado de la reserva: ${OPERATIONAL_LABEL[(p.status === "COMPLETED" ? "FINISHED" : p.status) as OperationalKey] ?? p.status}`);
  if (p.pago) filtros.push(`Estado de pago: ${FINANCIAL_LABEL[p.pago as FinancialKey] ?? p.pago}`);
  if (p.origen) filtros.push(`Origen: ${SOURCE_ES[p.origen] ?? p.origen}`);
  const rows: KeyValue[] = [
    FICTITIOUS, { label: "Complejo", value: t.name }, { label: "Período", value: range.label },
    { label: "Criterio de fecha", value: criterio === "creacion" ? "Fecha de creación de la reserva" : "Fecha del turno" }, { label: "Zona horaria", value: tz },
    { label: "Filtros", value: filtros.length ? filtros.join(" · ") : "Todas las canchas (incluidas las archivadas) y todos los estados" },
    { label: "Generado", value: localDate(now, tz), type: "datetime" }, { label: "Incluye notas internas", value: p.notasInternas ? "Sí" : "No" },
    { label: "Los datos son una foto del estado local de la demostración en el instante de la generación", value: "" }, { label: "", value: undefined },
    { label: "Reservas exportadas", value: sel.length, type: "int", bold: true },
  ];
  for (const k of Object.keys(OPERATIONAL_LABEL) as OperationalKey[]) if (byState[k]) rows.push({ label: `   ${OPERATIONAL_LABEL[k]}`, value: byState[k], type: "int" });
  rows.push({ label: "", value: undefined });
  const curs = Object.keys(byCurrency).sort();
  for (const cur of curs.length ? curs : [t.currency]) {
    const m = byCurrency[cur] ?? { projected: 0, realized: 0, collected: 0, due: 0, collectedAll: 0, refunds: 0 };
    rows.push(
      { label: `Métricas en ${cur} (no se suman monedas distintas)`, value: "", bold: true },
      { label: "Valor proyectado (turnos confirmados o jugados)", value: m.projected / 100, type: "money" },
      { label: "Valor de turnos realizados (ya finalizados)", value: m.realized / 100, type: "money" },
      { label: "Cobrado registrado de esos turnos (señas + pagos − devoluciones)", value: m.collected / 100, type: "money" },
      { label: "Saldo pendiente exigible", value: m.due / 100, type: "money" },
      { label: "Devoluciones registradas (todas las reservas exportadas)", value: m.refunds / 100, type: "money" },
      { label: "Cobrado neto en todas las reservas exportadas (incluye canceladas)", value: m.collectedAll / 100, type: "money" },
      { label: "", value: undefined },
    );
  }
  rows.push({ label: "Las señas requeridas, pendientes o rechazadas NO son cobros: solo cuentan los pagos registrados.", value: "" });
  return {
    workbook: { summary: { title: `Exportación de reservas — ${t.name}`, rows }, tables: [bookings, { name: "Pagos", columns: PAYMENT_COLUMNS, rows: payRows }, { name: "Cancelaciones", columns: CANCELLATION_COLUMNS, rows: cancelRows }, { name: "Por cancha", columns: COURT_COLUMNS, rows: courtRows }] },
    primary: bookings, total: sel.length, range: { from: range.from, to: range.to, label: range.label },
    filenameExtra: criterio === "creacion" ? "-por-creacion" : "",
    auditFilters: { periodo: p.periodo ?? "mes", criterio },
  };
}

/* ───────────── Finanzas ───────────── */
const MOVEMENTS: Column[] = [
  { key: "paidAt", header: "Fecha de cobro", type: "datetime" }, { key: "kind", header: "Tipo", type: "text" }, { key: "method", header: "Medio de pago", type: "text", width: 22 },
  { key: "amount", header: "Importe", type: "money" }, { key: "signed", header: "Importe con signo", type: "money" }, { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "code", header: "Reserva", type: "code" }, { key: "customer", header: "Cliente", type: "text", width: 26 }, { key: "court", header: "Cancha", type: "text", width: 22 },
  { key: "sport", header: "Deporte", type: "text" }, { key: "turn", header: "Fecha del turno", type: "datetime" }, { key: "note", header: "Nota", type: "text", width: 30 },
];
const DAYS: Column[] = [
  { key: "day", header: "Día del turno", type: "text" }, { key: "billable", header: "Turnos confirmados o jugados", type: "int" }, { key: "projected", header: "Ingresos proyectados", type: "money" },
  { key: "finished", header: "Turnos finalizados", type: "int" }, { key: "finishedValue", header: "Valor de turnos realizados", type: "money" }, { key: "paid", header: "Abonado (señas y pagos de estos turnos)", type: "money" },
  { key: "due", header: "Saldo pendiente", type: "money" }, { key: "finishedDue", header: "Saldo de turnos ya terminados", type: "money" }, { key: "pending", header: "Pendientes de confirmar", type: "int" },
  { key: "closed", header: "Canceladas, rechazadas o vencidas", type: "int" }, { key: "closedPaid", header: "Cobrado en canceladas/rechazadas/vencidas", type: "money" },
  { key: "noShow", header: "Inasistencias", type: "int" }, { key: "noShowPaid", header: "Cobrado en inasistencias", type: "money" }, { key: "withoutPrice", header: "Turnos sin precio", type: "int" },
];
const BREAKDOWN = (first: string): Column[] => [
  { key: "name", header: first, type: "text", width: 24 }, { key: "sport", header: "Deporte", type: "text" }, { key: "archived", header: "Archivada", type: "text" },
  { key: "projected", header: "Ingresos proyectados (por fecha del turno)", type: "money" }, { key: "finishedValue", header: "Valor de turnos realizados (por fecha del turno)", type: "money" },
  { key: "paid", header: "Abonado de esos turnos (por fecha del turno)", type: "money" }, { key: "due", header: "Saldo pendiente (por fecha del turno)", type: "money" },
  { key: "collected", header: "Cobros netos (por fecha de pago)", type: "money" }, { key: "deposits", header: "Señas (por fecha de pago)", type: "money" },
  { key: "extra", header: "Pagos adicionales (por fecha de pago)", type: "money" }, { key: "refunds", header: "Devoluciones (por fecha de pago)", type: "money" },
  { key: "movements", header: "Movimientos (por fecha de pago)", type: "int" },
];

export function buildFinanceExport(view: DemoDataset, t: TenantInfo, p: ExportParams, now: Date): BuiltExport {
  const tz = t.timezone, ix = indexOf(view);
  if (p.periodo === "historial") bad(["periodo"], "Para Finanzas elegí un período de hasta 366 días.");
  const r = resolveExportRange({ ...p, periodo: p.periodo ?? "mes" }, tz, now);
  if (!r.from || !r.to) return bad(["periodo"]);
  if ((r.days ?? 0) > FINANCE_MAX_RANGE_DAYS) return bad(["desde", "hasta"], `El rango máximo es de ${FINANCE_MAX_RANGE_DAYS} días.`);
  const period = resolvePeriod({ periodo: "rango", desde: r.from, hasta: r.to }, tz, now);
  const filters = { courtId: p.courtId ?? null, sport: p.sport ?? null };
  const money = (c: number) => c / 100;
  const f = financeReport(view, period, filters, 1);
  guard(f.totalRows);
  const act = activityReport(view, period, filters, now);
  const owed = finishedWithBalanceReport(view, period, filters, now, EXPORT_MAX_ROWS);
  const mv: CellValue[][] = movementsInPeriod(view, period, filters).reverse().map((m) => {
    const court = ix.courtsById.get(m.booking.courtId);
    return [ld(m.payment.paidAt, tz), KIND_LABEL[m.payment.kind], METHOD_LABEL[m.payment.method], money(m.payment.amount), money(m.payment.kind === "REFUND" ? -m.payment.amount : m.payment.amount), m.booking.currency, m.booking.code, m.booking.customerName, m.courtName, SPORT_LABEL[court?.sport ?? ""] ?? court?.sport, ld(m.booking.startsAt, tz), m.payment.note];
  });
  const courts = view.courts.filter((c) => (!p.courtId || c.id === p.courtId) && (!p.sport || c.sport === p.sport)).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "es"));
  const part = (flt: { courtId?: string | null; sport?: string | null }) => ({ a: activityReport(view, period, flt, now).total, g: financeReport(view, period, flt, 1) });
  const rowFor = (name: string, sport: string | null, archived: string | null, x: ReturnType<typeof part>): CellValue[] => [
    name, sport, archived, money(x.a.projected), money(x.a.finishedValue), money(x.a.paid), money(x.a.due), money(x.g.total), money(x.g.deposits), money(x.g.total - x.g.deposits + x.g.refunds), money(x.g.refunds), x.g.movements,
  ];
  const byCourt = courts.map((c) => rowFor(c.name, SPORT_LABEL[c.sport] ?? c.sport, yesNo(!c.isActive), part({ courtId: c.id })));
  const bySport = [...new Set(courts.map((c) => c.sport))].map((s) => rowFor(SPORT_LABEL[s] ?? s, SPORT_LABEL[s] ?? s, null, part({ courtId: p.courtId ?? null, sport: s })));
  const a = act.total;
  const other = f.otherCurrencies.map((c) => `${(c.collected / 100).toFixed(2)} ${c.currency}`).join(" · ");
  const rows: KeyValue[] = [
    FICTITIOUS, { label: "Complejo", value: t.name }, { label: "Período", value: r.label }, { label: "Zona horaria", value: tz },
    { label: "Filtros", value: [p.courtId ? `Cancha: ${courts[0]?.name ?? "(sin datos)"}` : null, p.sport ? `Deporte: ${SPORT_LABEL[p.sport] ?? p.sport}` : null].filter(Boolean).join(" · ") || "Todas las canchas (incluidas las archivadas) y todos los deportes" },
    { label: "Generado", value: localDate(now, tz), type: "datetime" }, { label: "Los datos son una foto del estado local de la demostración en el instante de la generación", value: "" }, { label: "", value: undefined },
    { label: `A) POR FECHA DEL TURNO — en ${t.currency}`, value: "", bold: true },
    { label: "Ingresos proyectados (turnos confirmados o jugados)", value: money(a.projected), type: "money" }, { label: "Turnos confirmados o jugados", value: a.billable, type: "int" },
    { label: "Valor de turnos realizados (ya finalizados)", value: money(a.finishedValue), type: "money" }, { label: "Turnos finalizados", value: a.finished, type: "int" },
    { label: "Abonado de esos turnos (señas y pagos, de cualquier fecha de pago)", value: money(a.paid), type: "money" }, { label: "Saldo pendiente", value: money(a.due), type: "money" },
    { label: "   del cual, de turnos ya terminados", value: money(a.finishedDue), type: "money" }, { label: "Pendientes de confirmar (no suman al proyectado)", value: a.pending, type: "int" },
    { label: "Canceladas, rechazadas o vencidas", value: a.closed, type: "int" }, { label: "Inasistencias (no hay política de cargo: no se cuentan como deuda)", value: a.noShow, type: "int" }, { label: "", value: undefined },
    { label: `B) POR FECHA DE PAGO — en ${t.currency}`, value: "", bold: true },
    { label: "Cobros registrados (netos de devoluciones)", value: money(f.total), type: "money" }, { label: "Señas", value: money(f.deposits), type: "money" },
    { label: "Pagos adicionales", value: money(f.total - f.deposits + f.refunds), type: "money" }, { label: "Devoluciones", value: money(f.refunds), type: "money" }, { label: "Movimientos", value: f.movements, type: "int" },
    { label: "Transferencias informadas sin verificar (NO contabilizadas)", value: money(f.pendingReviewAmount), type: "money" }, { label: "Incidencias de pago abiertas", value: f.openIncidents, type: "int" },
    ...(other ? [{ label: "Pagos en otra moneda (no se suman)", value: other }] : []), { label: "", value: undefined },
    { label: "Las dos perspectivas NO se suman: una seña cobrada el lunes por un turno del viernes cuenta el lunes en B y el viernes en A.", value: "" },
    { label: "Solo cuenta dinero registrado o verificado por el equipo. TURNUP no recibe ni retiene dinero.", value: "" },
  ];
  const movements: Table = { name: "Movimientos", columns: MOVEMENTS, rows: mv };
  return {
    workbook: { summary: { title: `Finanzas — ${t.name}`, rows }, tables: [
      { name: "Por día (turnos)", columns: DAYS, rows: act.rows.map((d) => [d.label, d.billable, money(d.projected), d.finished, money(d.finishedValue), money(d.paid), money(d.due), money(d.finishedDue), d.pending, d.closed, money(d.closedPaid), d.noShow, money(d.noShowPaid), d.withoutPrice]) },
      movements,
      { name: "Por cancha", columns: BREAKDOWN("Cancha"), rows: byCourt },
      { name: "Por deporte", columns: BREAKDOWN("Deporte"), rows: bySport },
      { name: "Por medio de pago", columns: [{ key: "m", header: "Medio de pago (por fecha de pago)", type: "text", width: 28 }, { key: "a", header: "Importe neto", type: "money" }], rows: f.byMethod.map((m) => [METHOD_LABEL[m.method], money(m.amount)]) },
      { name: "Saldos pendientes", columns: [
        { key: "code", header: "Reserva", type: "code" }, { key: "customer", header: "Cliente", type: "text", width: 26 }, { key: "court", header: "Cancha", type: "text", width: 22 },
        { key: "turn", header: "Fecha del turno", type: "datetime" }, { key: "price", header: "Precio total", type: "money" }, { key: "paid", header: "Abonado", type: "money" }, { key: "due", header: "Saldo pendiente", type: "money" },
      ], rows: owed.rows.map((o) => [o.booking.code, o.booking.customerName, ix.courtsById.get(o.booking.courtId)?.name ?? "Cancha", ld(o.booking.startsAt, tz), cents(o.booking.priceAmount), cents((o.booking.priceAmount ?? 0) - o.due), cents(o.due)]) },
    ] },
    primary: movements, total: mv.length, range: { from: r.from, to: r.to, label: r.label },
    auditFilters: { periodo: p.periodo ?? "mes" },
  };
}

/* ───────────── Clientes ───────────── */
const CUSTOMER_COLUMNS: Column[] = [
  { key: "name", header: "Nombre y apellido", type: "text", width: 28 }, { key: "phone", header: "Teléfono", type: "phone" }, { key: "email", header: "Email", type: "text", width: 28 },
  { key: "createdAt", header: "Fecha de registro", type: "datetime" }, { key: "bookings", header: "Reservas (todas)", type: "int" },
  { key: "visits", header: "Reservas realizadas (confirmadas o jugadas, ya empezadas)", type: "int" }, { key: "cancelled", header: "Reservas canceladas", type: "int" },
  { key: "noshows", header: "No se presentó", type: "int" }, { key: "lastBooking", header: "Última reserva", type: "datetime" }, { key: "lastVisit", header: "Última visita", type: "datetime" },
  { key: "paid", header: "Total abonado", type: "money" }, { key: "currency", header: "Moneda", type: "text", width: 9 }, { key: "account", header: "Tiene cuenta de jugador", type: "text" },
  { key: "segments", header: "Segmento (según el panel)", type: "text", width: 30 }, { key: "notes", header: "Notas internas", type: "text", width: 34 },
];
const SEGMENT_LABEL: Record<string, string> = { todos: "Todos", frecuentes: "Frecuentes (4+ visitas en 90 días)", inactivos: "Sin turnos hace 60 días", ausencias: "Con ausencias" };

export function buildCustomersExport(view: DemoDataset, t: TenantInfo, p: ExportParams, now: Date): BuiltExport {
  const tz = t.timezone, ix = indexOf(view);
  const r = resolveExportRange({ ...p, periodo: p.periodo ?? "historial" }, tz, now);
  const seg = p.segmento ?? "todos";
  if (!(seg in SEGMENT_LABEL)) bad(["segmento"]);
  const nowMs = now.getTime(), s90 = nowMs - 90 * 86_400_000, s60 = nowMs - 60 * 86_400_000;
  const out: { c: DemoDataset["customers"][number]; n: number; visits: number; cancelled: number; noshows: number; lastB: number | null; lastV: number | null; recentV: number; recentAny: number; paid: number }[] = [];
  for (const c of view.customers) {
    const created = Date.parse(c.createdAt);
    if (r.start !== null && created < r.start) continue;
    if (r.end !== null && created >= r.end) continue;
    let n = 0, visits = 0, cancelled = 0, noshows = 0, lastB: number | null = null, lastV: number | null = null, recentV = 0, recentAny = 0, paid = 0;
    for (const b of ix.bookingsByCustomer.get(c.id) ?? []) {
      const s = Date.parse(b.startsAt); n++;
      const done = BILLABLE.has(b.status) && s < nowMs;
      if (done) { visits++; lastV = Math.max(lastV ?? 0, s); }
      if (b.status === "CANCELLED") cancelled++;
      if (b.status === "NO_SHOW") noshows++;
      lastB = Math.max(lastB ?? 0, s);
      if (done && s >= s90) recentV++;
      if (s >= s60) recentAny++;
      paid += paidTotals(ix.paymentsByBooking.get(b.id) ?? []).net;
    }
    if (seg === "frecuentes" && recentV < FREQUENT_MIN_VISITS) continue;
    if (seg === "inactivos" && recentAny !== 0) continue;
    if (seg === "ausencias" && noshows === 0) continue;
    out.push({ c, n, visits, cancelled, noshows, lastB, lastV, recentV, recentAny, paid });
  }
  out.sort((a, b) => a.c.name.localeCompare(b.c.name, "es") || (a.c.id < b.c.id ? -1 : 1));
  guard(out.length);
  const cols = p.notasInternas ? CUSTOMER_COLUMNS : CUSTOMER_COLUMNS.filter((c) => c.key !== "notes");
  const table: Table = { name: "Clientes", columns: cols, rows: [] };
  for (const x of out) {
    const sg = [x.recentV >= FREQUENT_MIN_VISITS ? "Frecuente" : null, x.recentAny === 0 ? "Sin turnos hace 60 días" : null, x.noshows > 0 ? "Con ausencias" : null].filter(Boolean).join(", ");
    const row = [x.c.name, x.c.phone, x.c.email, ld(x.c.createdAt, tz), x.n, x.visits, x.cancelled, x.noshows, x.lastB ? localDate(new Date(x.lastB), tz) : null, x.lastV ? localDate(new Date(x.lastV), tz) : null, cents(x.paid), t.currency, "No", sg || null, x.c.notes];
    table.rows.push(p.notasInternas ? row : row.slice(0, -1));
  }
  const sum = (f: (x: (typeof out)[number]) => number) => out.reduce((a, x) => a + f(x), 0);
  const summary: KeyValue[] = [
    FICTITIOUS, { label: "Complejo", value: t.name }, { label: "Fecha de registro entre", value: r.label }, { label: "Segmento", value: SEGMENT_LABEL[seg]! }, { label: "Zona horaria", value: tz },
    { label: "Generado", value: localDate(now, tz), type: "datetime" }, { label: "Incluye notas internas", value: p.notasInternas ? "Sí" : "No" }, { label: "", value: undefined },
    { label: "Clientes exportados", value: out.length, type: "int", bold: true }, { label: "Reservas de esos clientes (todas)", value: sum((x) => x.n), type: "int" },
    { label: "Reservas realizadas", value: sum((x) => x.visits), type: "int" }, { label: "Reservas canceladas", value: sum((x) => x.cancelled), type: "int" }, { label: "Ausencias", value: sum((x) => x.noshows), type: "int" },
    { label: `Total abonado por esos clientes (${t.currency})`, value: sum((x) => x.paid) / 100, type: "money" }, { label: "", value: undefined },
    { label: "No existe un «estado» guardado del cliente: se exportan los segmentos que calcula el panel.", value: "" },
    { label: "Los clientes de la demostración son ficticios (teléfonos «DEMO …» y emails @example.com).", value: "" },
  ];
  return { workbook: { summary: { title: `Clientes — ${t.name}`, rows: summary }, tables: [table] }, primary: table, total: out.length, range: { from: r.from, to: r.to, label: r.label }, auditFilters: { periodo: p.periodo ?? "historial", segmento: seg } };
}

/* ───────────── Estadísticas ───────────── */
const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const hours = (min: number) => Math.round((min / 60) * 100) / 100;
const OCC: Column[] = [
  { key: "name", header: "Cancha", type: "text", width: 24 }, { key: "sport", header: "Deporte", type: "text" }, { key: "archived", header: "Archivada", type: "text" },
  { key: "bookings", header: "Reservas", type: "int" }, { key: "bookedHours", header: "Horas reservadas", type: "money" }, { key: "revenue", header: "Ingresos proyectados", type: "money" },
  { key: "open", header: "Capacidad disponible (horas)", type: "money" }, { key: "used", header: "Capacidad utilizada (horas)", type: "money" }, { key: "pct", header: "Ocupación (%)", type: "int" },
  { key: "reliable", header: "Capacidad confiable", type: "text" },
];

export function buildStatsExport(view: DemoDataset, t: TenantInfo, p: ExportParams, now: Date): BuiltExport {
  const tz = t.timezone;
  const periodo = p.periodo ?? "mes";
  const today = DateTime.fromISO(todayIn(tz, now), { zone: tz });
  let q: { period?: string; from?: string; to?: string; date?: string };
  if (periodo === "hoy") q = { period: "day" };
  else if (periodo === "semana") q = { period: "week" };
  else if (periodo === "mes") q = { period: "month" };
  else if (periodo === "mes-anterior") q = { period: "month", date: today.minus({ months: 1 }).startOf("month").toISODate()! };
  else if (periodo === "rango") {
    if (!p.desde || !p.hasta || !DATE_RE.test(p.desde) || !DATE_RE.test(p.hasta) || p.desde > p.hasta) return bad(["desde", "hasta"]);
    const days = Math.round(DateTime.fromISO(p.hasta).diff(DateTime.fromISO(p.desde), "days").days) + 1;
    if (days > STATS_MAX_RANGE_DAYS) return bad(["desde", "hasta"], `El rango máximo es de ${STATS_MAX_RANGE_DAYS} días.`);
    q = { period: "custom", from: p.desde, to: p.hasta };
  } else return bad(["periodo"]);
  const res = resolveRange(q, tz, now);
  const s = computeStats(view, res.current, {}, now);
  const label = res.current.from === res.current.to ? res.current.from : `${res.current.from} a ${res.current.to}`;
  const courtRows = s.courts.map((c) => [c.name, SPORT_LABEL[c.sport] ?? c.sport, yesNo(c.archived), c.bookings, hours(c.bookedMinutes), c.revenue / 100, hours(c.openMinutes), hours(c.minutes), c.occupancy, c.unreliable ? "No (estimada)" : "Sí"]);
  const sports = new Map<string, { bookings: number; booked: number; revenue: number; open: number; used: number; reliable: boolean }>();
  for (const c of s.courts) {
    const a = sports.get(c.sport) ?? { bookings: 0, booked: 0, revenue: 0, open: 0, used: 0, reliable: true };
    a.bookings += c.bookings; a.booked += c.bookedMinutes; a.revenue += c.revenue; a.open += c.openMinutes; a.used += c.minutes; a.reliable &&= !c.unreliable; sports.set(c.sport, a);
  }
  const sportRows = [...sports.entries()].map(([k, a]) => [SPORT_LABEL[k] ?? k, null, null, a.bookings, hours(a.booked), a.revenue / 100, hours(a.open), hours(a.used), a.open ? Math.round((a.used / a.open) * 100) : null, a.reliable ? "Sí" : "No (estimada)"]);
  const unreliable = s.courts.filter((c) => c.unreliable).map((c) => c.name);
  const online = view.bookings.filter((b) => b.source === "ONLINE" && b.createdAt >= (periodBounds(res.current, tz).from ? new Date(periodBounds(res.current, tz).from).toISOString() : "") && b.createdAt < new Date(periodBounds(res.current, tz).to).toISOString());
  const byHour24 = Array.from({ length: 24 }, (_, h) => s.byHour.find((x) => x.hour === h)?.count ?? 0);
  const rows: KeyValue[] = [
    FICTITIOUS, { label: "Complejo", value: t.name }, { label: "Período", value: label }, { label: "Zona horaria", value: tz }, { label: "Generado", value: localDate(now, tz), type: "datetime" }, { label: "", value: undefined },
    { label: "RESERVAS (por fecha del turno)", value: "", bold: true }, { label: "Reservas", value: s.total, type: "int" }, { label: "Activas (pendientes, confirmadas, jugadas o ausentes)", value: s.bookings, type: "int" },
    { label: "Canceladas", value: s.cancelled, type: "int" }, { label: "Inasistencias", value: s.noShow, type: "int" }, { label: "Sin precio definido", value: s.withoutPrice, type: "int" },
    { label: "Tasa de cancelación (%)", value: s.cancellationRate }, { label: "", value: undefined },
    { label: `DINERO — en ${t.currency}`, value: "", bold: true }, { label: "Cobrado (pagos con fecha en el período, netos)", value: s.collected / 100, type: "money" },
    { label: "Proyectado", value: s.projected / 100, type: "money" }, { label: "Pendiente de cobro", value: s.pendingCollection / 100, type: "money" },
    { label: "Inasistencias sin cobrar (no es deuda)", value: s.noShowUnpaid / 100, type: "money" }, { label: "", value: undefined },
    { label: "OCUPACIÓN", value: "", bold: true }, { label: "Capacidad disponible (horas)", value: hours(s.openMinutes), type: "money" }, { label: "Capacidad utilizada (horas)", value: hours(s.usedMinutes), type: "money" },
    { label: "Ocupación (%)", value: s.occupancy }, { label: "Canchas con capacidad no confiable", value: unreliable.length ? unreliable.join(", ") : "Ninguna" }, { label: "", value: undefined },
    { label: "CLIENTES", value: "", bold: true }, { label: "Clientes con reservas", value: s.customers.total, type: "int" }, { label: "Nuevos", value: s.customers.new, type: "int" }, { label: "Recurrentes", value: s.customers.returning, type: "int" }, { label: "", value: undefined },
    { label: "Visitas al perfil público", value: "No disponible en la demostración" },
    { label: "Reservas online desde TURNUP", value: online.filter((b) => b.origin === "MARKETPLACE").length, type: "int" },
    { label: "Reservas online por enlace directo", value: online.filter((b) => b.origin !== "MARKETPLACE").length, type: "int" }, { label: "", value: undefined },
    { label: "La ocupación no se recorta: si superara 100 %, sería una inconsistencia visible que hay que revisar, no ocultar.", value: "" },
    { label: "Una cancha archivada conserva su capacidad mientras estuvo activa; si su historial es incompleto se marca «No (estimada)».", value: "" },
  ];
  const primary: Table = { name: "Por cancha", columns: OCC, rows: courtRows };
  return {
    workbook: { summary: { title: `Estadísticas — ${t.name}`, rows }, tables: [
      primary, { name: "Por deporte", columns: OCC.map((c) => (c.key === "name" ? { ...c, header: "Deporte" } : c)), rows: sportRows },
      { name: "Por horario", columns: [{ key: "h", header: "Hora de inicio", type: "text" }, { key: "n", header: "Reservas", type: "int" }], rows: byHour24.map((n, h) => [`${String(h).padStart(2, "0")}:00`, n]) },
      { name: "Por día de la semana", columns: [{ key: "d", header: "Día", type: "text" }, { key: "n", header: "Reservas", type: "int" }], rows: s.byWeekday.map((x, i) => [WEEKDAYS[i]!, x.count]) },
    ] },
    primary, total: courtRows.length, range: { from: res.current.from, to: res.current.to, label }, auditFilters: { periodo },
  };
}

/* ───────────── Transferencias ───────────── */
export const TRANSFER_STATES = ["todas", "informadas", "esperando", "verificadas", "rechazadas", "vencidas", "canceladas"] as const;
const STATE_LABEL = { todas: "Todas", informadas: "Informadas por verificar", esperando: "Esperando transferencia", verificadas: "Verificadas", rechazadas: "Rechazadas", vencidas: "Vencidas", canceladas: "Canceladas" } as const;
const TRANSFER_COLUMNS: Column[] = [
  { key: "date", header: "Fecha (informe o creación)", type: "datetime" }, { key: "code", header: "Código de reserva", type: "code" }, { key: "customer", header: "Cliente", type: "text", width: 26 },
  { key: "court", header: "Cancha", type: "text", width: 22 }, { key: "turn", header: "Fecha del turno", type: "datetime" }, { key: "amount", header: "Importe a transferir", type: "money" },
  { key: "received", header: "Importe recibido (verificado)", type: "money" }, { key: "currency", header: "Moneda", type: "text", width: 9 }, { key: "state", header: "Estado de verificación", type: "text", width: 26 },
  { key: "resolved", header: "Fecha de resolución", type: "datetime" }, { key: "by", header: "Responsable", type: "text", width: 22 }, { key: "reason", header: "Motivo de rechazo", type: "text", width: 34 },
];
export function transferState(b: Pick<DemoBooking, "status" | "paymentStatus" | "expiresAt">, now: Date): keyof typeof STATE_LABEL {
  if (b.paymentStatus === "VERIFIED") return "verificadas";
  if (b.status === "REJECTED") return "rechazadas";
  if (b.status === "EXPIRED" || (b.status === "PENDING" && b.expiresAt && Date.parse(b.expiresAt) <= now.getTime())) return "vencidas";
  if (b.status === "CANCELLED") return "canceladas";
  return b.paymentStatus === "TRANSFER_REPORTED" ? "informadas" : "esperando";
}
export function buildTransfersExport(view: DemoDataset, t: TenantInfo, p: ExportParams, now: Date): BuiltExport {
  const tz = t.timezone, ix = indexOf(view);
  const r = resolveExportRange({ ...p, periodo: p.periodo ?? "mes" }, tz, now);
  const estado = p.estado ?? "todas";
  if (!(TRANSFER_STATES as readonly string[]).includes(estado)) bad(["estado"]);
  const list = view.bookings.filter((b) => b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED" || b.paymentStatus === "VERIFIED")
    .map((b) => ({ b, d: b.transferReportedAt ?? b.createdAt }))
    .filter(({ b, d }) => (r.start === null || Date.parse(d) >= r.start) && (r.end === null || Date.parse(d) < r.end) && (!p.courtId || b.courtId === p.courtId))
    .sort((a, c) => (a.d < c.d ? -1 : a.d > c.d ? 1 : a.b.id < c.b.id ? -1 : 1));
  const kept = list.map((x) => ({ ...x, st: transferState(x.b, now) })).filter((k) => estado === "todas" || k.st === estado);
  guard(kept.length);
  const table: Table = { name: "Transferencias", columns: TRANSFER_COLUMNS, rows: [] };
  const counts: Record<string, number> = {}, amounts: Record<string, number> = {};
  for (const { b, d, st } of kept) {
    counts[st] = (counts[st] ?? 0) + 1;
    amounts[st] = (amounts[st] ?? 0) + (b.paymentReceivedAmount ?? b.amountDue ?? 0);
    const resolved = st === "verificadas" ? b.paymentVerifiedAt : st === "rechazadas" || st === "canceladas" ? b.cancelledAt : st === "vencidas" ? b.expiresAt : null;
    table.rows.push([ld(d, tz), b.code, b.customerName, ix.courtsById.get(b.courtId)?.name ?? "Cancha", ld(b.startsAt, tz), cents(b.amountDue), cents(b.paymentReceivedAmount), b.currency, STATE_LABEL[st], ld(resolved, tz), null, st === "rechazadas" ? b.cancelReason : null]);
  }
  const summary: KeyValue[] = [
    FICTITIOUS, { label: "Complejo", value: t.name }, { label: "Período (fecha del informe)", value: r.label }, { label: "Estado", value: STATE_LABEL[estado as keyof typeof STATE_LABEL] }, { label: "Zona horaria", value: tz },
    { label: "Generado", value: localDate(now, tz), type: "datetime" }, { label: "", value: undefined }, { label: "Transferencias exportadas", value: kept.length, type: "int", bold: true },
    ...(Object.keys(STATE_LABEL) as (keyof typeof STATE_LABEL)[]).filter((k) => k !== "todas" && counts[k]).map((k) => ({ label: `   ${STATE_LABEL[k]}`, value: counts[k], type: "int" as const })), { label: "", value: undefined },
    { label: `Importe verificado (recibido o esperado, en ${t.currency})`, value: (amounts.verificadas ?? 0) / 100, type: "money" },
    { label: "Una transferencia informada por el jugador todavía NO es un pago verificado.", value: "" },
    { label: "No se exportan comprobantes, referencias bancarias, titulares de cuenta ni datos de cobro.", value: "" },
  ];
  return { workbook: { summary: { title: `Transferencias — ${t.name}`, rows: summary }, tables: [table] }, primary: table, total: kept.length, range: { from: r.from, to: r.to, label: r.label }, auditFilters: { periodo: p.periodo ?? "mes", estado } };
}

export const BUILDERS: Record<ExportKind, (view: DemoDataset, t: TenantInfo, p: ExportParams, now: Date) => BuiltExport> = {
  reservas: buildBookingsExport, finanzas: buildFinanceExport, clientes: buildCustomersExport, estadisticas: buildStatsExport, transferencias: buildTransfersExport,
};
