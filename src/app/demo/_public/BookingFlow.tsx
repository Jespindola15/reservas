"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/Link";
import ui from "@/components/ui.module.css";
import { amountDueFor } from "@/demo/domain/rules";
import { createOnlineBooking, publicCourts, publicDayAvailability, type PublicSlot } from "@/demo/domain/public";
import type { DemoCourt, DemoDataset, DemoOverlay } from "@/demo/types";
import { formatMoney } from "@/modules/booking/pricing";
import { todayIn } from "@/modules/booking/time";
import { useDemo } from "../_state/DemoProvider";
import styles from "./public.module.css";

const SPORT: Record<string, string> = { FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7", PADEL: "Pádel" };
const SURFACE_OK = (c: DemoCourt) => [c.surface, c.covered ? "Techada" : "Descubierta", c.capacity ? `${c.capacity} por equipo` : null].filter(Boolean).join(" · ");
const addDays = (date: string, days: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const FICTITIOUS = { name: "Valentina Demo", phone: "DEMO 0001", email: "valentina.demo@example.com" };

type Selection = { court: DemoCourt; slot: PublicSlot; key: string };

/** Réplica local del `BookingWidget` real: mismos pasos, textos y validaciones, sin servidor. */
export function BookingFlow() {
  const { view, now, run } = useDemo();
  const router = useRouter();
  const t = view.tenant;
  const tz = t.timezone;
  const today = todayIn(tz, now);
  const courts = publicCourts(view);
  const sports = useMemo(() => [...new Set(courts.map((c) => c.sport))], [courts]);
  const [sport, setSport] = useState<string>("ALL");
  const [courtId, setCourtId] = useState<string>("ALL");
  const [date, setDate] = useState(today);
  const visible = courts.filter((c) => (sport === "ALL" || c.sport === sport) && (courtId === "ALL" || c.id === courtId));
  const durations = [...new Set(visible.flatMap((c) => c.allowedDurations))].sort((a, b) => a - b);
  const [durationPref, setDuration] = useState(90);
  const duration = durations.includes(durationPref) ? durationPref : (durations[0] ?? 60);
  const [showTaken, setShowTaken] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payerIsSelf, setPayerIsSelf] = useState(true);
  const [form, setForm] = useState({ name: "", phone: "", email: "", notes: "", payer: "" });
  const [done, setDone] = useState<{ code: string; status: string; startsAt: string } | null>(null);

  const timeFmt = useMemo(() => new Intl.DateTimeFormat("es-AR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }), [tz]);
  const dateFmt = useMemo(() => new Intl.DateTimeFormat("es-AR", { timeZone: tz, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }), [tz]);
  const pillFmt = useMemo(() => new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "numeric" }), []);
  const monthFmt = useMemo(() => new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", month: "short" }), []);
  const localDateOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));
  const money = (c: number | null) => (c === null ? "A confirmar" : formatMoney(c, t.currency));
  const needsTransfer = view.paymentSettings.depositType !== "NONE";
  const pills = Array.from({ length: Math.min(14, t.maxAdvanceDays + 1) }, (_, i) => addDays(today, i));

  // La disponibilidad sale del mismo estado local que usa el panel: reservas, bloqueos, feriados, precios y canchas activas.
  const dayCourts = visible.filter((c) => c.allowedDurations.includes(duration)).map((c) => ({ court: c, slots: publicDayAvailability(view, c.id, date, duration, now).filter((s) => s.startsAt.getTime() > now.getTime()) }));
  const closed = dayCourts.filter((d) => d.slots.length === 0 && visible.length > 0).filter((d) => view.exceptions.some((e) => e.date === date && e.kind === "CLOSED" && (e.courtId === null || e.courtId === d.court.id)));
  const closedReason = (id: string) => view.exceptions.find((e) => e.date === date && e.kind === "CLOSED" && (e.courtId === null || e.courtId === id))?.reason ?? null;

  function choose(court: DemoCourt, slot: PublicSlot) {
    setError(null);
    setSelection({ court, slot, key: crypto.randomUUID() });
    requestAnimationFrame(() => document.getElementById("datos")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selection || busy) return;
    setBusy(true);
    setError(null);
    const sel = selection;
    const r = await run((ov, v, ctx) => createOnline(ov, v, ctx, sel, duration, form, needsTransfer, payerIsSelf));
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      // El horario pudo ocuparse mientras tanto: se vuelve a elegir.
      if (/ya no está disponible|ya pasó/.test(r.error)) setSelection(null);
      return;
    }
    const b = r.result.booking;
    if (b.paymentStatus === "AWAITING_TRANSFER") { router.push(`/demo/reserva/${b.code}`); return; }
    setDone({ code: b.code, status: b.status, startsAt: b.startsAt });
    setSelection(null);
  }

  if (done) {
    return (
      <section className={`${ui.card} ${styles.success}`} aria-live="polite">
        <p className={ui.eyebrow}>{done.status === "CONFIRMED" ? "Reserva confirmada" : "Solicitud enviada"}</p>
        <h2>{done.status === "CONFIRMED" ? "¡Listo, nos vemos en la cancha!" : "Recibimos tu solicitud"}</h2>
        <p>Código de reserva <strong className={styles.code}>{done.code}</strong></p>
        <p className={ui.muted}>{dateFmt.format(new Date(done.startsAt))}, {timeFmt.format(new Date(done.startsAt))} hs.</p>
        <div className={ui.row}>
          <Link className={ui.button} href={`/demo/reserva/${done.code}`}>Ver estado</Link>
          <button className={`${ui.button} ${ui.buttonGhost}`} onClick={() => setDone(null)}>Hacer otra reserva</button>
        </div>
      </section>
    );
  }

  const dep = (price: number | null) => (price === null || !needsTransfer ? null : amountDueFor(price, view.paymentSettings.depositType, view.paymentSettings.depositValue));
  return (
    <div className={styles.layout} data-testid="booking-flow">
      <section className={styles.stepBox} aria-labelledby="paso1" data-tour="pub-date">
        <h2 id="paso1"><span className={styles.step}>1</span> Elegí el día</h2>
        <div className={styles.calendarStrip} role="radiogroup" aria-label="Fecha">
          {pills.map((d) => {
            const dt = new Date(`${d}T12:00:00Z`);
            return (
              <button key={d} type="button" role="radio" aria-checked={date === d} className={date === d ? styles.dayActive : styles.day} aria-label={d === today ? "Hoy" : pillFmt.format(dt)} onClick={() => { setDate(d); setSelection(null); }}>
                <small>{d === today ? "Hoy" : pillFmt.format(dt).split(" ")[0]}</small><strong>{dt.getUTCDate()}</strong><small>{monthFmt.format(dt).replace(".", "")}</small>
              </button>
            );
          })}
        </div>
        <label className={styles.pickDate}>
          <span className="sr-only">Otra fecha</span>
          <input type="date" className={ui.input} value={date} min={today} max={addDays(today, t.maxAdvanceDays)} onChange={(e) => { if (e.target.value) { setDate(e.target.value); setSelection(null); } }} aria-label="Elegir otra fecha" />
        </label>
      </section>

      <section className={styles.stepBox} aria-labelledby="paso2" data-tour="pub-court">
        <h2 id="paso2"><span className={styles.step}>2</span> Cancha y duración</h2>
        {sports.length > 1 ? (
          <div className={styles.chips} role="radiogroup" aria-label="Deporte">
            {["ALL", ...sports].map((s) => (
              <button key={s} type="button" role="radio" aria-checked={sport === s} className={sport === s ? styles.chipActive : styles.chip} onClick={() => { setSport(s); setCourtId("ALL"); setSelection(null); }}>{s === "ALL" ? "Todos" : SPORT[s]}</button>
            ))}
          </div>
        ) : null}
        <div className={styles.courtStrip} role="radiogroup" aria-label="Cancha">
          <button type="button" role="radio" aria-checked={courtId === "ALL"} className={courtId === "ALL" ? styles.courtChipActive : styles.courtChip} onClick={() => { setCourtId("ALL"); setSelection(null); }}><strong>Cualquier cancha</strong><span>Más horarios</span></button>
          {courts.filter((c) => sport === "ALL" || c.sport === sport).map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={courtId === c.id} className={courtId === c.id ? styles.courtChipActive : styles.courtChip} onClick={() => { setCourtId(c.id); setSelection(null); }} title={[SURFACE_OK(c), c.description].join(" · ")}>
              <strong>{c.name}</strong><span>{SPORT[c.sport]} · {SURFACE_OK(c)}</span>
            </button>
          ))}
        </div>
        {durations.length > 1 ? (
          <div className={styles.segmented} role="radiogroup" aria-label="Duración">
            {durations.map((d) => (<button key={d} type="button" role="radio" aria-checked={d === duration} className={d === duration ? styles.segActive : styles.seg} onClick={() => { setDuration(d); setSelection(null); }}>{d} min</button>))}
          </div>
        ) : <p className={ui.faint} style={{ margin: 0 }}>Turnos de {duration} min</p>}
      </section>

      <section aria-labelledby="paso3" className={styles.stepBox} data-tour="pub-slots">
        <h2 id="paso3" className={styles.sectionTitle}><span className={styles.step}>3</span> Elegí el horario</h2>
        {dayCourts.length === 0 ? <p className={ui.empty}>No hay canchas con turnos de {duration} min para ese filtro.</p> : courtId === "ALL" ? (() => {
          const byTime = new Map<string, { slot: PublicSlot; court: DemoCourt; free: number }>();
          for (const d of dayCourts) for (const slot of d.slots) {
            const k = slot.startsAt.toISOString(); const cur = byTime.get(k);
            if (!slot.available) { if (!cur && showTaken) byTime.set(k, { slot, court: d.court, free: 0 }); continue; }
            if (!cur || !cur.slot.available || (slot.price ?? Infinity) < (cur.slot.price ?? Infinity)) byTime.set(k, { slot, court: d.court, free: (cur?.slot.available ? cur.free : 0) + 1 });
            else cur.free += 1;
          }
          const rows = [...byTime.values()].sort((a, b) => a.slot.startsAt.getTime() - b.slot.startsAt.getTime());
          const anyTaken = dayCourts.some((d) => d.slots.some((x) => !x.available));
          return (
            <>
              {closed.map((d) => <p key={d.court.id} className={`${ui.alert} ${ui.alertWarn}`}>{d.court.name} cerrada: {closedReason(d.court.id)}</p>)}
              {rows.length === 0 ? <p className={ui.empty}>No quedan turnos libres este día. Probá otra fecha.</p> : (
                <div className={styles.slots}>
                  {rows.map(({ slot, court, free }) => {
                    const k = slot.startsAt.toISOString(); const selected = selection?.slot.startsAt.toISOString() === k;
                    return (
                      <button key={k} type="button" disabled={!slot.available} className={selected ? styles.slotSelected : styles.slot} aria-pressed={selected} onClick={() => choose(court, slot)}
                        aria-label={`${timeFmt.format(slot.startsAt)}, ${slot.available ? `${money(slot.price)}, ${free} cancha${free === 1 ? "" : "s"} libre${free === 1 ? "" : "s"}` : "no disponible"}`}>
                        <span className={styles.slotTime}>{timeFmt.format(slot.startsAt)}{localDateOf(k) !== date ? <small> madrugada</small> : null}</span>
                        <span className={styles.slotPrice}>{slot.available ? money(slot.price) : "Ocupado"}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {anyTaken ? <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setShowTaken((v) => !v)} aria-pressed={showTaken}>{showTaken ? "Ocultar horarios ocupados" : "Ver también los ocupados"}</button> : null}
              {selection ? <p className={`${ui.alert} ${ui.alertInfo}`} style={{ margin: 0 }} role="status">Se asignará <strong>{selection.court.name}</strong> ({SPORT[selection.court.sport]}) a las {timeFmt.format(selection.slot.startsAt)} hs por <strong>{money(selection.slot.price)}</strong>: es la cancha libre más económica para ese horario. Si preferís otra, elegila arriba.</p> : null}
            </>
          );
        })() : dayCourts.map(({ court, slots }) => {
          const free = slots.filter((x) => x.available); const list = showTaken ? slots : free; const reason = closedReason(court.id);
          return (
            <div key={court.id} className={ui.stackSm}>
              {reason && slots.length === 0 ? <p className={`${ui.alert} ${ui.alertWarn}`}>Cerrado: {reason}</p> : free.length === 0 ? <p className={ui.empty}>No quedan turnos libres en {court.name} este día. Probá “Cualquier cancha” u otra fecha.</p> : null}
              <div className={styles.slots}>
                {list.map((slot) => {
                  const k = slot.startsAt.toISOString(); const selected = selection?.slot.startsAt.toISOString() === k && selection.court.id === court.id;
                  return (
                    <button key={k} type="button" disabled={!slot.available} className={selected ? styles.slotSelected : styles.slot} aria-pressed={selected} onClick={() => choose(court, slot)}>
                      <span className={styles.slotTime}>{timeFmt.format(slot.startsAt)}{localDateOf(k) !== date ? <small> madrugada</small> : null}</span>
                      <span className={styles.slotPrice}>{slot.available ? money(slot.price) : "Ocupado"}</span>
                    </button>
                  );
                })}
              </div>
              {slots.length > free.length ? <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setShowTaken((v) => !v)} aria-pressed={showTaken}>{showTaken ? "Ocultar horarios ocupados" : "Ver también los ocupados"}</button> : null}
            </div>
          );
        })}
      </section>

      {selection ? (
        <section className={`${ui.card} ${styles.checkout}`} id="datos" aria-labelledby="paso4" data-tour="pub-checkout">
          <h2 id="paso4"><span className={styles.step}>4</span> Resumen y confirmación</h2>
          <dl className={styles.summaryList} aria-label="Resumen de la reserva">
            <dt>Complejo</dt><dd>{t.name}</dd>
            <dt>Dirección</dt><dd>{[t.address, t.city].join(", ")} (ficticia)</dd>
            <dt>Cancha</dt><dd><strong>{selection.court.name}</strong>{courtId === "ALL" ? <span className={ui.faint}> · asignada automáticamente: la cancha libre más económica para ese horario</span> : null}</dd>
            <dt>Fecha</dt><dd>{dateFmt.format(selection.slot.startsAt)}</dd>
            <dt>Horario</dt><dd>{timeFmt.format(selection.slot.startsAt)} a {timeFmt.format(selection.slot.endsAt)} hs ({duration} min)</dd>
            <dt>Cancelación</dt><dd>{`Online hasta ${t.publicCancellationMinutes / 60} horas antes. `}{t.cancellationPolicy}</dd>
          </dl>
          <div className={styles.money} aria-label="Importes">
            <div className={styles.moneyRow}><span>Precio del turno</span><strong className={styles.total}>{money(selection.slot.price)}</strong></div>
            {dep(selection.slot.price) !== null && selection.slot.price !== null ? (
              <>
                <div className={styles.moneyRow}><span>{dep(selection.slot.price) === selection.slot.price ? "A transferir ahora (total)" : "Seña a transferir ahora"}</span><strong className={styles.moneyDue}>{money(dep(selection.slot.price))}</strong></div>
                {dep(selection.slot.price)! < selection.slot.price ? <div className={styles.moneyRow}><span>Saldo a pagar en el complejo</span><span>{money(selection.slot.price - dep(selection.slot.price)!)}</span></div> : null}
                <span className={ui.faint}>{t.depositNote}</span>
              </>
            ) : <span className={ui.faint}>Se paga en el complejo. No hay pago anticipado.</span>}
          </div>
          <form onSubmit={submit} className={ui.stack}>
            <div className={ui.row}>
              <button type="button" className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} onClick={() => setForm((f) => ({ ...f, ...FICTITIOUS }))}>Completar con datos ficticios</button>
              <span className={ui.faint}>Los datos que escribas quedan solo en este navegador.</span>
            </div>
            <label className={ui.field}><span className={ui.label}>Nombre y apellido</span><input className={ui.input} id="name" name="name" required minLength={2} maxLength={80} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <div className={ui.grid2}>
              <label className={ui.field}><span className={ui.label}>Teléfono</span><input className={ui.input} id="phone" name="phone" required minLength={6} maxLength={30} autoComplete="off" pattern="(DEMO\s)?[0-9+()\s.\-]{4,26}" title="Solo números, espacios, +, - o paréntesis (en la demo, “DEMO 0001”)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label className={ui.field}><span className={ui.label}>Email</span><input className={ui.input} id="email" name="email" type="email" required maxLength={254} autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            </div>
            <label className={ui.field}><span className={ui.label}>Comentarios (opcional)</span><textarea className={ui.textarea} id="notes" name="notes" maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
            {needsTransfer ? (
              <fieldset className={ui.stackSm} style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className={ui.label}>¿La transferencia se realizará desde una cuenta a tu nombre?</legend>
                <div className={ui.row}>
                  <label className={ui.row}><input type="radio" name="payerIsSelf" checked={payerIsSelf} onChange={() => setPayerIsSelf(true)} /> Sí</label>
                  <label className={ui.row}><input type="radio" name="payerIsSelf" checked={!payerIsSelf} onChange={() => setPayerIsSelf(false)} /> No</label>
                </div>
                {!payerIsSelf ? <label className={ui.field}><span className={ui.label}>Nombre del titular de la cuenta que transfiere</span><input className={ui.input} name="transferPayerName" required minLength={3} maxLength={80} autoComplete="off" value={form.payer} onChange={(e) => setForm({ ...form, payer: e.target.value })} /><span className={ui.faint}>Así el complejo puede identificar tu pago.</span></label> : null}
              </fieldset>
            ) : null}
            {error ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{error}</p> : null}
            <div className={ui.row}>
              <button className={ui.button} type="submit" disabled={busy}>{busy ? <span className={ui.spinner} aria-hidden /> : null}{busy ? "Enviando…" : needsTransfer ? "Reservar y ver datos para transferir" : t.bookingRequiresApproval ? "Solicitar reserva" : "Confirmar reserva"}</button>
              <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => setSelection(null)}>Cambiar horario</button>
            </div>
            <p className={`${ui.alert} ${ui.alertWarn}`} role="note">PAGO SIMULADO — No realices ninguna transferencia bancaria.</p>
          </form>
        </section>
      ) : null}
    </div>
  );
}

function createOnline(ov: DemoOverlay, v: DemoDataset, ctx: { now: Date }, sel: Selection, duration: number, f: { name: string; phone: string; email: string; notes: string; payer: string }, needsTransfer: boolean, payerIsSelf: boolean) {
  return createOnlineBooking(ov, v, ctx, {
    courtId: sel.court.id, startsAt: sel.slot.startsAt, durationMinutes: duration, idempotencyKey: sel.key,
    customer: { name: f.name, phone: f.phone, email: f.email }, notes: f.notes || null, payerName: needsTransfer && !payerIsSelf ? f.payer : null,
  });
}
