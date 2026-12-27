"use client";

import { CollapsibleCard } from "@/components/CollapsibleCard";
import { useState } from "react";
import { DateTime } from "luxon";
import { BookingStates } from "@/components/status/BookingStates";
import { canSettle } from "@/modules/booking/states";
import { localDateTimeToInstant } from "@/modules/booking/time";
import { bookingFinancial, bookingOperational, paidTotals } from "@/demo/domain/finance";
import { cancelSeries, changeBookingStatus, recordPayment, rescheduleBooking, settleBalance, updateBookingNotes, voidPayment } from "@/demo/domain/mutations";
import { indexOf } from "@/demo/domain/view-index";
import { useDemo } from "../_state/DemoProvider";
import { hasTransferFlow, transferReviewKey } from "@/modules/booking/transfer-review";
import { TransferReviewCard } from "../_ui/TransferReviewCard";
import { WhatsAppButton } from "../_ui/WhatsApp";
import styles from "../_ui/detail.module.css";
import { ActionForm, BASE, Link, METHODS, SettleButton, ui, useFmt, type Result } from "../_ui/kit";

const KIND = { DEPOSIT: "Seña", PAYMENT: "Pago", REFUND: "Devolución" } as const;
const METHOD = Object.fromEntries(METHODS) as Record<string, string>;

export function ReservaDetalle({ id }: { id: string }) {
  const { view, now, run } = useDemo();
  const tz = view.tenant.timezone;
  const { money: fm, dt, tm } = useFmt(tz, view.tenant.currency);
  const ix = indexOf(view);
  const b = ix.bookingsById.get(id);
  const [notice, setNotice] = useState<string | null>(null);
  if (!b) {
    return (
      <>
        <header className={ui.pageHeader}><div><p className={ui.eyebrow}><Link href={`${BASE}/reservas`}>Reservas</Link></p><h1>No encontramos la reserva</h1></div></header>
        <div className={ui.empty}><span>Esa reserva no existe en esta demo (¿reiniciaste los datos?).</span><Link className={ui.button} href={`${BASE}/reservas`}>Volver a Reservas</Link></div>
      </>
    );
  }
  const court = ix.courtsById.get(b.courtId);
  const customer = ix.customersById.get(b.customerId);
  const payments = (ix.paymentsByBooking.get(b.id) ?? []).slice().sort((x, y) => (x.paidAt < y.paidAt ? -1 : 1));
  const totals = paidTotals(payments);
  const money = bookingFinancial(b, payments);
  const state = bookingOperational(b, now);
  const expired = b.status === "PENDING" && b.expiresAt !== null && Date.parse(b.expiresAt) <= now.getTime();
  const active = (b.status === "PENDING" && !expired) || b.status === "CONFIRMED";
  const started = Date.parse(b.startsAt) <= now.getTime();
  const courts = view.courts.filter((c) => c.isActive || c.id === b.courtId);
  const local = DateTime.fromISO(b.startsAt, { zone: tz });
  const series = b.seriesId ? view.series.find((s) => s.id === b.seriesId) : undefined;
  const count = (ix.bookingsByCustomer.get(b.customerId) ?? []).length;
  const due = b.priceAmount === null ? null : Math.max(0, b.priceAmount - totals.net);
  // Reservas con transferencia pendiente: se verifican desde la sección «Pago por transferencia» (no con «Confirmar» genérico).
  const tKey = transferReviewKey({ status: b.status, paymentStatus: b.paymentStatus, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }, now);
  const transferOpen = hasTransferFlow(b) && (tKey === "AWAITING" || tKey === "REPORTED");

  const doStatus = (to: Parameters<typeof changeBookingStatus>[4], msg: string, reason?: string) => async (): Promise<Result> => {
    const r = await run((ov, v, c) => changeBookingStatus(ov, v, c, b.id, to, { reason, expectedVersion: b.version }), msg);
    if (r.ok) { setNotice(msg); return null; }
    return { ok: false, message: r.error };
  };

  const history: { key: string; title: string; at: string; who: string }[] = [
    { key: "c", title: b.source === "ONLINE" ? "Solicitud de reserva recibida" : "Reserva creada manualmente", at: b.createdAt, who: b.source === "ONLINE" ? "Jugador" : "Equipo" },
    ...(b.confirmedAt ? [{ key: "ok", title: "Reserva confirmada", at: b.confirmedAt, who: "Equipo" }] : []),
    ...payments.map((p) => ({ key: p.id, title: `${KIND[p.kind]} registrada (${fm(p.amount)})`, at: p.paidAt, who: "Equipo" })),
    ...(b.cancelledAt ? [{ key: "x", title: b.status === "REJECTED" ? "Solicitud rechazada" : "Reserva cancelada", at: b.cancelledAt, who: "Equipo" }] : []),
  ].sort((x, y) => (x.at < y.at ? -1 : 1));

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}><Link href={`${BASE}/reservas`}>Reservas</Link> / {b.code}</p>
          <h1>{b.customerName}</h1>
          <WhatsAppButton bookingId={b.id} name={b.customerName} />
        </div>
        <BookingStates state={state} paymentStatus={b.paymentStatus} money={money} currency={b.currency} />
      </header>

      {notice ? <p role="status" className={`${ui.alert} ${ui.alertOk}`} style={{ marginBottom: "1rem" }}>{notice} <button type="button" className={ui.linkButton} onClick={() => setNotice(null)}>Cerrar</button></p> : null}
      {expired ? <p className={`${ui.alert} ${ui.alertWarn}`} style={{ marginBottom: "1rem" }}>La solicitud venció sin aprobarse. El turno se libera automáticamente y ya no puede confirmarse.</p> : null}

      <div className={styles.columns}>
        <div className={ui.stack}>
          <TransferReviewCard b={b} balanceDue={due} onDone={setNotice} />
          <section className={ui.card} aria-labelledby="turno" data-tour="booking-money">
            <div className={ui.cardHeader}><h2 id="turno">Turno</h2></div>
            <dl className={styles.dl}>
              <dt>Cancha</dt><dd>{court?.name}</dd>
              <dt>Fecha</dt><dd>{dt(b.startsAt)} a {tm(b.endsAt)}</dd>
              <dt>Duración</dt><dd>{b.durationMinutes} min</dd>
              <dt>Precio total</dt><dd>{fm(b.priceAmount)}</dd>
              <dt>Seña abonada</dt><dd>{fm(money.deposit)}</dd>
              {money.extra ? (<><dt>Pagos adicionales</dt><dd>{fm(money.extra)}</dd></>) : null}
              <dt>Total abonado</dt><dd>{fm(totals.net)}</dd>
              <dt>Saldo</dt><dd>{due === null ? "Precio a confirmar" : due === 0 ? <span className={`${ui.badge} ${ui.badgeCONFIRMED}`}>Saldado</span> : money.enforceable ? <strong>{fm(due)}</strong> : <span>{fm(due)} sin cobrar <span className={ui.cellSub}>Inasistencia: no hay una política de cargo definida, así que no se considera deuda.</span></span>}</dd>
              {series ? (<><dt>Turno fijo</dt><dd>Se repite cada semana hasta el {series.endsOn.split("-").reverse().join("/")}</dd></>) : null}
              <dt>Origen</dt><dd>{b.source === "ONLINE" ? "Página pública" : "Carga manual"}</dd>
              {b.status === "PENDING" && b.expiresAt ? (<><dt>Vence</dt><dd>{dt(b.expiresAt)}</dd></>) : null}
              {b.notes ? (<><dt>Comentario del jugador</dt><dd>{b.notes}</dd></>) : null}
              {b.cancelReason ? (<><dt>Motivo</dt><dd>{b.cancelReason}</dd></>) : null}
            </dl>
            {active ? (
              <div className={styles.actions}>
                {b.status === "PENDING" && !transferOpen ? (
                  <>
                    <ActionForm onSubmit={doStatus("CONFIRMED", "Reserva confirmada.")} submitLabel="Confirmar" />
                    <ActionForm onSubmit={doStatus("REJECTED", "Solicitud rechazada. El turno quedó libre.", "Rechazada por el complejo")} submitLabel="Rechazar" variant="danger" quietSuccess confirm={{ title: "¿Rechazar la solicitud?", body: "El turno quedará libre." }} />
                  </>
                ) : null}
                {!started ? (
                  <ActionForm onSubmit={doStatus("CANCELLED", "Reserva cancelada. El turno quedó libre.", "Cancelada por el complejo")} submitLabel="Cancelar reserva" variant="danger" quietSuccess confirm={{ title: "¿Cancelar la reserva?", body: "El turno quedará libre para otros jugadores. No se puede deshacer.", confirmLabel: "Sí, cancelar" }} />
                ) : null}
                {b.status === "CONFIRMED" && started ? (
                  <>
                    <ActionForm onSubmit={doStatus("COMPLETED", "Marcada como jugada.")} submitLabel="Marcar como jugada" variant="secondary" />
                    <ActionForm onSubmit={doStatus("NO_SHOW", "Marcada como ausente.")} submitLabel="No se presentó" variant="secondary" confirm={{ title: "¿Marcar como ausente?" }} />
                  </>
                ) : null}
              </div>
            ) : null}
          </section>

          {active && !started ? (
            <CollapsibleCard id="reprogramar" title="Reprogramar" hint="Se valida horario, duración y superposición">
              <ActionForm
                submitLabel="Mover reserva" className={ui.stack} confirm={{ title: "¿Mover la reserva?", body: "Si el nuevo horario está ocupado, no se cambia nada." }}
                onSubmit={async (fd) => {
                  const startsAt = localDateTimeToInstant(String(fd.get("date")), String(fd.get("time")), tz);
                  if (!startsAt) return { ok: false, message: "Revisá los datos ingresados." };
                  const r = await run((ov, v, c) => rescheduleBooking(ov, v, c, b.id, { courtId: String(fd.get("courtId")), startsAt, durationMinutes: Number(fd.get("durationMinutes")) }, b.version), "Reserva reprogramada.");
                  return r.ok ? { ok: true, message: "Reserva reprogramada." } : { ok: false, message: r.error };
                }}
              >
                <div className={ui.grid2}>
                  <label className={ui.field}><span className={ui.label}>Cancha</span>
                    <select className={ui.select} name="courtId" defaultValue={b.courtId}>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                  <label className={ui.field}><span className={ui.label}>Fecha</span><input className={ui.input} type="date" name="date" defaultValue={local.toISODate() ?? ""} required /></label>
                  <label className={ui.field}><span className={ui.label}>Hora</span><input className={ui.input} type="time" name="time" defaultValue={local.toFormat("HH:mm")} required /></label>
                  <label className={ui.field}><span className={ui.label}>Duración</span>
                    <select className={ui.select} name="durationMinutes" defaultValue={b.durationMinutes}>{[...new Set([...(court?.allowedDurations ?? [60, 90]), b.durationMinutes])].sort((x, y) => x - y).map((d) => <option key={d} value={d}>{d} min</option>)}</select></label>
                </div>
              </ActionForm>
            </CollapsibleCard>
          ) : null}

          <section className={ui.card} aria-labelledby="historial">
            <div className={ui.cardHeader}><h2 id="historial">Historial</h2></div>
            <ol className={styles.timeline}>
              {history.map((h) => (<li key={h.key}><strong>{h.title}</strong><span className={ui.faint}>{dt(h.at)} · {h.who}</span></li>))}
            </ol>
          </section>
        </div>

        <div className={ui.stack}>
          <section className={ui.card} aria-labelledby="jugador">
            <div className={ui.cardHeader}><h2 id="jugador">Jugador</h2></div>
            <dl className={styles.dl}>
              <dt>Nombre</dt><dd>{b.customerName}</dd>
              <dt>Teléfono</dt><dd>{b.customerPhone || "—"} <span className={ui.faint}>(ficticio)</span></dd>
              <dt>Email</dt><dd>{b.customerEmail || "—"}</dd>
              <dt>Reservas totales</dt><dd>{count}</dd>
            </dl>
            <div className={ui.row}>{customer ? <Link href={`${BASE}/clientes/${customer.id}`} className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`}>Ver ficha del cliente</Link> : null}</div>
          </section>

          <section className={ui.card} aria-labelledby="pagos">
            <div className={ui.cardHeader}><h2 id="pagos">Pagos y señas</h2><span className={ui.faint}>Registro manual</span></div>
            {payments.length ? (
              <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0, margin: "0 0 1rem" }}>
                {payments.map((p) => (
                  <li key={p.id} className={ui.spread}>
                    <span>
                      <strong>{p.kind === "REFUND" ? "−" : ""}{fm(p.amount)}</strong> · {KIND[p.kind]} · {METHOD[p.method]}
                      <div className={ui.faint}>{dt(p.paidAt)}{p.note ? ` · ${p.note}` : ""}</div>
                    </span>
                    <ActionForm onSubmit={async () => { const r = await run((ov, v, c) => voidPayment(ov, v, c, b.id, p.id), "Pago anulado."); return r.ok ? null : { ok: false, message: r.error }; }} submitLabel="Anular" variant="ghost" small quietSuccess confirm={{ title: "¿Anular este pago?", body: "Se descuenta del total abonado." }} />
                  </li>
                ))}
              </ul>
            ) : <p className={ui.muted}>Todavía no se registraron pagos.</p>}
            {canSettle(money) ? (
              <div className={styles.settle} data-tour="settle">
                <p className={ui.muted}>Saldo pendiente: <strong>{fm(money.due)}</strong>. Cuando lo paguen en el complejo, registralo con un toque.</p>
                <SettleButton due={money.due!} currency={b.currency} customerName={b.customerName} onSettle={async (method, exp) => { const r = await run((ov, v, c) => settleBalance(ov, v, c, b.id, method, exp), "Saldo registrado: la reserva quedó totalmente pagada."); return r.ok ? null : r.error; }} />
              </div>
            ) : null}
            <details className={ui.details} open={!canSettle(money) && payments.length === 0}>
              <summary>Registrar otro pago (seña, pago parcial o devolución)</summary>
              <ActionForm
                submitLabel="Registrar" variant="secondary" className={ui.stack} resetOnSuccess
                onSubmit={async (fd) => {
                  const amount = Math.round(Number(String(fd.get("amount")).replace(",", ".")) * 100);
                  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, message: "Revisá los datos ingresados." };
                  const key = `${b.id}:${payments.length}:${String(fd.get("kind"))}:${amount}`;
                  const r = await run((ov, v, c) => recordPayment(ov, v, c, b.id, { kind: fd.get("kind") as "DEPOSIT" | "PAYMENT" | "REFUND", method: fd.get("method") as keyof typeof METHOD as never, amount, note: String(fd.get("note") ?? ""), idempotencyKey: key, confirmClosed: fd.get("confirmClosed") === "on" }), "Pago registrado.");
                  return r.ok ? { ok: true, message: "Pago registrado." } : { ok: false, message: r.error };
                }}
              >
                <div className={ui.grid2}>
                  <label className={ui.field}><span className={ui.label}>Tipo</span>
                    <select className={ui.select} name="kind" defaultValue={totals.net === 0 ? "DEPOSIT" : "PAYMENT"}><option value="DEPOSIT">Seña</option><option value="PAYMENT">Pago</option>{totals.net > 0 ? <option value="REFUND">Devolución</option> : null}</select></label>
                  <label className={ui.field}><span className={ui.label}>Medio</span>
                    <select className={ui.select} name="method" defaultValue="CASH">{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className={ui.field}><span className={ui.label}>Importe ($)</span>
                    <input className={ui.input} name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required defaultValue={due && money.enforceable ? String(due / 100) : ""} /></label>
                  <label className={ui.field}><span className={ui.label}>Nota (opcional)</span><input className={ui.input} name="note" maxLength={300} placeholder="Ej.: transferencia de Juan" /></label>
                </div>
                {b.status === "CANCELLED" ? (
                  <label className={ui.checkbox}><input type="checkbox" name="confirmClosed" /> <span>Esta reserva está cancelada. Confirmo que quiero registrar un cobro igual (por ejemplo, un cargo por cancelación).</span></label>
                ) : null}
              </ActionForm>
            </details>
          </section>

          {series && series.status === "ACTIVE" ? (
            <section className={ui.card} aria-labelledby="serie">
              <div className={ui.cardHeader}><h2 id="serie">Turno fijo</h2></div>
              <p className={ui.muted}>Podés cancelar solo esta fecha (arriba) o todas las fechas desde esta en adelante.</p>
              <ActionForm onSubmit={async () => { const r = await run((ov, v, c) => cancelSeries(ov, v, c, series.id, b.operatingDate), (x) => `Turno fijo cancelado (${x.cancelled} reserva${x.cancelled === 1 ? "" : "s"}).`); return r.ok ? null : { ok: false, message: r.error }; }}
                submitLabel="Cancelar desde esta fecha" variant="danger" small confirm={{ title: "¿Cancelar el turno fijo?", body: "Se cancelan esta reserva y todas las siguientes de la serie. Las anteriores no se tocan.", confirmLabel: "Sí, cancelar la serie" }} />
            </section>
          ) : null}

          <section className={ui.card} aria-labelledby="notas">
            <div className={ui.cardHeader}><h2 id="notas">Observaciones internas</h2></div>
            <ActionForm className={ui.stack} submitLabel="Guardar" variant="secondary"
              onSubmit={async (fd) => { const r = await run((ov, v, c) => updateBookingNotes(ov, v, c, b.id, { internalNotes: String(fd.get("notes") ?? "") })); return r.ok ? { ok: true, message: "Observaciones guardadas." } : { ok: false, message: r.error }; }}>
              <textarea className={ui.textarea} name="notes" maxLength={2000} defaultValue={b.internalNotes ?? ""} placeholder="Solo las ve el equipo del complejo." aria-label="Observaciones internas" />
            </ActionForm>
          </section>
        </div>
      </div>
    </>
  );
}
