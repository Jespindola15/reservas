"use client";

import { useMemo } from "react";
import { EVENT_STATUS_DEMO_LABEL, listContactQueue, listMessageEvents, MESSAGE_KINDS, MESSAGE_LABEL, QUEUE_LABEL, QUEUE_PAGE_SIZE, QUEUE_TYPES, HISTORY_PAGE_SIZE } from "@/demo/domain/comms";
import { formatMoney } from "@/modules/booking/pricing";
import { useDemo } from "../_state/DemoProvider";
import { useQuery } from "../_state/useQuery";
import { BASE, Link, ui, useFmt } from "../_ui/kit";
import { WhatsAppButton } from "../_ui/WhatsApp";
import styles from "../_ui/comms.module.css";

/**
 * Centro de comunicaciones de la demo. TRES cosas distintas, rotuladas como tales:
 *  · «Preparados»: mensajes de WhatsApp armados con las plantillas reales y copiados o marcados a mano (SIMULADO). No se abre ningún chat.
 *  · «Avisos automáticos simulados»: lo que el sistema habría enviado por email; no se envió nada.
 *  · Comunicaciones reales: ninguna. Nunca se muestra «entregado» ni «leído».
 */
export function Comunicaciones() {
  const { view, now } = useDemo();
  const [q, setQ] = useQuery();
  const { dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  const ver = q.get("ver") === "historial" ? "historial" : q.get("ver") === "avisos" ? "avisos" : "contactar";
  const f = { desde: q.get("desde") || undefined, hasta: q.get("hasta") || undefined, cancha: q.get("cancha") || undefined, tipo: q.get("tipo") || undefined, estado: q.get("estado") || undefined, page: Number(q.get("page")) || 1 };
  const queue = useMemo(() => (ver === "contactar" ? listContactQueue(view, f, now) : null), [view, now, ver, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const events = useMemo(() => (ver === "historial" ? listMessageEvents(view, f) : null), [view, ver, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const notices = [...view.messages].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 100);
  const tab = (key: string, label: string) => (
    <button type="button" className={ver === key ? styles.tabActive : styles.tab} aria-current={ver === key ? "page" : undefined} onClick={() => setQ({ ver: key === "contactar" ? null : key, tipo: null, estado: null, page: null })}>{label}</button>
  );

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Comunicaciones</p>
          <h1>Comunicaciones</h1>
          <p className={ui.muted}>A quién conviene escribir y qué mensajes se prepararon. TURNUP no envía mensajes: abrir o copiar un mensaje no cuenta como enviado.</p>
        </div>
        <div className={styles.headActions}>
          <Link href={`${BASE}/configuracion/mensajes`} className={`${ui.button} ${ui.buttonSecondary}`}>Editar mensajes</Link>
          <Link href="/demo/complejo" className={`${ui.button} ${ui.buttonSecondary}`}>Ver página de reservas</Link>
        </div>
      </header>
      <p className={`${ui.alert} ${ui.alertInfo}`} role="note" data-testid="comms-warning">Demostración: no se envía ningún WhatsApp ni email reales. Los mensajes se generan para copiar; lo «marcado como enviado» es una simulación y nunca se muestra «entregado» ni «leído».</p>

      <nav className={styles.tabs} aria-label="Vista">{tab("contactar", "Para contactar")}{tab("historial", "Historial de mensajes preparados")}{tab("avisos", "Avisos automáticos simulados")}</nav>

      {ver !== "avisos" ? (
        <form className={styles.filters} aria-label="Filtros" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setQ({ desde: String(fd.get("desde") ?? ""), hasta: String(fd.get("hasta") ?? ""), cancha: String(fd.get("cancha") ?? ""), tipo: String(fd.get("tipo") ?? ""), estado: String(fd.get("estado") ?? ""), page: null });
        }}>
          <label className={ui.field}><span className={ui.label}>Desde (fecha del {ver === "historial" ? "mensaje" : "turno"})</span><input className={ui.input} type="date" name="desde" defaultValue={f.desde ?? ""} /></label>
          <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" name="hasta" defaultValue={f.hasta ?? ""} /></label>
          <label className={ui.field}><span className={ui.label}>Cancha</span>
            <select className={ui.select} name="cancha" defaultValue={f.cancha ?? ""}><option value="">Todas</option>{view.courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className={ui.field}><span className={ui.label}>{ver === "historial" ? "Tipo de mensaje" : "Motivo"}</span>
            <select className={ui.select} name="tipo" defaultValue={f.tipo ?? ""}><option value="">Todos</option>
              {ver === "historial" ? MESSAGE_KINDS.map((k) => <option key={k} value={k}>{MESSAGE_LABEL[k]}</option>) : QUEUE_TYPES.map((t) => <option key={t} value={t}>{QUEUE_LABEL[t]}</option>)}</select></label>
          {ver === "historial" ? (
            <label className={ui.field}><span className={ui.label}>Estado</span>
              <select className={ui.select} name="estado" defaultValue={f.estado ?? ""}><option value="">Todos</option>{(["PREPARED", "MARKED_SENT"] as const).map((s) => <option key={s} value={s}>{EVENT_STATUS_DEMO_LABEL[s]}</option>)}</select></label>
          ) : null}
          <div className={ui.row}>
            <button type="submit" className={ui.button}>Filtrar</button>
            <button type="button" className={`${ui.button} ${ui.buttonGhost}`} onClick={() => setQ({ desde: null, hasta: null, cancha: null, tipo: null, estado: null, page: null })}>Limpiar</button>
          </div>
        </form>
      ) : null}

      {queue ? (
        queue.every((g) => g.rows.length === 0) ? (
          <div className={ui.empty}><span>No hay reservas para contactar con estos filtros.</span></div>
        ) : queue.filter((g) => g.rows.length).map((g) => (
          <section key={g.type} className={`${ui.card} ${styles.group}`} aria-labelledby={`q-${g.type}`} data-testid={`queue-${g.type}`}>
            <div className={ui.cardHeader}><h2 id={`q-${g.type}`}>{g.label}</h2><span className={ui.faint}>{g.total}</span></div>
            <ul className={ui.list}>
              {g.rows.map((r) => (
                <li key={r.id} className={styles.row}>
                  <Link href={`${BASE}/reservas/${r.id}`}>
                    <span className={ui.listMain}>
                      <strong>{r.customerName}</strong>
                      <span className={ui.faint}>{dt(r.startsAt)} · {r.court} · {r.code}{r.due ? ` · saldo ${formatMoney(r.due, view.tenant.currency)}` : ""}</span>
                    </span>
                    <span className={`${styles.last} ${r.last?.status === "MARKED_SENT" ? styles.sent : ""}`}>
                      {r.last ? `${EVENT_STATUS_DEMO_LABEL[r.last.status as keyof typeof EVENT_STATUS_DEMO_LABEL] ?? r.last.status} · ${MESSAGE_LABEL[r.last.kind as keyof typeof MESSAGE_LABEL] ?? r.last.kind} · ${dt(r.last.at)}` : "Sin mensajes registrados"}
                    </span>
                  </Link>
                  <WhatsAppButton bookingId={r.id} name={r.customerName} prefer={r.prefer} iconOnly />
                </li>
              ))}
            </ul>
            {!f.tipo && g.total > g.rows.length ? <p className={styles.more}><button type="button" className={ui.linkButton} onClick={() => setQ({ tipo: g.type, page: null })}>Ver todos ({g.total})</button></p> : null}
            {f.tipo && g.total > QUEUE_PAGE_SIZE ? (
              <div className={`${ui.row} ${styles.more}`} style={{ justifyContent: "space-between" }}>
                <span className={ui.faint}>Página {g.page} de {Math.ceil(g.total / QUEUE_PAGE_SIZE)}</span>
                <span className={ui.row}>
                  {g.page > 1 ? <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setQ({ page: String(g.page - 1) })}>Anterior</button> : null}
                  {g.page * QUEUE_PAGE_SIZE < g.total ? <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setQ({ page: String(g.page + 1) })}>Siguiente</button> : null}
                </span>
              </div>
            ) : null}
          </section>
        ))
      ) : null}

      {events ? (
        events.rows.length === 0 ? (
          <div className={ui.empty}><span>Todavía no hay mensajes preparados con estos filtros. Probá con el botón de WhatsApp de cualquier reserva.</span></div>
        ) : (
          <>
            <div className={ui.tableWrap}>
              <table className={`${ui.table} ${ui.tableResponsive}`} data-testid="comms-history">
                <thead><tr><th>Fecha</th><th>Cliente</th><th>Mensaje</th><th>Estado</th></tr></thead>
                <tbody>
                  {events.rows.map((e) => (
                    <tr key={e.id}>
                      <td data-label="Fecha">{dt(e.createdAt)}</td>
                      <td data-label="Cliente">
                        {e.booking ? <Link href={`${BASE}/reservas/${e.booking.id}`}>{e.booking.customerName}</Link> : e.customer ? <Link href={`${BASE}/clientes/${e.customer.id}`}>{e.customer.name}</Link> : "—"}
                        <span className={ui.cellSub}>{e.booking ? `${e.booking.code} · turno ${dt(e.booking.startsAt)}` : "Mensaje general"}</span>
                      </td>
                      <td data-label="Mensaje">{MESSAGE_LABEL[e.kind as keyof typeof MESSAGE_LABEL] ?? e.kind}</td>
                      <td data-label="Estado"><span className={e.status === "MARKED_SENT" ? styles.sent : undefined}>{EVENT_STATUS_DEMO_LABEL[e.status]}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={ui.row} style={{ marginTop: "var(--sp-3)", justifyContent: "space-between" }}>
              <span className={ui.faint}>{events.total} registro{events.total === 1 ? "" : "s"}</span>
              <span className={ui.row}>
                {events.page > 1 ? <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setQ({ page: String(events.page - 1) })}>Anterior</button> : null}
                {events.page * HISTORY_PAGE_SIZE < events.total ? <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setQ({ page: String(events.page + 1) })}>Siguiente</button> : null}
              </span>
            </div>
          </>
        )
      ) : null}

      {ver === "avisos" ? (
        <section className={ui.card} aria-labelledby="av" data-testid="simulated-notices">
          <div className={ui.cardHeader}><h2 id="av">Avisos automáticos simulados</h2></div>
          <p className={ui.faint}>Es lo que el sistema real habría enviado por email al cambiar el estado de una reserva. En la demostración <strong>no se envió nada</strong>.</p>
          {notices.length === 0 ? <p className={ui.muted}>Todavía no hay avisos simulados.</p> : (
            <ul className={ui.list}>
              {notices.map((m) => (
                <li key={m.id} className={styles.row}>
                  <span className={ui.listMain}><strong>{m.event.replace(/_/g, " ").toLowerCase()} · {m.channel === "EMAIL" ? "email" : "WhatsApp"}</strong><span className={ui.faint}>{dt(m.createdAt)} · Simulado, no enviado · {m.body.slice(0, 140)}</span></span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}
