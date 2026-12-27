"use client";

import { DateTime } from "luxon";
import { Fragment, useMemo } from "react";
import { settleBalance } from "@/demo/domain/mutations";
import { PERIOD_LABEL, PERIOD_PRESETS, resolvePeriod } from "@/demo/domain/periods";
import { activityReport, financeReport, finishedWithBalanceReport, KIND_LABEL, METHOD_LABEL } from "@/demo/domain/reports";
import { formatMoney } from "@/modules/booking/pricing";
import { useDemo } from "../_state/DemoProvider";
import { useQuery } from "../_state/useQuery";
import { BASE, Icon, Link, SettleButton, ui, useFmt } from "../_ui/kit";
import { ExportDialog } from "../_ui/ExportDialog";
import { WhatsAppButton } from "../_ui/WhatsApp";
import styles from "../_ui/finance.module.css";

const SPORT_LABEL: Record<string, string> = { FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7", FOOTBALL_11: "Fútbol 11", PADEL: "Pádel" };

/**
 * Finanzas (réplica del módulo real): dos perspectivas que NO se suman entre sí.
 *  1. Actividad según fecha del turno (`activityReport`).  2. Cobros según fecha de pago (`financeReport`).
 * Todo se calcula sobre el estado local; un cambio en Reservas/Transferencias/Pagos se refleja acá al instante.
 */
export function Finanzas() {
  const { view, now, run } = useDemo();
  const [q, setQ] = useQuery();
  const tz = view.tenant.timezone;
  const { dt } = useFmt(tz, view.tenant.currency);
  const money = (c: number) => formatMoney(c, view.tenant.currency);
  const sports = [...new Set(view.courts.map((c) => c.sport))];
  const courtId = view.courts.some((c) => c.id === q.get("cancha")) ? q.get("cancha")! : null;
  const sport = sports.includes(q.get("deporte") as never) ? q.get("deporte")! : null;
  const period = useMemo(() => resolvePeriod({ periodo: q.get("periodo") ?? undefined, desde: q.get("desde") ?? undefined, hasta: q.get("hasta") ?? undefined }, tz, now), [q, tz, now]);
  const filters = { courtId, sport };
  const act = useMemo(() => activityReport(view, period, filters, now), [view, period, courtId, sport, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const owed = useMemo(() => finishedWithBalanceReport(view, period, filters, now, 10), [view, period, courtId, sport, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = Math.max(1, Number(q.get("pagina")) || 1);
  const f = useMemo(() => financeReport(view, period, filters, page), [view, period, courtId, sport, page]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = act.total;
  const rows = act.rows;
  const grouped = act.grouped === "month";
  const maxProjected = Math.max(1, ...rows.map((r) => r.projected));
  const fmtDay = (r: (typeof rows)[number]) => (grouped ? DateTime.fromISO(`${r.key}-01`).setLocale("es-AR").toFormat("LLLL yyyy") : DateTime.fromISO(r.key).setLocale("es-AR").toFormat("ccc d/LL"));
  const periodText = period.from === period.to ? DateTime.fromISO(period.from).setLocale("es-AR").toFormat("cccc d 'de' LLLL") : `${DateTime.fromISO(period.from).toFormat("dd/LL/yyyy")} al ${DateTime.fromISO(period.to).toFormat("dd/LL/yyyy")}`;
  const courtOf = (id: string) => view.courts.find((c) => c.id === id)?.name ?? "";
  const preset = (p: string) => setQ({ periodo: p, desde: null, hasta: null, pagina: null });

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Negocio</p>
          <h1>Finanzas</h1>
          <p className={ui.muted}>Solo se cuenta el dinero que tu equipo registró o verificó. TURNUP no recibe ni retiene dinero.</p>
        </div>
        <ExportDialog view={view} now={now} kind="finanzas" />
      </header>

      <nav className={ui.chips} aria-label="Período">
        {PERIOD_PRESETS.filter((p) => p !== "rango").map((p) => (
          <button key={p} type="button" className={ui.chip} aria-current={period.preset === p ? "page" : undefined} onClick={() => preset(p)}>{PERIOD_LABEL[p]}</button>
        ))}
      </nav>
      <form className={styles.filters} aria-label="Filtros" onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setQ({ periodo: "rango", desde: String(fd.get("desde") ?? ""), hasta: String(fd.get("hasta") ?? ""), cancha: String(fd.get("cancha") ?? ""), deporte: String(fd.get("deporte") ?? ""), pagina: null });
      }}>
        <label className={ui.field}><span className={ui.label}>Desde</span><input className={ui.input} type="date" name="desde" key={period.from} defaultValue={period.from} /></label>
        <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" name="hasta" key={period.to} defaultValue={period.to} /></label>
        {view.courts.length > 1 ? (
          <label className={ui.field}><span className={ui.label}>Cancha</span>
            <select className={ui.select} name="cancha" defaultValue={courtId ?? ""}><option value="">Todas</option>{view.courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        ) : null}
        {sports.length > 1 ? (
          <label className={ui.field}><span className={ui.label}>Deporte</span>
            <select className={ui.select} name="deporte" defaultValue={sport ?? ""}><option value="">Todos</option>{sports.map((s) => <option key={s} value={s}>{SPORT_LABEL[s] ?? s}</option>)}</select></label>
        ) : null}
        <button className={`${ui.button} ${ui.buttonSecondary}`} type="submit">Ver</button>
      </form>
      {period.error ? <p className={`${ui.alert} ${ui.alertWarn}`}>{period.error}</p> : null}

      <section className={`${ui.card} ${styles.section}`} aria-labelledby="actividad" data-testid="fin-actividad" data-tour="fin-activity">
        <div className={ui.cardHeader}>
          <div>
            <h2 id="actividad">Actividad según fecha del turno</h2>
            <p className={ui.faint}>{periodText}{courtId ? ` · ${courtOf(courtId)}` : ""}{sport ? ` · ${SPORT_LABEL[sport] ?? sport}` : ""}. Cuánto generaron los turnos de estos días, se hayan pagado cuando se hayan pagado.</p>
          </div>
        </div>
        <div className={styles.tiles}>
          <div><span className={ui.statLabel}>Facturación proyectada</span><strong className={styles.value} data-testid="fin-projected">{money(t.projected)}</strong><span className={ui.statHint}>{t.billable} turno{t.billable === 1 ? "" : "s"} confirmado{t.billable === 1 ? "" : "s"} o jugado{t.billable === 1 ? "" : "s"}</span></div>
          <div><span className={ui.statLabel}>Valor de turnos finalizados</span><strong className={styles.value} data-testid="fin-finished">{money(t.finishedValue)}</strong><span className={ui.statHint}>{t.finished} terminado{t.finished === 1 ? "" : "s"} · {t.finishedPaidFull} totalmente pagado{t.finishedPaidFull === 1 ? "" : "s"}</span></div>
          <div><span className={ui.statLabel}>Abonado</span><strong className={styles.value} data-testid="fin-paid">{money(t.paid)}</strong><span className={ui.statHint}>Señas y pagos registrados de estos turnos</span></div>
          <div><span className={ui.statLabel}>Saldo pendiente</span><strong className={`${styles.value} ${t.due ? styles.due : ""}`} data-testid="fin-due">{money(t.due)}</strong><span className={ui.statHint}>{t.finishedDue ? `${money(t.finishedDue)} de turnos ya terminados` : "Nada terminado sin registrar"}</span></div>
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
              <caption className="sr-only">Actividad {grouped ? "por mes" : "por día"}</caption>
              <thead><tr><th>{grouped ? "Mes" : "Día"}</th><th style={{ textAlign: "right" }}>Turnos</th><th style={{ textAlign: "right" }}>Proyectado</th><th style={{ textAlign: "right" }}>Finalizado</th><th style={{ textAlign: "right" }}>Abonado</th><th style={{ textAlign: "right" }}>Saldo</th><th aria-hidden className={styles.barCol} /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className={r.billable === 0 ? styles.emptyRow : undefined}>
                    <td data-label={grouped ? "Mes" : "Día"}>{!grouped ? <button type="button" className={ui.linkButton} onClick={() => setQ({ periodo: "rango", desde: r.key, hasta: r.key, pagina: null })}>{fmtDay(r)}</button> : fmtDay(r)}</td>
                    <td data-label="Turnos" className={ui.num} style={{ textAlign: "right" }}>{r.billable}</td>
                    <td data-label="Proyectado" className={ui.num} style={{ textAlign: "right" }}>{money(r.projected)}</td>
                    <td data-label="Finalizado" className={ui.num} style={{ textAlign: "right" }}>{money(r.finishedValue)}</td>
                    <td data-label="Abonado" className={ui.num} style={{ textAlign: "right" }}>{money(r.paid)}</td>
                    <td data-label="Saldo" className={ui.num} style={{ textAlign: "right" }}>{r.due ? <strong className={styles.due}>{money(r.due)}</strong> : money(0)}</td>
                    <td aria-hidden className={styles.barCol}><span className={styles.bar} style={{ width: `${Math.round((r.projected / maxProjected) * 100)}%` }}><span className={styles.barPaid} style={{ width: r.projected ? `${Math.min(100, Math.round((r.paid / r.projected) * 100))}%` : 0 }} /></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={ui.faint}>La barra muestra el proyectado de cada {grouped ? "mes" : "día"}; la parte verde es lo abonado.</p>
          </div>
        ) : null}

        {owed.count > 0 ? (
          <div className={styles.owed} data-testid="fin-owed">
            <h3>Turnos terminados con saldo sin registrar · {owed.count} · {money(owed.amount)}</h3>
            <p className={ui.faint}>Puede que ya lo hayan pagado en el complejo: si es así, registralo para que los números den bien.</p>
            <ul className={ui.list}>
              {owed.rows.map(({ booking: b, due }) => (
                <li key={b.id} className={styles.owedRow}>
                  <Link href={`${BASE}/reservas/${b.id}`} className={styles.owedLink}>
                    <strong>{b.customerName}</strong>
                    <span className={ui.faint}>{dt(b.startsAt)} · {courtOf(b.courtId)} · saldo {money(due)}</span>
                  </Link>
                  <span className={ui.actionsInline}>
                    <SettleButton due={due} currency={b.currency} customerName={b.customerName} compact onSettle={async (method, exp) => {
                      const r = await run((ov, v, ctx) => settleBalance(ov, v, ctx, b.id, method, exp), `Saldo de ${b.customerName} registrado.`);
                      return r.ok ? null : r.error;
                    }} />
                    <WhatsAppButton bookingId={b.id} name={b.customerName} prefer="saldo" iconOnly />
                  </span>
                </li>
              ))}
            </ul>
            {owed.count > owed.rows.length ? <Link className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} href={`${BASE}/reservas?finanzas=con-saldo&cuando=anteriores&from=${period.from}&to=${period.to}`}>Ver los {owed.count}<Icon name="chevron" size={16} /></Link> : null}
          </div>
        ) : null}
      </section>

      <section className={`${ui.card} ${styles.section}`} aria-labelledby="cobros" data-testid="fin-cobros" data-tour="fin-cash">
        <div className={ui.cardHeader}>
          <div>
            <h2 id="cobros">Cobros según fecha de pago</h2>
            <p className={ui.faint}>{periodText}. Dinero registrado en estos días, sea del turno que sea.</p>
          </div>
        </div>
        <div className={styles.tiles}>
          <div><span className={ui.statLabel}>Cobros registrados</span><strong className={styles.value} data-testid="fin-collected">{money(f.total)}</strong><span className={ui.statHint}>Neto de devoluciones · {f.movements} movimiento{f.movements === 1 ? "" : "s"}</span></div>
          <div><span className={ui.statLabel}>Señas</span><strong className={styles.value} data-testid="fin-deposits">{money(f.deposits)}</strong><span className={ui.statHint}>Incluidas en los cobros</span></div>
          <div><span className={ui.statLabel}>Devoluciones</span><strong className={styles.value}>{money(f.refunds)}</strong><span className={ui.statHint}>Hechas por el complejo</span></div>
          <Link href={`${BASE}/transferencias`} className={styles.tileLink}><span className={ui.statLabel}>Sin verificar (no contabilizado)</span><strong className={styles.value} data-testid="fin-unverified">{money(f.pendingReviewAmount)}</strong><span className={ui.statHint}>{f.pendingReviewCount} transferencia(s) informadas</span></Link>
        </div>
        {f.otherCurrencies.length ? (
          <p className={`${ui.alert} ${ui.alertWarn}`}><Icon name="alert" /><span>Hay pagos de reservas en otra moneda que no se suman a los totales: {f.otherCurrencies.map((c) => `${formatMoney(c.collected, c.currency)}`).join(" · ")}.</span></p>
        ) : null}
        {f.openIncidents ? (
          <Link href={`${BASE}/transferencias?estado=incidencias`} className={`${ui.alert} ${ui.alertWarn}`} style={{ textDecoration: "none" }}>
            <Icon name="alert" /><span>{f.openIncidents} incidencia(s) de pago abiertas requieren una resolución.</span>
          </Link>
        ) : null}

        <div className={ui.stack} style={{ marginTop: "var(--sp-4)" }}>
          <section aria-labelledby="mov" data-tour="fin-movements">
            <h3 id="mov">Movimientos</h3>
            {f.items.length === 0 ? (
              <div className={ui.empty}><Icon name="finance" size={28} /><span>No hay cobros registrados en este período.</span></div>
            ) : (
              <div className={ui.tableWrap}>
                <table className={`${ui.table} ${ui.tableResponsive}`} data-testid="fin-movements">
                  <thead><tr><th>Reserva</th><th>Fecha de pago</th><th>Tipo</th><th>Medio</th><th style={{ textAlign: "right" }}>Importe</th></tr></thead>
                  <tbody>
                    {f.items.map(({ payment: p, booking: b }) => (
                      <tr key={p.id}>
                        <td data-label="Reserva"><Link href={`${BASE}/reservas/${b.id}`}>{b.customerName}</Link><span className={ui.cellSub}>{b.code} · turno {dt(b.startsAt)}{p.note ? ` · ${p.note}` : ""}</span></td>
                        <td data-label="Fecha de pago">{dt(p.paidAt)}</td>
                        <td data-label="Tipo">{KIND_LABEL[p.kind]}</td>
                        <td data-label="Medio">{METHOD_LABEL[p.method]}</td>
                        <td data-label="Importe" className={ui.num} style={{ textAlign: "right", color: p.kind === "REFUND" ? "var(--danger)" : undefined }}>{p.kind === "REFUND" ? "−" : ""}{formatMoney(p.amount, b.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {f.pages > 1 ? (
              <nav className={ui.toolbar} aria-label="Páginas de movimientos" style={{ marginTop: "var(--sp-3)" }}>
                {f.page > 1 ? <button type="button" className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} onClick={() => setQ({ pagina: String(f.page - 1) })}>Anteriores</button> : null}
                <span className={ui.muted}>Página {f.page} de {f.pages} · {f.movements} movimientos</span>
                {f.page < f.pages ? <button type="button" className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} onClick={() => setQ({ pagina: String(f.page + 1) })}>Siguientes</button> : null}
              </nav>
            ) : null}
          </section>
          <aside aria-labelledby="medios">
            <h3 id="medios">Por medio de pago</h3>
            {f.byMethod.length === 0 ? <p className={ui.muted}>Sin movimientos.</p> : (
              <dl className={ui.dl}>{f.byMethod.map((m) => (<Fragment key={m.method}><dt>{METHOD_LABEL[m.method]}</dt><dd className={ui.num}>{money(m.amount)}</dd></Fragment>))}</dl>
            )}
          </aside>
        </div>
      </section>
      <p className={ui.faint}>Las dos perspectivas no se suman entre sí: una seña cobrada el lunes para un turno del viernes figura el lunes en «Cobros» y el viernes en «Actividad». No es una contabilidad general ni un control de caja. Todo es dinero ficticio de la demostración.</p>
    </>
  );
}
