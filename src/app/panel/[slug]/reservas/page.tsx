import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { FilterBar } from "@/components/FilterBar";
import { SettleBalance } from "@/components/payments/SettleBalance";
import { WhatsAppButton } from "@/components/whatsapp/WhatsAppButton";
import { BookingStates } from "@/components/status/BookingStates";
import { ExportDialog } from "@/components/exports/ExportDialog";
import { bookingsExport } from "@/components/exports/configs";
import { transferIsOpen } from "@/modules/booking/transfer-review";
import ui from "@/components/ui.module.css";
import { requireTenantPage } from "@/lib/auth/page";
import { isAppError } from "@/lib/errors";
import { FINANCE_FILTER_LABEL, listBookings, type BookingFilters } from "@/modules/booking/admin-queries";
import { canSettle } from "@/modules/booking/states";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime, formatLocalTime } from "@/modules/booking/time";
import { listCourtsAdmin } from "@/modules/courts/service";
import { hasPermission } from "@/modules/access/authorize";
import { settleBalanceAction } from "../actions";
import { STATUS_LABEL } from "../labels";

export const metadata: Metadata = { title: "Reservas" };

export default async function BookingsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const access = await requireTenantPage(slug, "booking.read");
  if (!access) notFound();
  const { ctx, tenant } = access;
  const filters: BookingFilters = {
    status: (sp.status || undefined) as BookingFilters["status"],
    courtId: sp.court || undefined,
    from: sp.from || undefined,
    to: sp.to || undefined,
    q: sp.q || undefined,
    finance: (sp.finanzas || undefined) as BookingFilters["finance"],
    when: (sp.cuando || undefined) as BookingFilters["when"],
    page: sp.page ? Number(sp.page) : 1,
  };
  const canPay = hasPermission(access.role, "payment.record");
  let result;
  let invalid = false;
  try {
    result = await listBookings(ctx, tenant.timezone, filters);
  } catch (e) {
    if (!(isAppError(e) && e.code === "VALIDATION_ERROR")) throw e;
    invalid = true;
    result = await listBookings(ctx, tenant.timezone, {});
  }
  const courts = await listCourtsAdmin(ctx);
  const quick = (o: Record<string, string | undefined>) => {
    const merged: Record<string, string | undefined> = { ...sp, page: undefined, ...o };
    const q = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => Boolean(e[1])));
    return `?${q.toString()}`;
  };
  const pageHref = (p: number) => {
    const q = new URLSearchParams(Object.entries({ ...sp, page: String(p) }).filter(([, v]) => v) as [string, string][]);
    return `?${q.toString()}`;
  };

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Gestión</p>
          <h1>Reservas</h1>
          <p className={ui.muted}>Buscá y revisá reservas pasadas y futuras. Para ver horarios libres, usá el Calendario.</p>
        </div>
        <div className={ui.row}>
          {hasPermission(access.role, "data.export") ? (
            <ExportDialog {...bookingsExport({ slug, timezone: tenant.timezone, courts: courts.map((c) => ({ id: c.id, name: c.name, isActive: c.isActive })) })} />
          ) : null}
          <Link href={`/panel/${slug}/reservas/fijos`} className={`${ui.button} ${ui.buttonSecondary}`}>Turnos fijos</Link>
          <Link href={`/panel/${slug}/calendario?nueva=1`} className={ui.button}>+ Reserva manual</Link>
        </div>
      </header>

      <nav className={ui.chips} aria-label="Atajos" style={{ marginBottom: "var(--sp-3)" }}>
        <Link className={ui.chip} aria-current={!sp.cuando && !sp.finanzas ? "page" : undefined} href={quick({ cuando: undefined, finanzas: undefined })}>Todas</Link>
        <Link className={ui.chip} aria-current={sp.cuando === "proximas" && !sp.finanzas ? "page" : undefined} href={quick({ cuando: "proximas", finanzas: undefined })}>Próximas</Link>
        <Link className={ui.chip} aria-current={sp.cuando === "anteriores" && !sp.finanzas ? "page" : undefined} href={quick({ cuando: "anteriores", finanzas: undefined })}>Anteriores</Link>
        <Link className={ui.chip} aria-current={sp.finanzas === "con-saldo" ? "page" : undefined} href={quick({ finanzas: "con-saldo" })}>Con saldo pendiente</Link>
      </nav>

      <FilterBar label="Buscar reservas" search={{ name: "q", placeholder: "Nombre, teléfono o código", defaultValue: sp.q }}
        active={Boolean(sp.status || sp.court || sp.from || sp.to || sp.finanzas)} clearHref={`/panel/${slug}/reservas`}>
        {sp.cuando ? <input type="hidden" name="cuando" value={sp.cuando} /> : null}
        <label className={ui.field}>
          <span className={ui.label}>Estado</span>
          <select className={ui.select} name="status" defaultValue={sp.status ?? ""}>
            <option value="">Todos</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className={ui.field}>
          <span className={ui.label}>Pago</span>
          <select className={ui.select} name="finanzas" defaultValue={sp.finanzas ?? ""}>
            <option value="">Todos</option>
            {Object.entries(FINANCE_FILTER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className={ui.field}>
          <span className={ui.label}>Cancha</span>
          <select className={ui.select} name="court" defaultValue={sp.court ?? ""}>
            <option value="">Todas</option>
            {courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className={ui.field}>
          <span className={ui.label}>Desde</span>
          <input className={ui.input} type="date" name="from" defaultValue={sp.from} />
        </label>
        <label className={ui.field}>
          <span className={ui.label}>Hasta</span>
          <input className={ui.input} type="date" name="to" defaultValue={sp.to} />
        </label>
      </FilterBar>

      {invalid ? <p className={`${ui.alert} ${ui.alertWarn}`}>Algún filtro no era válido; se muestran todas las reservas.</p> : null}

      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <h2>{result.total} {result.total === 1 ? "reserva" : "reservas"}</h2>
          <span className={ui.muted}>Página {result.page} de {result.pages}</span>
        </div>
        {result.rows.length === 0 ? (
          <div className={ui.empty}><span>{sp.finanzas === "con-saldo" ? "No hay reservas con saldo pendiente. Todo registrado." : "No hay reservas con esos filtros."}</span>{sp.q || sp.status || sp.court || sp.from || sp.to || sp.finanzas || sp.cuando ? <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={`/panel/${slug}/reservas`}>Ver todas</Link> : null}</div>
        ) : (
          <div className={ui.tableWrap}>
            <table className={`${ui.table} ${ui.tableResponsive}`}>
              <thead><tr><th>Turno</th><th>Cliente</th><th style={{ textAlign: "right" }}>Precio</th><th style={{ textAlign: "right" }}>Seña</th><th style={{ textAlign: "right" }}>Pagos adic.</th><th style={{ textAlign: "right" }}>Saldo</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {result.rows.map((b) => {
                  const m = (c: number | null) => formatMoney(c, b.currency);
                  return (
                    <tr key={b.id}>
                      <td>
                        <Link href={`/panel/${slug}/reservas/${b.id}`}>{formatLocalDateTime(b.startsAt, tenant.timezone)}</Link>
                        <div className={ui.faint}>hasta {formatLocalTime(b.endsAt, tenant.timezone)} · {b.court.name} · {b.code}</div>
                      </td>
                      <td data-label="Cliente"><Link href={`/panel/${slug}/reservas/${b.id}`} className={ui.linkPlain}>{b.customerName}</Link><div className={ui.faint}>{b.customerPhone}</div></td>
                      <td data-label="Precio" className={ui.num} style={{ textAlign: "right" }}>{m(b.priceAmount)}</td>
                      <td data-label="Seña" className={ui.num} style={{ textAlign: "right" }}>{b.money.deposit ? m(b.money.deposit) : "—"}</td>
                      <td data-label="Pagos adic." className={ui.num} style={{ textAlign: "right" }}>{b.money.extra ? m(b.money.extra) : "—"}</td>
                      <td data-label="Saldo" className={ui.num} style={{ textAlign: "right" }}>
                        {b.money.due === null ? "—" : !b.money.enforceable ? <span className={ui.faint}>No exigible</span> : b.money.due === 0 ? "$ 0" : <strong>{m(b.money.due)}</strong>}
                      </td>
                      <td data-label="Estado">
                        <BookingStates state={b.state} paymentStatus={b.paymentStatus} money={b.money} currency={b.currency} compact />
                        {b.state === "PENDING" && b.expiresAt ? <div className={ui.faint}>vence {formatLocalTime(b.expiresAt, tenant.timezone)}</div> : null}
                      </td>
                      <td data-label="Acción">
                        <div className={ui.actionsInline}>
                          {transferIsOpen({ status: b.state, paymentStatus: b.paymentStatus, expiresAt: b.expiresAt }, new Date()) ? (
                            <Link href={`/panel/${slug}/reservas/${b.id}#transferencia`} className={`${ui.button} ${ui.buttonSmall}`}>{b.paymentStatus === "TRANSFER_REPORTED" ? "Verificar pago" : "Ver pago"}</Link>
                          ) : null}
                          {canPay && canSettle(b.money) ? (
                            <SettleBalance action={settleBalanceAction.bind(null, slug, b.id)} due={b.money.due!} currency={b.currency} customerName={b.customerName} idempotencyKey={randomUUID()} compact />
                          ) : null}
                          <WhatsAppButton slug={slug} bookingId={b.id} name={b.customerName} iconOnly />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {result.pages > 1 ? (
          <nav className={ui.row} style={{ marginTop: "1rem", justifyContent: "flex-end" }} aria-label="Paginación">
            {result.page > 1 ? <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={pageHref(result.page - 1)}>← Anterior</Link> : null}
            {result.page < result.pages ? <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={pageHref(result.page + 1)}>Siguiente →</Link> : null}
          </nav>
        ) : null}
      </section>
    </>
  );
}
