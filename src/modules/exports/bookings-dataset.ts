import { DateTime } from "luxon";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { withTenantSnapshot, type TenantContext, type Tx } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { localMidnight } from "@/modules/booking/time";
import { METHOD_LABEL } from "@/modules/booking/payments";
import { financialState, operationalState, OPERATIONAL_LABEL, FINANCIAL_LABEL, type OperationalKey, type FinancialKey } from "@/modules/booking/states";
import { MAX_RANGE_DAYS, PERIOD_LABEL, resolvePeriod, type PeriodPreset } from "@/modules/dashboard/activity";
import { SPORT_LABEL } from "@/modules/courts/service";
import { ExportBudget, EXPORT_MAX_ROWS } from "./limits";
import type { CellValue, Column, KeyValue, LocalDate, Table, Workbook } from "./types";

/**
 * Dataset de exportación de RESERVAS.
 *
 * Reglas (todas verificadas por tests contra el panel):
 *  - Una fila por reserva (nunca duplicada por tener varios pagos); el detalle de pagos va en la hoja Pagos.
 *  - Importes con las MISMAS definiciones del panel (financialState / operationalState): precio congelado de
 *    la reserva (no la tarifa actual), seña abonada, pagos adicionales, devoluciones, neto y saldo exigible.
 *  - Incluye canchas archivadas, invitados y usuarios registrados, y reservas en cualquier estado.
 *  - Períodos como intervalo semiabierto [inicio, fin) en la zona horaria del complejo; el turno que cruza la
 *    medianoche pertenece al día en que EMPIEZA.
 *  - Lectura en una única transacción REPEATABLE READ: reservas, pagos y totales son una foto del mismo instante.
 *  - Lotes por clave (keyset) sin OFFSET ni N+1; tope de filas explícito (nunca se trunca en silencio).
 *  - Nunca se exportan tokens, enlaces firmados, comprobantes ni el snapshot de datos de cobro.
 */

export const EXPORT_PERIODS = ["hoy", "semana", "mes", "mes-anterior", "historial", "rango"] as const;
export type ExportPeriod = (typeof EXPORT_PERIODS)[number];
export const EXPORT_PERIOD_LABEL: Record<ExportPeriod, string> = {
  hoy: "Hoy", semana: "Esta semana", mes: "Este mes", "mes-anterior": "Mes anterior", historial: "Historial completo", rango: "Rango personalizado",
};
export const EXPORT_CRITERIA = ["turno", "creacion"] as const;
export const CRITERIA_LABEL = { turno: "Fecha del turno", creacion: "Fecha de creación de la reserva" } as const;
export const EXPORT_FORMATS = ["xlsx", "csv"] as const;

/** Tope de filas por archivo; ver informe de rendimiento (Netlify: respuesta en memoria, límite de tiempo y tamaño). */
export const EXPORT_BOOKINGS_MAX_ROWS = { xlsx: EXPORT_MAX_ROWS, csv: EXPORT_MAX_ROWS } as const;
const BATCH = 2_000;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const exportBookingsSchema = z.object({
  periodo: z.enum(EXPORT_PERIODS).default("mes"),
  desde: DATE.optional(),
  hasta: DATE.optional(),
  criterio: z.enum(EXPORT_CRITERIA).default("turno"),
  courtId: z.uuid().optional(),
  sport: z.enum(["FOOTBALL_5", "FOOTBALL_7", "FOOTBALL_11", "PADEL"]).optional(),
  status: z.enum(["PENDING", "CONFIRMED", "CANCELLED", "REJECTED", "COMPLETED", "NO_SHOW", "EXPIRED"]).optional(),
  pago: z.enum(["NO_PRICE", "UNPAID", "DEPOSIT", "PARTIAL", "PAID"]).optional(),
  origen: z.enum(["ONLINE", "MANUAL"]).optional(),
  formato: z.enum(EXPORT_FORMATS).default("xlsx"),
  /** Opción «Incluir notas internas»: desactivada por defecto. */
  notasInternas: z.union([z.boolean(), z.enum(["1", "true", "0", "false"]).transform((v) => v === "1" || v === "true")]).default(false),
});
export type ExportBookingsInput = z.input<typeof exportBookingsSchema>;
export type ExportBookingsParams = z.output<typeof exportBookingsSchema>;

export type ResolvedRange = { label: string; from: string | null; to: string | null; start: Date | null; end: Date | null; days: number | null };

export function resolveExportRange(p: Pick<ExportBookingsParams, "periodo" | "desde" | "hasta">, tz: string, now: Date): ResolvedRange {
  if (p.periodo === "historial") return { label: "Historial completo", from: null, to: null, start: null, end: null, days: null };
  if (p.periodo === "rango") {
    if (!p.desde || !p.hasta) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"] });
    const a = localMidnight(p.desde, tz), b = localMidnight(p.hasta, tz);
    if (!a || !b) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"] });
    if (a > b) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"], reason: "inverted" });
    const days = Math.round(b.diff(a, "days").days) + 1;
    if (days > MAX_RANGE_DAYS * 10) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"], reason: "too_long" });
    return { label: `${p.desde} a ${p.hasta}`, from: p.desde, to: p.hasta, start: a.toJSDate(), end: b.plus({ days: 1 }).toJSDate(), days };
  }
  const preset: PeriodPreset = p.periodo;
  const r = resolvePeriod({ periodo: preset }, tz, now);
  return {
    label: `${PERIOD_LABEL[preset]} (${r.from}${r.from === r.to ? "" : ` a ${r.to}`})`, from: r.from, to: r.to,
    start: localMidnight(r.from, tz)!.toJSDate(), end: localMidnight(r.to, tz)!.plus({ days: 1 }).toJSDate(), days: r.days,
  };
}

type Row = {
  id: string; code: string; status: string; source: string; origin: string | null; starts_at: Date; ends_at: Date; created_at: Date;
  duration_minutes: number; price_amount: number | null; currency: string; amount_due: number | null;
  customer_name: string; customer_phone: string | null; customer_email: string | null; notes: string | null; internal_notes: string | null;
  expires_at: Date | null; cancelled_at: Date | null; cancel_reason: string | null; series_id: string | null; player_user_id: string | null;
  court_name: string; court_sport: string; court_active: boolean; created_by_name: string | null;
  deposits: bigint | null; payments: bigint | null; refunds: bigint | null; methods: string[] | null;
  resched_n?: bigint | null; resched_last?: Date | null;
};
type PayRow = { id: string; booking_id: string; code: string; kind: string; method: string; amount: number; note: string | null; paid_at: Date; by_name: string | null };

const KIND_ES: Record<string, string> = { DEPOSIT: "Seña", PAYMENT: "Pago", REFUND: "Devolución" };
const SOURCE_ES: Record<string, string> = { ONLINE: "Online", MANUAL: "Manual" };
const ORIGIN_ES: Record<string, string> = { MARKETPLACE: "Marketplace TURNUP", DIRECT: "Enlace del complejo" };

const cents = (n: number | null | undefined): number | null => (n === null || n === undefined ? null : n / 100);
function local(d: Date | null, tz: string): LocalDate | null {
  if (!d) return null;
  const t = DateTime.fromJSDate(d, { zone: tz });
  return { y: t.year, m: t.month, d: t.day, hh: t.hour, mm: t.minute, ss: 0 };
}
const dateOnly = (v: LocalDate | null): LocalDate | null => (v ? { y: v.y, m: v.m, d: v.d } : null);
const timeOnly = (v: LocalDate | null): LocalDate | null => (v ? { y: 1899, m: 12, d: 30, hh: v.hh, mm: v.mm } : null);

export const BOOKING_COLUMNS: Column[] = [
  { key: "code", header: "Código", type: "code" },
  { key: "createdAt", header: "Creada", type: "datetime" },
  { key: "date", header: "Fecha del turno", type: "date" },
  { key: "start", header: "Inicio", type: "time" },
  { key: "end", header: "Fin", type: "time" },
  { key: "duration", header: "Duración (min)", type: "int" },
  { key: "customer", header: "Cliente", type: "text", width: 26 },
  { key: "phone", header: "Teléfono", type: "phone" },
  { key: "email", header: "Email", type: "text", width: 28 },
  { key: "customerType", header: "Tipo de cliente", type: "text" },
  { key: "sport", header: "Deporte", type: "text" },
  { key: "court", header: "Cancha", type: "text", width: 22 },
  { key: "archived", header: "Cancha archivada", type: "text" },
  { key: "price", header: "Precio total", type: "money" },
  { key: "required", header: "Seña requerida", type: "money" },
  { key: "deposit", header: "Seña abonada", type: "money" },
  { key: "extra", header: "Pagos adicionales", type: "money" },
  { key: "refunds", header: "Devoluciones", type: "money" },
  { key: "paid", header: "Total abonado", type: "money" },
  { key: "due", header: "Saldo pendiente exigible", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "state", header: "Estado de la reserva", type: "text", width: 18 },
  { key: "payState", header: "Estado de pago", type: "text", width: 18 },
  { key: "methods", header: "Medios de pago", type: "text", width: 24 },
  { key: "source", header: "Origen", type: "text" },
  { key: "channel", header: "Canal online", type: "text", width: 20 },
  { key: "by", header: "Registrada por", type: "text", width: 22 },
  { key: "recurring", header: "Recurrente", type: "text" },
  { key: "notes", header: "Notas del cliente", type: "text", width: 30 },
  { key: "internal", header: "Notas internas", type: "text", width: 30 },
  { key: "cancelledAt", header: "Fecha de cancelación", type: "datetime" },
  { key: "cancelReason", header: "Motivo de cancelación", type: "text", width: 28 },
  { key: "reschedules", header: "Reprogramaciones", type: "int" },
  { key: "lastReschedule", header: "Última reprogramación", type: "datetime" },
];
export const PAYMENT_COLUMNS: Column[] = [
  { key: "code", header: "Código de reserva", type: "code" },
  { key: "paidAt", header: "Fecha de cobro", type: "datetime" },
  { key: "kind", header: "Tipo", type: "text" },
  { key: "method", header: "Medio", type: "text", width: 22 },
  { key: "amount", header: "Importe", type: "money" },
  { key: "signed", header: "Importe con signo", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "note", header: "Nota", type: "text", width: 30 },
  { key: "by", header: "Registrado por", type: "text", width: 22 },
];
export const CANCELLATION_COLUMNS: Column[] = [
  { key: "code", header: "Código", type: "code" },
  { key: "type", header: "Tipo", type: "text", width: 18 },
  { key: "when", header: "Fecha del evento", type: "datetime" },
  { key: "turn", header: "Fecha del turno", type: "datetime" },
  { key: "court", header: "Cancha", type: "text", width: 22 },
  { key: "customer", header: "Cliente", type: "text", width: 26 },
  { key: "price", header: "Precio total", type: "money" },
  { key: "paid", header: "Total abonado", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "reason", header: "Motivo / detalle", type: "text", width: 36 },
];
export const COURT_COLUMNS: Column[] = [
  { key: "court", header: "Cancha", type: "text", width: 24 },
  { key: "sport", header: "Deporte", type: "text" },
  { key: "archived", header: "Archivada", type: "text" },
  { key: "total", header: "Reservas", type: "int" },
  { key: "billable", header: "Confirmadas o jugadas", type: "int" },
  { key: "finished", header: "Turnos finalizados", type: "int" },
  { key: "projected", header: "Valor proyectado", type: "money" },
  { key: "realized", header: "Valor de turnos realizados", type: "money" },
  { key: "collected", header: "Cobrado (turnos confirmados o jugados)", type: "money" },
  { key: "due", header: "Saldo pendiente exigible", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
];

export type MoneyTotals = { projected: number; realized: number; collected: number; due: number; collectedAll: number; refunds: number };
export type BookingsExport = {
  workbook: Workbook;
  /** Filas de la hoja Reservas (para CSV y para comparar contra el panel). */
  bookings: Table;
  total: number;
  byCurrency: Record<string, MoneyTotals>;
  byState: Record<string, number>;
  generatedAt: Date;
  range: ResolvedRange;
};

function filtersSql(tenantId: string, p: ExportBookingsParams, r: ResolvedRange) {
  const col = p.criterio === "creacion" ? Prisma.sql`b.created_at` : Prisma.sql`b.starts_at`;
  const cond: Prisma.Sql[] = [Prisma.sql`b.tenant_id = ${tenantId}::uuid`];
  if (r.start) cond.push(Prisma.sql`${col} >= ${r.start}`);
  if (r.end) cond.push(Prisma.sql`${col} < ${r.end}`);
  if (p.courtId) cond.push(Prisma.sql`b.court_id = ${p.courtId}::uuid`);
  if (p.sport) cond.push(Prisma.sql`c.sport::text = ${p.sport}`);
  if (p.status) cond.push(Prisma.sql`b.status::text = ${p.status}`);
  if (p.origen) cond.push(Prisma.sql`b.source::text = ${p.origen}`);
  return { col, cond };
}

const rowsAre = (rows: Row[]) => rows;

async function* batches(tx: Tx, tenantId: string, p: ExportBookingsParams, r: ResolvedRange): AsyncGenerator<Row[]> {
  const { col, cond } = filtersSql(tenantId, p, r);
  let lastKey: Date | null = null, lastId: string | null = null;
  for (;;) {
    const c = [...cond];
    if (lastKey && lastId) c.push(Prisma.sql`(${col}, b.id) > (${lastKey}, ${lastId}::uuid)`);
    const rows = await tx.$queryRaw<Row[]>`
      SELECT b.id, b.code, b.status::text AS status, b.source::text AS source, b.origin, b.starts_at, b.ends_at, b.created_at,
        b.duration_minutes, b.price_amount, b.currency, b.amount_due, b.customer_name, b.customer_phone, b.customer_email,
        b.notes, b.internal_notes, b.expires_at, b.cancelled_at, b.cancel_reason, b.series_id, b.player_user_id,
        c.name AS court_name, c.sport::text AS court_sport, c.is_active AS court_active, u.name AS created_by_name,
        p.deposits, p.payments, p.refunds, p.methods
      FROM bookings b
      JOIN courts c ON c.tenant_id = b.tenant_id AND c.id = b.court_id
      LEFT JOIN users u ON u.id = b.created_by_user_id
      LEFT JOIN LATERAL (
        SELECT sum(amount) FILTER (WHERE kind = 'DEPOSIT') AS deposits,
               sum(amount) FILTER (WHERE kind = 'PAYMENT') AS payments,
               sum(amount) FILTER (WHERE kind = 'REFUND') AS refunds,
               array_agg(DISTINCT method::text) AS methods
        FROM booking_payments bp WHERE bp.tenant_id = b.tenant_id AND bp.booking_id = b.id
      ) p ON true
      WHERE ${Prisma.join(c, " AND ")}
      ORDER BY ${col}, b.id
      LIMIT ${BATCH}`;
    if (!rows.length) return;
    yield rowsAre(rows);
    const last = rows[rows.length - 1]!;
    lastKey = p.criterio === "creacion" ? last.created_at : last.starts_at;
    lastId = last.id;
    if (rows.length < BATCH) return;
  }
}

function methodsLabel(m: string[] | null): string {
  return (m ?? []).map((x) => (METHOD_LABEL as Record<string, string>)[x] ?? x).sort().join(", ");
}

/** Genera el contenido de la exportación de reservas con una foto consistente de la base. */
export async function buildBookingsExport(
  ctx: TenantContext,
  tenant: { name: string; timezone: string; currency: string },
  input: ExportBookingsInput,
  opts: { now?: Date; onlyCount?: boolean; /** Solo para el benchmark: reemplaza el tope por formato. */ cap?: number } = {},
): Promise<BookingsExport> {
  const p = parseOrThrow(exportBookingsSchema, input);
  const now = opts.now ?? new Date();
  const tz = tenant.timezone;
  const range = resolveExportRange(p, tz, now);
  const budget = new ExportBudget({ maxRows: opts.cap ?? EXPORT_BOOKINGS_MAX_ROWS[p.formato] });

  return withTenantSnapshot(ctx, async (tx) => {
    const bookingRows: CellValue[][] = [];
    const payRows: CellValue[][] = [];
    const cancelRows: CellValue[][] = [];
    const courts = new Map<string, { court: string; sport: string; archived: boolean; currency: string; total: number; billable: number; finished: number; projected: number; realized: number; collected: number; due: number }>();
    const byCurrency: Record<string, MoneyTotals> = {};
    const byState: Record<string, number> = {};
    let total = 0;

    // Reprogramaciones: una sola lectura de los eventos del complejo (son pocos), no una subconsulta por reserva.
    const resched = new Map<string, { n: number; last: Date }>();
    if (!opts.onlyCount) {
      const ev = await tx.$queryRaw<{ id: string; n: bigint; last: Date }[]>`
        SELECT entity_id AS id, count(*) AS n, max(created_at) AS last FROM audit_logs
        WHERE tenant_id = ${ctx.tenantId}::uuid AND action = 'booking.rescheduled' GROUP BY entity_id`;
      for (const e of ev) resched.set(e.id, { n: Number(e.n), last: e.last });
    }
    for await (const batch of batches(tx, ctx.tenantId, p, range)) {
      const kept: { r: Row; fs: ReturnType<typeof financialState>; op: OperationalKey }[] = [];
      for (const r of batch) {
        const rs = resched.get(r.id);
        r.resched_n = BigInt(rs?.n ?? 0); r.resched_last = rs?.last ?? null;
        const t = { deposits: Number(r.deposits ?? 0), payments: Number(r.payments ?? 0), refunds: Number(r.refunds ?? 0), net: 0 };
        t.net = t.deposits + t.payments - t.refunds;
        const fs = financialState(r.price_amount, t, r.status);
        if (p.pago && fs.key !== p.pago) continue;
        kept.push({ r, fs, op: operationalState({ status: r.status, startsAt: r.starts_at, endsAt: r.ends_at, expiresAt: r.expires_at }, now) });
      }
      total += kept.length;
      budget.check(total);
      if (opts.onlyCount) continue;

      const ids = kept.map((k) => k.r.id);
      const pays = ids.length ? await tx.$queryRaw<PayRow[]>`
        SELECT bp.id, bp.booking_id, b.code, bp.kind::text AS kind, bp.method::text AS method, bp.amount, bp.note, bp.paid_at, u.name AS by_name
        FROM booking_payments bp JOIN bookings b ON b.tenant_id = bp.tenant_id AND b.id = bp.booking_id
        LEFT JOIN users u ON u.id = bp.recorded_by_user_id
        WHERE bp.tenant_id = ${ctx.tenantId}::uuid AND bp.booking_id = ANY(${ids}::uuid[])
        ORDER BY bp.paid_at, bp.id` : [];
      const curOf = new Map(kept.map((k) => [k.r.id, k.r.currency]));
      for (const x of pays) {
        const sign = x.kind === "REFUND" ? -1 : 1;
        payRows.push([x.code, local(x.paid_at, tz), KIND_ES[x.kind] ?? x.kind, (METHOD_LABEL as Record<string, string>)[x.method] ?? x.method, x.amount / 100, (sign * x.amount) / 100, curOf.get(x.booking_id) ?? tenant.currency, x.note, x.by_name]);
      }

      for (const { r, fs, op } of kept) {
        const startL = local(r.starts_at, tz), endL = local(r.ends_at, tz);
        byState[op] = (byState[op] ?? 0) + 1;
        bookingRows.push([
          r.code, local(r.created_at, tz), dateOnly(startL), timeOnly(startL), timeOnly(endL), r.duration_minutes,
          r.customer_name, r.customer_phone, r.customer_email, r.player_user_id ? "Registrado" : "Invitado",
          SPORT_LABEL[r.court_sport as keyof typeof SPORT_LABEL] ?? r.court_sport, r.court_name, r.court_active ? "No" : "Sí",
          cents(r.price_amount), cents(r.amount_due), cents(fs.deposit), cents(fs.extra), cents(Number(r.refunds ?? 0)), cents(fs.paid),
          fs.enforceable ? cents(fs.due) : null, r.currency, OPERATIONAL_LABEL[op], FINANCIAL_LABEL[fs.key as FinancialKey],
          methodsLabel(r.methods), SOURCE_ES[r.source] ?? r.source, r.origin ? ORIGIN_ES[r.origin] ?? r.origin : null,
          r.created_by_name, r.series_id ? "Sí" : "No", r.notes, r.internal_notes, local(r.cancelled_at, tz), r.cancel_reason,
          Number(r.resched_n ?? 0), local(r.resched_last ?? null, tz),
        ]);

        // Totales con las definiciones de getActivity: solo turnos confirmados o jugados se facturan.
        const cur = (byCurrency[r.currency] ??= { projected: 0, realized: 0, collected: 0, due: 0, collectedAll: 0, refunds: 0 });
        const billable = fs.enforceable;
        const finished = billable && r.ends_at <= now;
        cur.collectedAll += fs.paid; cur.refunds += Number(r.refunds ?? 0);
        const ck = `${r.court_name}|${r.currency}|${r.court_sport}`;
        const c = courts.get(ck) ?? { court: r.court_name, sport: r.court_sport, archived: !r.court_active, currency: r.currency, total: 0, billable: 0, finished: 0, projected: 0, realized: 0, collected: 0, due: 0 };
        c.total++;
        if (billable) {
          const price = r.price_amount ?? 0;
          cur.projected += price; cur.collected += fs.paid; cur.due += fs.due ?? 0;
          c.billable++; c.projected += price; c.collected += fs.paid; c.due += fs.due ?? 0;
          if (finished) { cur.realized += price; c.finished++; c.realized += price; }
        }
        courts.set(ck, c);

        if (["CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"].includes(r.status)) {
          const when = r.status === "CANCELLED" ? r.cancelled_at : r.status === "EXPIRED" ? r.expires_at : null;
          cancelRows.push([r.code, OPERATIONAL_LABEL[op], local(when, tz), local(r.starts_at, tz), r.court_name, r.customer_name, cents(r.price_amount), cents(fs.paid), r.currency, r.cancel_reason]);
        }
        if (Number(r.resched_n ?? 0) > 0) {
          cancelRows.push([r.code, `Reprogramada (${Number(r.resched_n)} vez/veces)`, local(r.resched_last ?? null, tz), local(r.starts_at, tz), r.court_name, r.customer_name, cents(r.price_amount), cents(fs.paid), r.currency, "Cambio de fecha, hora o cancha (ver historial de la reserva)"]);
        }
      }
    }

    // «Incluir notas internas» (desactivado por defecto): sin la opción, la columna no existe en el archivo.
    const drop = p.notasInternas ? -1 : BOOKING_COLUMNS.findIndex((c) => c.key === "internal");
    const keepCols = BOOKING_COLUMNS.filter((_, i) => i !== drop);
    const bookings: Table = { name: "Reservas", columns: keepCols, rows: drop < 0 ? bookingRows : bookingRows.map((r) => r.filter((_, i) => i !== drop)) };
    const courtRows: CellValue[][] = [...courts.values()].sort((a, b) => a.court.localeCompare(b.court, "es") || a.currency.localeCompare(b.currency)).map((c) => [
      c.court, SPORT_LABEL[c.sport as keyof typeof SPORT_LABEL] ?? c.sport, c.archived ? "Sí" : "No", c.total, c.billable, c.finished,
      c.projected / 100, c.realized / 100, c.collected / 100, c.due / 100, c.currency,
    ]);

    const filtros: string[] = [];
    if (p.courtId) filtros.push(`Cancha: ${[...courts.values()][0]?.court ?? "(sin reservas)"}`);
    if (p.sport) filtros.push(`Deporte: ${SPORT_LABEL[p.sport]}`);
    if (p.status) filtros.push(`Estado de la reserva: ${OPERATIONAL_LABEL[p.status === "COMPLETED" ? "FINISHED" : (p.status as OperationalKey)] ?? p.status}`);
    if (p.pago) filtros.push(`Estado de pago: ${FINANCIAL_LABEL[p.pago]}`);
    if (p.origen) filtros.push(`Origen: ${SOURCE_ES[p.origen]}`);
    const generated = local(now, tz)!;
    const rows: KeyValue[] = [
      { label: "Complejo", value: tenant.name },
      { label: "Período", value: range.label },
      { label: "Criterio de fecha", value: CRITERIA_LABEL[p.criterio] },
      { label: "Zona horaria", value: tz },
      { label: "Filtros", value: filtros.length ? filtros.join(" · ") : "Todas las canchas (incluidas las archivadas) y todos los estados" },
      { label: "Generado", value: generated, type: "datetime" },
      { label: "Incluye notas internas", value: p.notasInternas ? "Sí" : "No" },
      { label: "Los datos son una foto del sistema en el instante de la generación", value: "" , bold: false },
      { label: "", value: undefined },
      { label: "Reservas exportadas", value: total, type: "int", bold: true },
    ];
    for (const k of Object.keys(OPERATIONAL_LABEL) as OperationalKey[]) if (byState[k]) rows.push({ label: `   ${OPERATIONAL_LABEL[k]}`, value: byState[k], type: "int" });
    rows.push({ label: "", value: undefined });
    const curs = Object.keys(byCurrency).sort();
    for (const cur of curs.length ? curs : [tenant.currency]) {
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
    rows.push({ label: "Este archivo es una copia operativa; no reemplaza las copias de seguridad restaurables de la base de datos.", value: "" });

    return {
      workbook: {
        summary: { title: `Exportación de reservas — ${tenant.name}`, rows },
        tables: [bookings,
          { name: "Pagos", columns: PAYMENT_COLUMNS, rows: payRows },
          { name: "Cancelaciones", columns: CANCELLATION_COLUMNS, rows: cancelRows },
          { name: "Por cancha", columns: COURT_COLUMNS, rows: courtRows }],
      },
      bookings, total, byCurrency, byState, generatedAt: now, range,
    };
  });
}

/** Cantidad de filas que exportaría el filtro actual (sin generar el archivo). */
export async function countBookingsExport(ctx: TenantContext, tenant: { name: string; timezone: string; currency: string }, input: ExportBookingsInput, now = new Date()): Promise<number> {
  const r = await buildBookingsExport(ctx, tenant, input, { now, onlyCount: true }).catch((e) => { throw e; });
  return r.total;
}
