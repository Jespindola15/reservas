import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { parseOrThrow } from "@/lib/validation";
import { paidTotalsByBooking } from "./payments";
import { financialState, NO_PAYMENTS, operationalState } from "./states";
import { dbDateToString, localMidnight, stringToDbDate, weekdayOf, windowsForDate } from "./time";

/**
 * Consultas del panel (calendario, listado, detalle). Todas dentro de
 * withTenant + filtro explícito por tenantId.
 */

const BOOKING_LIST_SELECT = {
  id: true,
  code: true,
  status: true,
  source: true,
  courtId: true,
  startsAt: true,
  endsAt: true,
  durationMinutes: true,
  priceAmount: true,
  currency: true,
  customerName: true,
  customerPhone: true,
  expiresAt: true,
  paymentStatus: true,
  amountDue: true,
  version: true,
  court: { select: { name: true } },
} as const;

const STATUSES = ["PENDING", "CONFIRMED", "CANCELLED", "REJECTED", "COMPLETED", "NO_SHOW", "EXPIRED"] as const;
/** Filtros por estado FINANCIERO (derivado de los pagos registrados; no se guarda). */
export const FINANCE_FILTERS = ["sin-pagos", "sena", "parcial", "pagada", "con-saldo"] as const;
export const FINANCE_FILTER_LABEL: Record<(typeof FINANCE_FILTERS)[number], string> = {
  "sin-pagos": "Sin pagos", sena: "Seña abonada", parcial: "Pago parcial", pagada: "Totalmente pagada", "con-saldo": "Con saldo pendiente",
};

export const bookingFiltersSchema = z.object({
  status: z.enum(STATUSES).optional(),
  courtId: z.uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(80).optional(),
  finance: z.enum(FINANCE_FILTERS).optional(),
  when: z.enum(["proximas", "anteriores"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type BookingFilters = z.input<typeof bookingFiltersSchema>;

const PAGE_SIZE = 25;

/**
 * Listado filtrable (cancha, rango de fechas locales, estado, texto, estado financiero, próximas o
 * anteriores). El filtrado y el conteo se hacen en PostgreSQL (con los pagos agregados por reserva),
 * así el total y la paginación son exactos sin importar cuántas reservas haya.
 */
export async function listBookings(ctx: TenantContext, timezone: string, filters: BookingFilters, now: Date = new Date()) {
  const f = parseOrThrow(bookingFiltersSchema, filters);
  const cond: Prisma.Sql[] = [Prisma.sql`b.tenant_id = ${ctx.tenantId}::uuid`];
  if (f.status) cond.push(Prisma.sql`b.status::text = ${f.status}`);
  if (f.courtId) cond.push(Prisma.sql`b.court_id = ${f.courtId}::uuid`);
  if (f.from) { const m = localMidnight(f.from, timezone); if (m) cond.push(Prisma.sql`b.starts_at >= ${m.toJSDate()}`); }
  if (f.to) { const m = localMidnight(f.to, timezone); if (m) cond.push(Prisma.sql`b.starts_at < ${m.plus({ days: 1 }).toJSDate()}`); }
  if (f.when === "proximas") cond.push(Prisma.sql`b.ends_at > ${now}`);
  if (f.when === "anteriores") cond.push(Prisma.sql`b.ends_at <= ${now}`);
  // Sin comodines de LIKE provistos por el usuario.
  const q = f.q?.replace(/[%_\\]/g, "").trim();
  if (q) cond.push(Prisma.sql`(b.customer_name ILIKE ${`%${q}%`} OR b.customer_phone LIKE ${`%${q}%`} OR b.code = ${q.toUpperCase()})`);
  const billable = Prisma.sql`b.status::text IN ('CONFIRMED','COMPLETED')`;
  switch (f.finance) {
    case "sin-pagos": cond.push(Prisma.sql`coalesce(p.net, 0) <= 0`); break;
    case "sena": cond.push(Prisma.sql`coalesce(p.deposits, 0) > 0 AND coalesce(p.payments, 0) = 0 AND (b.price_amount IS NULL OR coalesce(p.net, 0) < b.price_amount)`); break;
    case "parcial": cond.push(Prisma.sql`coalesce(p.payments, 0) > 0 AND b.price_amount IS NOT NULL AND coalesce(p.net, 0) < b.price_amount`); break;
    case "pagada": cond.push(Prisma.sql`b.price_amount IS NOT NULL AND coalesce(p.net, 0) >= b.price_amount AND coalesce(p.net, 0) > 0`); break;
    case "con-saldo": cond.push(Prisma.sql`${billable} AND b.price_amount IS NOT NULL AND coalesce(p.net, 0) < b.price_amount`); break;
  }
  const asc = f.status === "PENDING" || f.when === "proximas";
  return withTenant(ctx, async (tx) => {
    const ids = await tx.$queryRaw<{ id: string; total: bigint }[]>`
      SELECT b.id, count(*) OVER () AS total
      FROM bookings b
      LEFT JOIN (
        SELECT booking_id,
          sum(amount) FILTER (WHERE kind = 'DEPOSIT') AS deposits,
          sum(amount) FILTER (WHERE kind = 'PAYMENT') AS payments,
          sum(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS net
        FROM booking_payments WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY booking_id
      ) p ON p.booking_id = b.id
      WHERE ${Prisma.join(cond, " AND ")}
      ORDER BY b.starts_at ${asc ? Prisma.sql`ASC` : Prisma.sql`DESC`}, b.id
      LIMIT ${PAGE_SIZE} OFFSET ${(f.page - 1) * PAGE_SIZE}`;
    let total = Number(ids[0]?.total ?? 0);
    if (!ids.length && f.page > 1) {
      // Página fuera de rango: se informa el total real igual.
      const c = await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM bookings b LEFT JOIN (
        SELECT booking_id, sum(amount) FILTER (WHERE kind = 'DEPOSIT') AS deposits, sum(amount) FILTER (WHERE kind = 'PAYMENT') AS payments,
          sum(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS net
        FROM booking_payments WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY booking_id) p ON p.booking_id = b.id
        WHERE ${Prisma.join(cond, " AND ")}`;
      total = Number(c[0]?.n ?? 0);
    }
    const list = ids.length
      ? await tx.booking.findMany({ where: { tenantId: ctx.tenantId, id: { in: ids.map((r) => r.id) } }, select: BOOKING_LIST_SELECT })
      : [];
    const byId = new Map(list.map((r) => [r.id, r]));
    const paid = await paidTotalsByBooking(tx, ctx.tenantId, ids.map((r) => r.id));
    const rows = ids.map((r) => byId.get(r.id)!).filter(Boolean).map((b) => ({
      ...b,
      state: operationalState(b, now),
      money: financialState(b.priceAmount, paid.get(b.id) ?? NO_PAYMENTS, b.status),
    }));
    return { rows, total, page: f.page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

/** Detalle de una reserva + historial (auditoría) para el panel. */
export async function getBookingDetail(ctx: TenantContext, bookingId: string) {
  parseOrThrow(z.uuid(), bookingId);
  return withTenant(ctx, async (tx) => {
    const booking = await tx.booking.findFirst({
      where: { id: bookingId, tenantId: ctx.tenantId },
      select: {
        ...BOOKING_LIST_SELECT,
        customerEmail: true,
        notes: true,
        internalNotes: true,
        createdAt: true,
        confirmedAt: true,
        cancelledAt: true,
        cancelReason: true,
        expiredAt: true,
        customerId: true,
        transferReference: true,
        transferPayerName: true,
        transferReportedAt: true,
        transferSnapshot: true,
        paymentVerifiedAt: true,
        paymentVerifiedBy: true,
        paymentReceivedAmount: true,
        paymentReference: true,
        customer: { select: { id: true, name: true, phone: true, email: true, _count: { select: { bookings: true } } } },
        seriesId: true,
        series: { select: { id: true, weekday: true, startMinute: true, endsOn: true, status: true } },
      },
    });
    if (!booking) throw new AppError("BOOKING_NOT_FOUND");
    const history = await tx.auditLog.findMany({
      where: { tenantId: ctx.tenantId, entityType: "booking", entityId: booking.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, action: true, actorType: true, actorUserId: true, metadata: true, createdAt: true },
    });
    const actorIds = [...new Set(history.map((h) => h.actorUserId).filter((x): x is string => Boolean(x)))];
    const actors = actorIds.length
      ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(actors.map((a) => [a.id, a.name]));
    // Transferencia: comprobante (solo metadatos, nunca los bytes), incidencias de la reserva y quién verificó.
    const receipt = await tx.bookingReceipt.findFirst({ where: { tenantId: ctx.tenantId, bookingId: booking.id }, select: { id: true, contentType: true, sizeBytes: true, fileName: true, uploadedAt: true } });
    const incidents = await tx.paymentIncident.findMany({
      where: { tenantId: ctx.tenantId, bookingId: booking.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, kind: true, status: true, amount: true, notes: true, resolution: true, createdAt: true },
    });
    const verifier = booking.paymentVerifiedBy ? await tx.user.findFirst({ where: { id: booking.paymentVerifiedBy }, select: { name: true } }) : null;
    return {
      booking,
      receipt,
      incidents,
      verifiedByName: verifier?.name ?? null,
      history: history.map((h) => ({ ...h, actorName: h.actorUserId ? (names.get(h.actorUserId) ?? "Usuario") : null })),
    };
  });
}

/**
 * Datos del calendario. `days` = 1 (vista diaria) o 7 (semanal).
 * Trae las reservas y bloqueos de [inicio del día, fin + 6 h] para incluir
 * turnos de madrugada, y la franja de apertura de cada cancha para la grilla.
 */
export async function getCalendar(ctx: TenantContext, timezone: string, q: { date: string; days: 1 | 7; courtId?: string }, now: Date = new Date()) {
  const start = localMidnight(q.date, timezone);
  if (!start) throw new AppError("VALIDATION_ERROR");
  const from = start.toJSDate();
  const to = start.plus({ days: q.days, hours: 6 }).toJSDate();
  const dates = Array.from({ length: q.days }, (_, i) => start.plus({ days: i }).toISODate()!);

  return withTenant(ctx, async (tx) => {
    // Las canchas archivadas solo aparecen si todavía tienen turnos en la ventana (para poder gestionarlos);
    // sin horario de apertura, así la grilla no ofrece huecos para reservar.
    const courtsRaw = await tx.court.findMany({
      where: {
        tenantId: ctx.tenantId,
        OR: [
          { isActive: true },
          { bookings: { some: { startsAt: { lt: to }, endsAt: { gt: from }, status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] } } } },
        ],
        ...(q.courtId ? { id: q.courtId } : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, sport: true, isActive: true, allowedDurations: true, scheduleRules: { select: { weekday: true, openMinute: true, closeMinute: true } } },
    });
    const courts = courtsRaw.map((c) => (c.isActive ? c : { ...c, name: `${c.name} (archivada)`, scheduleRules: [] }));
    const ids = courts.map((c) => c.id);
    const rawBookings = await tx.booking.findMany({
      where: {
        tenantId: ctx.tenantId,
        courtId: { in: ids },
        startsAt: { lt: to },
        endsAt: { gt: from },
        status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] },
      },
      orderBy: { startsAt: "asc" },
      select: BOOKING_LIST_SELECT,
    });
    // Estado de pago de cada turno visible (una consulta agrupada).
    const paid = await paidTotalsByBooking(tx, ctx.tenantId, rawBookings.map((b) => b.id));
    const bookings = rawBookings.map((b) => ({
      ...b,
      state: operationalState(b, now),
      money: financialState(b.priceAmount, paid.get(b.id) ?? NO_PAYMENTS, b.status),
    }));
    const blocks = await tx.availabilityBlock.findMany({
      where: { tenantId: ctx.tenantId, courtId: { in: ids }, startsAt: { lt: to }, endsAt: { gt: from } },
      select: { id: true, courtId: true, startsAt: true, endsAt: true, reason: true },
    });
    const exRows = await tx.scheduleException.findMany({
      where: { tenantId: ctx.tenantId, date: { in: dates.map(stringToDbDate) } },
      select: { courtId: true, date: true, kind: true, openMinute: true, closeMinute: true, reason: true },
    });
    const exceptions = exRows.map((e) => ({ ...e, date: dbDateToString(e.date) }));

    const windows = dates.map((date) => {
      const wd = weekdayOf(date, timezone)!;
      return {
        date,
        closedReason: exceptions.find((e) => e.date === date && e.courtId === null && e.kind === "CLOSED")?.reason ?? null,
        courts: courts.map((c) => ({
          courtId: c.id,
          windows: windowsForDate(date, wd, c.scheduleRules, exceptions.filter((e) => e.courtId === null || e.courtId === c.id)),
        })),
      };
    });
    return { courts, bookings, blocks, dates, windows };
  });
}

/**
 * Resumen mensual para la vista "Mes": cantidad de reservas activas por día local y estado,
 * más los días cerrados para todo el complejo. Agrupado en PostgreSQL (una sola consulta).
 */
export async function getMonthSummary(ctx: TenantContext, timezone: string, month: string, courtId?: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError("VALIDATION_ERROR");
  if (courtId) parseOrThrow(z.uuid(), courtId);
  const start = localMidnight(`${month}-01`, timezone);
  if (!start) throw new AppError("VALIDATION_ERROR");
  const end = start.plus({ months: 1 });
  return withTenant(ctx, async (tx) => {
    const rows = await tx.$queryRaw<{ d: string; status: string; n: bigint }[]>`
      SELECT to_char((starts_at AT TIME ZONE ${timezone})::date, 'YYYY-MM-DD') AS d, status::text AS status, count(*) AS n
      FROM bookings
      WHERE tenant_id = ${ctx.tenantId}::uuid
        AND starts_at >= ${start.toJSDate()} AND starts_at < ${end.toJSDate()}
        AND status IN ('PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW')
        AND (${courtId ?? null}::uuid IS NULL OR court_id = ${courtId ?? null}::uuid)
      GROUP BY 1, 2`;
    const closed = await tx.scheduleException.findMany({
      where: { tenantId: ctx.tenantId, courtId: null, kind: "CLOSED", date: { gte: stringToDbDate(`${month}-01`), lt: stringToDbDate(end.toISODate()!) } },
      select: { date: true, reason: true },
    });
    const days = new Map<string, { confirmed: number; pending: number; total: number }>();
    for (const r of rows) {
      const cur = days.get(r.d) ?? { confirmed: 0, pending: 0, total: 0 };
      const n = Number(r.n);
      if (r.status === "PENDING") cur.pending += n;
      else cur.confirmed += n;
      cur.total += n;
      days.set(r.d, cur);
    }
    return {
      month,
      firstDay: start.toISODate()!,
      daysInMonth: start.daysInMonth ?? 30,
      days: Object.fromEntries(days),
      closed: Object.fromEntries(closed.map((c) => [dbDateToString(c.date), c.reason ?? "Cerrado"])),
    };
  });
}
