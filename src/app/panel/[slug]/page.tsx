import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { SettleBalance } from "@/components/payments/SettleBalance";
import { Icon } from "@/components/shell/icons";
import { BookingStates } from "@/components/status/BookingStates";
import { StatusBadge } from "@/components/status/StatusBadge";
import ui from "@/components/ui.module.css";
import { requireTenantPage } from "@/lib/auth/page";
import { WhatsAppButton } from "@/components/whatsapp/WhatsAppButton";
import { formatMoney } from "@/modules/booking/pricing";
import { canSettle } from "@/modules/booking/states";
import { formatLocalDateTime, formatLocalTime, localMidnight, minutesToHHMM } from "@/modules/booking/time";
import { getActivity, listFinishedWithBalance } from "@/modules/dashboard/activity";
import { getDashboard } from "@/modules/dashboard/queries";
import { hasPermission } from "@/modules/access/authorize";
import { panelBadges } from "@/modules/inbox/service";
import { getOnboarding } from "@/modules/tenant/onboarding";
import { settleBalanceAction } from "./actions";
import { actionLabel } from "./labels";
import styles from "./dashboard.module.css";

export const metadata: Metadata = { title: "Inicio" };

/**
 * Inicio: qué está pasando HOY en el complejo, en una pantalla.
 *  - Operación (todo el equipo): turnos del día, en curso, finalizados, pendientes y transferencias.
 *  - Plata del día (dueño y administrador): proyectado, finalizado, abonado y saldo, según la fecha
 *    del turno. "Finalizado" sale del reloj; nunca se asume que algo se cobró.
 *  - Recordatorio discreto de turnos terminados con saldo sin registrar (últimos 30 días).
 */
export default async function DashboardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await requireTenantPage(slug, "booking.read");
  if (!access) notFound();
  const { tenant, user, role } = access;
  const tz = tenant.timezone;
  const now = new Date();
  const canMoney = hasPermission(role, "stats.read");
  const canPay = hasPermission(role, "payment.record");
  const [d, badges] = await Promise.all([getDashboard(access.ctx, tz, now), panelBadges(access.ctx)]);
  const [activity, owed, onboarding] = await Promise.all([
    canMoney ? getActivity(access.ctx, tz, { from: d.today, to: d.today }, {}, now) : null,
    canPay ? listFinishedWithBalance(access.ctx, tz, { sinceDays: 30 }, {}, now, 5) : null,
    hasPermission(role, "tenant.settings") ? getOnboarding(access.ctx) : null,
  ]);
  const label = localMidnight(d.today, tz)!.setLocale("es-AR").toFormat("cccc d 'de' LLLL");
  const base = `/panel/${slug}`;
  const money = (c: number) => formatMoney(c, tenant.currency);
  const t = activity?.totals;
  // "Para contactar": solicitudes que esperan algo del jugador y turnos terminados con saldo.
  const attention = [
    ...d.attention.map((a) => ({
      id: a.id, name: a.customerName, court: a.court.name, when: formatLocalDateTime(a.startsAt, tz),
      reason: a.paymentStatus === "TRANSFER_REPORTED" ? "Transferencia informada, por verificar" : a.paymentStatus === "AWAITING_TRANSFER" ? `Esperando la seña (vence ${formatLocalTime(a.expiresAt!, tz)})` : "Pendiente de confirmación",
      prefer: a.paymentStatus === "AWAITING_TRANSFER" ? "sena-recordatorio" : "recibida",
      tone: "info" as const,
    })),
    ...(owed?.rows ?? []).map((o) => ({
      id: o.id, name: o.customerName, court: o.courtName, when: formatLocalDateTime(o.startsAt, tz),
      reason: `Saldo ${money(o.due)} · turno terminado`, prefer: "saldo", tone: "due" as const,
    })),
  ];

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>{label}</p>
          <h1>Hola, {user.name.split(" ")[0]}</h1>
        </div>
        <div className={ui.row}>
          <Link href={`${base}/calendario?nueva=1`} className={ui.button}><Icon name="plus" />Nueva reserva</Link>
          <Link href={`${base}/calendario`} className={`${ui.button} ${ui.buttonSecondary}`}><Icon name="calendar" />Calendario</Link>
        </div>
      </header>

      <div className={ui.stack}>
        {badges.transfers > 0 ? (
          <Link href={`${base}/transferencias`} className={`${ui.alert} ${ui.alertWarn} ${styles.callout}`}>
            <Icon name="transfer" size={20} />
            <span><strong>{badges.transfers} transferencia{badges.transfers === 1 ? "" : "s"} por verificar.</strong> Revisá tu cuenta y confirmá o rechazá antes de que venza el plazo.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}
        {badges.incidents > 0 ? (
          <Link href={`${base}/transferencias?estado=incidencias`} className={`${ui.alert} ${ui.alertError} ${styles.callout}`}>
            <Icon name="alert" size={20} />
            <span><strong>{badges.incidents} incidencia{badges.incidents === 1 ? "" : "s"} de pago sin resolver.</strong> Registrá cómo se resolvió cada una.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}
        {d.totals.pendingUpcoming > 0 ? (
          <Link href={`${base}/reservas?status=PENDING`} className={`${ui.alert} ${ui.alertInfo} ${styles.callout}`}>
            <Icon name="tasks" size={20} />
            <span><strong>{d.totals.pendingUpcoming} solicitud{d.totals.pendingUpcoming === 1 ? "" : "es"} pendiente{d.totals.pendingUpcoming === 1 ? "" : "s"} de confirmación.</strong> Si no las aprobás a tiempo, vencen solas.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}
        {owed && owed.count > 0 ? (
          <Link href={`${base}/reservas?finanzas=con-saldo&cuando=anteriores`} className={`${ui.alert} ${styles.callout} ${styles.owed}`}>
            <Icon name="wallet" size={20} />
            <span><strong>{owed.count} turno{owed.count === 1 ? "" : "s"} terminado{owed.count === 1 ? "" : "s"} con saldo sin registrar ({money(owed.amount)}).</strong> Si ya lo cobraste en el complejo, registralo para que tus números den bien.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}
        {onboarding && !onboarding.finished ? (
          <Link href={`${base}/bienvenida`} className={`${ui.alert} ${styles.callout}`}>
            <Icon name="tasks" size={20} />
            <span><strong>Puesta en marcha: {onboarding.completed} de 7 pasos.</strong> Siguiente: {onboarding.steps.find((s) => s.n === onboarding.current)?.title}.</span>
            <Icon name="chevron" />
          </Link>
        ) : null}

        <section className={styles.tiles3} aria-label="Turnos de hoy">
          <Link href={`${base}/calendario`} className={ui.statTile}>
            <span className={ui.statLabel}>Turnos de hoy</span>
            <span className={ui.statValue}>{d.totals.today}</span>
            <span className={ui.statHint}>{d.totals.inProgressToday} en curso · {d.totals.finishedToday} finalizados · {d.totals.pendingToday} pendientes</span>
          </Link>
          <Link href={`${base}/transferencias`} className={`${ui.statTile} ${badges.transfers ? ui.statTileAlert : ""}`}>
            <span className={ui.statLabel}>Transferencias por verificar</span>
            <span className={ui.statValue}>{badges.transfers}</span>
            <span className={ui.statHint}>Informadas por jugadores</span>
          </Link>
          <Link href={`${base}/reservas?status=PENDING`} className={ui.statTile}>
            <span className={ui.statLabel}>Pendientes de confirmación</span>
            <span className={ui.statValue}>{d.totals.pendingUpcoming}</span>
            <span className={ui.statHint}>{d.totals.expired7d} vencidas en 7 días</span>
          </Link>
        </section>

        {t ? (
          <section aria-labelledby="plata" className={ui.card}>
            <div className={ui.cardHeader}>
              <h2 id="plata">Plata de hoy</h2>
              <Link href={`${base}/finanzas?periodo=hoy`} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`}>Ver en Finanzas<Icon name="chevron" size={16} /></Link>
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
        ) : null}

        {attention.length > 0 ? (
          <section className={ui.card} aria-labelledby="atencion">
            <div className={ui.cardHeader}>
              <h2 id="atencion">Para contactar</h2>
              <span className={ui.faint}>El mensaje sugerido depende de cada caso</span>
            </div>
            <ul className={ui.list}>
              {attention.map((a) => (
                <li key={a.id} className={styles.rowWithAction}>
                  <Link href={`${base}/reservas/${a.id}`} className={ui.listRow}>
                    <span className={ui.listMain}>
                      <strong>{a.name}</strong>
                      <span className={ui.faint}>{a.when} · {a.court}</span>
                    </span>
                    <span className={a.tone === "due" ? styles.attentionDue : ui.faint}>{a.reason}</span>
                  </Link>
                  <WhatsAppButton slug={slug} bookingId={a.id} name={a.name} prefer={a.prefer} iconOnly />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className={ui.split}>
          <section aria-labelledby="agenda">
            <div className={ui.cardHeader}>
              <h2 id="agenda">Agenda de hoy</h2>
              <Link href={`${base}/calendario`} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`}>Ver calendario<Icon name="chevron" size={16} /></Link>
            </div>
            {d.agenda.length === 0 ? (
              <div className={ui.empty}><Icon name="calendar" size={28} /><span>No hay turnos para hoy.</span><Link className={`${ui.button} ${ui.buttonSmall}`} href={`${base}/calendario?nueva=1`}>Cargar una reserva</Link></div>
            ) : (
              <ul className={ui.list}>
                {d.agenda.map((b) => {
                  return (
                    <li key={b.id} className={`${styles.agendaRow} ${b.state === "FINISHED" && !canSettle(b.money) ? styles.past : ""}`}>
                      <Link href={`${base}/reservas/${b.id}`} className={styles.agendaLink}>
                        <span className={styles.time}>{formatLocalTime(b.startsAt, tz)}<small>{formatLocalTime(b.endsAt, tz)}</small></span>
                        <span className={ui.listMain}>
                          <strong>{b.customerName}</strong>
                          <span className={ui.faint}>{b.court.name} · {b.code}</span>
                        </span>
                      </Link>
                      <div className={styles.agendaSide}>
                        <BookingStates state={b.state} paymentStatus={b.paymentStatus} money={b.money} currency={b.currency} compact />
                        <div className={styles.agendaActions}>
                          {canPay && canSettle(b.money) ? (
                            <SettleBalance action={settleBalanceAction.bind(null, slug, b.id)} due={b.money.due!} currency={b.currency} customerName={b.customerName} idempotencyKey={randomUUID()} compact />
                          ) : null}
                          <WhatsAppButton slug={slug} bookingId={b.id} name={b.customerName} iconOnly />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className={ui.cardHeader} style={{ marginTop: "var(--sp-8)" }}>
              <h2 id="proximos">Próximos días</h2>
              <Link href={`${base}/reservas?cuando=proximas`} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`}>Todas las próximas<Icon name="chevron" size={16} /></Link>
            </div>
            {d.upcoming.length === 0 ? (
              <div className={ui.empty}><span>No hay reservas en los próximos días.</span></div>
            ) : (
              <ul className={ui.list} aria-labelledby="proximos">
                {d.upcoming.slice(0, 6).map((b) => (
                  <li key={b.id} className={styles.rowWithAction}>
                    <Link href={`${base}/reservas/${b.id}`} className={ui.listRow}>
                      <span className={ui.listMain}>
                        <strong>{b.customerName}</strong>
                        <span className={ui.faint}>{formatLocalDateTime(b.startsAt, tz)} · {b.court.name}</span>
                      </span>
                      <StatusBadge status={b.status} paymentStatus={b.paymentStatus} />
                    </Link>
                    <WhatsAppButton slug={slug} bookingId={b.id} name={b.customerName} iconOnly />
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
                        <span className={o.now.current ? styles.busyNow : o.now.openNow ? styles.freeNow : ui.faint}>
                          {o.now.current ? "En uso" : o.now.openNow ? "Libre" : "Cerrada"}
                        </span>
                      </div>
                      <span className={ui.faint}>
                        {o.now.current
                          ? `${o.now.current.customerName} hasta las ${formatLocalTime(o.now.current.endsAt, tz)}`
                          : o.now.next
                            ? `Próximo turno a las ${formatLocalTime(o.now.next.startsAt, tz)}`
                            : o.now.opensLaterMinute !== null
                              ? `Abre a las ${minutesToHHMM(o.now.opensLaterMinute % 1440)}`
                              : o.now.openNow ? "Sin más turnos hoy" : "Sin horario por hoy"}
                      </span>
                      <div className={styles.bar} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={o.pct ?? 0} aria-label={`Ocupación de hoy en ${o.name}: ${o.pct ?? 0}%`}><span style={{ width: `${o.pct ?? 0}%` }} /></div>
                      <span className={ui.faint}>{o.pct === null ? "Cerrada hoy" : `Ocupación de hoy ${o.pct}%`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {canMoney ? (
              <details className={`${ui.card} ${ui.details}`}>
                <summary>Actividad reciente del equipo</summary>
                {d.activity.length === 0 ? <p className={ui.muted}>Sin actividad todavía.</p> : (
                  <ul className={styles.activity}>
                    {d.activity.map((a) => (
                      <li key={a.id}>
                        <Link href={`${base}/reservas/${a.entityId}`}>{actionLabel(a.action)}</Link>
                        <span className={ui.faint}>{a.actorType === "PUBLIC" ? "Jugador" : a.actorType === "SYSTEM" ? "Sistema" : "Equipo"} · {formatLocalDateTime(a.createdAt, tz)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            ) : null}
          </aside>
        </div>
        <p className={ui.faint}>TURNUP no cobra ni recibe dinero: las señas por transferencia van directo a tu cuenta y vos las verificás.</p>
      </div>
    </>
  );
}
