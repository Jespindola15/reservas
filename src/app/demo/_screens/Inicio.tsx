"use client";

import { BookingStates } from "@/components/status/BookingStates";
import { StatusBadge } from "@/components/status/StatusBadge";
import { canSettle } from "@/modules/booking/states";
import { localMidnight, minutesToHHMM } from "@/modules/booking/time";
import { getDashboardView } from "@/demo/domain/selectors";
import { settleBalance } from "@/demo/domain/mutations";
import { useDemo } from "../_state/DemoProvider";
import styles from "../_ui/dashboard.module.css";
import { activityLabel } from "./labels";
import { BASE, Icon, Link, ui, SettleButton, useFmt } from "../_ui/kit";

/** Inicio: qué pasa HOY en el complejo. Mismos indicadores y definiciones que el panel real, calculados sobre el estado local. */
export function Inicio() {
  const { view, now, run } = useDemo();
  const tz = view.tenant.timezone;
  const { money, dt, tm } = useFmt(tz, view.tenant.currency);
  const d = getDashboardView(view, now);
  const t = d.activity;
  const label = localMidnight(d.today, tz)!.setLocale("es-AR").toFormat("cccc d 'de' LLLL");
  const courtName = (id: string) => view.courts.find((c) => c.id === id)?.name ?? "";
  const attention = [
    ...d.attention.map((a) => ({
      id: a.id, name: a.customerName, court: courtName(a.courtId), when: dt(a.startsAt),
      reason: a.paymentStatus === "TRANSFER_REPORTED" ? "Transferencia informada, por verificar" : a.paymentStatus === "AWAITING_TRANSFER" ? `Esperando la seña (vence ${tm(a.expiresAt!)})` : "Pendiente de confirmación", tone: "info" as const,
    })),
    ...d.owed.rows.map((o) => ({ id: o.booking.id, name: o.booking.customerName, court: courtName(o.booking.courtId), when: dt(o.booking.startsAt), reason: `Saldo ${money(o.due)} · turno terminado`, tone: "due" as const })),
  ];
  const settle = async (id: string, method: Parameters<typeof settleBalance>[4], expected: number) => {
    const r = await run((ov, v, c) => settleBalance(ov, v, c, id, method, expected), "Saldo registrado: la reserva quedó totalmente pagada.");
    return r.ok ? null : r.error;
  };

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>{label}</p>
          <h1>Hola, Valentina</h1>
        </div>
        <div className={ui.row}>
          <Link href={`${BASE}/calendario?nueva=1`} className={ui.button}><Icon name="plus" />Nueva reserva</Link>
          <Link href={`${BASE}/calendario`} className={`${ui.button} ${ui.buttonSecondary}`}><Icon name="calendar" />Calendario</Link>
        </div>
      </header>

      <div className={ui.stack}>
        {d.totals.pendingUpcoming > 0 ? (
          <Link href={`${BASE}/reservas?status=PENDING`} className={`${ui.alert} ${ui.alertInfo} ${styles.callout}`}>
            <Icon name="tasks" size={20} />
            <span><strong>{d.totals.pendingUpcoming} solicitud{d.totals.pendingUpcoming === 1 ? "" : "es"} pendiente{d.totals.pendingUpcoming === 1 ? "" : "s"} de confirmación.</strong> Si no las aprobás a tiempo, vencen solas.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}
        {d.owed.count > 0 ? (
          <Link href={`${BASE}/reservas?finanzas=con-saldo&cuando=anteriores`} className={`${ui.alert} ${styles.callout} ${styles.owed}`}>
            <Icon name="wallet" size={20} />
            <span><strong>{d.owed.count} turno{d.owed.count === 1 ? "" : "s"} terminado{d.owed.count === 1 ? "" : "s"} con saldo sin registrar ({money(d.owed.amount)}).</strong> Si ya lo cobraste en el complejo, registralo para que tus números den bien.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}

        <section className={styles.tiles3} aria-label="Turnos de hoy" data-tour="dash-kpis">
          <Link href={`${BASE}/calendario`} className={ui.statTile}>
            <span className={ui.statLabel}>Turnos de hoy</span>
            <span className={ui.statValue}>{d.totals.today}</span>
            <span className={ui.statHint}>{d.totals.inProgressToday} en curso · {d.totals.finishedToday} finalizados · {d.totals.pendingToday} pendientes</span>
          </Link>
          <Link href={`${BASE}/transferencias`} className={ui.statTile}>
            <span className={ui.statLabel}>Transferencias por verificar</span>
            <span className={ui.statValue}>0</span>
            <span className={ui.statHint}>Informadas por jugadores</span>
          </Link>
          <Link href={`${BASE}/reservas?status=PENDING`} className={ui.statTile}>
            <span className={ui.statLabel}>Pendientes de confirmación</span>
            <span className={ui.statValue}>{d.totals.pendingUpcoming}</span>
            <span className={ui.statHint}>{d.totals.expired7d} vencidas en 7 días</span>
          </Link>
        </section>

        <section aria-labelledby="plata" className={ui.card} data-tour="dash-money">
          <div className={ui.cardHeader}>
            <h2 id="plata">Plata de hoy</h2>
            <Link href={`${BASE}/finanzas`} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`}>Ver en Finanzas<Icon name="chevron" size={16} /></Link>
          </div>
          <div className={styles.moneyGrid}>
            <div><span className={ui.statLabel}>Facturación proyectada</span><strong className={styles.moneyValue}>{money(t.projected)}</strong><span className={ui.statHint}>{t.billable} turno{t.billable === 1 ? "" : "s"} confirmado{t.billable === 1 ? "" : "s"}{t.withoutPrice ? ` · ${t.withoutPrice} sin precio` : ""}</span></div>
            <div><span className={ui.statLabel}>Turnos finalizados</span><strong className={styles.moneyValue}>{money(t.finishedValue)}</strong><span className={ui.statHint}>{t.finished} de {t.billable} terminados</span></div>
            <div><span className={ui.statLabel}>Abonado</span><strong className={styles.moneyValue}>{money(t.paid)}</strong><span className={ui.statHint}>Señas y pagos registrados de estos turnos</span></div>
            <div><span className={ui.statLabel}>Saldo pendiente</span><strong className={`${styles.moneyValue} ${t.due ? styles.dueValue : ""}`}>{money(t.due)}</strong><span className={ui.statHint}>{t.finishedDue ? `${money(t.finishedDue)} de turnos ya terminados` : "Nada vencido sin registrar"}</span></div>
          </div>
          {t.noShow || t.closed ? (
            <p className={ui.faint} style={{ marginTop: "var(--sp-3)" }}>
              {t.noShow ? `${t.noShow} inasistencia${t.noShow === 1 ? "" : "s"} (cobrado ${money(t.noShowPaid)}; el resto no se cuenta como deuda)` : ""}
              {t.noShow && t.closed ? " · " : ""}
              {t.closed ? `${t.closed} cancelada${t.closed === 1 ? "" : "s"} o vencida${t.closed === 1 ? "" : "s"}${t.closedPaid ? ` (cobrado ${money(t.closedPaid)})` : ""}` : ""}
            </p>
          ) : null}
        </section>

        {attention.length > 0 ? (
          <section className={ui.card} aria-labelledby="atencion">
            <div className={ui.cardHeader}><h2 id="atencion">Para contactar</h2><span className={ui.faint}>Datos de contacto ficticios: la demo no envía mensajes</span></div>
            <ul className={ui.list}>
              {attention.map((a) => (
                <li key={a.id} className={styles.rowWithAction}>
                  <Link href={`${BASE}/reservas/${a.id}`} className={ui.listRow}>
                    <span className={ui.listMain}><strong>{a.name}</strong><span className={ui.faint}>{a.when} · {a.court}</span></span>
                    <span className={a.tone === "due" ? styles.attentionDue : ui.faint}>{a.reason}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className={ui.split}>
          <section aria-labelledby="agenda">
            <div className={ui.cardHeader}>
              <h2 id="agenda">Agenda de hoy</h2>
              <Link href={`${BASE}/calendario`} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`}>Ver calendario<Icon name="chevron" size={16} /></Link>
            </div>
            {d.agenda.length === 0 ? (
              <div className={ui.empty}><Icon name="calendar" size={28} /><span>No hay turnos para hoy.</span><Link className={`${ui.button} ${ui.buttonSmall}`} href={`${BASE}/calendario?nueva=1`}>Cargar una reserva</Link></div>
            ) : (
              <ul className={ui.list}>
                {d.agenda.map(({ booking: b, state, money: m }) => (
                  <li key={b.id} className={`${styles.agendaRow} ${state === "FINISHED" && !canSettle(m) ? styles.past : ""}`}>
                    <Link href={`${BASE}/reservas/${b.id}`} className={styles.agendaLink}>
                      <span className={styles.time}>{tm(b.startsAt)}<small>{tm(b.endsAt)}</small></span>
                      <span className={ui.listMain}><strong>{b.customerName}</strong><span className={ui.faint}>{courtName(b.courtId)} · {b.code}</span></span>
                    </Link>
                    <div className={styles.agendaSide}>
                      <BookingStates state={state} paymentStatus={b.paymentStatus} money={m} currency={b.currency} compact />
                      <div className={styles.agendaActions}>
                        {canSettle(m) ? <SettleButton due={m.due!} currency={b.currency} customerName={b.customerName} onSettle={(method, exp) => settle(b.id, method, exp)} compact /> : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className={ui.cardHeader} style={{ marginTop: "var(--sp-8)" }}>
              <h2 id="proximos">Próximos días</h2>
              <Link href={`${BASE}/reservas?cuando=proximas`} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`}>Todas las próximas<Icon name="chevron" size={16} /></Link>
            </div>
            {d.upcoming.length === 0 ? <div className={ui.empty}><span>No hay reservas en los próximos días.</span></div> : (
              <ul className={ui.list} aria-labelledby="proximos">
                {d.upcoming.slice(0, 6).map((b) => (
                  <li key={b.id} className={styles.rowWithAction}>
                    <Link href={`${BASE}/reservas/${b.id}`} className={ui.listRow}>
                      <span className={ui.listMain}><strong>{b.customerName}</strong><span className={ui.faint}>{dt(b.startsAt)} · {courtName(b.courtId)}</span></span>
                      <StatusBadge status={b.status} paymentStatus={b.paymentStatus} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className={ui.stack}>
            <section className={ui.card} aria-labelledby="canchas">
              <div className={ui.cardHeader}><h2 id="canchas">Canchas ahora</h2></div>
              {d.occupancy.length === 0 ? <p className={ui.muted}>No hay canchas activas.</p> : (
                <ul className={styles.occList}>
                  {d.occupancy.map((o) => (
                    <li key={o.id}>
                      <div className={ui.spread}>
                        <strong>{o.name}</strong>
                        <span className={o.now.current ? styles.busyNow : o.now.openNow ? styles.freeNow : ui.faint}>{o.now.current ? "En uso" : o.now.openNow ? "Libre" : "Cerrada"}</span>
                      </div>
                      <span className={ui.faint}>
                        {o.now.current ? `${o.now.current.customerName} hasta las ${tm(o.now.current.endsAt)}`
                          : o.now.next ? `Próximo turno a las ${tm(o.now.next.startsAt)}`
                            : o.now.opensLaterMinute !== null ? `Abre a las ${minutesToHHMM(o.now.opensLaterMinute % 1440)}`
                              : o.now.openNow ? "Sin más turnos hoy" : "Sin horario por hoy"}
                      </span>
                      <div className={styles.bar} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={o.pct ?? 0} aria-label={`Ocupación de hoy en ${o.name}: ${o.pct ?? 0}%`}><span style={{ width: `${o.pct ?? 0}%` }} /></div>
                      <span className={ui.faint}>{o.pct === null ? "Cerrada hoy" : `Ocupación de hoy ${o.pct}%`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <details className={`${ui.card} ${ui.details}`}>
              <summary>Actividad reciente del equipo</summary>
              {d.recent.length === 0 ? <p className={ui.muted}>Sin actividad todavía.</p> : (
                <ul className={styles.activity}>
                  {d.recent.map((b) => (
                    <li key={b.id}>
                      <Link href={`${BASE}/reservas/${b.id}`}>{activityLabel(b.status)}</Link>
                      <span className={ui.faint}>{b.source === "ONLINE" ? "Jugador" : "Equipo"} · {dt(b.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </aside>
        </div>
        <p className={ui.faint}>TURNUP no cobra ni recibe dinero: las señas por transferencia van directo a tu cuenta y vos las verificás.</p>
      </div>
    </>
  );
}
