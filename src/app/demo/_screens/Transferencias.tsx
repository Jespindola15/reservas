"use client";

import { confirmTransfer, rejectTransfer } from "@/demo/domain/public";
import { createIncidentManual, INCIDENT_LABEL, RESOLUTION_LABEL, resolveIncident } from "@/demo/domain/incidents";
import { transferState, TRANSFER_STATES } from "@/demo/exports/datasets";
import { INCIDENT_KINDS, INCIDENT_RESOLUTIONS, type DemoIncidentKind, type DemoIncidentResolution } from "@/demo/types";
import { ExportDialog } from "../_ui/ExportDialog";
import { formatMoney } from "@/modules/booking/pricing";
import type { DemoBooking } from "@/demo/types";
import { useDemo } from "../_state/DemoProvider";
import { useQuery } from "../_state/useQuery";
import { ActionForm, BASE, Link, STATUS_LABEL, ui, useFmt } from "../_ui/kit";
import styles from "../_ui/transfers.module.css";

const TABS = [{ key: "informadas", label: "Informadas" }, { key: "pendientes", label: "Esperando transferencia" }, { key: "incidencias", label: "Incidencias" }, { key: "todas", label: "Historial" }] as const;
const STATE_LABEL: Record<string, string> = { todas: "Todos los estados", informadas: "Informadas por verificar", esperando: "Esperando transferencia", verificadas: "Verificadas", rechazadas: "Rechazadas", vencidas: "Vencidas", canceladas: "Canceladas" };
const pesos = (cents: number | null) => (cents === null ? "" : String(Math.round(cents / 100)));

function remaining(until: string | null, now: Date) {
  if (!until) return null;
  const ms = Date.parse(until) - now.getTime();
  if (ms <= 0) return "vencido";
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

/** Cola local de transferencias por verificar (mismas reglas que `confirmTransfer`/`rejectTransfer` del producto real). */
export function Transferencias() {
  const { view, now, run } = useDemo();
  const [q, setQ] = useQuery();
  const { dt, tm } = useFmt(view.tenant.timezone, view.tenant.currency);
  const estado = (TABS.find((t) => t.key === q.get("estado"))?.key ?? "informadas") as (typeof TABS)[number]["key"];
  const text = (q.get("q") ?? "").trim().toLowerCase();
  const courtOf = (id: string) => view.courts.find((c) => c.id === id)?.name ?? "";
  const live = (b: DemoBooking) => b.status === "PENDING" && !(b.expiresAt && Date.parse(b.expiresAt) <= now.getTime());
  const all = view.bookings.filter((b) => b.source === "ONLINE" && (b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED" || b.paymentStatus === "VERIFIED"));
  const openIncidents = view.incidents.filter((i) => i.status === "OPEN");
  const counts = {
    informadas: all.filter((b) => live(b) && b.paymentStatus === "TRANSFER_REPORTED").length,
    pendientes: all.filter((b) => live(b) && b.paymentStatus === "AWAITING_TRANSFER").length,
    incidencias: openIncidents.length,
  };
  const stFilter = TRANSFER_STATES.includes(q.get("st") as never) ? q.get("st")! : "todas";
  const from = q.get("desde") ?? "", to = q.get("hasta") ?? "";
  const dayOf = (b: DemoBooking) => (b.transferReportedAt ?? b.createdAt).slice(0, 10);
  const rows = all
    .filter((b) => (estado === "todas" ? (stFilter === "todas" || transferState(b, now) === stFilter) && (!from || dayOf(b) >= from) && (!to || dayOf(b) <= to) : live(b) && b.paymentStatus === (estado === "pendientes" ? "AWAITING_TRANSFER" : "TRANSFER_REPORTED")))
    .filter((b) => !text || [b.customerName, b.transferPayerName ?? "", b.code, b.transferReference ?? "", pesos(b.amountDue)].some((s) => s.toLowerCase().includes(text)))
    .sort((a, b) => (a.transferReportedAt ?? a.createdAt).localeCompare(b.transferReportedAt ?? b.createdAt));

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Cobros</p>
          <h1>Transferencias por verificar</h1>
          <p className={ui.muted}>Revisá en tu cuenta bancaria que el dinero haya llegado antes de confirmar. Una transferencia informada por el jugador todavía no es un pago verificado.</p>
        </div>
        <ExportDialog view={view} now={now} kind="transferencias" />
      </header>
      <p className={`${ui.alert} ${ui.alertInfo}`} role="note">Demostración: las transferencias son simuladas, no hay ninguna cuenta bancaria real.</p>
      <nav className={styles.tabs} aria-label="Estado" data-tour="transfer-tabs">
        {TABS.map((t) => {
          const count = t.key === "todas" ? null : counts[t.key];
          return (
            <Link key={t.key} href={`${BASE}/transferencias?estado=${t.key}`} className={estado === t.key ? styles.tabActive : styles.tab} aria-current={estado === t.key ? "page" : undefined}>
              {t.label}{count ? <span className={styles.count}>{count}</span> : null}
            </Link>
          );
        })}
      </nav>
      {estado === "incidencias" ? <Incidencias /> : null}
      {estado === "todas" ? (
        <div className={ui.toolbar} style={{ gap: "0.6rem", flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className={ui.field}><span className={ui.label}>Estado</span>
            <select className={ui.select} value={stFilter} onChange={(e) => setQ({ st: e.target.value })}>{TRANSFER_STATES.map((k) => <option key={k} value={k}>{STATE_LABEL[k]}</option>)}</select></label>
          <label className={ui.field}><span className={ui.label}>Desde</span><input className={ui.input} type="date" value={from} onChange={(e) => setQ({ desde: e.target.value })} /></label>
          <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" value={to} onChange={(e) => setQ({ hasta: e.target.value })} /></label>
        </div>
      ) : null}
      {estado !== "incidencias" ? (<>
      <label className={ui.field} style={{ maxWidth: 420 }}>
        <span className={ui.label}>Buscar transferencias</span>
        <input className={ui.input} type="search" placeholder="Jugador, titular, código, n.º de operación o importe" defaultValue={q.get("q") ?? ""} onChange={(e) => setQ({ q: e.target.value })} />
      </label>

      {rows.length === 0 ? (
        <p className={ui.empty}>{estado === "informadas" ? "No hay transferencias informadas para verificar." : estado === "pendientes" ? "No hay reservas esperando transferencia." : "Sin movimientos con estos filtros."}</p>
      ) : (
        <ul className={styles.list} data-testid="transfer-list">
          {rows.map((b) => {
            const balance = b.priceAmount !== null && b.amountDue !== null ? b.priceAmount - b.amountDue : null;
            const left = live(b) ? remaining(b.expiresAt, now) : null;
            const pending = live(b);
            const expired = b.status === "EXPIRED" || (b.status === "PENDING" && !live(b));
            return (
              <li key={b.id} className={`${ui.card} ${styles.item}`} data-code={b.code}>
                <div className={styles.summary}>
                  <div className={styles.summaryMain}>
                    <strong>{b.customerName}</strong>
                    <span className={ui.muted}>{courtOf(b.courtId)} · {dt(b.startsAt)}</span>
                  </div>
                  <div className={styles.summarySide}>
                    <strong className={styles.amount}>{formatMoney(b.amountDue, b.currency)}</strong>
                    <span className={`${ui.badge} ${b.paymentStatus === "VERIFIED" ? ui.badgeCONFIRMED : b.paymentStatus === "TRANSFER_REPORTED" ? styles.badgeReported : ui.badgePENDING}`}>
                      {b.paymentStatus === "VERIFIED" ? "Pago verificado" : expired ? "Vencida" : b.paymentStatus === "TRANSFER_REPORTED" && b.status === "PENDING" ? "Informada" : b.status === "PENDING" ? "Esperando" : STATUS_LABEL[b.status] ?? b.status}
                    </span>
                  </div>
                </div>
                {b.paymentStatus === "TRANSFER_REPORTED" && b.status === "PENDING" ? (
                  <dl className={styles.verify} aria-label="Datos para verificar">
                    <div><dt>Titular</dt><dd>{b.transferPayerName ?? `${b.customerName} (el jugador)`}</dd></div>
                    <div><dt>N.º de operación</dt><dd>{b.transferReference ?? <span className={ui.faint}>No informado</span>}</dd></div>
                    <div><dt>Informada</dt><dd>{b.transferReportedAt ? dt(b.transferReportedAt) : "—"}</dd></div>
                  </dl>
                ) : null}
                {pending && left ? <p className={left === "vencido" ? `${ui.faint} ${ui.textDanger}` : ui.faint} style={{ margin: 0 }}>{b.paymentStatus === "TRANSFER_REPORTED" ? "Tiempo para revisar" : "Tiempo para transferir"}: {left}</p> : null}
                <details className={styles.more}>
                  <summary>Más datos · {b.code}</summary>
                  <dl className={styles.dl}>
                    <dt>Código</dt><dd className={styles.code}>{b.code}</dd>
                    <dt>Turno</dt><dd>{dt(b.startsAt)} a {tm(b.endsAt)}</dd>
                    <dt>Teléfono</dt><dd>{b.customerPhone}</dd>
                    <dt>Titular que transfiere</dt><dd>{b.transferPayerName ?? <span className={ui.faint}>El mismo jugador</span>}</dd>
                    <dt>Precio del turno</dt><dd>{formatMoney(b.priceAmount, b.currency)}{balance ? <span className={ui.faint}> · saldo {formatMoney(balance, b.currency)} en el complejo</span> : null}</dd>
                    {b.transfer ? <><dt>Cuenta mostrada</dt><dd>{[b.transfer.alias, b.transfer.cbuCvu, b.transfer.holderName].filter(Boolean).join(" · ")} (ficticia)</dd></> : null}
                    {b.paymentReceivedAmount !== null ? <><dt>Recibido</dt><dd>{formatMoney(b.paymentReceivedAmount, b.currency)}</dd></> : null}
                    {b.paymentVerifiedAt ? <><dt>Verificado</dt><dd>{dt(b.paymentVerifiedAt)}</dd></> : null}
                    {b.paymentReference ? <><dt>N.º verificado</dt><dd>{b.paymentReference}</dd></> : null}
                  </dl>
                  {b.paymentStatus === "TRANSFER_REPORTED" || b.paymentStatus === "VERIFIED" ? (
                    <figure className={styles.receipt} data-testid="receipt" aria-label="Comprobante ilustrativo" style={{ margin: "0.6rem 0", padding: "0.8rem", border: "1px dashed var(--border)", borderRadius: 8 }}>
                      <figcaption><strong>Comprobante ilustrativo (ficticio)</strong></figcaption>
                      <p className={ui.faint} style={{ margin: 0 }}>Transferencia de {b.transferPayerName ?? b.customerName} por {formatMoney(b.amountDue, b.currency)}{b.transferReference ? ` · operación ${b.transferReference}` : ""}. No es un archivo subido por el jugador: la demostración no guarda comprobantes reales.</p>
                    </figure>
                  ) : null}
                  {view.incidents.filter((i) => i.bookingId === b.id).map((i) => <p key={i.id} className={ui.faint} style={{ margin: 0 }}>Incidencia: {INCIDENT_LABEL[i.kind]} · {i.status === "OPEN" ? "abierta" : "resuelta"}</p>)}
                  <IncidentForm bookingId={b.id} />
                </details>
                <div className={styles.actions}>
                  {pending ? (
                    <>
                      <details className={styles.action}>
                        <summary className={`${ui.button} ${ui.buttonSmall}`}>Confirmar pago</summary>
                        <ActionForm
                          submitLabel="Confirmar: el dinero llegó" className={ui.stack}
                          confirm={{ title: `¿Confirmar ${b.code}?`, body: "Confirmá solo si verificaste el dinero en tu cuenta. La reserva quedará confirmada y se avisará al jugador (simulado).", confirmLabel: "Sí, verifiqué el pago" }}
                          onSubmit={async (fd) => {
                            const raw = String(fd.get("receivedAmount") ?? "").trim();
                            if (!/^\d{1,9}([.,]\d{1,2})?$/.test(raw)) return { ok: false, message: "Importe inválido" };
                            const diff = String(fd.get("difference") ?? "") as "" | "ACCEPT_PARTIAL" | "ACCEPT_OVERPAID";
                            const r = await run((ov, v, ctx) => confirmTransfer(ov, v, ctx, b.id, { receivedAmount: Math.round(Number(raw.replace(",", ".")) * 100), difference: diff, note: String(fd.get("note") ?? ""), reference: String(fd.get("reference") ?? ""), expectedVersion: b.version }), `Pago verificado. La reserva ${b.code} quedó confirmada.`);
                            return r.ok ? null : { ok: false, message: r.error };
                          }}
                        >
                          <label className={ui.field}><span className={ui.label}>Importe recibido (pesos)</span><input className={ui.input} name="receivedAmount" inputMode="decimal" required defaultValue={pesos(b.amountDue)} pattern="\d{1,9}([.,]\d{1,2})?" /></label>
                          <label className={ui.field}><span className={ui.label}>N.º de operación verificado (opcional)</span><input className={ui.input} name="reference" maxLength={60} defaultValue={b.transferReference ?? ""} autoComplete="off" /><span className={ui.hint}>Un mismo número no puede confirmar dos reservas.</span></label>
                          <label className={ui.field}><span className={ui.label}>Si el importe no coincide</span>
                            <select className={ui.select} name="difference" defaultValue="">
                              <option value="">El importe coincide</option>
                              <option value="ACCEPT_PARTIAL">Recibí menos: confirmar igual y registrar la diferencia</option>
                              <option value="ACCEPT_OVERPAID">Recibí más: confirmar y devolver la diferencia</option>
                            </select>
                          </label>
                          <label className={ui.field}><span className={ui.label}>Nota (opcional)</span><input className={ui.input} name="note" maxLength={300} /></label>
                        </ActionForm>
                      </details>
                      <details className={styles.action}>
                        <summary className={`${ui.button} ${ui.buttonSmall} ${ui.buttonDanger}`}>Rechazar</summary>
                        <ActionForm
                          submitLabel="Rechazar reserva" variant="danger" className={ui.stack}
                          confirm={{ title: `¿Rechazar ${b.code}?`, body: "El horario quedará libre y se avisará al jugador con el motivo (simulado).", confirmLabel: "Sí, rechazar" }}
                          onSubmit={async (fd) => {
                            const r = await run((ov, v, ctx) => rejectTransfer(ov, v, ctx, b.id, String(fd.get("reason") ?? ""), b.version, fd.get("moneyReceived") === "on" ? { received: true, amount: Math.round(Number(String(fd.get("moneyAmount") ?? "0").replace(",", ".")) * 100) || undefined } : undefined), `Reserva ${b.code} rechazada. El horario quedó libre.`);
                            return r.ok ? null : { ok: false, message: r.error };
                          }}
                        >
                          <label className={ui.field}><span className={ui.label}>Motivo (lo ve el jugador)</span><input className={ui.input} name="reason" required minLength={3} maxLength={300} placeholder="No recibimos la transferencia" /></label>
                          <label className={ui.field} style={{ flexDirection: "row", gap: "0.5rem", alignItems: "center" }}><input type="checkbox" name="moneyReceived" /><span>Ya recibí dinero de esta reserva (se abre una incidencia para devolverlo)</span></label>
                          <label className={ui.field}><span className={ui.label}>Importe recibido (pesos, opcional)</span><input className={ui.input} name="moneyAmount" inputMode="decimal" /></label>
                        </ActionForm>
                      </details>
                    </>
                  ) : null}
                  <Link className={`${ui.button} ${ui.buttonSmall} ${ui.buttonGhost}`} href={`${BASE}/reservas/${b.id}`}>Ver reserva</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      </>) : null}
    </>
  );
}


function IncidentForm({ bookingId }: { bookingId: string }) {
  const { run } = useDemo();
  return (
    <details className={styles.action}>
      <summary className={`${ui.button} ${ui.buttonSmall} ${ui.buttonSecondary}`}>Registrar incidencia</summary>
      <ActionForm
        submitLabel="Registrar incidencia" className={ui.stack} resetOnSuccess
        onSubmit={async (fd) => {
          const raw = String(fd.get("amount") ?? "").trim();
          const r = await run((ov, v, ctx) => createIncidentManual(ov, v, ctx, bookingId, { kind: String(fd.get("kind")) as DemoIncidentKind, amount: raw ? Math.round(Number(raw.replace(",", ".")) * 100) : null, notes: String(fd.get("notes") ?? "") }), "Incidencia registrada.");
          return r.ok ? null : { ok: false, message: r.error };
        }}
      >
        <label className={ui.field}><span className={ui.label}>Tipo</span><select className={ui.select} name="kind" defaultValue="OTHER">{INCIDENT_KINDS.map((k) => <option key={k} value={k}>{INCIDENT_LABEL[k]}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Importe involucrado (pesos, opcional)</span><input className={ui.input} name="amount" inputMode="decimal" /></label>
        <label className={ui.field}><span className={ui.label}>Nota (opcional)</span><input className={ui.input} name="notes" maxLength={500} /></label>
      </ActionForm>
    </details>
  );
}

function Incidencias() {
  const { view, run } = useDemo();
  const [q, setQ] = useQuery();
  const { dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  const filt = q.get("inc") === "resueltas" ? "RESOLVED" : q.get("inc") === "todas" ? null : "OPEN";
  const list = view.incidents.filter((i) => !filt || i.status === filt).sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === "OPEN" ? -1 : 1));
  return (
    <section aria-label="Incidencias de pago" data-testid="incidents">
      <label className={ui.field} style={{ maxWidth: 260 }}><span className={ui.label}>Mostrar</span>
        <select className={ui.select} value={q.get("inc") ?? "abiertas"} onChange={(e) => setQ({ inc: e.target.value })}><option value="abiertas">Abiertas</option><option value="resueltas">Resueltas</option><option value="todas">Todas</option></select></label>
      {list.length === 0 ? <p className={ui.empty}>No hay incidencias {filt === "OPEN" ? "abiertas" : "con este filtro"}.</p> : (
        <ul className={styles.list}>
          {list.map((i) => {
            const b = view.bookings.find((x) => x.id === i.bookingId);
            return (
              <li key={i.id} className={`${ui.card} ${styles.item}`} data-incident={i.kind}>
                <div className={styles.summary}>
                  <div className={styles.summaryMain}><strong>{INCIDENT_LABEL[i.kind]}</strong><span className={ui.muted}>{b ? `${b.customerName} · ${b.code}` : "Reserva"} · {dt(i.createdAt)}</span></div>
                  <div className={styles.summarySide}>{i.amount !== null ? <strong className={styles.amount}>{formatMoney(i.amount, b?.currency ?? view.tenant.currency)}</strong> : null}<span className={`${ui.badge} ${i.status === "OPEN" ? ui.badgePENDING : ui.badgeCONFIRMED}`}>{i.status === "OPEN" ? "Abierta" : "Resuelta"}</span></div>
                </div>
                {i.notes ? <p className={ui.faint} style={{ margin: 0 }}>{i.notes}</p> : null}
                {i.status === "RESOLVED" && i.resolution ? <p className={ui.faint} style={{ margin: 0 }}>{RESOLUTION_LABEL[i.resolution]}{i.resolvedAt ? ` · ${dt(i.resolvedAt)}` : ""}</p> : null}
                <div className={styles.actions}>
                  {i.status === "OPEN" ? (
                    <details className={styles.action}>
                      <summary className={`${ui.button} ${ui.buttonSmall}`}>Resolver</summary>
                      <ActionForm submitLabel="Marcar como resuelta" className={ui.stack}
                        onSubmit={async (fd) => {
                          const r = await run((ov, v, ctx) => resolveIncident(ov, v, ctx, i.id, String(fd.get("resolution")) as DemoIncidentResolution, String(fd.get("notes") ?? "")), "Incidencia resuelta.");
                          return r.ok ? null : { ok: false, message: r.error };
                        }}>
                        <label className={ui.field}><span className={ui.label}>Resolución</span><select className={ui.select} name="resolution">{INCIDENT_RESOLUTIONS.map((k) => <option key={k} value={k}>{RESOLUTION_LABEL[k]}</option>)}</select></label>
                        <label className={ui.field}><span className={ui.label}>Nota (opcional)</span><input className={ui.input} name="notes" maxLength={500} /></label>
                      </ActionForm>
                    </details>
                  ) : null}
                  {b ? <Link className={`${ui.button} ${ui.buttonSmall} ${ui.buttonGhost}`} href={`${BASE}/reservas/${b.id}`}>Ver reserva</Link> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
