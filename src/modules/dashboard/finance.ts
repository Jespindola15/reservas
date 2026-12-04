import { withTenantOr, type TenantContext, type Tx } from "@/lib/db/tenant-context";
import { localMidnight, todayIn } from "@/modules/booking/time";

/**
 * Finanzas del complejo. Solo cuenta como ingreso el dinero REGISTRADO por el equipo
 * (pagos cargados a mano o transferencias verificadas). Las transferencias informadas por
 * jugadores y todavía no verificadas se muestran aparte y NO se suman.
 *
 * Los TOTALES se calculan con agregaciones en PostgreSQL sobre TODOS los pagos del período
 * (sin límite de filas). Solo el listado de movimientos se pagina. Los pagos anulados se
 * borran con auditoría, así que nunca suman. Cada total se separa por moneda: nunca se
 * mezclan importes de monedas distintas.
 */
export const METHOD_LABEL: Record<string, string> = { CASH: "Efectivo", TRANSFER: "Transferencia", CARD: "Tarjeta", MERCADOPAGO_MANUAL: "Mercado Pago (manual)", OTHER: "Otro" };
export const KIND_LABEL: Record<string, string> = { DEPOSIT: "Seña", PAYMENT: "Pago", REFUND: "Devolución" };

export const FINANCE_PAGE_SIZE = 50;

export type CurrencyTotals = { currency: string; total: number; deposits: number; payments: number; refunds: number; count: number };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Período local inclusivo [from, to]. Fechas inválidas → valor por defecto; si from > to se invierten. */
export function resolveFinancePeriod(tz: string, period: { from?: string; to?: string }, now: Date = new Date()) {
  const today = todayIn(tz, now);
  const valid = (d?: string) => (d && DATE_RE.test(d) && localMidnight(d, tz) ? d : undefined);
  let from = valid(period.from) ?? `${today.slice(0, 7)}-01`;
  let to = valid(period.to) ?? today;
  if (from > to) [from, to] = [to, from];
  return { from, to, start: localMidnight(from, tz)!.toJSDate(), end: localMidnight(to, tz)!.plus({ days: 1 }).toJSDate() };
}

export async function getFinance(
  ctx: TenantContext,
  tz: string,
  period: { from?: string; to?: string; page?: string | number },
  now: Date = new Date(),
  currency?: string,
  filters: { courtId?: string; sport?: string } = {},
  tx0?: Tx,
) {
  const { from, to, start, end } = resolveFinancePeriod(tz, period, now);
  const courtId = filters.courtId && /^[0-9a-f-]{36}$/i.test(filters.courtId) ? filters.courtId : null;
  const sport = filters.sport && /^[A-Z_0-9]{3,20}$/.test(filters.sport) ? filters.sport : null;
  const bookingWhere = { ...(courtId ? { courtId } : {}), ...(sport ? { court: { sport: sport as never } } : {}) };
  const requested = Math.floor(Number(period.page ?? 1));
  return withTenantOr(ctx, tx0, async (tx) => {
    const tenantCurrency = currency ?? (await tx.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { currency: true } })).currency;

    // Totales por moneda, tipo y medio: una sola agregación sobre todos los pagos del período.
    const rows = await tx.$queryRaw<{ currency: string; kind: string; method: string; amount: bigint; n: bigint }[]>`
      SELECT b.currency, p.kind::text AS kind, p.method::text AS method, sum(p.amount)::bigint AS amount, count(*)::bigint AS n
      FROM booking_payments p
      JOIN bookings b ON b.tenant_id = p.tenant_id AND b.id = p.booking_id
      JOIN courts c ON c.tenant_id = b.tenant_id AND c.id = b.court_id
      WHERE p.tenant_id = ${ctx.tenantId}::uuid AND p.paid_at >= ${start} AND p.paid_at < ${end}
        AND (${courtId}::uuid IS NULL OR b.court_id = ${courtId}::uuid)
        AND (${sport}::text IS NULL OR c.sport::text = ${sport}::text)
      GROUP BY b.currency, p.kind, p.method`;

    const byCurrency = new Map<string, CurrencyTotals>();
    const byMethod = new Map<string, number>();
    for (const r of rows) {
      const amount = Number(r.amount);
      const t = byCurrency.get(r.currency) ?? { currency: r.currency, total: 0, deposits: 0, payments: 0, refunds: 0, count: 0 };
      t.count += Number(r.n);
      if (r.kind === "REFUND") { t.refunds += amount; t.total -= amount; }
      else { t.total += amount; if (r.kind === "DEPOSIT") t.deposits += amount; else t.payments += amount; }
      byCurrency.set(r.currency, t);
      if (r.currency === tenantCurrency) byMethod.set(r.method, (byMethod.get(r.method) ?? 0) + (r.kind === "REFUND" ? -amount : amount));
    }
    const main = byCurrency.get(tenantCurrency) ?? { currency: tenantCurrency, total: 0, deposits: 0, payments: 0, refunds: 0, count: 0 };
    const otherCurrencies = [...byCurrency.values()].filter((t) => t.currency !== tenantCurrency);

    // Listado paginado (solo para mostrar). Orden estable: fecha de pago y id.
    const totalRows = [...byCurrency.values()].reduce((a, t) => a + t.count, 0);
    const pages = Math.max(1, Math.ceil(totalRows / FINANCE_PAGE_SIZE));
    const page = Number.isFinite(requested) ? Math.min(Math.max(1, requested), pages) : 1;
    const payments = await tx.bookingPayment.findMany({
      where: { tenantId: ctx.tenantId, paidAt: { gte: start, lt: end }, ...(courtId || sport ? { booking: bookingWhere } : {}) },
      orderBy: [{ paidAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * FINANCE_PAGE_SIZE,
      take: FINANCE_PAGE_SIZE,
      select: { id: true, kind: true, method: true, amount: true, paidAt: true, note: true, booking: { select: { id: true, code: true, customerName: true, currency: true, startsAt: true, court: { select: { name: true } } } } },
    });

    const pending = await tx.booking.aggregate({
      where: { tenantId: ctx.tenantId, status: "PENDING", paymentStatus: "TRANSFER_REPORTED", currency: tenantCurrency, ...bookingWhere },
      _sum: { amountDue: true },
      _count: { _all: true },
    });
    const incidents = await tx.paymentIncident.count({ where: { tenantId: ctx.tenantId, status: "OPEN" } });
    return {
      from, to,
      currency: tenantCurrency,
      total: main.total,
      deposits: main.deposits,
      refunds: main.refunds,
      movements: main.count,
      byMethod: [...byMethod.entries()].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
      otherCurrencies,
      payments,
      page,
      pages,
      totalRows,
      pageSize: FINANCE_PAGE_SIZE,
      pendingReview: { count: pending._count._all, amount: pending._sum.amountDue ?? 0 },
      openIncidents: incidents,
    };
  });
}
