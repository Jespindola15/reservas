"use client";

import { useState } from "react";
import { BookingStates } from "@/components/status/BookingStates";
import { formatMoney } from "@/modules/booking/pricing";
import { updateCustomer } from "@/demo/domain/mutations";
import { customerDetailView } from "@/demo/domain/selectors";
import { useDemo } from "../_state/DemoProvider";
import { ActionForm, BASE, Link, Modal, ui, useFmt } from "../_ui/kit";
import { CustomerFields, readCustomer } from "./Clientes";

export function ClienteDetalle({ id }: { id: string }) {
  const { view, now, run } = useDemo();
  const [edit, setEdit] = useState(false);
  const { dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  const data = customerDetailView(view, id, now);
  if (!data) {
    return (<><header className={ui.pageHeader}><div><p className={ui.eyebrow}><Link href={`${BASE}/clientes`}>Clientes</Link></p><h1>No encontramos al cliente</h1></div></header><div className={ui.empty}><Link className={ui.button} href={`${BASE}/clientes`}>Volver a Clientes</Link></div></>);
  }
  const { customer: c, stats, upcoming, history } = data;
  const courtName = (cid: string) => view.courts.find((x) => x.id === cid)?.name ?? "";
  const cur = view.tenant.currency;
  const table = (rows: typeof upcoming, empty: string) => rows.length === 0 ? <p className={ui.muted}>{empty}</p> : (
    <div className={ui.tableWrap}>
      <table className={`${ui.table} ${ui.tableResponsive}`}>
        <thead><tr><th>Turno</th><th>Cancha</th><th>Precio</th><th>Estado</th></tr></thead>
        <tbody>
          {rows.map(({ booking: b, state, money }) => (
            <tr key={b.id}>
              <td><Link href={`${BASE}/reservas/${b.id}`}>{dt(b.startsAt)}</Link><div className={ui.faint}>{b.durationMinutes} min · {b.code}</div></td>
              <td data-label="Cancha">{courtName(b.courtId)}</td>
              <td data-label="Precio">{formatMoney(b.priceAmount, b.currency)}</td>
              <td data-label="Estado"><BookingStates state={state} paymentStatus={b.paymentStatus} money={money} currency={b.currency} compact />{b.cancelReason ? <div className={ui.faint}>{b.cancelReason}</div> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      <header className={ui.pageHeader}>
        <div><p className={ui.eyebrow}><Link href={`${BASE}/clientes`}>Clientes</Link></p><h1>{c.name}</h1></div>
        <div className={ui.row}>
          <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => setEdit(true)}>Editar datos</button>
          <Link href={`${BASE}/calendario?nueva=1&cliente=${c.id}`} className={ui.button}>+ Nueva reserva</Link>
        </div>
      </header>
      <section className={ui.grid3} style={{ marginBottom: "1rem" }}>
        {([["Reservas", stats.total], ["Visitas", stats.visits], ["Última visita", stats.lastVisitAt ? dt(stats.lastVisitAt) : "—"], ["Total abonado", formatMoney(stats.totalPaid, cur)], ["Cancelaciones", stats.cancelled], ["Inasistencias", stats.noShow]] as const).map(([l, v]) => (
          <div key={l} className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>{l}</span><span className={ui.statValue}>{v}</span></div></div>
        ))}
      </section>
      <div className={ui.grid3}>
        <section className={ui.card} aria-labelledby="contacto">
          <div className={ui.cardHeader}><h2 id="contacto">Contacto</h2></div>
          <p>{c.phone || "Sin teléfono"} <span className={ui.faint}>(ficticio)</span></p>
          <p className={ui.muted}>{c.email || "Sin email"}</p>
          <p className={ui.faint}>Cliente desde {c.createdAt ? dt(c.createdAt) : "el inicio de la demo"}</p>
          <ActionForm submitLabel="Guardar observaciones" variant="secondary" className={ui.stack}
            onSubmit={async (fd) => { const r = await run((ov, v, x) => updateCustomer(ov, v, x, c.id, { name: c.name, phone: c.phone, email: c.email, notes: String(fd.get("notes") ?? "") })); return r.ok ? { ok: true, message: "Observaciones guardadas." } : { ok: false, message: r.error }; }}>
            <label className={ui.field}><span className={ui.label}>Observaciones internas</span><textarea className={ui.textarea} name="notes" maxLength={2000} defaultValue={c.notes ?? ""} placeholder="Preferencias, avisos… (no las ve el cliente)" /></label>
          </ActionForm>
        </section>
        <div className={ui.stack} style={{ gridColumn: "span 2", minWidth: 0 }}>
          <section className={ui.card} aria-labelledby="proximas"><div className={ui.cardHeader}><h2 id="proximas">Próximas reservas</h2></div>{table(upcoming, "No tiene reservas próximas.")}</section>
          <section className={ui.card} aria-labelledby="historial"><div className={ui.cardHeader}><h2 id="historial">Historial de reservas</h2>{stats.total > history.length + upcoming.length ? <span className={ui.faint}>Últimas {history.length} de {stats.total}</span> : null}</div>{history.length === 0 ? <p className={ui.empty}>Sin reservas anteriores.</p> : table(history, "")}</section>
        </div>
      </div>
      <Modal open={edit} onClose={() => setEdit(false)} title="Editar cliente">
        <ActionForm submitLabel="Guardar cambios" className={ui.stack}
          onSubmit={async (fd) => { const r = await run((ov, v, x) => updateCustomer(ov, v, x, c.id, readCustomer(fd)), "Datos del cliente actualizados."); if (r.ok) { setEdit(false); return null; } return { ok: false, message: r.error }; }}>
          <CustomerFields c={c} />
        </ActionForm>
      </Modal>
    </>
  );
}
