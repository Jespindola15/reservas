import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { ActionForm } from "@/components/ActionForm";
import { CollapsibleCard } from "@/components/CollapsibleCard";
import ui from "@/components/ui.module.css";
import { requireTenantPage } from "@/lib/auth/page";
import { isAppError } from "@/lib/errors";
import { hasPermission } from "@/modules/access/authorize";
import { getBookingDetail } from "@/modules/booking/admin-queries";
import { getBookingPayments, KIND_LABEL, METHOD_LABEL, PAYMENT_METHODS } from "@/modules/booking/payments";
import { WhatsAppButton } from "@/components/whatsapp/WhatsAppButton";
import { SuccessNotice } from "@/components/whatsapp/SuccessNotice";
import { SettleBalance } from "@/components/payments/SettleBalance";
import { TransferDecision } from "@/components/payments/TransferDecision";
import { hasTransferFlow, transferIsOpen, transferReviewActions, transferReviewHint, transferReviewKey, TRANSFER_REVIEW_LABEL } from "@/modules/booking/transfer-review";
import { INCIDENT_LABEL, readTransferSnapshot } from "@/modules/payments/transfers";
import { confirmTransferAction, rejectTransferAction } from "../../transferencias/actions";
import { BookingStates } from "@/components/status/BookingStates";
import { canSettle, financialState, operationalState } from "@/modules/booking/states";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime, formatLocalTime } from "@/modules/booking/time";
import { listCourtsAdmin } from "@/modules/courts/service";
import {
  cancelBookingAction,
  completeBookingAction,
  confirmBookingAction,
  noShowBookingAction,
  rejectBookingAction,
  rescheduleBookingAction,
  saveInternalNotesAction,
  recordPaymentAction,
  settleBalanceAction,
  voidPaymentAction,
  cancelSeriesAction,
} from "../../actions";
import { actionLabel } from "../../labels";
import styles from "./detail.module.css";

export const metadata: Metadata = { title: "Detalle de reserva" };

/**
 * Aviso tras una operación (llega por la URL después del redirect). Solo se muestra si la reserva
 * está en el estado que esa operación deja, y ofrece comunicarla por WhatsApp cuando corresponde.
 */
const OK_NOTICES: Record<string, { text: string; statuses: string[]; whatsapp?: string }> = {
  confirmed: { text: "Reserva confirmada.", statuses: ["CONFIRMED"], whatsapp: "confirmacion" },
  rejected: { text: "Solicitud rechazada. El turno quedó libre.", statuses: ["REJECTED"], whatsapp: "rechazada" },
  cancelled: { text: "Reserva cancelada. El turno quedó libre.", statuses: ["CANCELLED"], whatsapp: "cancelada" },
  completed: { text: "Marcada como jugada.", statuses: ["COMPLETED"] },
  no_show: { text: "Marcada como ausente.", statuses: ["NO_SHOW"] },
  rescheduled: { text: "Reserva reprogramada.", statuses: ["PENDING", "CONFIRMED"], whatsapp: "reprogramada" },
  transfer_verified: { text: "Pago verificado y reserva confirmada. Ya avisamos al jugador.", statuses: ["CONFIRMED", "COMPLETED"], whatsapp: "transferencia-aprobada" },
  transfer_rejected: { text: "Reserva rechazada. El turno quedó libre.", statuses: ["REJECTED"], whatsapp: "transferencia-rechazada" },
};

export default async function BookingDetailPage({ params, searchParams }: { params: Promise<{ slug: string; bookingId: string }>; searchParams: Promise<{ ok?: string }> }) {
  const { slug, bookingId } = await params;
  const { ok } = await searchParams;
  const access = await requireTenantPage(slug, "booking.read");
  if (!access) notFound();
  const { ctx, tenant, role } = access;
  let data;
  try {
    data = await getBookingDetail(ctx, bookingId);
  } catch (e) {
    if (isAppError(e) && (e.code === "BOOKING_NOT_FOUND" || e.code === "VALIDATION_ERROR")) notFound();
    throw e;
  }
  const { booking: b, history, receipt, incidents, verifiedByName } = data;
  const tz = tenant.timezone;
  const now = new Date();
  const canManage = hasPermission(role, "booking.manage");
  const expired = b.status === "PENDING" && b.expiresAt !== null && b.expiresAt <= now;
  const active = (b.status === "PENDING" && !expired) || b.status === "CONFIRMED";
  const started = b.startsAt <= now;
  const courts = active && canManage ? (await listCourtsAdmin(ctx)).filter((c) => c.isActive) : [];
  const local = DateTime.fromJSDate(b.startsAt, { zone: tz });
  const pay = await getBookingPayments(ctx, b.id);
  const sum = (k: string) => pay.payments.filter((p) => p.kind === k).reduce((a, p) => a + p.amount, 0);
  const money = financialState(b.priceAmount, { deposits: sum("DEPOSIT"), payments: sum("PAYMENT"), refunds: sum("REFUND"), net: pay.balance.paid }, b.status);
  const state = operationalState(b, now);
  const canPay = hasPermission(role, "payment.record");
  const canVoid = hasPermission(role, "payment.void");
  const canVerify = hasPermission(role, "payments.verify");
  const canReadPayments = hasPermission(role, "payments.read");
  const showTransfer = hasTransferFlow(b) && canReadPayments;
  const tKey = transferReviewKey(b, now);
  const tActions = transferReviewActions(tKey, canVerify);
  const snap = readTransferSnapshot(b.transferSnapshot);
  const transferOpen = transferIsOpen(b, now);
  const hidden = (
    <>
      <input type="hidden" name="bookingId" value={b.id} />
      <input type="hidden" name="version" value={b.version} />
    </>
  );

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}><Link href={`/panel/${slug}/reservas`}>Reservas</Link> / {b.code}</p>
          <h1>{b.customerName}</h1>
        </div>
        <BookingStates state={state} paymentStatus={b.paymentStatus} money={money} currency={b.currency} />
      </header>

      {ok && OK_NOTICES[ok] && OK_NOTICES[ok].statuses.includes(b.status) ? (
        <SuccessNotice
          text={OK_NOTICES[ok].text}
          closeHref={`/panel/${slug}/reservas/${b.id}`}
          whatsapp={OK_NOTICES[ok].whatsapp ? { slug, bookingId: b.id, prefer: OK_NOTICES[ok].whatsapp!, name: b.customerName } : null}
        />
      ) : null}
      {expired ? <p className={`${ui.alert} ${ui.alertWarn}`} style={{ marginBottom: "1rem" }}>La solicitud venció sin aprobarse. El turno se libera automáticamente y ya no puede confirmarse.</p> : null}

      <div className={styles.columns}>
        <div className={ui.stack}>
          {showTransfer ? (
            <section className={`${ui.card} ${transferOpen ? styles.transferOpen : ""}`} aria-labelledby="transferencia-titulo" id="transferencia">
              <div className={ui.cardHeader}>
                <h2 id="transferencia-titulo">Pago por transferencia</h2>
                <span className={`${ui.badge} ${tKey === "VERIFIED" ? ui.badgeCONFIRMED : tKey === "REPORTED" ? ui.badgePENDING : ""}`}>{TRANSFER_REVIEW_LABEL[tKey]}</span>
              </div>
              <p className={ui.muted}>{transferReviewHint(tKey)}</p>
              <dl className={styles.dl}>
                <dt>Seña requerida</dt><dd><strong>{formatMoney(b.amountDue, b.currency)}</strong></dd>
                <dt>Importe verificado</dt><dd>{b.paymentReceivedAmount !== null ? formatMoney(b.paymentReceivedAmount, b.currency) : <span className={ui.faint}>Todavía no verificado</span>}</dd>
                <dt>Saldo pendiente</dt><dd>{pay.balance.due === null ? "Precio a confirmar" : pay.balance.due === 0 ? <span className={`${ui.badge} ${ui.badgeCONFIRMED}`}>Saldado</span> : b.status === "CONFIRMED" || b.status === "COMPLETED" ? <strong>{formatMoney(pay.balance.due, b.currency)}</strong> : <span>{formatMoney(Math.max(0, (b.priceAmount ?? 0) - (b.amountDue ?? 0)), b.currency)} <span className={ui.cellSub}>a pagar en el complejo</span></span>}</dd>
                <dt>Titular que transfiere</dt><dd>{b.transferPayerName ?? <span className={ui.faint}>El mismo jugador ({b.customerName})</span>}</dd>
                <dt>N.º de operación</dt><dd>{b.transferReference ?? <span className={ui.faint}>No informado</span>}</dd>
                <dt>Informada</dt><dd>{b.transferReportedAt ? formatLocalDateTime(b.transferReportedAt, tz) : <span className={ui.faint}>El jugador todavía no avisó</span>}</dd>
                {transferOpen && b.expiresAt ? (<><dt>{tKey === "REPORTED" ? "Plazo para revisar" : "Plazo para transferir"}</dt><dd>hasta {formatLocalDateTime(b.expiresAt, tz)}</dd></>) : null}
                {snap ? (<><dt>Cuenta mostrada al jugador</dt><dd>{[snap.alias, snap.cbuCvu, snap.holderName].filter(Boolean).join(" · ")}</dd></>) : null}
                {b.paymentVerifiedAt ? (<><dt>Verificada</dt><dd>{formatLocalDateTime(b.paymentVerifiedAt, tz)}{verifiedByName ? ` · ${verifiedByName}` : ""}{b.paymentReference ? ` · ref. ${b.paymentReference}` : ""}</dd></>) : null}
                {tKey === "REJECTED" && b.cancelReason ? (<><dt>Motivo del rechazo</dt><dd>{b.cancelReason}</dd></>) : null}
              </dl>

              <div className={styles.receipt}>
                <h3>Comprobante</h3>
                {receipt ? (
                  <>
                    {receipt.contentType === "application/pdf" ? (
                      <p><a className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={`/panel/${slug}/reservas/${b.id}/comprobante`} target="_blank" rel="noopener noreferrer">Abrir comprobante (PDF)</a></p>
                    ) : (
                      <a href={`/panel/${slug}/reservas/${b.id}/comprobante`} target="_blank" rel="noopener noreferrer" aria-label="Abrir el comprobante en una pestaña nueva">
                        {/* eslint-disable-next-line @next/next/no-img-element -- imagen privada servida por una ruta autenticada */}
                        <img src={`/panel/${slug}/reservas/${b.id}/comprobante`} alt={`Comprobante de transferencia de ${b.customerName}`} loading="lazy" />
                      </a>
                    )}
                    <p className={ui.faint}>Adjuntado por el jugador el {formatLocalDateTime(receipt.uploadedAt, tz)}. Es solo un dato para revisar: no acredita el pago.</p>
                  </>
                ) : (
                  <p className={ui.muted}>El jugador no adjuntó comprobante. Podés verificar igual con el n.º de operación y el importe.</p>
                )}
              </div>

              {incidents.length ? (
                <div className={styles.receipt}>
                  <h3>Incidencias de pago</h3>
                  <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {incidents.map((i) => (
                      <li key={i.id}>
                        <strong>{INCIDENT_LABEL[i.kind as keyof typeof INCIDENT_LABEL] ?? i.kind}</strong> · {i.status === "OPEN" ? "Abierta" : "Cerrada"}
                        <div className={ui.faint}>{formatLocalDateTime(i.createdAt, tz)}{i.amount ? ` · ${formatMoney(i.amount, b.currency)}` : ""}{i.notes ? ` · ${i.notes}` : ""}</div>
                      </li>
                    ))}
                  </ul>
                  <p><Link href={`/panel/${slug}/transferencias?reserva=${b.id}`}>Gestionar en Transferencias</Link></p>
                </div>
              ) : null}

              {tActions.verify ? (
                <TransferDecision
                  confirmAction={confirmTransferAction.bind(null, slug, b.id, b.version, "reserva")}
                  rejectAction={rejectTransferAction.bind(null, slug, b.id, b.version, "reserva")}
                  code={b.code}
                  amountDue={b.amountDue}
                  currency={b.currency}
                  reference={b.transferReference}
                />
              ) : tActions.needsPermission ? (
                <p className={`${ui.alert} ${ui.alertInfo}`}>Para verificar este pago hace falta ser Dueño o Administrador. Pedile a alguien con ese rol que lo confirme.</p>
              ) : null}
              <p className={ui.faint} style={{ marginBottom: 0 }}>
                Todos los pagos de esta reserva están en <a href="#pagos">Pagos y señas</a>. <Link href={`/panel/${slug}/transferencias?reserva=${b.id}`}>Ver en Transferencias</Link>
              </p>
            </section>
          ) : null}

          <section className={ui.card} aria-labelledby="turno">
            <div className={ui.cardHeader}><h2 id="turno">Turno</h2></div>
            <dl className={styles.dl}>
              <dt>Cancha</dt><dd>{b.court.name}</dd>
              <dt>Fecha</dt><dd>{formatLocalDateTime(b.startsAt, tz)} a {formatLocalTime(b.endsAt, tz)}</dd>
              <dt>Duración</dt><dd>{b.durationMinutes} min</dd>
              <dt>Precio total</dt><dd>{formatMoney(b.priceAmount, b.currency)}</dd>
              <dt>Seña abonada</dt><dd>{formatMoney(money.deposit, b.currency)}</dd>
              {money.extra ? (<><dt>Pagos adicionales</dt><dd>{formatMoney(money.extra, b.currency)}</dd></>) : null}
              <dt>Total abonado</dt><dd>{formatMoney(pay.balance.paid, b.currency)}</dd>
              <dt>Saldo</dt><dd>{pay.balance.due === null ? "Precio a confirmar" : pay.balance.due === 0 ? <span className={`${ui.badge} ${ui.badgeCONFIRMED}`}>Saldado</span> : pay.balance.enforceable ? <strong>{formatMoney(pay.balance.due, b.currency)}</strong> : <span>{formatMoney(pay.balance.due, b.currency)} sin cobrar <span className={ui.cellSub}>Inasistencia: no hay una política de cargo definida, así que no se considera deuda.</span></span>}</dd>
              {b.series ? (<><dt>Turno fijo</dt><dd>Se repite cada semana hasta el {b.series.endsOn.toISOString().slice(0, 10).split("-").reverse().join("/")}</dd></>) : null}
              <dt>Origen</dt><dd>{b.source === "ONLINE" ? "Página pública" : "Carga manual"}</dd>
              {b.status === "PENDING" && b.expiresAt ? (<><dt>Vence</dt><dd>{formatLocalDateTime(b.expiresAt, tz)}</dd></>) : null}
              {b.notes ? (<><dt>Comentario del jugador</dt><dd>{b.notes}</dd></>) : null}
              {b.cancelReason ? (<><dt>Motivo</dt><dd>{b.cancelReason}</dd></>) : null}
            </dl>
            {canManage && active ? (
              <div className={styles.actions}>
                {b.status === "PENDING" && !transferOpen ? (
                  <>
                    <ActionForm action={confirmBookingAction.bind(null, slug)} submitLabel="Confirmar">{hidden}</ActionForm>
                    <ActionForm action={rejectBookingAction.bind(null, slug)} submitLabel="Rechazar" variant="danger" confirm={{ title: "¿Rechazar la solicitud?", body: "El turno quedará libre." }}>{hidden}</ActionForm>
                  </>
                ) : null}
                {!started ? (
                  <ActionForm action={cancelBookingAction.bind(null, slug)} submitLabel="Cancelar reserva" variant="danger" confirm={{ title: "¿Cancelar la reserva?", body: "El turno quedará libre para otros jugadores. No se puede deshacer.", confirmLabel: "Sí, cancelar" }}>
                    {hidden}
                    <input type="hidden" name="reason" value="Cancelada por el complejo" />
                  </ActionForm>
                ) : null}
                {b.status === "CONFIRMED" && started ? (
                  <>
                    <ActionForm action={completeBookingAction.bind(null, slug)} submitLabel="Marcar como jugada" variant="secondary">{hidden}</ActionForm>
                    <ActionForm action={noShowBookingAction.bind(null, slug)} submitLabel="No se presentó" variant="secondary" confirm={{ title: "¿Marcar como ausente?" }}>{hidden}</ActionForm>
                  </>
                ) : null}
              </div>
            ) : null}
          </section>

          {canManage && active && !started ? (
            <CollapsibleCard id="reprogramar" title="Reprogramar" hint="Se valida horario y superposición en la base de datos">
              <ActionForm action={rescheduleBookingAction.bind(null, slug)} submitLabel="Mover reserva" className={ui.stack} confirm={{ title: "¿Mover la reserva?", body: "Si el nuevo horario está ocupado, no se cambia nada." }}>
                {hidden}
                <div className={ui.grid2}>
                  <label className={ui.field}>
                    <span className={ui.label}>Cancha</span>
                    <select className={ui.select} name="courtId" defaultValue={b.courtId}>
                      {courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </label>
                  <label className={ui.field}>
                    <span className={ui.label}>Fecha</span>
                    <input className={ui.input} type="date" name="date" defaultValue={local.toISODate() ?? ""} required />
                  </label>
                  <label className={ui.field}>
                    <span className={ui.label}>Hora</span>
                    <input className={ui.input} type="time" name="time" defaultValue={local.toFormat("HH:mm")} required />
                  </label>
                  <label className={ui.field}>
                    <span className={ui.label}>Duración</span>
                    <select className={ui.select} name="durationMinutes" defaultValue={b.durationMinutes}>
                      {[60, 90, 120].map((d) => <option key={d} value={d}>{d} min</option>)}
                    </select>
                  </label>
                </div>
              </ActionForm>
            </CollapsibleCard>
          ) : null}

          <section className={ui.card} aria-labelledby="historial">
            <div className={ui.cardHeader}><h2 id="historial">Historial</h2></div>
            <ol className={styles.timeline}>
              {history.map((h) => (
                <li key={h.id}>
                  <strong>{actionLabel(h.action)}</strong>
                  <span className={ui.faint}>
                    {formatLocalDateTime(h.createdAt, tz)} · {h.actorType === "PUBLIC" ? "Jugador" : h.actorType === "SYSTEM" ? "Sistema (automático)" : h.actorName ?? "Equipo"}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className={ui.stack}>
          <section className={ui.card} aria-labelledby="jugador">
            <div className={ui.cardHeader}><h2 id="jugador">Jugador</h2></div>
            <dl className={styles.dl}>
              <dt>Nombre</dt><dd>{b.customerName}</dd>
              <dt>Teléfono</dt><dd>{b.customerPhone ? <a href={`tel:${b.customerPhone.replace(/[^0-9+]/g, "")}`}>{b.customerPhone}</a> : "—"}</dd>
              <dt>Email</dt><dd>{b.customerEmail ?? "—"}</dd>
              <dt>Reservas totales</dt><dd>{b.customer._count.bookings}</dd>
            </dl>
            <div className={ui.row}>
              <WhatsAppButton slug={slug} bookingId={b.id} name={b.customerName} small />
              <Link href={`/panel/${slug}/clientes/${b.customer.id}`} className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`}>Ver ficha del cliente</Link>
            </div>
          </section>
          <section className={ui.card} aria-labelledby="pagos">
            <div className={ui.cardHeader}><h2 id="pagos">Pagos y señas</h2><span className={ui.faint}>Registro manual</span></div>
            {pay.payments.length ? (
              <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0, margin: "0 0 1rem" }}>
                {pay.payments.map((p) => (
                  <li key={p.id} className={ui.spread}>
                    <span>
                      <strong>{p.kind === "REFUND" ? "−" : ""}{formatMoney(p.amount, pay.currency)}</strong> · {KIND_LABEL[p.kind]} · {METHOD_LABEL[p.method]}
                      <div className={ui.faint}>{formatLocalDateTime(p.paidAt, tz)}{p.note ? ` · ${p.note}` : ""}</div>
                    </span>
                    {canVoid ? (
                      <ActionForm action={voidPaymentAction.bind(null, slug, b.id, p.id)} submitLabel="Anular" variant="ghost" small quietSuccess confirm={{ title: "¿Anular este pago?", body: "Se descuenta del total abonado. Queda registrado en el historial." }} />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : <p className={ui.muted}>Todavía no se registraron pagos.</p>}
            {canPay && canSettle(money) ? (
              <div className={styles.settle}>
                <p className={ui.muted}>Saldo pendiente: <strong>{formatMoney(money.due, b.currency)}</strong>. Cuando lo paguen en el complejo, registralo con un toque.</p>
                <SettleBalance action={settleBalanceAction.bind(null, slug, b.id)} due={money.due!} currency={b.currency} customerName={b.customerName} idempotencyKey={randomUUID()} />
              </div>
            ) : null}
            {canPay ? (
              <details className={ui.details} open={!canSettle(money) && pay.payments.length === 0}>
              <summary>Registrar otro pago (seña, pago parcial o devolución)</summary>
              <ActionForm action={recordPaymentAction.bind(null, slug, b.id)} submitLabel="Registrar" variant="secondary" className={ui.stack} idempotencyKey={randomUUID()} resetOnSuccess>
                <div className={ui.grid2}>
                  <label className={ui.field}><span className={ui.label}>Tipo</span>
                    <select className={ui.select} name="kind" defaultValue={pay.balance.paid === 0 ? "DEPOSIT" : "PAYMENT"}>
                      <option value="DEPOSIT">Seña</option><option value="PAYMENT">Pago</option>{pay.balance.paid > 0 ? <option value="REFUND">Devolución</option> : null}
                    </select>
                  </label>
                  <label className={ui.field}><span className={ui.label}>Medio</span>
                    <select className={ui.select} name="method" defaultValue="CASH">
                      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
                    </select>
                  </label>
                  <label className={ui.field}><span className={ui.label}>Importe ($)</span>
                    <input className={ui.input} name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required defaultValue={pay.balance.due && pay.balance.enforceable ? String(pay.balance.due / 100) : ""} />
                  </label>
                  <label className={ui.field}><span className={ui.label}>Nota (opcional)</span>
                    <input className={ui.input} name="note" maxLength={300} placeholder="Ej.: transferencia de Juan" />
                  </label>
                </div>
                {b.status === "CANCELLED" ? (
                  <label className={ui.checkbox}><input type="checkbox" name="confirmClosed" /> <span>Esta reserva está cancelada. Confirmo que quiero registrar un cobro igual (por ejemplo, un cargo por cancelación).</span></label>
                ) : null}
              </ActionForm>
              </details>
            ) : null}
          </section>

          {b.series && b.series.status === "ACTIVE" && canManage ? (
            <section className={ui.card} aria-labelledby="serie">
              <div className={ui.cardHeader}><h2 id="serie">Turno fijo</h2></div>
              <p className={ui.muted}>Podés cancelar solo esta fecha (arriba) o todas las fechas desde esta en adelante.</p>
              <ActionForm action={cancelSeriesAction.bind(null, slug, b.series.id)} submitLabel="Cancelar desde esta fecha" variant="danger" small confirm={{ title: "¿Cancelar el turno fijo?", body: "Se cancelan esta reserva y todas las siguientes de la serie. Las anteriores no se tocan.", confirmLabel: "Sí, cancelar la serie" }}>
                <input type="hidden" name="fromDate" value={local.toISODate() ?? ""} />
              </ActionForm>
            </section>
          ) : null}

          <section className={ui.card} aria-labelledby="notas">
            <div className={ui.cardHeader}><h2 id="notas">Observaciones internas</h2></div>
            {canManage ? (
              <ActionForm action={saveInternalNotesAction.bind(null, slug)} submitLabel="Guardar" variant="secondary" className={ui.stack}>
                <input type="hidden" name="bookingId" value={b.id} />
                <textarea className={ui.textarea} name="notes" maxLength={2000} defaultValue={b.internalNotes ?? ""} placeholder="Solo las ve el equipo del complejo." aria-label="Observaciones internas" />
              </ActionForm>
            ) : (
              <p className={ui.muted}>{b.internalNotes ?? "Sin observaciones."}</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
