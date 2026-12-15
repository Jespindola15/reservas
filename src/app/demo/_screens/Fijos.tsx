"use client";

import { useState } from "react";
import { DateTime } from "luxon";
import { cancelSeries, createSeries, previewSeries, type Occurrence } from "@/demo/domain/mutations";
import { demoErrorMessage } from "@/demo/domain/errors";
import { todayIn } from "@/modules/booking/time";
import { useDemo } from "../_state/DemoProvider";
import { ActionForm, BASE, Link, ui, WEEKDAYS } from "../_ui/kit";

const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const STATUS: Record<string, { label: string; tone: string }> = {
  ok: { label: "Libre", tone: "badgeCONFIRMED" }, taken: { label: "Ocupado", tone: "badgeCANCELLED" },
  closed: { label: "Cerrado / fuera de horario", tone: "badgeEXPIRED" }, past: { label: "Ya pasó", tone: "badgeEXPIRED" },
};

export function Fijos() {
  const { view, now, run } = useDemo();
  const today = todayIn(view.tenant.timezone, now);
  const courts = view.courts.filter((c) => c.isActive);
  const series = view.series.filter((s) => s.status === "ACTIVE").map((s) => ({
    s, customer: view.customers.find((c) => c.id === s.customerId), court: view.courts.find((c) => c.id === s.courtId),
    upcoming: view.bookings.filter((b) => b.seriesId === s.id && (b.status === "PENDING" || b.status === "CONFIRMED") && Date.parse(b.startsAt) > now.getTime()).length,
  }));
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}><Link href={`${BASE}/reservas`}>Reservas</Link> / Turnos fijos</p><h1>Turnos fijos</h1></div></header>
      <div className={ui.grid3}>
        <section className={ui.card} style={{ gridColumn: "span 2" }} aria-labelledby="activos">
          <div className={ui.cardHeader}><h2 id="activos">Activos</h2></div>
          {series.length === 0 ? (
            <div className={ui.empty}><p><strong>Todavía no hay turnos fijos.</strong></p><p className={ui.muted}>Cargá acá a los grupos que juegan todas las semanas: se reservan todas las fechas de una vez y el sistema avisa si alguna ya está ocupada.</p></div>
          ) : (
            <div className={ui.tableWrap}>
              <table className={`${ui.table} ${ui.tableResponsive}`}>
                <thead><tr><th>Cliente</th><th>Cuándo</th><th>Cancha</th><th>Vigencia</th><th>Próximas</th><th><span className="sr-only">Acciones</span></th></tr></thead>
                <tbody>
                  {series.map(({ s, customer, court, upcoming }) => (
                    <tr key={s.id}>
                      <td><strong>{customer?.name}</strong><div className={ui.faint}>{customer?.phone}</div></td>
                      <td data-label="Cuándo">{WEEKDAYS[s.weekday]} {hhmm(s.startMinute)} · {s.durationMinutes} min</td>
                      <td data-label="Cancha">{court?.name}</td>
                      <td data-label="Vigencia">{s.startsOn.split("-").reverse().join("/")} → {s.endsOn.split("-").reverse().join("/")}</td>
                      <td data-label="Próximas">{upcoming}</td>
                      <td data-label="Acciones">
                        <ActionForm submitLabel="Cancelar serie" variant="ghost" small quietSuccess
                          confirm={{ title: `¿Cancelar el turno fijo de ${customer?.name}?`, body: "Se cancelan todas las reservas futuras de la serie. Las pasadas no se tocan.", confirmLabel: "Sí, cancelar" }}
                          onSubmit={async () => { const r = await run((ov, v, c) => cancelSeries(ov, v, c, s.id), (x) => `Turno fijo cancelado (${x.cancelled} reserva${x.cancelled === 1 ? "" : "s"}).`); return r.ok ? null : { ok: false, message: r.error }; }} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className={ui.card} aria-labelledby="nuevo">
          <div className={ui.cardHeader}><h2 id="nuevo">Nuevo turno fijo</h2></div>
          {courts.length ? <SeriesForm today={today} /> : <p className={ui.muted}>Primero creá una cancha.</p>}
        </section>
      </div>
    </>
  );
}

function SeriesForm({ today }: { today: string }) {
  const { view, now, run } = useDemo();
  const courts = view.courts.filter((c) => c.isActive);
  const [courtId, setCourtId] = useState(courts[0]?.id ?? "");
  const [preview, setPreview] = useState<{ occurrences: Occurrence[] } | { error: string } | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [key, setKey] = useState(0);
  const durations = courts.find((c) => c.id === courtId)?.allowedDurations ?? [60];

  const read = (fd: FormData) => ({
    courtId: String(fd.get("courtId")), startsOn: String(fd.get("startsOn")), endsOn: String(fd.get("endsOn")), startTime: String(fd.get("startTime")),
    durationMinutes: Number(fd.get("durationMinutes")), customer: { name: String(fd.get("name")), phone: String(fd.get("phone")), email: String(fd.get("email") ?? "") }, notes: String(fd.get("notes") ?? ""),
  });
  if (result?.ok) {
    return (
      <div className={ui.stack}>
        <p role="status" className={`${ui.alert} ${ui.alertOk}`}>{result.message}</p>
        <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => { setResult(null); setPreview(null); setKey((k) => k + 1); }}>Cargar otro turno fijo</button>
      </div>
    );
  }
  const occ = preview && "occurrences" in preview ? preview.occurrences : null;
  return (
    <form key={key} className={ui.stack} onChange={(e) => { if ((e.target as HTMLElement).closest("fieldset")) return; setPreview(null); setResult(null); }}
      onSubmit={async (e) => {
        e.preventDefault();
        const input = read(new FormData(e.currentTarget));
        setBusy(true);
        try {
          if (!occ) {
            try { setPreview({ occurrences: previewSeries(view, { now }, input).occurrences }); setSkip(new Set()); } catch (err) { setPreview({ error: demoErrorMessage(err) }); }
          } else {
            const r = await run((ov, v, c) => createSeries(ov, v, c, { ...input, skipDates: [...skip] }), (x) => `Turno fijo creado: ${x.created.length} reserva${x.created.length === 1 ? "" : "s"}${x.failed.length ? ` (${x.failed.length} fecha${x.failed.length === 1 ? "" : "s"} no se pudo${x.failed.length === 1 ? "" : "ieron"} reservar)` : ""}.`);
            setResult(r.ok ? { ok: true, message: `Turno fijo creado: ${r.result.created.length} reserva${r.result.created.length === 1 ? "" : "s"}.` } : { ok: false, message: r.error });
          }
        } finally { setBusy(false); }
      }}>
      <div className={ui.grid2}>
        <label className={ui.field}><span className={ui.label}>Cliente</span><input className={ui.input} name="name" required minLength={2} maxLength={80} /></label>
        <label className={ui.field}><span className={ui.label}>Teléfono (ficticio)</span><input className={ui.input} name="phone" required minLength={6} maxLength={30} placeholder="Ej.: DEMO 4821" /></label>
        <label className={ui.field}><span className={ui.label}>Email (opcional)</span><input className={ui.input} name="email" type="email" maxLength={254} /></label>
        <label className={ui.field}><span className={ui.label}>Cancha</span><select className={ui.select} name="courtId" value={courtId} onChange={(e) => setCourtId(e.target.value)}>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Primera fecha</span><input className={ui.input} type="date" name="startsOn" min={today} defaultValue={today} required /><span className={ui.hint}>Se repite el mismo día de la semana.</span></label>
        <label className={ui.field}><span className={ui.label}>Hasta (máx. 26 semanas)</span><input className={ui.input} type="date" name="endsOn" min={today} defaultValue={DateTime.fromISO(today).plus({ weeks: 7 }).toISODate() ?? ""} required /></label>
        <label className={ui.field}><span className={ui.label}>Hora</span><input className={ui.input} type="time" name="startTime" step={900} required /></label>
        <label className={ui.field}><span className={ui.label}>Duración</span><select className={ui.select} name="durationMinutes">{durations.map((d) => <option key={d} value={d}>{d} min</option>)}</select></label>
      </div>
      <label className={ui.field}><span className={ui.label}>Nota interna (opcional)</span><input className={ui.input} name="notes" maxLength={500} /></label>
      {preview && "error" in preview ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{preview.error}</p> : null}
      {occ ? (
        <fieldset className={ui.card} style={{ padding: "1rem" }}>
          <legend className={ui.label}>Fechas ({occ.filter((o) => o.status === "ok").length} libres de {occ.length})</legend>
          <p className={ui.hint}>Las fechas ocupadas o cerradas no se reservan. Podés desmarcar fechas libres que no quieras incluir.</p>
          <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0 }}>
            {occ.map((o) => (
              <li key={o.date} className={ui.spread}>
                <label className={ui.checkbox}>
                  <input type="checkbox" disabled={o.status !== "ok"} checked={o.status === "ok" && !skip.has(o.date)} onChange={(e) => setSkip((p) => { const n = new Set(p); if (e.target.checked) n.delete(o.date); else n.add(o.date); return n; })} />
                  {o.date.split("-").reverse().join("/")}
                </label>
                <span className={`${ui.badge} ${ui[STATUS[o.status]!.tone] ?? ""}`}>{STATUS[o.status]!.label}</span>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      {result && !result.ok ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{result.message}</p> : null}
      <button className={ui.button} disabled={busy || (occ !== null && occ.every((o) => o.status !== "ok"))}>
        {busy ? (occ ? "Creando reservas…" : "Revisando fechas…") : occ ? "Confirmar turno fijo" : "Revisar disponibilidad"}
      </button>
    </form>
  );
}
