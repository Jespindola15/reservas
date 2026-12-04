import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { withTenantSnapshot, type TenantContext } from "@/lib/db/tenant-context";
import { parseOrThrow } from "@/lib/validation";
import { FREQUENT_MIN_VISITS } from "@/modules/customers/service";
import { bool, cents, DATE, FORMAT, localDate, yesNo, type BuiltExport, type TenantInfo } from "./common";
import { resolveExportRange, EXPORT_PERIODS } from "./bookings-dataset";
import { ExportBudget } from "./limits";
import type { Column, KeyValue, Table } from "./types";

/**
 * Exportación de CLIENTES. Mismas definiciones que la pantalla de Clientes: visitas = reservas confirmadas o jugadas
 * ya empezadas; cancelaciones y ausencias; última visita; neto abonado (señas + pagos − devoluciones) y segmentos
 * (frecuente = 4+ visitas en 90 días; sin turnos hace 60 días; con ausencias). No existe un «estado» guardado del
 * cliente: lo único derivable son esos segmentos, que se exportan como tales. Nombre y apellido es un único campo (name).
 * El período filtra por FECHA DE REGISTRO. Las notas del cliente solo salen con «Incluir notas internas».
 */
const FREQUENT_WINDOW_DAYS = 90;
const INACTIVE_DAYS = 60;
export const CUSTOMER_SEGMENTS = ["todos", "frecuentes", "inactivos", "ausencias"] as const;
const SEGMENT_LABEL = { todos: "Todos", frecuentes: "Frecuentes (4+ visitas en 90 días)", inactivos: "Sin turnos hace 60 días", ausencias: "Con ausencias" } as const;

export const exportCustomersSchema = z.object({
  periodo: z.enum(EXPORT_PERIODS).default("historial"),
  desde: DATE.optional(),
  hasta: DATE.optional(),
  segmento: z.enum(CUSTOMER_SEGMENTS).default("todos"),
  formato: FORMAT,
  notasInternas: bool,
});
export type ExportCustomersInput = z.input<typeof exportCustomersSchema>;

type Row = {
  id: string; name: string; phone: string | null; email: string | null; notes: string | null; created_at: Date;
  bookings: bigint; visits: bigint; cancelled: bigint; noshows: bigint; last_booking: Date | null; last_visit: Date | null;
  recent_visits: bigint; recent_any: bigint; has_account: boolean; paid: bigint;
};

const COLUMNS: Column[] = [
  { key: "name", header: "Nombre y apellido", type: "text", width: 28 },
  { key: "phone", header: "Teléfono", type: "phone" },
  { key: "email", header: "Email", type: "text", width: 28 },
  { key: "createdAt", header: "Fecha de registro", type: "datetime" },
  { key: "bookings", header: "Reservas (todas)", type: "int" },
  { key: "visits", header: "Reservas realizadas (confirmadas o jugadas, ya empezadas)", type: "int" },
  { key: "cancelled", header: "Reservas canceladas", type: "int" },
  { key: "noshows", header: "No se presentó", type: "int" },
  { key: "lastBooking", header: "Última reserva", type: "datetime" },
  { key: "lastVisit", header: "Última visita", type: "datetime" },
  { key: "paid", header: "Total abonado", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "account", header: "Tiene cuenta de jugador", type: "text" },
  { key: "segments", header: "Segmento (según el panel)", type: "text", width: 30 },
  { key: "notes", header: "Notas internas", type: "text", width: 34 },
];

export async function buildCustomersExport(
  ctx: TenantContext, tenant: TenantInfo, input: ExportCustomersInput, opts: { now?: Date; onlyCount?: boolean; cap?: number } = {},
): Promise<BuiltExport> {
  const p = parseOrThrow(exportCustomersSchema, input);
  const now = opts.now ?? new Date();
  const tz = tenant.timezone;
  const r = resolveExportRange(p, tz, now);
  const budget = new ExportBudget({ maxRows: opts.cap });
  const since90 = new Date(now.getTime() - FREQUENT_WINDOW_DAYS * 86_400_000);
  const since60 = new Date(now.getTime() - INACTIVE_DAYS * 86_400_000);

  return withTenantSnapshot(ctx, async (tx) => {
    const cond: Prisma.Sql[] = [Prisma.sql`c.tenant_id = ${ctx.tenantId}::uuid`];
    if (r.start) cond.push(Prisma.sql`c.created_at >= ${r.start}`);
    if (r.end) cond.push(Prisma.sql`c.created_at < ${r.end}`);
    const having: Prisma.Sql[] = [];
    if (p.segmento === "frecuentes") having.push(Prisma.sql`coalesce(a.recent_visits, 0) >= ${FREQUENT_MIN_VISITS}`);
    if (p.segmento === "inactivos") having.push(Prisma.sql`coalesce(a.recent_any, 0) = 0`);
    if (p.segmento === "ausencias") having.push(Prisma.sql`coalesce(a.noshows, 0) > 0`);
    const rows = await tx.$queryRaw<Row[]>`
      SELECT c.id, c.name, c.phone, c.email, c.notes, c.created_at,
        coalesce(a.bookings, 0) AS bookings, coalesce(a.visits, 0) AS visits, coalesce(a.cancelled, 0) AS cancelled, coalesce(a.noshows, 0) AS noshows,
        a.last_booking, a.last_visit, coalesce(a.recent_visits, 0) AS recent_visits, coalesce(a.recent_any, 0) AS recent_any,
        coalesce(a.has_account, false) AS has_account, coalesce(pay.net, 0)::bigint AS paid
      FROM customers c
      LEFT JOIN (
        SELECT b.customer_id,
          count(*) AS bookings,
          count(*) FILTER (WHERE b.status IN ('CONFIRMED','COMPLETED') AND b.starts_at < ${now}) AS visits,
          count(*) FILTER (WHERE b.status = 'CANCELLED') AS cancelled,
          count(*) FILTER (WHERE b.status = 'NO_SHOW') AS noshows,
          max(b.starts_at) AS last_booking,
          max(b.starts_at) FILTER (WHERE b.status IN ('CONFIRMED','COMPLETED') AND b.starts_at < ${now}) AS last_visit,
          count(*) FILTER (WHERE b.status IN ('CONFIRMED','COMPLETED') AND b.starts_at >= ${since90} AND b.starts_at < ${now}) AS recent_visits,
          count(*) FILTER (WHERE b.starts_at >= ${since60}) AS recent_any,
          bool_or(b.player_user_id IS NOT NULL) AS has_account
        FROM bookings b WHERE b.tenant_id = ${ctx.tenantId}::uuid GROUP BY b.customer_id
      ) a ON a.customer_id = c.id
      LEFT JOIN (
        SELECT b2.customer_id, sum(CASE WHEN p.kind = 'REFUND' THEN -p.amount ELSE p.amount END) AS net
        FROM booking_payments p JOIN bookings b2 ON b2.tenant_id = p.tenant_id AND b2.id = p.booking_id
        WHERE p.tenant_id = ${ctx.tenantId}::uuid GROUP BY b2.customer_id
      ) pay ON pay.customer_id = c.id
      WHERE ${Prisma.join(cond, " AND ")} ${having.length ? Prisma.sql`AND ${Prisma.join(having, " AND ")}` : Prisma.empty}
      ORDER BY c.name, c.id`;
    budget.check(rows.length);
    const table: Table = { name: "Clientes", columns: p.notasInternas ? COLUMNS : COLUMNS.filter((c) => c.key !== "notes"), rows: [] };
    if (!opts.onlyCount) {
      for (const x of rows) {
        const seg = [Number(x.recent_visits) >= FREQUENT_MIN_VISITS ? "Frecuente" : null, Number(x.recent_any) === 0 ? "Sin turnos hace 60 días" : null, Number(x.noshows) > 0 ? "Con ausencias" : null].filter(Boolean).join(", ");
        const row = [x.name, x.phone, x.email, localDate(x.created_at, tz), Number(x.bookings), Number(x.visits), Number(x.cancelled), Number(x.noshows),
          localDate(x.last_booking, tz), localDate(x.last_visit, tz), cents(x.paid), tenant.currency, yesNo(x.has_account), seg || null, x.notes];
        table.rows.push(p.notasInternas ? row : row.slice(0, -1));
      }
    }
    const sum = (f: (x: Row) => number) => rows.reduce((a, x) => a + f(x), 0);
    const summary: KeyValue[] = [
      { label: "Complejo", value: tenant.name },
      { label: "Fecha de registro entre", value: r.label },
      { label: "Segmento", value: SEGMENT_LABEL[p.segmento] },
      { label: "Zona horaria", value: tz },
      { label: "Generado", value: localDate(now, tz), type: "datetime" },
      { label: "Incluye notas internas", value: p.notasInternas ? "Sí" : "No" },
      { label: "", value: undefined },
      { label: "Clientes exportados", value: rows.length, type: "int", bold: true },
      { label: "Reservas de esos clientes (todas)", value: sum((x) => Number(x.bookings)), type: "int" },
      { label: "Reservas realizadas", value: sum((x) => Number(x.visits)), type: "int" },
      { label: "Reservas canceladas", value: sum((x) => Number(x.cancelled)), type: "int" },
      { label: "Ausencias", value: sum((x) => Number(x.noshows)), type: "int" },
      { label: `Total abonado por esos clientes (${tenant.currency})`, value: sum((x) => Number(x.paid)) / 100, type: "money" },
      { label: "", value: undefined },
      { label: "No existe un «estado» guardado del cliente: se exportan los segmentos que calcula el panel.", value: "" },
      { label: "Este archivo contiene datos personales: guardalo y compartilo con cuidado.", value: "" },
    ];
    return {
      workbook: { summary: { title: `Clientes — ${tenant.name}`, rows: summary }, tables: [table] },
      primary: table, total: rows.length, range: { from: r.from, to: r.to, label: r.label },
      auditFilters: { periodo: p.periodo, desde: p.desde ?? null, hasta: p.hasta ?? null, segmento: p.segmento, notasInternas: p.notasInternas },
    };
  });
}
