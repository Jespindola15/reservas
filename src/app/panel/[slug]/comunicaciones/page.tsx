import type { Metadata } from "next";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import ui from "@/components/ui.module.css";
import { ShareAvailability } from "@/components/availability/ShareAvailability";
import { WhatsAppButton } from "@/components/whatsapp/WhatsAppButton";
import { requireTenantPage } from "@/lib/auth/page";
import { hasPermission } from "@/modules/access/authorize";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime, todayIn } from "@/modules/booking/time";
import { listCourtsAdmin } from "@/modules/courts/service";
import { MESSAGE_KINDS, MESSAGE_LABEL, type MessageKind } from "@/modules/messaging/booking-messages";
import {
  EVENT_STATUS_LABEL, EVENT_STATUSES, HISTORY_PAGE_SIZE, historyFiltersSchema, listContactQueue, listMessageEvents, QUEUE_LABEL, QUEUE_PAGE_SIZE, QUEUE_TYPES, queueFiltersSchema, type EventStatus,
} from "@/modules/messaging/communications";
import styles from "./comms.module.css";

export const metadata: Metadata = { title: "Comunicaciones" };

type SP = { ver?: string; desde?: string; hasta?: string; cancha?: string; tipo?: string; estado?: string; page?: string };

/**
 * Centro de comunicaciones (V2 etapa F): a quién conviene escribir y qué se hizo.
 * El historial distingue copiado, WhatsApp abierto y marcado a mano como enviado: abrir WhatsApp
 * nunca se presenta como un envío. No se guarda el texto ni el teléfono.
 */
export default async function CommsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const access = await requireTenantPage(slug, "booking.read");
  if (!access) notFound();
  const { ctx, tenant, role } = access;
  const tz = tenant.timezone;
  const history = sp.ver === "historial";
  const courts = await listCourtsAdmin(ctx);
  const clean = (v?: string) => (v && v.length < 80 ? v : undefined);
  const base = `/panel/${slug}/comunicaciones`;
  const qs = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]));
    return p.size ? `?${p}` : "";
  };
  const canMoney = hasPermission(role, "payments.read");

  const q = queueFiltersSchema.safeParse({ desde: clean(sp.desde), hasta: clean(sp.hasta), cancha: clean(sp.cancha), tipo: clean(sp.tipo), page: clean(sp.page) });
  const h = historyFiltersSchema.safeParse({ desde: clean(sp.desde), hasta: clean(sp.hasta), cancha: clean(sp.cancha), tipo: clean(sp.tipo), estado: clean(sp.estado), page: clean(sp.page) });
  const queue = !history && q.success ? await listContactQueue(ctx, tz, q.data) : null;
  const events = history && h.success ? await listMessageEvents(ctx, tz, h.data) : null;
  const invalid = history ? !h.success : !q.success;

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Comunicaciones</p>
          <h1>Comunicaciones</h1>
          <p className={ui.muted}>A quién conviene escribir y qué mensajes se prepararon. TURNUP no envía mensajes: abrir WhatsApp no cuenta como enviado.</p>
        </div>
        <div className={styles.headActions}>
          <ShareAvailability slug={slug} date={todayIn(tz)} />
          <Link href={`/panel/${slug}/configuracion/mensajes`} className={`${ui.button} ${ui.buttonSecondary}`}>Editar mensajes</Link>
        </div>
      </header>

      <nav className={styles.tabs} aria-label="Vista">
        <Link href={base} className={!history ? styles.tabActive : styles.tab} aria-current={!history ? "page" : undefined}>Para contactar</Link>
        <Link href={`${base}?ver=historial`} className={history ? styles.tabActive : styles.tab} aria-current={history ? "page" : undefined}>Historial</Link>
      </nav>

      <form method="get" className={styles.filters} aria-label="Filtros">
        {history ? <input type="hidden" name="ver" value="historial" /> : null}
        <label className={ui.field}><span className={ui.label}>Desde (fecha del {history ? "mensaje" : "turno"})</span><input className={ui.input} type="date" name="desde" defaultValue={clean(sp.desde)} /></label>
        <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" name="hasta" defaultValue={clean(sp.hasta)} /></label>
        <label className={ui.field}><span className={ui.label}>Cancha</span>
          <select className={ui.select} name="cancha" defaultValue={clean(sp.cancha) ?? ""}>
            <option value="">Todas</option>
            {courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className={ui.field}><span className={ui.label}>{history ? "Tipo de mensaje" : "Motivo"}</span>
          <select className={ui.select} name="tipo" defaultValue={clean(sp.tipo) ?? ""}>
            <option value="">Todos</option>
            {history
              ? MESSAGE_KINDS.map((k) => <option key={k} value={k}>{MESSAGE_LABEL[k]}</option>)
              : QUEUE_TYPES.map((t) => <option key={t} value={t}>{QUEUE_LABEL[t]}</option>)}
          </select>
        </label>
        {history ? (
          <label className={ui.field}><span className={ui.label}>Estado</span>
            <select className={ui.select} name="estado" defaultValue={clean(sp.estado) ?? ""}>
              <option value="">Todos</option>
              {EVENT_STATUSES.map((s) => <option key={s} value={s}>{EVENT_STATUS_LABEL[s]}</option>)}
            </select>
          </label>
        ) : null}
        <div className={ui.row}>
          <button type="submit" className={ui.button}>Filtrar</button>
          <Link href={history ? `${base}?ver=historial` : base} className={`${ui.button} ${ui.buttonGhost}`}>Limpiar</Link>
        </div>
      </form>

      {invalid ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>Revisá los filtros: hay un valor no válido.</p> : null}

      {queue ? (
        queue.every((g) => g.rows.length === 0) ? (
          <div className={ui.empty}><span>No hay reservas para contactar con estos filtros.</span></div>
        ) : (
          queue.filter((g) => g.rows.length).map((g) => (
            <section key={g.type} className={`${ui.card} ${styles.group}`} aria-labelledby={`q-${g.type}`}>
              <div className={ui.cardHeader}><h2 id={`q-${g.type}`}>{g.label}</h2><span className={ui.faint}>{g.total}</span></div>
              <ul className={ui.list}>
                {g.rows.map((r) => (
                  <li key={r.id} className={styles.row}>
                    <Link href={`/panel/${slug}/reservas/${r.id}`}>
                      <span className={ui.listMain}>
                        <strong>{r.customerName}</strong>
                        <span className={ui.faint}>{formatLocalDateTime(r.startsAt, tz)} · {r.court.name} · {r.code}{canMoney && "due" in r && r.due ? ` · saldo ${formatMoney(r.due, tenant.currency)}` : ""}</span>
                      </span>
                      <span className={`${styles.last} ${r.last?.status === "MARKED_SENT" ? styles.sent : ""}`}>
                        {r.last ? `${EVENT_STATUS_LABEL[r.last.status as EventStatus] ?? r.last.status} · ${MESSAGE_LABEL[r.last.kind as MessageKind] ?? r.last.kind} · ${formatLocalDateTime(r.last.createdAt, tz)}` : "Sin mensajes registrados"}
                      </span>
                    </Link>
                    <WhatsAppButton slug={slug} bookingId={r.id} name={r.customerName} prefer={r.prefer} iconOnly />
                  </li>
                ))}
              </ul>
              {!sp.tipo && g.total > g.rows.length ? (
                <p className={styles.more}><Link href={qs({ desde: clean(sp.desde), hasta: clean(sp.hasta), cancha: clean(sp.cancha), tipo: g.type })}>Ver todos ({g.total})</Link></p>
              ) : null}
              {sp.tipo && g.total > QUEUE_PAGE_SIZE ? (
                <div className={`${ui.row} ${styles.more}`} style={{ justifyContent: "space-between" }}>
                  <span className={ui.faint}>Página {g.page} de {Math.ceil(g.total / QUEUE_PAGE_SIZE)}</span>
                  <span className={ui.row}>
                    {g.page > 1 ? <Link className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} href={qs({ ...sp, page: String(g.page - 1) })}>Anterior</Link> : null}
                    {g.page * QUEUE_PAGE_SIZE < g.total ? <Link className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} href={qs({ ...sp, page: String(g.page + 1) })}>Siguiente</Link> : null}
                  </span>
                </div>
              ) : null}
            </section>
          ))
        )
      ) : null}

      {events ? (
        events.rows.length === 0 ? (
          <div className={ui.empty}><span>Todavía no hay mensajes registrados con estos filtros.</span></div>
        ) : (
          <>
            <div className={ui.tableWrap}>
              <table className={`${ui.table} ${ui.tableResponsive}`}>
                <thead><tr><th>Fecha</th><th>Cliente</th><th>Mensaje</th><th>Estado</th><th>Por</th></tr></thead>
                <tbody>
                  {events.rows.map((e) => (
                    <tr key={e.id}>
                      <td data-label="Fecha">{formatLocalDateTime(e.createdAt, tz)}</td>
                      <td data-label="Cliente">
                        {e.booking ? <Link href={`/panel/${slug}/reservas/${e.booking.id}`}>{e.booking.customerName}</Link> : e.customer ? <Link href={`/panel/${slug}/clientes/${e.customer.id}`}>{e.customer.name}</Link> : "—"}
                        {e.booking ? <span className={ui.cellSub}>{e.booking.code} · {e.booking.court.name} · turno {formatLocalDateTime(e.booking.startsAt, tz)}</span> : <span className={ui.cellSub}>Mensaje general</span>}
                      </td>
                      <td data-label="Mensaje">{MESSAGE_LABEL[e.kind as MessageKind] ?? e.kind}</td>
                      <td data-label="Estado"><span className={e.status === "MARKED_SENT" ? styles.sent : undefined}>{EVENT_STATUS_LABEL[e.status as EventStatus] ?? e.status}</span></td>
                      <td data-label="Por">{e.actorName ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={ui.row} style={{ marginTop: "var(--sp-3)", justifyContent: "space-between" }}>
              <span className={ui.faint}>{events.total} registro{events.total === 1 ? "" : "s"}</span>
              <span className={ui.row}>
                {events.page > 1 ? <Link className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} href={qs({ ...sp, page: String(events.page - 1) })}>Anterior</Link> : null}
                {events.page * HISTORY_PAGE_SIZE < events.total ? <Link className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} href={qs({ ...sp, page: String(events.page + 1) })}>Siguiente</Link> : null}
              </span>
            </div>
          </>
        )
      ) : null}
    </>
  );
}
