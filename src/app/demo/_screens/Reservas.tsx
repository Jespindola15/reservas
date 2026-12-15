"use client";

import { BookingStates } from "@/components/status/BookingStates";
import { transferIsOpen } from "@/modules/booking/transfer-review";
import { canSettle } from "@/modules/booking/states";
import { FINANCE_FILTER_LABEL, listBookingsView } from "@/demo/domain/selectors";
import { settleBalance } from "@/demo/domain/mutations";
import { useDemo } from "../_state/DemoProvider";
import { ExportDialog } from "../_ui/ExportDialog";
import { useQuery } from "../_state/useQuery";
import { BASE, FilterBar, Link, Pager, SettleButton, STATUS_LABEL, ui, useFmt } from "../_ui/kit";

export function Reservas() {
  const { view, now, run } = useDemo();
  const [q, setQ] = useQuery();
  const sp = Object.fromEntries(q.entries()) as Record<string, string | undefined>;
  const { money: fm, dt, tm } = useFmt(view.tenant.timezone, view.tenant.currency);
  const res = listBookingsView(view, { q: sp.q, status: sp.status, court: sp.court, from: sp.from, to: sp.to, finanzas: sp.finanzas, cuando: sp.cuando, page: sp.page ? Number(sp.page) : 1 }, now);
  const courtName = (id: string) => view.courts.find((c) => c.id === id)?.name ?? "";
  const quick = (o: Record<string, string | undefined>) => {
    const merged: Record<string, string | undefined> = { ...sp, page: undefined, ...o };
    const p = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => Boolean(e[1])));
    return `${BASE}/reservas${p.toString() ? `?${p}` : ""}`;
  };
  const anyFilter = Boolean(sp.q || sp.status || sp.court || sp.from || sp.to || sp.finanzas || sp.cuando);
  const sel = (k: string) => (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => setQ({ [k]: e.target.value, page: null });

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Gestión</p>
          <h1>Reservas</h1>
          <p className={ui.muted}>Buscá y revisá reservas pasadas y futuras. Para ver horarios libres, usá el Calendario.</p>
        </div>
        <div className={ui.row}>
          <ExportDialog view={view} now={now} kind="reservas" />
          <Link href={`${BASE}/reservas/fijos`} className={`${ui.button} ${ui.buttonSecondary}`}>Turnos fijos</Link>
          <Link href={`${BASE}/calendario?nueva=1`} className={ui.button}>+ Reserva manual</Link>
        </div>
      </header>

      <nav className={ui.chips} aria-label="Atajos" style={{ marginBottom: "var(--sp-3)" }}>
        <Link className={ui.chip} aria-current={!sp.cuando && !sp.finanzas ? "page" : undefined} href={quick({ cuando: undefined, finanzas: undefined })}>Todas</Link>
        <Link className={ui.chip} aria-current={sp.cuando === "proximas" && !sp.finanzas ? "page" : undefined} href={quick({ cuando: "proximas", finanzas: undefined })}>Próximas</Link>
        <Link className={ui.chip} aria-current={sp.cuando === "anteriores" && !sp.finanzas ? "page" : undefined} href={quick({ cuando: "anteriores", finanzas: undefined })}>Anteriores</Link>
        <Link className={ui.chip} aria-current={sp.finanzas === "con-saldo" ? "page" : undefined} href={quick({ finanzas: "con-saldo" })}>Con saldo pendiente</Link>
      </nav>

      <FilterBar label="Buscar reservas" placeholder="Nombre, teléfono o código" q={sp.q ?? ""} onSearch={(v) => setQ({ q: v, page: null })}
        active={Boolean(sp.status || sp.court || sp.from || sp.to || sp.finanzas)} onClear={() => setQ({ q: null, status: null, court: null, from: null, to: null, finanzas: null, cuando: null, page: null })}>
        <label className={ui.field}><span className={ui.label}>Estado</span>
          <select className={ui.select} value={sp.status ?? ""} onChange={sel("status")}><option value="">Todos</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Pago</span>
          <select className={ui.select} value={sp.finanzas ?? ""} onChange={sel("finanzas")}><option value="">Todos</option>{Object.entries(FINANCE_FILTER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Cancha</span>
          <select className={ui.select} value={sp.court ?? ""} onChange={sel("court")}><option value="">Todas</option>{view.courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Desde</span><input className={ui.input} type="date" value={sp.from ?? ""} onChange={sel("from")} /></label>
        <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" value={sp.to ?? ""} onChange={sel("to")} /></label>
      </FilterBar>

      <section className={ui.card} data-tour="bookings-list">
        <div className={ui.cardHeader}>
          <h2>{res.total} {res.total === 1 ? "reserva" : "reservas"}</h2>
          <span className={ui.muted}>Página {res.page} de {res.pages}</span>
        </div>
        {res.rows.length === 0 ? (
          <div className={ui.empty}><span>{sp.finanzas === "con-saldo" ? "No hay reservas con saldo pendiente. Todo registrado." : "No hay reservas con esos filtros."}</span>{anyFilter ? <button type="button" className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} onClick={() => setQ({ q: null, status: null, court: null, from: null, to: null, finanzas: null, cuando: null, page: null })}>Ver todas</button> : null}</div>
        ) : (
          <div className={ui.tableWrap}>
            <table className={`${ui.table} ${ui.tableResponsive}`}>
              <thead><tr><th>Turno</th><th>Cliente</th><th style={{ textAlign: "right" }}>Precio</th><th style={{ textAlign: "right" }}>Seña</th><th style={{ textAlign: "right" }}>Pagos adic.</th><th style={{ textAlign: "right" }}>Saldo</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {res.rows.map(({ booking: b, state, money: m }) => (
                  <tr key={b.id}>
                    <td>
                      <Link href={`${BASE}/reservas/${b.id}`}>{dt(b.startsAt)}</Link>
                      <div className={ui.faint}>hasta {tm(b.endsAt)} · {courtName(b.courtId)} · {b.code}</div>
                    </td>
                    <td data-label="Cliente"><Link href={`${BASE}/reservas/${b.id}`} className={ui.linkPlain}>{b.customerName}</Link><div className={ui.faint}>{b.customerPhone}</div></td>
                    <td data-label="Precio" className={ui.num} style={{ textAlign: "right" }}>{fm(b.priceAmount)}</td>
                    <td data-label="Seña" className={ui.num} style={{ textAlign: "right" }}>{m.deposit ? fm(m.deposit) : "—"}</td>
                    <td data-label="Pagos adic." className={ui.num} style={{ textAlign: "right" }}>{m.extra ? fm(m.extra) : "—"}</td>
                    <td data-label="Saldo" className={ui.num} style={{ textAlign: "right" }}>
                      {m.due === null ? "—" : !m.enforceable ? <span className={ui.faint}>No exigible</span> : m.due === 0 ? "$ 0" : <strong>{fm(m.due)}</strong>}
                    </td>
                    <td data-label="Estado">
                      <BookingStates state={state} paymentStatus={b.paymentStatus} money={m} currency={b.currency} compact />
                      {state === "PENDING" && b.expiresAt ? <div className={ui.faint}>vence {tm(b.expiresAt)}</div> : null}
                    </td>
                    <td data-label="Acción">
                      <div className={ui.actionsInline}>
                        {transferIsOpen({ status: state, paymentStatus: b.paymentStatus, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }, now) ? (
                          <Link href={`${BASE}/reservas/${b.id}#transferencia`} className={`${ui.button} ${ui.buttonSmall}`}>{b.paymentStatus === "TRANSFER_REPORTED" ? "Verificar pago" : "Ver pago"}</Link>
                        ) : null}
                        {canSettle(m) ? (
                          <SettleButton due={m.due!} currency={b.currency} customerName={b.customerName} compact
                            onSettle={async (method, exp) => { const r = await run((ov, v, c) => settleBalance(ov, v, c, b.id, method, exp), "Saldo registrado: la reserva quedó totalmente pagada."); return r.ok ? null : r.error; }} />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={res.page} pages={res.pages} onPage={(p) => setQ({ page: String(p) })} />
      </section>
    </>
  );
}
