"use client";

import { useRouter } from "next/navigation";
import { formatMoney, type PriceRule } from "@/modules/booking/pricing";
import { minutesToHHMM } from "@/modules/booking/time";
import { archiveCourt, deleteCourt, restoreCourt, setCourtPrices, setCourtSchedule, updateCourt } from "@/demo/domain/mutations";
import { useDemo } from "../_state/DemoProvider";
import { useQuery } from "../_state/useQuery";
import styles from "../_ui/courts.module.css";
import { ActionForm, BASE, Link, SPORT_LABEL, WEEKDAYS, ui } from "../_ui/kit";
import { CourtFields, courtImage, readCourt } from "./Canchas";

const hhmm = (s: string): number | null => { const m = /^(\d{2}):(\d{2})$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

export function CanchaDetalle({ id }: { id: string }) {
  const { view, run } = useDemo();
  const [q] = useQuery();
  const router = useRouter();
  const court = view.courts.find((c) => c.id === id);
  if (!court) return (<><header className={ui.pageHeader}><div><p className={ui.eyebrow}><Link href={`${BASE}/canchas`}>Canchas</Link></p><h1>No encontramos la cancha</h1></div></header><div className={ui.empty}><Link className={ui.button} href={`${BASE}/canchas`}>Volver a Canchas</Link></div></>);
  const hasHistory = view.bookings.some((b) => b.courtId === id) || view.series.some((x) => x.courtId === id);
  const byDay = new Map(court.schedule.map((r) => [r.weekday, r]));
  const currency = view.tenant.currency;
  const ruleLabel = (r: PriceRule) => (r.specialDate ? `Fecha ${r.specialDate.split("-").reverse().join("/")}` : r.weekday ? WEEKDAYS[r.weekday] : "Todos los días");
  const prices = (base: number | null, rules: PriceRule[], msg: string) => run((ov, v, c) => setCourtPrices(ov, v, c, court.id, base, rules), msg);

  return (
    <>
      <header className={ui.pageHeader}>
        <div><p className={ui.eyebrow}><Link href={`${BASE}/canchas`}>Canchas</Link> / {SPORT_LABEL[court.sport]}</p><h1>{court.name}</h1></div>
        <div className={ui.row}>
          <span className={`${ui.badge} ${court.isActive ? ui.badgeCONFIRMED : ui.badgeEXPIRED}`}>{court.isActive ? "Activa" : "Inactiva"}</span>
          <ActionForm small variant={court.isActive ? "danger" : "secondary"} submitLabel={court.isActive ? "Desactivar" : "Activar"} quietSuccess
            confirm={court.isActive ? { title: "¿Desactivar la cancha?", body: "No se ofrecerán turnos nuevos. Las reservas existentes se conservan." } : undefined}
            onSubmit={async () => {
              const r = await run((ov, v, c) => (court.isActive ? archiveCourt(ov, v, c, court.id) : restoreCourt(ov, v, c, court.id)), court.isActive ? "Cancha desactivada. Ya no recibe reservas nuevas." : "Cancha activada.");
              return r.ok ? null : { ok: false, message: r.error };
            }} />
          {hasHistory ? null : (
            <ActionForm small variant="ghost" submitLabel="Eliminar" confirm={{ title: "¿Eliminar la cancha?", body: "No tiene reservas. Esta acción no se puede deshacer.", confirmLabel: "Eliminar" }}
              onSubmit={async () => {
                const r = await run((ov, v, c) => deleteCourt(ov, v, c, court.id), "Cancha eliminada.");
                if (!r.ok) return { ok: false, message: r.error };
                router.push(`${BASE}/canchas`);
                return null;
              }} />
          )}
        </div>
      </header>

      {q.get("nueva") ? <p className={`${ui.alert} ${ui.alertInfo}`} style={{ marginBottom: "1rem" }}>Cancha creada. Configurá el horario semanal para que empiece a ofrecer turnos.</p> : null}
      {court.schedule.length === 0 ? <p className={`${ui.alert} ${ui.alertWarn}`} style={{ marginBottom: "1rem" }}>Esta cancha no tiene horario: no se pueden reservar turnos.</p> : null}

      <div className={styles.columns}>
        <div className={ui.stack}>
          <section className={ui.card} aria-labelledby="datos">
            <div className={ui.cardHeader}><h2 id="datos">Datos de la cancha</h2></div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={courtImage(court)} alt={`Ilustración de ${court.name}`} style={{ width: "100%", maxHeight: 180, objectFit: "cover", borderRadius: 10, border: "1px solid var(--border)", marginBottom: "1rem" }} />
            <ActionForm submitLabel="Guardar cambios" className={ui.stack}
              onSubmit={async (fd) => { const r = await run((ov, v, c) => updateCourt(ov, v, c, court.id, readCourt(fd)), "Cancha actualizada."); return r.ok ? { ok: true, message: "Cancha actualizada." } : { ok: false, message: r.error }; }}>
              <CourtFields court={court} />
            </ActionForm>
          </section>

          <section className={ui.card} aria-labelledby="horario">
            <div className={ui.cardHeader}><h2 id="horario">Horario semanal</h2><span className={ui.muted}>Si el cierre es anterior a la apertura, termina al día siguiente.</span></div>
            <ActionForm submitLabel="Guardar horario" className={ui.stack}
              onSubmit={async (fd) => {
                const rules: { weekday: number; openMinute: number; closeMinute: number }[] = [];
                for (let wd = 1; wd <= 7; wd++) {
                  if (fd.get(`open_${wd}`) !== "on") continue;
                  const from = hhmm(String(fd.get(`from_${wd}`))), to = hhmm(String(fd.get(`to_${wd}`)));
                  if (from === null || to === null) return { ok: false, message: "Revisá los datos ingresados." };
                  rules.push({ weekday: wd, openMinute: from, closeMinute: to <= from ? to + 1440 : to });
                }
                const r = await run((ov, v, c) => setCourtSchedule(ov, v, c, court.id, rules), "Horario guardado.");
                return r.ok ? { ok: true, message: "Horario guardado." } : { ok: false, message: r.error };
              }}>
              <div>
                {WEEKDAYS.slice(1).map((label, i) => {
                  const wd = i + 1;
                  const r = byDay.get(wd);
                  return (
                    <div key={wd} className={styles.scheduleRow}>
                      <label className={ui.checkbox}><input type="checkbox" name={`open_${wd}`} defaultChecked={Boolean(r)} />{label}</label>
                      <label className={ui.field}><span className="sr-only">Apertura {label}</span><input className={ui.input} type="time" name={`from_${wd}`} defaultValue={r ? minutesToHHMM(r.openMinute % 1440) : "09:00"} /></label>
                      <label className={ui.field}><span className="sr-only">Cierre {label}</span><input className={ui.input} type="time" name={`to_${wd}`} defaultValue={r ? minutesToHHMM(r.closeMinute % 1440) : "23:00"} /></label>
                    </div>
                  );
                })}
              </div>
              <p className={ui.hint}>Las reservas ya tomadas no se modifican.</p>
            </ActionForm>
          </section>
        </div>

        <div className={ui.stack}>
          <section className={ui.card} aria-labelledby="tarifas">
            <div className={ui.cardHeader}><h2 id="tarifas">Tarifas</h2><span className={ui.muted}>Gana la más específica</span></div>
            {court.priceRules.length === 0 ? (
              <p className={ui.muted}>Sin tarifas específicas{court.basePrice != null ? `: se usa el precio base (${formatMoney(court.basePrice, currency)}/h).` : " ni precio base: el precio figura “A confirmar”."}</p>
            ) : (
              <div className={ui.tableWrap}>
                <table className={ui.table}>
                  <thead><tr><th>Cuándo</th><th>Duración</th><th>Precio</th><th><span className="sr-only">Acción</span></th></tr></thead>
                  <tbody>
                    {court.priceRules.map((r, i) => (
                      <tr key={`${i}-${r.amount}-${r.weekday}-${r.startMinute}-${r.specialDate}`}>
                        <td>{ruleLabel(r)}{r.startMinute !== null ? <div className={ui.faint}>{minutesToHHMM(r.startMinute % 1440)}–{minutesToHHMM(r.endMinute! % 1440)}</div> : null}</td>
                        <td>{r.durationMinutes} min</td>
                        <td><strong>{formatMoney(r.amount, currency)}</strong></td>
                        <td><ActionForm submitLabel="Quitar" variant="ghost" small quietSuccess onSubmit={async () => { const r2 = await prices(court.basePrice, court.priceRules.filter((_, j) => j !== i), "Tarifa quitada."); return r2.ok ? null : { ok: false, message: r2.error }; }} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <details style={{ marginTop: "1rem" }}>
              <summary className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`}>+ Agregar tarifa</summary>
              <ActionForm submitLabel="Agregar tarifa" className={ui.stack} resetOnSuccess
                onSubmit={async (fd) => {
                  const amount = Math.round(Number(fd.get("amount")) * 100);
                  const from = hhmm(String(fd.get("from") ?? "")), to = hhmm(String(fd.get("to") ?? ""));
                  if (!Number.isFinite(amount) || amount < 0 || (from === null) !== (to === null)) return { ok: false, message: "Revisá los datos ingresados." };
                  const days = String(fd.get("days"));
                  const wds: (number | null)[] = days === "all" ? [null] : days === "weekdays" ? [1, 2, 3, 4, 5] : days === "weekend" ? [6, 7] : [Number(days)];
                  const special = String(fd.get("specialDate") ?? "") || null;
                  const added: PriceRule[] = wds.map((weekday) => ({ durationMinutes: Number(fd.get("durationMinutes")), weekday: special ? null : weekday, startMinute: from, endMinute: to === null ? null : to <= (from ?? 0) ? to + 1440 : to, specialDate: special, amount }));
                  const r = await prices(court.basePrice, [...court.priceRules, ...added], "Tarifa agregada.");
                  return r.ok ? { ok: true, message: "Tarifa agregada." } : { ok: false, message: r.error };
                }}>
                <div className={ui.grid2} style={{ marginTop: "0.9rem" }}>
                  <label className={ui.field}><span className={ui.label}>Duración</span><select className={ui.select} name="durationMinutes">{court.allowedDurations.map((d) => <option key={d} value={d}>{d} min</option>)}</select></label>
                  <label className={ui.field}><span className={ui.label}>Precio ($)</span><input className={ui.input} name="amount" type="number" min={0} step={1} required /></label>
                  <label className={ui.field}><span className={ui.label}>Días</span>
                    <select className={ui.select} name="days" defaultValue="all"><option value="all">Todos los días</option><option value="weekdays">Lunes a viernes</option><option value="weekend">Fin de semana</option>{WEEKDAYS.slice(1).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>
                  <label className={ui.field}><span className={ui.label}>Fecha especial (opcional)</span><input className={ui.input} name="specialDate" type="date" /></label>
                  <label className={ui.field}><span className={ui.label}>Franja desde (opcional)</span><input className={ui.input} name="from" type="time" /></label>
                  <label className={ui.field}><span className={ui.label}>Franja hasta</span><input className={ui.input} name="to" type="time" /></label>
                </div>
                <p className={ui.hint}>Prioridad: fecha especial › día + franja › franja › día › general › precio base.</p>
              </ActionForm>
            </details>
          </section>
        </div>
      </div>
    </>
  );
}
