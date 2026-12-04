import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { withTenantSnapshot, type TenantContext } from "@/lib/db/tenant-context";
import { parseOrThrow } from "@/lib/validation";
import { bool, cents, DATE, FORMAT, localDate, type BuiltExport, type TenantInfo } from "./common";
import { EXPORT_PERIODS, resolveExportRange } from "./bookings-dataset";
import { ExportBudget } from "./limits";
import type { Column, KeyValue, Table } from "./types";

/**
 * Exportación de TRANSFERENCIAS: reservas con pago por transferencia (esperando, informada o verificada) y su desenlace.
 * Estado de verificación (derivado, igual que la pantalla): Verificada (paymentStatus VERIFIED), Rechazada (reserva REJECTED),
 * Vencida, Cancelada, Informada por verificar (PENDING + TRANSFER_REPORTED) y Esperando transferencia (PENDING + AWAITING_TRANSFER).
 * La fecha del período es la del INFORME de la transferencia (o la de creación si todavía no se informó).
 * NO se exportan comprobantes, referencias bancarias, titulares de cuenta, datos de cobro (snapshot), tokens ni enlaces.
 * Responsable: quien verificó (paymentVerifiedBy) o quien rechazó (auditoría booking.transfer.rejected), si existe.
 */
export const TRANSFER_STATES = ["todas", "informadas", "esperando", "verificadas", "rechazadas", "vencidas", "canceladas"] as const;
const STATE_LABEL = { todas: "Todas", informadas: "Informadas por verificar", esperando: "Esperando transferencia", verificadas: "Verificadas", rechazadas: "Rechazadas", vencidas: "Vencidas", canceladas: "Canceladas" } as const;

export const exportTransfersSchema = z.object({
  periodo: z.enum(EXPORT_PERIODS).default("mes"),
  desde: DATE.optional(),
  hasta: DATE.optional(),
  estado: z.enum(TRANSFER_STATES).default("todas"),
  courtId: z.uuid().optional(),
  formato: FORMAT,
  notasInternas: bool, // no aplica
});
export type ExportTransfersInput = z.input<typeof exportTransfersSchema>;

type Row = {
  id: string; code: string; status: string; payment_status: string; reported_at: Date | null; created_at: Date; starts_at: Date; expires_at: Date | null;
  amount_due: number | null; received: number | null; currency: string; customer_name: string; court_name: string;
  verified_at: Date | null; verified_by_name: string | null; cancelled_at: Date | null; cancel_reason: string | null; expired_at: Date | null; rejected_by_name: string | null;
};

const COLUMNS: Column[] = [
  { key: "date", header: "Fecha (informe o creación)", type: "datetime" },
  { key: "code", header: "Código de reserva", type: "code" },
  { key: "customer", header: "Cliente", type: "text", width: 26 },
  { key: "court", header: "Cancha", type: "text", width: 22 },
  { key: "turn", header: "Fecha del turno", type: "datetime" },
  { key: "amount", header: "Importe a transferir", type: "money" },
  { key: "received", header: "Importe recibido (verificado)", type: "money" },
  { key: "currency", header: "Moneda", type: "text", width: 9 },
  { key: "state", header: "Estado de verificación", type: "text", width: 26 },
  { key: "resolved", header: "Fecha de resolución", type: "datetime" },
  { key: "by", header: "Responsable", type: "text", width: 22 },
  { key: "reason", header: "Motivo de rechazo", type: "text", width: 34 },
];

export function transferState(r: { status: string; payment_status: string; expires_at: Date | null }, now: Date): keyof typeof STATE_LABEL {
  if (r.payment_status === "VERIFIED") return "verificadas";
  if (r.status === "REJECTED") return "rechazadas";
  if (r.status === "EXPIRED" || (r.status === "PENDING" && r.expires_at && r.expires_at <= now)) return "vencidas";
  if (r.status === "CANCELLED") return "canceladas";
  return r.payment_status === "TRANSFER_REPORTED" ? "informadas" : "esperando";
}

export async function buildTransfersExport(
  ctx: TenantContext, tenant: TenantInfo, input: ExportTransfersInput, opts: { now?: Date; onlyCount?: boolean; cap?: number } = {},
): Promise<BuiltExport> {
  const p = parseOrThrow(exportTransfersSchema, input);
  const now = opts.now ?? new Date();
  const tz = tenant.timezone;
  const r = resolveExportRange(p, tz, now);
  const budget = new ExportBudget({ maxRows: opts.cap });

  return withTenantSnapshot(ctx, async (tx) => {
    const date = Prisma.sql`coalesce(b.transfer_reported_at, b.created_at)`;
    const cond: Prisma.Sql[] = [Prisma.sql`b.tenant_id = ${ctx.tenantId}::uuid`, Prisma.sql`b.payment_status IN ('AWAITING_TRANSFER','TRANSFER_REPORTED','VERIFIED')`];
    if (r.start) cond.push(Prisma.sql`${date} >= ${r.start}`);
    if (r.end) cond.push(Prisma.sql`${date} < ${r.end}`);
    if (p.courtId) cond.push(Prisma.sql`b.court_id = ${p.courtId}::uuid`);
    const rows = await tx.$queryRaw<Row[]>`
      SELECT b.id, b.code, b.status::text AS status, b.payment_status, b.transfer_reported_at AS reported_at, b.created_at, b.starts_at, b.expires_at,
        b.amount_due, b.payment_received_amount AS received, b.currency, b.customer_name, c.name AS court_name,
        b.payment_verified_at AS verified_at, vu.name AS verified_by_name, b.cancelled_at, b.cancel_reason, b.expired_at,
        ru.name AS rejected_by_name
      FROM bookings b
      JOIN courts c ON c.tenant_id = b.tenant_id AND c.id = b.court_id
      LEFT JOIN users vu ON vu.id = b.payment_verified_by
      LEFT JOIN LATERAL (
        SELECT u.name FROM audit_logs al JOIN users u ON u.id = al.actor_user_id
        WHERE al.tenant_id = b.tenant_id AND al.entity_id = b.id::text AND al.action = 'booking.transfer.rejected'
        ORDER BY al.created_at DESC LIMIT 1
      ) ru ON b.status::text = 'REJECTED'
      WHERE ${Prisma.join(cond, " AND ")}
      ORDER BY ${date}, b.id`;
    const kept = rows.map((x) => ({ x, st: transferState(x, now) })).filter((k) => p.estado === "todas" || k.st === p.estado);
    budget.check(kept.length);
    const table: Table = { name: "Transferencias", columns: COLUMNS, rows: [] };
    const counts: Record<string, number> = {};
    const amounts: Record<string, number> = {};
    for (const { x, st } of kept) {
      counts[st] = (counts[st] ?? 0) + 1;
      amounts[st] = (amounts[st] ?? 0) + Number(x.received ?? x.amount_due ?? 0);
      if (opts.onlyCount) continue;
      const resolved = st === "verificadas" ? x.verified_at : st === "rechazadas" || st === "canceladas" ? x.cancelled_at : st === "vencidas" ? x.expired_at ?? x.expires_at : null;
      table.rows.push([
        localDate(x.reported_at ?? x.created_at, tz), x.code, x.customer_name, x.court_name, localDate(x.starts_at, tz), cents(x.amount_due), cents(x.received), x.currency,
        STATE_LABEL[st], localDate(resolved, tz), st === "verificadas" ? x.verified_by_name : st === "rechazadas" ? x.rejected_by_name : null, st === "rechazadas" ? x.cancel_reason : null,
      ]);
    }
    const summary: KeyValue[] = [
      { label: "Complejo", value: tenant.name },
      { label: "Período (fecha del informe)", value: r.label },
      { label: "Estado", value: STATE_LABEL[p.estado] },
      { label: "Zona horaria", value: tz },
      { label: "Generado", value: localDate(now, tz), type: "datetime" },
      { label: "", value: undefined },
      { label: "Transferencias exportadas", value: kept.length, type: "int", bold: true },
      ...(Object.keys(STATE_LABEL) as (keyof typeof STATE_LABEL)[]).filter((k) => k !== "todas" && counts[k]).map((k) => ({ label: `   ${STATE_LABEL[k]}`, value: counts[k], type: "int" as const })),
      { label: "", value: undefined },
      { label: `Importe verificado (recibido o esperado, en ${tenant.currency})`, value: (amounts.verificadas ?? 0) / 100, type: "money" },
      { label: "Una transferencia informada por el jugador todavía NO es un pago verificado.", value: "" },
      { label: "No se exportan comprobantes, referencias bancarias, titulares de cuenta ni datos de cobro.", value: "" },
    ];
    return {
      workbook: { summary: { title: `Transferencias — ${tenant.name}`, rows: summary }, tables: [table] },
      primary: table, total: kept.length, range: { from: r.from, to: r.to, label: r.label },
      auditFilters: { periodo: p.periodo, desde: p.desde ?? null, hasta: p.hasta ?? null, estado: p.estado, courtId: p.courtId ?? null },
    };
  });
}
