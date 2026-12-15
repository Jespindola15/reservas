"use client";

import { useState } from "react";
import { formatMoney } from "@/modules/booking/pricing";
import { findDuplicates, listCustomersView } from "@/demo/domain/selectors";
import { useDemo } from "../_state/DemoProvider";
import { ExportDialog } from "../_ui/ExportDialog";
import { useQuery } from "../_state/useQuery";
import { BASE, Link, Pager, ui, useFmt } from "../_ui/kit";

export function Clientes() {
  const { view, now } = useDemo();
  const [q, setQ] = useQuery();
  const sp = { q: q.get("q") ?? "", filtro: q.get("filtro") ?? "all", page: Number(q.get("page") ?? 1) || 1 };
  const { dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  const data = listCustomersView(view, { q: sp.q, filtro: sp.filtro, page: sp.page }, now);
  const dups = findDuplicates(view);
  const cur = view.tenant.currency;
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? sp.q;

  return (
    <>
      <header className={ui.pageHeader}>
        <div><p className={ui.eyebrow}>Gestión</p><h1>Clientes</h1></div>
        <ExportDialog view={view} now={now} kind="clientes" />
      </header>
      <form className={ui.toolbar} role="search" onSubmit={(e) => { e.preventDefault(); setQ({ q: shown.trim(), page: null }); setText(null); }}>
        <label className="sr-only" htmlFor="q">Buscar cliente</label>
        <input id="q" className={ui.input} value={shown} onChange={(e) => setText(e.target.value)} maxLength={80} placeholder="Buscar por nombre, teléfono o email" style={{ flex: "2 1 220px", width: "auto" }} />
        <label className="sr-only" htmlFor="filtro">Filtrar clientes</label>
        <select id="filtro" className={ui.select} value={sp.filtro} onChange={(e) => setQ({ filtro: e.target.value === "all" ? null : e.target.value, page: null })} style={{ flex: "1 1 200px", width: "auto", maxWidth: "100%" }}>
          <option value="all">Todos</option>
          <option value="frequent">Frecuentes (4+ visitas en 90 días)</option>
          <option value="inactive">Sin turnos hace 60 días</option>
          <option value="noshow">Con ausencias</option>
        </select>
        <button className={ui.button}>Buscar</button>
        {sp.q || sp.filtro !== "all" ? <button type="button" className={`${ui.button} ${ui.buttonGhost}`} onClick={() => { setQ({ q: null, filtro: null, page: null }); setText(null); }}>Limpiar</button> : null}
      </form>
      <section className={ui.card} data-tour="clients-list">
        <div className={ui.cardHeader}><h2>{data.total} {data.total === 1 ? "cliente" : "clientes"}</h2><span className={ui.muted}>Datos ficticios de demostración</span></div>
        {data.rows.length === 0 ? (
          <p className={ui.empty}>{sp.q || sp.filtro !== "all" ? "No encontramos clientes con esa búsqueda." : "Todavía no hay clientes: se crean solos al registrar reservas."}</p>
        ) : (
          <div className={ui.tableWrap}>
            <table className={`${ui.table} ${ui.tableResponsive}`}>
              <thead><tr><th>Cliente</th><th>Contacto</th><th>Reservas</th><th>Visitas</th><th>Cancel./ausencias</th><th>Última visita</th><th>Abonado</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.customer.id}>
                    <td><Link href={`${BASE}/clientes/${r.customer.id}`}>{r.customer.name}</Link></td>
                    <td data-label="Contacto">{r.customer.phone || "—"}<div className={ui.faint}>{r.customer.email}</div></td>
                    <td data-label="Reservas">{r.bookings}</td>
                    <td data-label="Visitas">{r.visits}</td>
                    <td data-label="Cancel./ausencias">{r.cancellations > 0 ? <span className={`${ui.badge} ${ui.badgeCANCELLED}`}>{r.cancellations}</span> : "0"}</td>
                    <td data-label="Última visita">{r.lastVisitAt ? dt(r.lastVisitAt) : "—"}</td>
                    <td data-label="Abonado">{formatMoney(r.totalPaid, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={data.page} pages={data.pages} onPage={(p) => setQ({ page: String(p) })} />
      </section>
      {dups.length > 0 ? (
        <section className={ui.card} style={{ marginTop: "1rem" }} aria-labelledby="duplicados">
          <div className={ui.cardHeader}><h2 id="duplicados">Posibles duplicados</h2><span className={ui.muted}>Comparten teléfono o email. Revisalos: no se unen solos.</span></div>
          <ul className={ui.stack} style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {dups.map((g) => (
              <li key={g.customers.map((c) => c.id).join("-")}>
                <span className={ui.faint}>{g.reason === "phone" ? "Mismo teléfono" : "Mismo email"}: </span>
                {g.customers.map((c, i) => <span key={c.id}>{i > 0 ? " · " : ""}<Link href={`${BASE}/clientes/${c.id}`}>{c.name}</Link></span>)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
