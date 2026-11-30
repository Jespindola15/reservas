"use client";

import { useCallback, useId, useMemo, useRef, useState } from "react";
import ui from "@/components/ui.module.css";
import { prepareAvailabilityShareAction, type AvailabilityShareResult } from "@/app/panel/[slug]/whatsapp-actions";
import { buildAvailabilityMessage, SHARE_MAX_LENGTH, slotKey } from "@/modules/messaging/availability-message";
import styles from "./share.module.css";

type Result = Extract<AvailabilityShareResult, { ok: true }>["result"];
type Filters = { date: string; sport: string; courtId: string; duration: string; from: string; to: string };

/**
 * «Compartir disponibilidad» (V2 etapa G): busca los horarios libres reales en el servidor, deja
 * elegir cuáles incluir y arma el mensaje con el enlace público. Para grupos: copiar o el
 * compartir oficial de WhatsApp (wa.me sin número: la persona elige el chat). No reserva nada.
 */
export function ShareAvailability({ slug, date, label = "Compartir disponibilidad" }: { slug: string; date: string; label?: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();
  const seq = useRef(0);
  const [f, setF] = useState<Filters>({ date, sport: "", courtId: "", duration: "", from: "", to: "" });
  const [res, setRes] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [prices, setPrices] = useState(false);
  const [text, setText] = useState<string | null>(null); // null = sin editar (sigue a la selección)
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);

  const search = useCallback(async (q: Filters) => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const input = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== ""));
      const r = await prepareAvailabilityShareAction(slug, input);
      if (n !== seq.current) return;
      if (!r.ok) { setError(r.message); setRes(null); return; }
      setRes(r.result);
      setSelected(new Set(r.result.data.courts.flatMap((c) => c.slots.map((s) => slotKey(c.id, s.startsAt)))));
      setText(null);
      setCopied(null);
    } catch {
      if (n === seq.current) setError("No se pudo consultar la disponibilidad. Probá de nuevo.");
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [slug]);

  const open = () => {
    dialogRef.current?.showModal();
    if (!res) void search(f);
  };

  const generated = useMemo(() => (res ? buildAvailabilityMessage(res.data, selected, prices) : ""), [res, selected, prices]);
  const message = text ?? generated;
  const edited = text !== null && text !== generated;
  const total = res?.data.courts.reduce((n, c) => n + c.slots.length, 0) ?? 0;
  const canShare = !!res && selected.size > 0 && message.trim().length > 0;
  const href = canShare ? `https://wa.me/?text=${encodeURIComponent(message.slice(0, SHARE_MAX_LENGTH))}` : null;
  const hasPrices = !!res?.data.courts.some((c) => c.slots.some((s) => s.priceAmount !== null));

  const set = (k: keyof Filters, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === "sport" ? { courtId: "" } : {}) }));
  const toggle = (key: string) => {
    setSelected((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    setCopied(null);
  };
  const all = (on: boolean) => setSelected(on && res ? new Set(res.data.courts.flatMap((c) => c.slots.map((s) => slotKey(c.id, s.startsAt)))) : new Set());

  const copy = async () => {
    try { await navigator.clipboard.writeText(message); setCopied("ok"); }
    catch { (document.getElementById(textId) as HTMLTextAreaElement | null)?.select(); setCopied("fail"); }
  };

  const courtsForSport = res?.options.courts.filter((c) => !f.sport || c.sport === f.sport) ?? [];

  return (
    <>
      <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={open}>{label}</button>
      <dialog ref={dialogRef} className={`${ui.dialog} ${ui.dialogWide}`} aria-labelledby={titleId} onClose={() => { seq.current++; setLoading(false); }}>
        <div className={ui.dialogHead}>
          <h2 id={titleId}>Compartir disponibilidad</h2>
          <button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={() => dialogRef.current?.close()}>×</button>
        </div>

        <form className={styles.filters} aria-label="Buscar horarios libres" onSubmit={(e) => { e.preventDefault(); void search(f); }}>
          <label className={ui.field}><span className={ui.label}>Fecha</span>
            <input className={ui.input} type="date" required value={f.date} onChange={(e) => set("date", e.target.value)} />
          </label>
          <label className={ui.field}><span className={ui.label}>Deporte</span>
            <select className={ui.select} value={f.sport} onChange={(e) => set("sport", e.target.value)}>
              <option value="">Todos</option>
              {res?.options.sports.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label className={ui.field}><span className={ui.label}>Cancha</span>
            <select className={ui.select} value={f.courtId} onChange={(e) => set("courtId", e.target.value)}>
              <option value="">Todas</option>
              {courtsForSport.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <label className={ui.field}><span className={ui.label}>Duración</span>
            <select className={ui.select} value={f.duration} onChange={(e) => set("duration", e.target.value)}>
              <option value="">Automática</option>
              {res?.options.durations.map((d) => <option key={d} value={d}>{d} min</option>)}
            </select>
          </label>
          <label className={ui.field}><span className={ui.label}>Desde</span>
            <input className={ui.input} type="time" step={1800} value={f.from} onChange={(e) => set("from", e.target.value)} />
          </label>
          <label className={ui.field}><span className={ui.label}>Hasta</span>
            <input className={ui.input} type="time" step={1800} value={f.to} onChange={(e) => set("to", e.target.value)} />
          </label>
          <button className={`${ui.button} ${ui.buttonSecondary} ${styles.searchBtn}`} disabled={loading}>Buscar horarios</button>
        </form>

        {loading ? <p role="status" className={ui.muted}>Buscando horarios libres…</p> : null}
        {error ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{error}</p> : null}

        {res && !loading ? (
          total === 0 ? (
            <p role="status" className={`${ui.alert} ${ui.alertInfo}`}>No hay horarios libres para esa búsqueda.</p>
          ) : (
            <>
              <div className={styles.pickHead}>
                <span className={ui.label}>Horarios libres ({selected.size} de {total} elegidos{res.data.durationMinutes ? ` · turnos de ${res.data.durationMinutes} min` : ""})</span>
                <span className={styles.pickActions}>
                  <button type="button" className={styles.link} onClick={() => all(true)}>Todos</button>
                  <button type="button" className={styles.link} onClick={() => all(false)}>Ninguno</button>
                </span>
              </div>
              <div className={styles.courts}>
                {res.data.courts.filter((c) => c.slots.length).map((c) => (
                  <fieldset key={c.id} className={styles.court}>
                    <legend>{c.name}</legend>
                    <div className={ui.chips}>
                      {c.slots.map((s) => {
                        const k = slotKey(c.id, s.startsAt);
                        return <button key={k} type="button" className={ui.chip} aria-pressed={selected.has(k)} aria-label={`${c.name} ${s.time}`} onClick={() => toggle(k)}>{s.time}</button>;
                      })}
                    </div>
                  </fieldset>
                ))}
              </div>
              {hasPrices ? (
                <label className={ui.checkbox}><input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} />Incluir precios</label>
              ) : null}
              <label className={ui.field} htmlFor={textId}>
                <span className={ui.label}>Mensaje {edited ? <span className={ui.faint}>(editado)</span> : null}</span>
                <textarea id={textId} className={`${ui.textarea} ${styles.text}`} value={message} maxLength={SHARE_MAX_LENGTH} rows={10}
                  onChange={(e) => { setText(e.target.value); setCopied(null); }} />
                <span className={styles.meta}>
                  <span className={ui.hint}>{message.length}/{SHARE_MAX_LENGTH}</span>
                  {edited ? <button type="button" className={styles.link} onClick={() => { setText(null); setCopied(null); }}>Volver al texto generado</button> : null}
                </span>
              </label>
              {edited ? <p className={`${ui.faint} ${styles.note}`}>Editaste el texto: los cambios de horarios o precios no se aplican hasta que vuelvas al texto generado.</p> : null}
              {copied ? (
                <p role="status" className={`${ui.alert} ${copied === "ok" ? ui.alertOk : ui.alertInfo} ${styles.note}`}>
                  {copied === "ok" ? "Mensaje copiado." : "No se pudo copiar automáticamente: el texto quedó seleccionado para copiarlo."}
                </p>
              ) : null}
              <p className={`${ui.faint} ${styles.note}`}>Compartir no reserva ni bloquea horarios: la disponibilidad puede cambiar y el turno se confirma al reservarlo por el enlace. En WhatsApp elegís vos el chat o grupo y tocás Enviar.</p>
            </>
          )
        ) : null}

        <div className={ui.dialogActions}>
          {res && !loading && total > 0 ? <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={copy} disabled={!canShare}>Copiar mensaje</button> : null}
          {href && !loading ? <a className={ui.button} href={href} target="_blank" rel="noopener noreferrer">Compartir en WhatsApp</a> : null}
        </div>
      </dialog>
    </>
  );
}
