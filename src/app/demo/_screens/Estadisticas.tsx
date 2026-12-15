"use client";

import { useMemo } from "react";
import { formatMoney } from "@/modules/booking/pricing";
import { delta, resolveRange, STATS_PERIOD_LABEL, STATS_PERIODS } from "@/demo/domain/periods";
import { computeStats } from "@/demo/domain/stats";
import { useDemo } from "../_state/DemoProvider";
import { useQuery } from "../_state/useQuery";
import { ui } from "../_ui/kit";
import { ExportDialog } from "../_ui/ExportDialog";
import styles from "../_ui/stats.module.css";

const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const fmtDate = (iso: string) => iso.split("-").reverse().join("/");

function Delta({ curr, prev, invert = false }: { curr: number; prev: number; invert?: boolean }) {
  const v = delta(curr, prev);
  if (v === null) return <span className={ui.statHint}>Sin datos del período anterior</span>;
  const good = invert ? v <= 0 : v >= 0;
  return (
    <span className={ui.statHint}>
      <span className={good ? styles.up : styles.down}>{v > 0 ? "▲" : v < 0 ? "▼" : "="} {Math.abs(v)}%</span> vs. período anterior
    </span>
  );
}

function Bars({ values, labels, unit, title }: { values: number[]; labels: string[]; unit: string; title: string }) {
  const max = Math.max(1, ...values);
  const cols = { gridTemplateColumns: `repeat(${values.length}, minmax(0, 1fr))` };
  const peak = values.indexOf(Math.max(...values));
  return (
    <figure style={{ margin: 0 }}>
      <div className={styles.columns} style={cols} role="img" aria-label={`${title}. Máximo: ${labels[peak]} con ${values[peak]} ${unit}.`}>
        {values.map((v, i) => (
          <div key={labels[i]} className={styles.col} title={`${labels[i]}: ${v} ${unit}`} tabIndex={0} aria-label={`${labels[i]}: ${v} ${unit}`}>
            <span style={{ height: `${(v / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className={styles.axis} style={cols} aria-hidden>
        {labels.map((l, i) => <span key={l}>{values.length > 12 && i % 3 !== 0 ? "" : l}</span>)}
      </div>
      <figcaption className={`${ui.faint} ${styles.peak}`}>
        {values.some((v) => v > 0) ? <>Pico: <strong>{labels[peak]}</strong> ({values[peak]} {unit})</> : "Sin turnos en el período."}
      </figcaption>
    </figure>
  );
}

export function Estadisticas() {
  const { view, now } = useDemo();
  const [q, setQ] = useQuery();
  const tz = view.tenant.timezone;
  const money = (c: number) => formatMoney(c, view.tenant.currency);
  const r = useMemo(() => resolveRange({ period: q.get("period") ?? undefined, from: q.get("from") ?? undefined, to: q.get("to") ?? undefined, date: q.get("date") ?? undefined }, tz, now), [q, tz, now]);
  const { current: curRange, previous: prevRange } = r;
  const s = useMemo(() => computeStats(view, curRange, {}, now), [view, curRange, now]);
  const p = useMemo(() => computeStats(view, prevRange, {}, now), [view, prevRange, now]);
  const hours = s.byHour;

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>{STATS_PERIOD_LABEL[r.period]} · {fmtDate(r.current.from)}{r.current.days > 1 ? ` al ${fmtDate(r.current.to)}` : ""}</p>
          <h1>Estadísticas</h1>
        </div>
        <ExportDialog view={view} now={now} kind="estadisticas" />
      </header>

      <form className={styles.filters} aria-label="Período" onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setQ({ period: String(fd.get("period")), date: String(fd.get("date") ?? ""), from: String(fd.get("from") ?? ""), to: String(fd.get("to") ?? "") });
      }}>
        <label className={ui.field}><span>Período</span>
          <select name="period" defaultValue={r.period} className={ui.select}>{STATS_PERIODS.map((k) => <option key={k} value={k}>{STATS_PERIOD_LABEL[k]}</option>)}</select></label>
        <label className={ui.field}><span>Fecha de referencia</span><input type="date" name="date" defaultValue={q.get("date") ?? ""} className={ui.input} /></label>
        <label className={ui.field}><span>Desde (personalizado)</span><input type="date" name="from" defaultValue={q.get("from") ?? ""} className={ui.input} /></label>
        <label className={ui.field}><span>Hasta (personalizado)</span><input type="date" name="to" defaultValue={q.get("to") ?? ""} className={ui.input} /></label>
        <button className={ui.button} type="submit">Aplicar</button>
      </form>
      {r.error ? <p className={ui.muted} role="status">{r.error}</p> : null}

      <section className={styles.kpis} aria-label="Indicadores del período" data-testid="stats-kpis" data-tour="stats-kpis">
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Cobrado</span><span className={ui.statValue} data-testid="stat-collected">{money(s.collected)}</span><Delta curr={s.collected} prev={p.collected} /></div></div>
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Proyectado</span><span className={ui.statValue} data-testid="stat-projected">{money(s.projected)}</span><span className={ui.statHint}>{s.withoutPrice ? `${s.withoutPrice} reservas sin precio no suman` : "Precio de las reservas activas"}</span></div></div>
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Pendiente de cobro</span><span className={ui.statValue}>{money(s.pendingCollection)}</span><span className={ui.statHint}>Confirmadas/jugadas sin saldar{s.noShowUnpaid ? ` · inasistencias sin cobrar ${money(s.noShowUnpaid)} (no se suman: no hay política de cargo)` : ""}</span></div></div>
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Reservas</span><span className={ui.statValue} data-testid="stat-bookings">{s.bookings}</span><Delta curr={s.bookings} prev={p.bookings} /></div></div>
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Ocupación</span><span className={ui.statValue} data-testid="stat-occupancy">{s.occupancy === null ? "—" : `${s.occupancy}%`}</span><Delta curr={s.occupancy ?? 0} prev={p.occupancy ?? 0} /></div></div>
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Cancelaciones</span><span className={ui.statValue}>{s.cancellationRate}%</span><span className={ui.statHint}>{s.cancelled} canceladas · {s.noShow} ausentes</span></div></div>
        <div className={ui.card}><div className={ui.stat}><span className={ui.statLabel}>Clientes</span><span className={ui.statValue}>{s.customers.total}</span><span className={ui.statHint}>{s.customers.new} nuevos · {s.customers.returning} recurrentes</span></div></div>
      </section>

      <section className={ui.card} aria-labelledby="marketplace" style={{ marginBottom: "1rem" }}>
        <div className={ui.cardHeader}><h2 id="marketplace">Marketplace de TURNUP</h2></div>
        <div className={styles.kpis} style={{ marginBottom: 0 }}>
          <div className={ui.stat}><span className={ui.statLabel}>Visitas a tu ficha</span><span className={ui.statValue}>—</span><span className={ui.statHint}>No disponible en la demostración</span></div>
          <div className={ui.stat}><span className={ui.statLabel}>Reservas desde el catálogo</span><span className={ui.statValue}>—</span><span className={ui.statHint}>No disponible en la demostración (no hay catálogo)</span></div>
          <div className={ui.stat}><span className={ui.statLabel}>Reservas por tu enlace</span><span className={ui.statValue}>{s.bookings}</span><span className={ui.statHint}>Todas las reservas de la demo entran por el enlace del complejo</span></div>
        </div>
      </section>

      <div className={styles.grid}>
        <section className={ui.card} aria-labelledby="horas">
          <div className={ui.cardHeader}><h2 id="horas">Turnos por hora de inicio</h2></div>
          <Bars values={hours.map((h) => h.count)} labels={hours.map((h) => `${String(h.hour).padStart(2, "0")}h`)} unit="turnos" title="Turnos por hora de inicio" />
        </section>
        <section className={ui.card} aria-labelledby="dias">
          <div className={ui.cardHeader}><h2 id="dias">Turnos por día de la semana</h2></div>
          <Bars values={s.byWeekday.map((w) => w.count)} labels={WEEKDAYS} unit="turnos" title="Turnos por día de la semana" />
        </section>
      </div>

      <section className={ui.card} aria-labelledby="canchas" data-tour="stats-courts">
        <div className={ui.cardHeader}><h2 id="canchas">Canchas</h2></div>
        {s.courts.length === 0 ? <p className={ui.muted}>No hay canchas con actividad.</p> : (
          <div style={{ overflowX: "auto" }}>
            <table className={styles.table} data-testid="stats-courts">
              <thead><tr><th>Cancha</th><th className={styles.num}>Reservas</th><th className={styles.num}>Horas</th><th className={styles.num}>Proyectado</th><th>Ocupación</th></tr></thead>
              <tbody>
                {s.courts.map((c) => (
                  <tr key={c.courtId}>
                    <td>{c.name}{c.archived ? <span className={ui.faint}> (archivada)</span> : null}</td>
                    <td className={styles.num}>{c.bookings}</td>
                    <td className={styles.num}>{Math.round((c.minutes / 60) * 10) / 10}</td>
                    <td className={styles.num}>{money(c.revenue)}</td>
                    <td>
                      <div className={ui.row}>
                        <div className={styles.meter} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.occupancy ?? 0} aria-label={`Ocupación ${c.name}`}><span style={{ width: `${Math.min(100, c.occupancy ?? 0)}%` }} /></div>
                        <span className={ui.muted}>{c.occupancy === null ? "Cerrada" : `${c.occupancy}%`}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {s.limitations.length ? (
          <ul className={ui.faint} data-testid="stats-limitations" style={{ marginTop: "0.6rem" }}>
            {s.limitations.map((l) => <li key={l}>{l}</li>)}
          </ul>
        ) : null}
      </section>
      <p className={ui.faint} style={{ marginTop: "1rem" }}>
        &ldquo;Cobrado&rdquo; suma solo los pagos y señas registrados a mano (menos devoluciones). TURNUP no procesa pagos. La capacidad usa el horario semanal, feriados y horarios especiales, solo mientras la cancha estuvo activa; los bloqueos no la reducen. Período anterior comparado: {fmtDate(r.previous.from)} al {fmtDate(r.previous.to)}. Datos ficticios.
      </p>
    </>
  );
}
