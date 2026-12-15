"use client";

import { localDateTimeToInstant, minutesToHHMM, todayIn } from "@/modules/booking/time";
import { createBlock, createException, deleteBlock, deleteException, type ScheduleConflicts } from "@/demo/domain/mutations";
import { useDemo } from "../_state/DemoProvider";
import { ActionForm, ui, useFmt } from "../_ui/kit";

function conflictNote(c: ScheduleConflicts): string {
  if (c.count === 0) return "";
  const codes = c.sample.map((x) => x.code).join(", ");
  return ` Atención: ${c.count} ${c.count === 1 ? "reserva activa quedó" : "reservas activas quedaron"} fuera del nuevo horario (${codes}${c.count > c.sample.length ? "…" : ""}). No se modificaron: revisalas en Reservas para mantenerlas, reprogramarlas o cancelarlas.`;
}

const hhmm = (v: FormDataEntryValue | null): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(v ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Feriados, días especiales y bloqueos: mismas pantallas, campos y reglas que el panel real. */
export function Horarios() {
  const { view, now, run } = useDemo();
  const tz = view.tenant.timezone;
  const today = todayIn(tz, now);
  const { dt } = useFmt(tz, view.tenant.currency);
  const active = view.courts.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const courtName = (id: string | null) => (id ? view.courts.find((c) => c.id === id)?.name : null);
  const exceptions = view.exceptions.filter((e) => e.date >= today).sort((a, b) => (a.date < b.date ? -1 : 1));
  const blocks = view.blocks.filter((b) => Date.parse(b.endsAt) > now.getTime()).sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));

  const courtSelect = (allLabel?: string) => (
    <label className={ui.field}>
      <span className={ui.label}>Cancha</span>
      <select className={ui.select} name="courtId">
        {allLabel ? <option value="">{allLabel}</option> : null}
        {active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
  );

  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Configuración</p>
          <h1>Feriados, días especiales y bloqueos</h1>
        </div>
      </header>

      <div className={ui.grid3}>
        <section className={ui.card} aria-labelledby="excepciones">
          <div className={ui.cardHeader}><h2 id="excepciones">Feriados y días especiales</h2></div>
          {exceptions.length === 0 ? (
            <p className={ui.muted}>No hay excepciones próximas: rige el horario semanal.</p>
          ) : (
            <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {exceptions.map((e) => (
                <li key={e.id} className={ui.spread}>
                  <span>
                    <strong>{e.date.split("-").reverse().join("/")}</strong> · {e.reason}
                    <div className={ui.faint}>
                      {e.kind === "CLOSED" ? "Cerrado" : `Horario especial ${minutesToHHMM(e.openMinute!)}–${minutesToHHMM(e.closeMinute!)}`}
                      {" · "}
                      {courtName(e.courtId) ?? "Todo el complejo"}
                    </div>
                  </span>
                  <ActionForm submitLabel="Quitar" variant="ghost" small quietSuccess
                    onSubmit={async () => { const r = await run((ov, v, c) => deleteException(ov, v, c, e.id), "Excepción eliminada."); return r.ok ? null : { ok: false, message: r.error }; }} />
                </li>
              ))}
            </ul>
          )}
          <hr style={{ border: 0, borderTop: "1px solid var(--border)", margin: "1rem 0" }} />
          <ActionForm submitLabel="Registrar" className={ui.stack} resetOnSuccess
            onSubmit={async (fd) => {
              const kind = fd.get("kind") === "SPECIAL_HOURS" ? "SPECIAL_HOURS" : "CLOSED";
              const from = hhmm(fd.get("from")), to = hhmm(fd.get("to"));
              const r = await run((ov, v, c) => createException(ov, v, c, {
                courtId: String(fd.get("courtId") ?? "") || null, date: String(fd.get("date") ?? ""), kind,
                openMinute: kind === "SPECIAL_HOURS" ? from : null,
                // "Hasta" menor o igual que "desde" = cierra al día siguiente (igual que en el panel real).
                closeMinute: kind === "SPECIAL_HOURS" && from !== null && to !== null ? (to <= from ? to + 1440 : to) : null,
                reason: String(fd.get("reason") ?? ""),
              }), "");
              if (!r.ok) return { ok: false, message: r.error };
              return { ok: true, message: (kind === "CLOSED" ? "Cierre registrado. Ese día no se ofrecen turnos." : "Horario especial registrado.") + conflictNote(r.result.conflicts) };
            }}>
            <div className={ui.grid2}>
              <label className={ui.field}><span className={ui.label}>Fecha</span><input className={ui.input} type="date" name="date" min={today} required /></label>
              <label className={ui.field}>
                <span className={ui.label}>Tipo</span>
                <select className={ui.select} name="kind" defaultValue="CLOSED">
                  <option value="CLOSED">Cerrado (feriado / cierre)</option>
                  <option value="SPECIAL_HOURS">Horario especial</option>
                </select>
              </label>
            </div>
            {courtSelect("Todo el complejo")}
            <div className={ui.grid2}>
              <label className={ui.field}><span className={ui.label}>Desde (horario especial)</span><input className={ui.input} type="time" name="from" /></label>
              <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="time" name="to" /></label>
            </div>
            <label className={ui.field}><span className={ui.label}>Motivo</span><input className={ui.input} name="reason" required minLength={2} maxLength={200} placeholder="Feriado nacional" /></label>
            <p className={ui.hint}>Ese día deja de ofrecer turnos (o solo ofrece el horario especial). Las reservas existentes no se cancelan solas: revisalas en el calendario.</p>
          </ActionForm>
        </section>

        <section className={ui.card} aria-labelledby="bloqueos">
          <div className={ui.cardHeader}><h2 id="bloqueos">Bloqueos de mantenimiento</h2></div>
          {blocks.length === 0 ? (
            <p className={ui.muted}>No hay bloqueos vigentes.</p>
          ) : (
            <ul className={ui.stackSm} style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {blocks.map((b) => (
                <li key={b.id} className={ui.spread}>
                  <span>
                    <strong>{courtName(b.courtId)}</strong> · {b.reason}
                    <div className={ui.faint}>{dt(b.startsAt)} → {dt(b.endsAt)}</div>
                  </span>
                  <ActionForm submitLabel="Quitar" variant="ghost" small quietSuccess
                    onSubmit={async () => { const r = await run((ov, v, c) => deleteBlock(ov, v, c, b.id), "Bloqueo eliminado."); return r.ok ? null : { ok: false, message: r.error }; }} />
                </li>
              ))}
            </ul>
          )}
          <hr style={{ border: 0, borderTop: "1px solid var(--border)", margin: "1rem 0" }} />
          <ActionForm submitLabel="Bloquear" className={ui.stack} resetOnSuccess
            onSubmit={async (fd) => {
              const date = String(fd.get("date") ?? "");
              const startsAt = localDateTimeToInstant(date, String(fd.get("from") ?? ""), tz);
              let endsAt = localDateTimeToInstant(date, String(fd.get("to") ?? ""), tz);
              if (!startsAt || !endsAt) return { ok: false, message: "Revisá los datos ingresados." };
              // "Hasta" menor o igual que "desde" = termina al día siguiente (p. ej. 22:00 a 02:00).
              if (endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 86_400_000);
              const r = await run((ov, v, c) => createBlock(ov, v, c, { courtId: String(fd.get("courtId") ?? ""), startsAt, endsAt: endsAt!, reason: String(fd.get("reason") ?? "") }), "Horario bloqueado.");
              return r.ok ? { ok: true, message: "Horario bloqueado." } : { ok: false, message: r.error };
            }}>
            {courtSelect()}
            <label className={ui.field}><span className={ui.label}>Fecha</span><input className={ui.input} type="date" name="date" min={today} defaultValue={today} required /></label>
            <div className={ui.grid2}>
              <label className={ui.field}><span className={ui.label}>Desde</span><input className={ui.input} type="time" name="from" required /></label>
              <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="time" name="to" required /></label>
            </div>
            <label className={ui.field}><span className={ui.label}>Motivo</span><input className={ui.input} name="reason" required minLength={2} maxLength={200} placeholder="Cambio de césped" /></label>
            <p className={ui.hint}>No se puede bloquear un intervalo con reservas activas: la base de datos lo impide.</p>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
