import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "@/components/Link";
import { Fragment } from "react";
import { notFound } from "next/navigation";
import { SettleBalance } from "@/components/payments/SettleBalance";
import { WhatsAppButton } from "@/components/whatsapp/WhatsAppButton";
import { Icon } from "@/components/shell/icons";
import ui from "@/components/ui.module.css";
import { requireTenantPage } from "@/lib/auth/page";
import { hasPermission } from "@/modules/access/authorize";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime } from "@/modules/booking/time";
import { listCourtsAdmin } from "@/modules/courts/service";
import { getActivity, groupByMonth, listFinishedWithBalance, PERIOD_LABEL, PERIOD_PRESETS, resolvePeriod, type DayActivity } from "@/modules/dashboard/activity";
import { getFinance, KIND_LABEL, METHOD_LABEL } from "@/modules/dashboard/finance";
import { DateTime } from "luxon";
import { settleBalanceAction } from "../actions";
import styles from "./finance.module.css";

export const metadata: Metadata = { title: "Finanzas" };

const SPORT_LABEL: Record<string, string> = { FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7", FOOTBALL_11: "Fútbol 11", PADEL: "Pádel" };
type SP = { periodo?: string; desde?: string; hasta?: string; cancha?: string; deporte?: string; pagina?: string };

/**
 * Finanzas: dos perspectivas que NO se suman entre sí.
 *  1. Actividad según fecha del turno: cuánto generaron los turnos de esos días (proyectado,
 *     finalizado, abonado, saldo), sin importar cuándo se pagaron.
 *  2. Cobros según fecha de pago: cuánto dinero se registró en esos días.
 * Una seña cobrada el lunes para un turno del viernes aparece el lunes en (2) y el viernes en (1).
 */
export default async function FinancePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const access = await requireTenantPage(slug, "stats.read");
  if (!access) notFound();
  const { tenant, ctx, role } = access;
  const tz = tenant.timezone;
  const now = new Date();
  const period = resolvePeriod(sp, tz, now);
  const courts = await listCourtsAdmin(ctx);
  const sports = [...new Set(courts.map((c) => c.sport))];
  const courtId = courts.some((c) => c.id === sp.cancha) ? sp.cancha : undefined;
  const sport = sports.includes(sp.deporte as never) ? sp.deporte : undefined;
  const filters = { courtId, sport };
  const [act, owed, f] = await Promise.all([
    getActivity(ctx, tz, period, filters, now),
    listFinishedWithBalance(ctx, tz, { from: period.from, to: period.to }, filters, now, 10),
    getFinance(ctx, tz, { from: period.from, to: period.to, page: sp.pagina }, now, tenant.currency, filters),
  ]);
  const money = (c: number) => formatMoney(c, tenant.currency);
  const base = `/panel/${slug}`;
  const canPay = hasPermission(role, "payment.record");
  const canExport = hasPermission(role, "data.export");
  const keep = { periodo: period.preset, desde: period.preset === "rango" ? period.from : undefined, hasta: period.preset === "rango" ? period.to : undefined, cancha: courtId, deporte: sport };
  const href = (o: Partial<SP>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...o })) if (v) p.set(k, String(v));
    return `${base}/finanzas?${p.toString()}`;
  };
  const exportHref = (tipo: string) => {
    const p = new URLSearchParams({ tipo });
    for (const [k, v] of Object.entries({ ...keep, desde: period.from, hasta: period.to, periodo: "rango" })) if (v) p.set(k, String(v));
    return `${base}/exportar?${p.toString()}`;
  };
  const t = act.totals;
  const fmtDay = (d: string) => (d.length === 7 ? DateTime.fromISO(`${d}-01`).setLocale("es-AR").toFormat("LLLL yyyy") : DateTime.fromISO(d).setLocale("es-AR").toFormat("ccc d/LL"));
  const rows: DayActivity[] = period.days > 62 ? groupByMonth(act.days) : act.days;
  const maxProjected = Math.max(1, ...rows.map((r) => r.projected));
  const periodText = period.from === period.to
    ? DateTime.fromISO(period.from).setLocale("es-AR").toFormat("cccc d 'de' LLLL")
    : `${DateTime.fromISO(period.from).toFormat("dd/LL/yyyy")} al ${DateTime.fromISO(period.to).toFormat("dd/LL/yyyy")}`;

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Negocio</p>
          <h1>Finanzas</h1>
          <p className={ui.muted}>Solo se cuenta el dinero que tu equipo registró o verificó. TURNUP no recibe ni retiene dinero.</p>
        </div>
        {canExport ? (
          <div className={ui.row}>
            <a className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={exportHref("actividad")} download>CSV por día</a>
            <a className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={exportHref("pagos")} download>CSV de cobros</a>
          </div>
        ) : null}
      </header>

      <nav className={ui.chips} aria-label="Período">
        {PERIOD_PRESETS.filter((p) => p !== "rango").map((p) => (
          <Link key={p} className={ui.chip} aria-current={period.preset === p ? "page" : undefined} href={href({ periodo: p, desde: undefined, hasta: undefined, pagina: undefined })}>{PERIOD_LABEL[p]}</Link>
        ))}
      </nav>
      <form className={styles.filters} method="get" aria-label="Filtros">
        <input type="hidden" name="periodo" value="rango" />
        <label className={ui.field}><span className={ui.label}>Desde</span><input className={ui.input} type="date" name="desde" defaultValue={period.from} /></label>
        <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" name="hasta" defaultValue={period.to} /></label>
        {courts.length > 1 ? (
          <label className={ui.field}><span className={ui.label}>Cancha</span>
            <select className={ui.select} name="cancha" defaultValue={courtId ?? ""}>
              <option value="">Todas</option>
              {courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        ) : null}
        {sports.length > 1 ? (
          <label className={ui.field}><span className={ui.label}>Deporte</span>
            <select className={ui.select} name="deporte" defaultValue={sport ?? ""}>
              <option value="">Todos</option>
              {sports.map((s) => <option key={s} value={s}>{SPORT_LABEL[s] ?? s}</option>)}
            </select>
          </label>
        ) : null}
        <button className={`${ui.button} ${ui.buttonSecondary}`} type="submit">Ver</button>
      </form>
      {period.error ? <p className={`${ui.alert} ${ui.alertWarn}`}>{period.error}</p> : null}

      <section className={`${ui.card} ${styles.section}`} aria-labelledby="actividad">
        <div className={ui.cardHeader}>
          <div>
            <h2 id="actividad">Actividad según fecha del turno</h2>
            <p className={ui.faint}>{periodText}{courtId ? ` · ${courts.find((c) => c.id === courtId)?.name}` : ""}{sport ? ` · ${SPORT_LABEL[sport] ?? sport}` : ""}. Cuánto generaron los turnos de estos días, se hayan pagado cuando se hayan pagado.</p>
          </div>
        </div>
        <div className={styles.tiles}>
          <div><span className={ui.statLabel}>Facturación proyectada</span><strong className={styles.value}>{money(t.projected)}</strong><span className={ui.statHint}>{t.billable} turno{t.billable === 1 ? "" : "s"} confirmado{t.billable === 1 ? "" : "s"} o jugado{t.billable === 1 ? "" : "s"}</span></div>
          <div><span className={ui.statLabel}>Valor de turnos finalizados</span><strong className={styles.value}>{money(t.finishedValue)}</strong><span className={ui.statHint}>{t.finished} terminado{t.finished === 1 ? "" : "s"} · {t.finishedPaidFull} totalmente pagado{t.finishedPaidFull === 1 ? "" : "s"}</span></div>
          <div><span className={ui.statLabel}>Abonado</span><strong className={styles.value}>{money(t.paid)}</strong><span className={ui.statHint}>Señas y pagos registrados de estos turnos</span></div>
          <div><span className={ui.statLabel}>Saldo pendiente</span><strong className={`${styles.value} ${t.due ? styles.due : ""}`}>{money(t.due)}</strong><span className={ui.statHint}>{t.finishedDue ? `${money(t.finishedDue)} de turnos ya terminados` : "Nada terminado sin registrar"}</span></div>
        </div>
        <ul className={styles.facts}>
          {t.pending ? <li>{t.pending} pendiente{t.pending === 1 ? "" : "s"} de confirmación ({money(t.pendingValue)}, no se suman al proyectado)</li> : null}
          <li>{t.closed} cancelada{t.closed === 1 ? "" : "s"}, rechazada{t.closed === 1 ? "" : "s"} o vencida{t.closed === 1 ? "" : "s"}{t.closedPaid ? ` · quedó cobrado ${money(t.closedPaid)}` : ""}</li>
          <li>{t.noShow} inasistencia{t.noShow === 1 ? "" : "s"}{t.noShow ? ` (valor ${money(t.noShowValue)}; cobrado ${money(t.noShowPaid)}; el resto no se cuenta como deuda porque no hay política de cargo)` : ""}</li>
          {t.withoutPrice ? <li>{t.withoutPrice} turno{t.withoutPrice === 1 ? "" : "s"} sin precio definido: no suman</li> : null}
        </ul>

        {rows.length > 1 ? (
          <div className={ui.tableWrap}>
            <table className={`${ui.table} ${ui.tableResponsive}`}>
              <caption className="sr-only">Actividad {period.days > 62 ? "por mes" : "por día"}</caption>
              <thead><tr><th>{period.days > 62 ? "Mes" : "Día"}</th><th style={{ textAlign: "right" }}>Turnos</th><th style={{ textAlign: "right" }}>Proyectado</th><th style={{ textAlign: "right" }}>Finalizado</th><th style={{ textAlign: "right" }}>Abonado</th><th style={{ textAlign: "right" }}>Saldo</th><th aria-hidden className={styles.barCol} /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.day} className={r.billable === 0 ? styles.emptyRow : undefined}>
                    <td data-label={period.days > 62 ? "Mes" : "Día"}>{r.day.length === 10 ? <Link href={href({ periodo: "rango", desde: r.day, hasta: r.day })}>{fmtDay(r.day)}</Link> : fmtDay(r.day)}</td>
                    <td data-label="Turnos" className={ui.num} style={{ textAlign: "right" }}>{r.billable}</td>
                    <td data-label="Proyectado" className={ui.num} style={{ textAlign: "right" }}>{money(r.projected)}</td>
                    <td data-label="Finalizado" className={ui.num} style={{ textAlign: "right" }}>{money(r.finishedValue)}</td>
                    <td data-label="Abonado" className={ui.num} style={{ textAlign: "right" }}>{money(r.paid)}</td>
                    <td data-label="Saldo" className={ui.num} style={{ textAlign: "right" }}>{r.due ? <strong className={styles.due}>{money(r.due)}</strong> : money(0)}</td>
                    <td aria-hidden className={styles.barCol}>
                      <span className={styles.bar} style={{ width: `${Math.round((r.projected / maxProjected) * 100)}%` }}>
                        <span className={styles.barPaid} style={{ width: r.projected ? `${Math.min(100, Math.round((r.paid / r.projected) * 100))}%` : 0 }} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={ui.faint}>La barra muestra el proyectado de cada {period.days > 62 ? "mes" : "día"}; la parte verde es lo abonado.</p>
          </div>
        ) : null}

        {owed.count > 0 ? (
          <div className={styles.owed}>
            <h3>Turnos terminados con saldo sin registrar · {owed.count} · {money(owed.amount)}</h3>
            <p className={ui.faint}>Puede que ya lo hayan pagado en el complejo: si es así, registralo para que los números den bien.</p>
            <ul className={ui.list}>
              {owed.rows.map((r) => (
                <li key={r.id} className={styles.owedRow}>
                  <Link href={`${base}/reservas/${r.id}`} className={styles.owedLink}>
                    <strong>{r.customerName}</strong>
                    <span className={ui.faint}>{formatLocalDateTime(r.startsAt, tz)} · {r.courtName} · saldo {money(r.due)}</span>
                  </Link>
                  <span className={ui.actionsInline}>
                    {canPay ? <SettleBalance action={settleBalanceAction.bind(null, slug, r.id)} due={r.due} currency={tenant.currency} customerName={r.customerName} idempotencyKey={randomUUID()} compact /> : null}
                    <WhatsAppButton slug={slug} bookingId={r.id} name={r.customerName} prefer="saldo" iconOnly />
                  </span>
                </li>
              ))}
            </ul>
            {owed.count > owed.rows.length ? <Link className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} href={`${base}/reservas?finanzas=con-saldo&cuando=anteriores&from=${period.from}&to=${period.to}`}>Ver los {owed.count}<Icon name="chevron" size={16} /></Link> : null}
          </div>
        ) : null}
      </section>

      <section className={`${ui.card} ${styles.section}`} aria-labelledby="cobros">
        <div className={ui.cardHeader}>
          <div>
            <h2 id="cobros">Cobros según fecha de pago</h2>
            <p className={ui.faint}>{periodText}. Dinero registrado en estos días, sea del turno que sea.</p>
          </div>
        </div>
        <div className={styles.tiles}>
          <div><span className={ui.statLabel}>Cobros registrados</span><strong className={styles.value}>{money(f.total)}</strong><span className={ui.statHint}>Neto de devoluciones · {f.movements} movimiento{f.movements === 1 ? "" : "s"}</span></div>
          <div><span className={ui.statLabel}>Señas</span><strong className={styles.value}>{money(f.deposits)}</strong><span className={ui.statHint}>Incluidas en los cobros</span></div>
          <div><span className={ui.statLabel}>Devoluciones</span><strong className={styles.value}>{money(f.refunds)}</strong><span className={ui.statHint}>Hechas por el complejo</span></div>
          <Link href={`${base}/transferencias`} className={styles.tileLink}><span className={ui.statLabel}>Sin verificar (no contabilizado)</span><strong className={styles.value}>{money(f.pendingReview.amount)}</strong><span className={ui.statHint}>{f.pendingReview.count} transferencia(s) informadas</span></Link>
        </div>
        {f.otherCurrencies.length ? (
          <p className={`${ui.alert} ${ui.alertWarn}`}><Icon name="alert" /><span>Hay pagos de reservas en otra moneda que no se suman a los totales: {f.otherCurrencies.map((c) => `${formatMoney(c.total, c.currency)} (${c.count})`).join(" · ")}.</span></p>
        ) : null}
        {f.openIncidents ? (
          <Link href={`${base}/transferencias?estado=incidencias`} className={`${ui.alert} ${ui.alertWarn}`} style={{ textDecoration: "none" }}>
            <Icon name="alert" /><span>{f.openIncidents} incidencia(s) de pago abiertas requieren una resolución.</span>
          </Link>
        ) : null}

        <div className={ui.split} style={{ marginTop: "var(--sp-4)" }}>
          <section aria-labelledby="mov">
            <h3 id="mov">Movimientos</h3>
            {f.payments.length === 0 ? (
              <div className={ui.empty}><Icon name="finance" size={28} /><span>No hay cobros registrados en este período.</span></div>
            ) : (
              <div className={ui.tableWrap}>
                <table className={`${ui.table} ${ui.tableResponsive}`}>
                  <thead><tr><th>Reserva</th><th>Fecha de pago</th><th>Tipo</th><th>Medio</th><th style={{ textAlign: "right" }}>Importe</th></tr></thead>
                  <tbody>
                    {f.payments.map((p) => (
                      <tr key={p.id}>
                        <td data-label="Reserva"><span className={ui.actionsInline}><Link href={`${base}/reservas/${p.booking.id}`}>{p.booking.customerName}</Link><WhatsAppButton slug={slug} bookingId={p.booking.id} name={p.booking.customerName} iconOnly variant="ghost" /></span><span className={ui.cellSub}>{p.booking.code} · turno {formatLocalDateTime(p.booking.startsAt, tz)}{p.note ? ` · ${p.note}` : ""}</span></td>
                        <td data-label="Fecha de pago">{formatLocalDateTime(p.paidAt, tz)}</td>
                        <td data-label="Tipo">{KIND_LABEL[p.kind] ?? p.kind}</td>
                        <td data-label="Medio">{METHOD_LABEL[p.method] ?? p.method}</td>
                        <td data-label="Importe" className={ui.num} style={{ textAlign: "right", color: p.kind === "REFUND" ? "var(--danger)" : undefined }}>{p.kind === "REFUND" ? "−" : ""}{formatMoney(p.amount, p.booking.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {f.pages > 1 ? (
              <nav className={ui.toolbar} aria-label="Páginas de movimientos" style={{ marginTop: "var(--sp-3)" }}>
                {f.page > 1 ? <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={href({ pagina: String(f.page - 1) })}>Anteriores</Link> : null}
                <span className={ui.muted}>Página {f.page} de {f.pages} · {f.totalRows} movimientos</span>
                {f.page < f.pages ? <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={href({ pagina: String(f.page + 1) })}>Siguientes</Link> : null}
              </nav>
            ) : null}
          </section>
          <aside aria-labelledby="medios">
            <h3 id="medios">Por medio de pago</h3>
            {f.byMethod.length === 0 ? <p className={ui.muted}>Sin movimientos.</p> : (
              <dl className={ui.dl}>{f.byMethod.map((m) => (<Fragment key={m.method}><dt>{METHOD_LABEL[m.method] ?? m.method}</dt><dd className={ui.num}>{money(m.amount)}</dd></Fragment>))}</dl>
            )}
          </aside>
        </div>
      </section>
      <p className={ui.faint}>Las dos perspectivas no se suman entre sí: una seña cobrada el lunes para un turno del viernes figura el lunes en «Cobros» y el viernes en «Actividad». No es una contabilidad general ni un control de caja.</p>
    </>
  );
}
