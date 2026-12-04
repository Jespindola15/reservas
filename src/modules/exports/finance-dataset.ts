import { z } from "zod";
import { withTenantSnapshot, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { SPORT_LABEL } from "@/modules/courts/service";
import { getActivity, listFinishedWithBalance, MAX_RANGE_DAYS } from "@/modules/dashboard/activity";
import { getFinance, KIND_LABEL as KIND_ES, METHOD_LABEL as METHOD_ES } from "@/modules/dashboard/finance";
import { bool, cents, DATE, FORMAT, localDate, SPORT, yesNo, type BuiltExport, type TenantInfo } from "./common";
import { ExportBudget } from "./limits";
import { resolveExportRange } from "./bookings-dataset";
import type { CellValue, Column, KeyValue, Table } from "./types";

/**
 * Exportación de FINANZAS. Todo se calcula con las funciones del propio panel (getActivity, getFinance,
 * listFinishedWithBalance) dentro de UNA transacción de lectura consistente: los números coinciden exactamente
 * con la pantalla de Finanzas. Dos perspectivas que NO se suman:
 *   A) por FECHA DEL TURNO (qué generaron los turnos de esos días) y
 *   B) por FECHA DE PAGO (qué dinero se registró en esos días).
 */
export const FINANCE_PERIODS = ["hoy", "semana", "mes", "mes-anterior", "rango"] as const;
export const exportFinanceSchema = z.object({
  periodo: z.enum(FINANCE_PERIODS).default("mes"),
  desde: DATE.optional(),
  hasta: DATE.optional(),
  courtId: z.uuid().optional(),
  sport: SPORT.optional(),
  formato: FORMAT,
  notasInternas: bool, // no aplica a Finanzas (no hay notas): se acepta y se ignora
});
export type ExportFinanceInput = z.input<typeof exportFinanceSchema>;

const MOVEMENTS: Column[] = [
  { key: "paidAt", header: "Fecha de cobro", type: "datetime" },
  { key: "kind", header: "Tipo", type: "text" },
  { key: "method", header: "Medio de pago", type: "text", width: 22 },
  { key: "amount", header: "Importe", type: "money" },
  { key: "signed", header: "Importe con signo", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "code", header: "Reserva", type: "code" },
  { key: "customer", header: "Cliente", type: "text", width: 26 },
  { key: "court", header: "Cancha", type: "text", width: 22 },
  { key: "sport", header: "Deporte", type: "text" },
  { key: "turn", header: "Fecha del turno", type: "datetime" },
  { key: "note", header: "Nota", type: "text", width: 30 },
];
const DAYS: Column[] = [
  { key: "day", header: "Día del turno", type: "text" },
  { key: "billable", header: "Turnos confirmados o jugados", type: "int" },
  { key: "projected", header: "Ingresos proyectados", type: "money" },
  { key: "finished", header: "Turnos finalizados", type: "int" },
  { key: "finishedValue", header: "Valor de turnos realizados", type: "money" },
  { key: "paid", header: "Abonado (señas y pagos de estos turnos)", type: "money" },
  { key: "due", header: "Saldo pendiente", type: "money" },
  { key: "finishedDue", header: "Saldo de turnos ya terminados", type: "money" },
  { key: "pending", header: "Pendientes de confirmar", type: "int" },
  { key: "closed", header: "Canceladas, rechazadas o vencidas", type: "int" },
  { key: "closedPaid", header: "Cobrado en canceladas/rechazadas/vencidas", type: "money" },
  { key: "noShow", header: "Inasistencias", type: "int" },
  { key: "noShowPaid", header: "Cobrado en inasistencias", type: "money" },
  { key: "withoutPrice", header: "Turnos sin precio", type: "int" },
];
const BREAKDOWN = (first: string): Column[] => [
  { key: "name", header: first, type: "text", width: 24 },
  { key: "sport", header: "Deporte", type: "text" },
  { key: "archived", header: "Archivada", type: "text" },
  { key: "projected", header: "Ingresos proyectados (por fecha del turno)", type: "money" },
  { key: "finishedValue", header: "Valor de turnos realizados (por fecha del turno)", type: "money" },
  { key: "paid", header: "Abonado de esos turnos (por fecha del turno)", type: "money" },
  { key: "due", header: "Saldo pendiente (por fecha del turno)", type: "money" },
  { key: "collected", header: "Cobros netos (por fecha de pago)", type: "money" },
  { key: "deposits", header: "Señas (por fecha de pago)", type: "money" },
  { key: "extra", header: "Pagos adicionales (por fecha de pago)", type: "money" },
  { key: "refunds", header: "Devoluciones (por fecha de pago)", type: "money" },
  { key: "movements", header: "Movimientos (por fecha de pago)", type: "int" },
];

export async function buildFinanceExport(
  ctx: TenantContext, tenant: TenantInfo, input: ExportFinanceInput, opts: { now?: Date; onlyCount?: boolean; cap?: number } = {},
): Promise<BuiltExport> {
  const p = parseOrThrow(exportFinanceSchema, input);
  const now = opts.now ?? new Date();
  const tz = tenant.timezone;
  const r = resolveExportRange({ ...p, periodo: p.periodo }, tz, now);
  if (!r.from || !r.to) throw new AppError("VALIDATION_ERROR", { fields: ["periodo"] });
  if ((r.days ?? 0) > MAX_RANGE_DAYS) throw new AppError("VALIDATION_ERROR", { fields: ["desde", "hasta"], reason: "too_long" });
  const budget = new ExportBudget({ maxRows: opts.cap });
  const from = r.from, to = r.to; // ya validados (no nulos)
  const period = { from, to };
  const money = (c: number) => c / 100;

  return withTenantSnapshot(ctx, async (tx) => {
    const filters = { courtId: p.courtId, sport: p.sport };
    const f = await getFinance(ctx, tz, { from, to, page: 1 }, now, tenant.currency, filters, tx);
    budget.check(f.totalRows);
    if (opts.onlyCount) {
      return { workbook: { summary: { title: "", rows: [] }, tables: [] }, primary: { name: "Movimientos", columns: MOVEMENTS, rows: [] }, total: f.totalRows, range: { from: r.from, to: r.to, label: r.label }, auditFilters: {} };
    }
    const act = await getActivity(ctx, tz, period, filters, now, tx);
    const owed = await listFinishedWithBalance(ctx, tz, period, filters, now, budget.maxRows, tx);

    // Movimientos por fecha de pago: TODOS los del período (lectura por lotes de la misma foto).
    const mv: CellValue[][] = [];
    const courtWhere = p.courtId ? { courtId: p.courtId } : p.sport ? { court: { sport: p.sport } } : {};
    const range = r;
    let cursor: string | undefined;
    for (;;) {
      const rows = await tx.bookingPayment.findMany({
        where: { tenantId: ctx.tenantId, paidAt: { gte: range.start!, lt: range.end! }, ...(Object.keys(courtWhere).length ? { booking: courtWhere } : {}) },
        orderBy: [{ paidAt: "asc" }, { id: "asc" }],
        take: 2000,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, kind: true, method: true, amount: true, paidAt: true, note: true, booking: { select: { code: true, customerName: true, currency: true, startsAt: true, court: { select: { name: true, sport: true } } } } },
      });
      for (const x of rows) {
        mv.push([
          localDate(x.paidAt, tz), KIND_ES[x.kind] ?? x.kind, METHOD_ES[x.method] ?? x.method, money(x.amount), money(x.kind === "REFUND" ? -x.amount : x.amount),
          x.booking.currency, x.booking.code, x.booking.customerName, x.booking.court.name, SPORT_LABEL[x.booking.court.sport as keyof typeof SPORT_LABEL] ?? x.booking.court.sport,
          localDate(x.booking.startsAt, tz), x.note,
        ]);
      }
      budget.check(mv.length);
      if (rows.length < 2000) break;
      cursor = rows[rows.length - 1]!.id;
    }

    // Desglose por cancha (incluye archivadas) y por deporte: cada cifra sale de la misma función del panel con el filtro.
    const courts = await tx.court.findMany({ where: { tenantId: ctx.tenantId, ...(p.courtId ? { id: p.courtId } : {}), ...(p.sport ? { sport: p.sport } : {}) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, sport: true, isActive: true } });
    const part = async (flt: { courtId?: string; sport?: string }) => {
      const a = await getActivity(ctx, tz, period, flt, now, tx);
      const g = await getFinance(ctx, tz, { from, to, page: 1 }, now, tenant.currency, flt, tx);
      return { a: a.totals, g };
    };
    const rowFor = (name: string, sport: string | null, archived: string | null, x: Awaited<ReturnType<typeof part>>): CellValue[] => [
      name, sport, archived, money(x.a.projected), money(x.a.finishedValue), money(x.a.paid), money(x.a.due),
      money(x.g.total), money(x.g.deposits), money(x.g.total - x.g.deposits + x.g.refunds), money(x.g.refunds), x.g.movements,
    ];
    const byCourt: CellValue[][] = [];
    for (const c of courts) byCourt.push(rowFor(c.name, SPORT_LABEL[c.sport as keyof typeof SPORT_LABEL] ?? c.sport, yesNo(!c.isActive), await part({ courtId: c.id })));
    const sportsSeen = [...new Set(courts.map((c) => c.sport))];
    const bySport: CellValue[][] = [];
    for (const s of sportsSeen) bySport.push(rowFor(SPORT_LABEL[s as keyof typeof SPORT_LABEL] ?? s, SPORT_LABEL[s as keyof typeof SPORT_LABEL] ?? s, null, await part({ ...(p.courtId ? { courtId: p.courtId } : {}), sport: s })));

    const t = act.totals;
    const other = f.otherCurrencies.map((c) => `${(c.total / 100).toFixed(2)} ${c.currency} (${c.count})`).join(" · ");
    const rows: KeyValue[] = [
      { label: "Complejo", value: tenant.name },
      { label: "Período", value: r.label },
      { label: "Zona horaria", value: tz },
      { label: "Filtros", value: [p.courtId ? `Cancha: ${courts[0]?.name ?? "(sin datos)"}` : null, p.sport ? `Deporte: ${SPORT_LABEL[p.sport]}` : null].filter(Boolean).join(" · ") || "Todas las canchas (incluidas las archivadas) y todos los deportes" },
      { label: "Generado", value: localDate(now, tz), type: "datetime" },
      { label: "Los datos son una foto del sistema en el instante de la generación", value: "" },
      { label: "", value: undefined },
      { label: `A) POR FECHA DEL TURNO — en ${tenant.currency}`, value: "", bold: true },
      { label: "Ingresos proyectados (turnos confirmados o jugados)", value: money(t.projected), type: "money" },
      { label: "Turnos confirmados o jugados", value: t.billable, type: "int" },
      { label: "Valor de turnos realizados (ya finalizados)", value: money(t.finishedValue), type: "money" },
      { label: "Turnos finalizados", value: t.finished, type: "int" },
      { label: "Abonado de esos turnos (señas y pagos, de cualquier fecha de pago)", value: money(t.paid), type: "money" },
      { label: "Saldo pendiente", value: money(t.due), type: "money" },
      { label: "   del cual, de turnos ya terminados", value: money(t.finishedDue), type: "money" },
      { label: "Pendientes de confirmar (no suman al proyectado)", value: t.pending, type: "int" },
      { label: "Canceladas, rechazadas o vencidas", value: t.closed, type: "int" },
      { label: "Inasistencias (no hay política de cargo: no se cuentan como deuda)", value: t.noShow, type: "int" },
      { label: "", value: undefined },
      { label: `B) POR FECHA DE PAGO — en ${tenant.currency}`, value: "", bold: true },
      { label: "Cobros registrados (netos de devoluciones)", value: money(f.total), type: "money" },
      { label: "Señas", value: money(f.deposits), type: "money" },
      { label: "Pagos adicionales", value: money(f.total - f.deposits + f.refunds), type: "money" },
      { label: "Devoluciones", value: money(f.refunds), type: "money" },
      { label: "Movimientos", value: f.movements, type: "int" },
      { label: "Transferencias informadas sin verificar (NO contabilizadas)", value: money(f.pendingReview.amount), type: "money" },
      { label: "Incidencias de pago abiertas", value: f.openIncidents, type: "int" },
      ...(other ? [{ label: "Pagos en otra moneda (no se suman)", value: other }] : []),
      { label: "", value: undefined },
      { label: "Las dos perspectivas NO se suman: una seña cobrada el lunes por un turno del viernes cuenta el lunes en B y el viernes en A.", value: "" },
      { label: "Solo cuenta dinero registrado o verificado por el equipo. TURNUP no recibe ni retiene dinero.", value: "" },
      { label: "Este archivo es una copia operativa; no reemplaza las copias de seguridad restaurables de la base de datos.", value: "" },
    ];
    const movements: Table = { name: "Movimientos", columns: MOVEMENTS, rows: mv };
    return {
      workbook: {
        summary: { title: `Finanzas — ${tenant.name}`, rows },
        tables: [
          { name: "Por día (turnos)", columns: DAYS, rows: act.days.map((d) => [d.day, d.billable, money(d.projected), d.finished, money(d.finishedValue), money(d.paid), money(d.due), money(d.finishedDue), d.pending, d.closed, money(d.closedPaid), d.noShow, money(d.noShowPaid), d.withoutPrice]) },
          movements,
          { name: "Por cancha", columns: BREAKDOWN("Cancha"), rows: byCourt },
          { name: "Por deporte", columns: BREAKDOWN("Deporte"), rows: bySport },
          { name: "Por medio de pago", columns: [{ key: "m", header: "Medio de pago (por fecha de pago)", type: "text", width: 28 }, { key: "a", header: "Importe neto", type: "money" }], rows: f.byMethod.map((m) => [(METHOD_ES as Record<string, string>)[m.method] ?? m.method, money(m.amount)]) },
          { name: "Saldos pendientes", columns: [
            { key: "code", header: "Reserva", type: "code" }, { key: "customer", header: "Cliente", type: "text", width: 26 }, { key: "court", header: "Cancha", type: "text", width: 22 },
            { key: "turn", header: "Fecha del turno", type: "datetime" }, { key: "price", header: "Precio total", type: "money" }, { key: "paid", header: "Abonado", type: "money" }, { key: "due", header: "Saldo pendiente", type: "money" },
          ], rows: owed.rows.map((o) => [o.code, o.customerName, o.courtName, localDate(o.startsAt, tz), cents(o.price), cents(o.paid), cents(o.due)]) },
        ],
      },
      primary: movements,
      total: mv.length,
      range: { from: r.from, to: r.to, label: r.label },
      auditFilters: { periodo: p.periodo, desde: p.desde ?? null, hasta: p.hasta ?? null, courtId: p.courtId ?? null, sport: p.sport ?? null },
    };
  });
}
