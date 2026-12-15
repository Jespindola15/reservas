"use client";

import { useState } from "react";
import { DateTime } from "luxon";
import { BookingStates } from "@/components/status/BookingStates";
import { canSettle, OPERATIONAL_LABEL, type Financial, type OperationalKey } from "@/modules/booking/states";
import { formatMoney } from "@/modules/booking/pricing";
import { localDateTimeToInstant, localMidnight, minutesToHHMM, todayIn } from "@/modules/booking/time";
import { createManualBooking, rescheduleBooking, settleBalance } from "@/demo/domain/mutations";
import { blocks, windowsOn } from "@/demo/domain/availability";
import { bookingFinancial, bookingOperational, paidTotals } from "@/demo/domain/finance";
import { indexOf } from "@/demo/domain/view-index";
import type { DemoBlock, DemoBooking, DemoCourt, DemoDataset } from "@/demo/types";
import { useDemo } from "../_state/DemoProvider";
import { useQuery } from "../_state/useQuery";
import styles from "../_ui/calendar.module.css";
import { DragLayer } from "../_ui/DragLayer";
import { ActionForm, BASE, Icon, Link, SettleButton, SPORT_LABEL, ui, useFmt } from "../_ui/kit";

const ROW_MIN = 30;
const ROW_PX = 40;
const BASE_CAL = `${BASE}/calendario`;

type Row = { b: DemoBooking; state: OperationalKey; money: Financial };

function eventMeta(r: Row): string {
  const op = OPERATIONAL_LABEL[r.state];
  if (!r.money.enforceable) return op;
  if (r.money.key === "PAID") return `${op} · Pagada`;
  if (r.money.key === "NO_PRICE") return op;
  return `${op} · Saldo ${formatMoney(r.money.due, r.b.currency)}`;
}

export function Calendario() {
  const { view, now, run } = useDemo();
  const [q, setQ] = useQuery();
  const tz = view.tenant.timezone;
  const today = todayIn(tz, now);
  const rawDate = q.get("date");
  const date = rawDate && localMidnight(rawDate, tz) ? rawDate : today;
  const v: "day" | "week" | "month" = q.get("view") === "week" ? "week" : q.get("view") === "month" ? "month" : "day";
  const startDate = v === "week" ? localMidnight(date, tz)!.startOf("week").toISODate()! : date;
  const courtFilter = q.get("court") && view.courts.some((c) => c.id === q.get("court")) ? q.get("court")! : undefined;
  const sportFilter = q.get("sport") || undefined;
  const statusFilter = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"].includes(q.get("status") ?? "") ? q.get("status")! : undefined;
  const nueva = q.get("nueva");
  const reserva = q.get("reserva");
  const ix = indexOf(view);

  const allCourts = view.courts.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const dayCourts = v === "day" ? allCourts.filter((c) => !sportFilter || c.sport === sportFilter) : allCourts.filter((c) => !courtFilter || c.id === courtFilter);
  const sports = [...new Set(allCourts.map((c) => c.sport))];

  const row = (b: DemoBooking): Row => ({ b, state: bookingOperational(b, now), money: bookingFinancial(b, ix.paymentsByBooking.get(b.id)) });
  const visibleOn = (b: DemoBooking) => blocks(b, now) && (!statusFilter || b.status === statusFilter);

  const qs = (o: Record<string, string | undefined | null>) => {
    const p = new URLSearchParams();
    const merged: Record<string, string | undefined | null> = { view: v, date, court: courtFilter, sport: sportFilter, status: statusFilter, ver: q.get("ver") ?? undefined, grilla: q.get("grilla") ?? undefined, ...o };
    for (const [k, val] of Object.entries(merged)) if (val) p.set(k, String(val));
    return `${BASE_CAL}?${p.toString()}`;
  };
  const shift = (n: number) => v === "month" ? localMidnight(`${date.slice(0, 7)}-01`, tz)!.plus({ months: n }).toISODate()! : localMidnight(date, tz)!.plus({ days: v === "week" ? 7 * n : n }).toISODate()!;
  const title = v === "month" ? localMidnight(`${date.slice(0, 7)}-01`, tz)!.setLocale("es-AR").toFormat("LLLL yyyy")
    : v === "week" ? `Semana del ${DateTime.fromISO(startDate).setLocale("es-AR").toFormat("d 'de' LLLL")}`
      : localMidnight(date, tz)!.setLocale("es-AR").toFormat("cccc d 'de' LLLL");
  const [dateText, setDateText] = useState<string | null>(null);

  return (
    <>
      <header className={styles.head} data-tour="cal-head">
        <div className={styles.titleRow}>
          <div><p className={ui.eyebrow}>Calendario</p><h1>{title.charAt(0).toUpperCase() + title.slice(1)}</h1></div>
          <div className={styles.headActions}>
            <Link className={`${ui.button} ${styles.newBtn}`} href={qs({ nueva: "1" })}><Icon name="plus" />Nueva reserva</Link>
          </div>
        </div>
        <div className={styles.controls}>
          <div className={ui.segmented} role="group" aria-label="Vista">
            <Link href={qs({ view: "day" })} aria-current={v === "day" ? "page" : undefined}>Día</Link>
            <Link href={qs({ view: "week" })} aria-current={v === "week" ? "page" : undefined}>Semana</Link>
            <Link href={qs({ view: "month" })} aria-current={v === "month" ? "page" : undefined}>Mes</Link>
          </div>
          <div className={styles.stepper}>
            <Link className={ui.iconButton} href={qs({ date: shift(-1) })} aria-label="Anterior"><Icon name="back" /></Link>
            <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={qs({ date: today })}>Hoy</Link>
            <Link className={ui.iconButton} href={qs({ date: shift(1) })} aria-label="Siguiente"><Icon name="chevron" /></Link>
          </div>
          <form className={styles.dateForm} onSubmit={(e) => { e.preventDefault(); if (dateText) setQ({ date: dateText }); setDateText(null); }}>
            <label className="sr-only" htmlFor="cal-date">Ir a fecha</label>
            <input id="cal-date" className={`${ui.input} ${styles.dateInput}`} type="date" value={dateText ?? date} onChange={(e) => setDateText(e.target.value)} />
            <button className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`}>Ir</button>
          </form>
        </div>
      </header>

      {nueva ? (
        <section className={`${ui.card} ${styles.manual}`} aria-labelledby="manual" data-tour="manual-form">
          <div className={ui.cardHeader}><h2 id="manual">Nueva reserva manual</h2><Link href={qs({ nueva: undefined, time: undefined, cliente: undefined })} className={ui.iconButton} aria-label="Cerrar"><Icon name="close" /></Link></div>
          <ManualForm view={view} date={q.get("date") && q.get("nueva") ? (q.get("date") as string) : date} time={q.get("time") ?? undefined} courtId={q.get("court") ?? undefined} customerId={q.get("cliente") ?? undefined} courts={allCourts} closeHref={qs({ nueva: undefined, time: undefined, cliente: undefined })} />
        </section>
      ) : null}

      {reserva && ix.bookingsById.get(reserva) ? <QuickBooking b={ix.bookingsById.get(reserva)!} closeHref={qs({ reserva: undefined })} /> : null}

      {allCourts.length === 0 ? (
        <div className={ui.empty}><Icon name="courts" size={28} /><span>No hay canchas activas.</span><Link className={`${ui.button} ${ui.buttonSmall}`} href={`${BASE}/canchas`}>Crear una cancha</Link></div>
      ) : v === "month" ? (
        <MonthGrid view={view} date={date} today={today} qs={qs} courts={allCourts} courtFilter={courtFilter} setQ={setQ} />
      ) : v === "day" ? (
        <>
          <form className={styles.filters} aria-label="Filtros" onSubmit={(e) => e.preventDefault()}>
            {sports.length > 1 ? (
              <select className={ui.select} value={sportFilter ?? ""} aria-label="Deporte" onChange={(e) => setQ({ sport: e.target.value })}>
                <option value="">Todos los deportes</option>{sports.map((x) => <option key={x} value={x}>{SPORT_LABEL[x] ?? x}</option>)}
              </select>
            ) : null}
            <select className={ui.select} value={statusFilter ?? ""} aria-label="Estado" onChange={(e) => setQ({ status: e.target.value })}>
              <option value="">Todos los estados</option><option value="CONFIRMED">Confirmadas</option><option value="PENDING">Pendientes</option><option value="COMPLETED">Jugadas</option><option value="NO_SHOW">Ausentes</option>
            </select>
            {sportFilter || statusFilter ? <Link href={qs({ sport: undefined, status: undefined })} className={ui.muted}>Quitar filtros</Link> : null}
          </form>
          <div className={q.get("grilla") === "1" ? styles.hidden : styles.agendaOnly}>
            <DayAgenda view={view} now={now} courts={dayCourts} date={date} qs={qs} selected={q.get("ver") ?? undefined} rows={(ix.bookingsByDate.get(date) ?? []).filter(visibleOn).map(row)} />
            <Link href={qs({ grilla: "1" })} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} style={{ marginTop: "var(--sp-4)" }}>Ver como grilla</Link>
          </div>
          <div className={q.get("grilla") === "1" ? undefined : styles.gridOnly}>
            {q.get("grilla") === "1" ? <Link href={qs({ grilla: undefined })} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall} ${styles.mobileOnly}`} style={{ marginBottom: "var(--sp-3)" }}>Ver como lista</Link> : null}
            <DayGrid view={view} now={now} courts={dayCourts} date={date} qs={qs} rows={(ix.bookingsByDate.get(date) ?? []).filter(visibleOn).map(row)} canMove={date >= today} run={run} />
          </div>
        </>
      ) : (
        <WeekGrid view={view} now={now} start={startDate} qs={qs} courts={allCourts} courtFilter={courtFilter} today={today} setQ={setQ} />
      )}
    </>
  );
}

/** Franjas del día de una cancha, considerando feriados y días especiales. */
function windowsOf(view: DemoDataset, c: DemoCourt, date: string) {
  return windowsOn(view, c, date);
}

/** Motivo de cierre si TODAS las canchas activas están cerradas ese día por un feriado/cierre. */
function closedReason(view: DemoDataset, date: string): string | null {
  const ex = view.exceptions.find((e) => e.date === date && e.kind === "CLOSED" && e.courtId === null);
  if (!ex) return null;
  return view.courts.filter((c) => c.isActive).every((c) => windowsOn(view, c, date).length === 0) ? ex.reason : null;
}

function blocksOf(view: DemoDataset, courtId: string, date: string, tz: string): DemoBlock[] {
  const m = localMidnight(date, tz)!.toMillis();
  return (indexOf(view).blocksByCourt.get(courtId) ?? []).filter((b) => Date.parse(b.startsAt) < m + 2 * 86_400_000 && Date.parse(b.endsAt) > m);
}

function DayAgenda({ view, now, courts, date, qs, selected, rows }: { view: DemoDataset; now: Date; courts: DemoCourt[]; date: string; qs: (o: Record<string, string | undefined | null>) => string; selected?: string; rows: Row[] }) {
  const tz = view.tenant.timezone;
  const { tm } = useFmt(tz, view.tenant.currency);
  const midnight = localMidnight(date, tz)!;
  const minuteOf = (iso: string) => Math.round((Date.parse(iso) - midnight.toMillis()) / 60_000);
  const nowMin = Math.round((now.getTime() - midnight.toMillis()) / 60_000);
  const items = [...rows].sort((a, b) => (a.b.startsAt < b.b.startsAt ? -1 : 1));
  type S = { m: number; state: "free" | "busy" | "blocked" | "past"; r?: Row };
  const slotsFor = (c: DemoCourt): S[] => {
    const out: S[] = [];
    for (const w of windowsOf(view, c, date)) for (let m = w.openMinute; m + 60 <= w.closeMinute; m += 60) {
      const r = items.find((x) => x.b.courtId === c.id && minuteOf(x.b.startsAt) < m + 60 && minuteOf(x.b.endsAt) > m);
      const blocked = blocksOf(view, c.id, date, tz).some((b) => minuteOf(b.startsAt) < m + 60 && minuteOf(b.endsAt) > m);
      out.push({ m, r, state: r ? "busy" : blocked ? "blocked" : m < nowMin ? "past" : "free" });
    }
    return out;
  };
  const list = courts.map((c) => { const slots = slotsFor(c); return { c, slots, free: slots.filter((x) => x.state === "free").length, busy: slots.filter((x) => x.state === "busy").length }; });
  const current = list.find((x) => x.c.id === selected) ?? list[0];
  const pastSlots = current ? current.slots.filter((x) => x.state === "past") : [];
  const upcomingSlots = current ? current.slots.filter((x) => x.state !== "past") : [];
  const renderSlots = (cur: NonNullable<typeof current>, slots: S[]) => (
              <ul className={styles.hourGrid}>
                {slots.map((x) => {
                  const hh = minutesToHHMM(x.m % 1440);
                  if (x.state === "busy" && x.r) return (
                    <li key={x.m}><Link href={`${qs({ reserva: x.r.b.id })}#ficha-turno`} className={`${styles.hourCell} ${styles.hourBusy}`}>
                      <span className={styles.hourTime}>{hh}</span><span className={styles.hourWho}>{x.r.b.customerName}</span>
                      <BookingStates state={x.r.state} paymentStatus={x.r.b.paymentStatus} money={x.r.money} currency={x.r.b.currency} compact /></Link></li>
                  );
                  if (x.state === "free") return (
                    <li key={x.m}><Link className={`${styles.hourCell} ${styles.hourFree}`} href={qs({ nueva: "1", court: cur.c.id, time: minutesToHHMM(x.m % 1440), date: x.m >= 1440 ? midnight.plus({ days: 1 }).toISODate()! : date })} aria-label={`Reservar ${cur.c.name} a las ${hh}`}>
                      <span className={styles.hourTime}>{hh}</span><span className={styles.hourWho}>Libre · reservar</span></Link></li>
                  );
                  return <li key={x.m}><span className={`${styles.hourCell} ${x.state === "blocked" ? styles.hourBlocked : styles.hourPast}`}><span className={styles.hourTime}>{hh}</span><span className={styles.hourWho}>{x.state === "blocked" ? "Bloqueado" : "Pasado"}</span></span></li>;
                })}
              </ul>
            );
  
  return (
    <div className={ui.stack}>
      {list.length ? (
        <nav className={styles.courtTabs} aria-label="Cancha">
          {list.map((x) => (
            <Link key={x.c.id} href={qs({ ver: x.c.id })} className={x.c.id === current?.c.id ? styles.courtTabActive : styles.courtTab} aria-current={x.c.id === current?.c.id ? "true" : undefined} scroll={false}>
              <strong>{x.c.name}</strong><span>{x.free} libre{x.free === 1 ? "" : "s"} · {x.busy} ocupado{x.busy === 1 ? "" : "s"}</span>
            </Link>
          ))}
        </nav>
      ) : null}
      {current ? (
        <section aria-label={`Día de ${current.c.name}`}>
          {current.slots.length === 0 ? <p className={ui.empty}>{current.c.name} no abre este día.</p> : (
            <>
              {pastSlots.length >= 2 ? (
                <details className={ui.details}>
                  <summary>Ya pasaron ({pastSlots.length} horarios de hoy)</summary>
                  {renderSlots(current, pastSlots)}
                </details>
              ) : null}
              {renderSlots(current, pastSlots.length >= 2 ? upcomingSlots : current.slots)}
            </>
          )}
        </section>
      ) : null}
      <details className={ui.details} open={items.length > 0 && items.length <= 6}>
        <summary>Todos los turnos del día ({items.length})</summary>
        {items.length === 0 ? <p className={ui.faint}>No hay turnos este día.</p> : (
          <ul className={ui.list} aria-label="Turnos del día">
            {items.map((x) => (
              <li key={x.b.id}><Link href={`${qs({ reserva: x.b.id })}#ficha-turno`} className={ui.listRow}>
                <span className={styles.agTime}>{tm(x.b.startsAt)}<small>{tm(x.b.endsAt)}</small></span>
                <span className={ui.listMain}><strong>{x.b.customerName}</strong><span className={ui.faint}>{view.courts.find((c) => c.id === x.b.courtId)?.name}</span></span>
                <BookingStates state={x.state} paymentStatus={x.b.paymentStatus} money={x.money} currency={x.b.currency} compact /></Link></li>
            ))}
          </ul>
        )}
      </details>
      {(() => {
        const dayBlocks = courts.flatMap((c) => blocksOf(view, c.id, date, tz).map((b) => ({ b, c })));
        return dayBlocks.length ? (
          <details className={ui.details}>
            <summary>Bloqueos del día ({dayBlocks.length})</summary>
            <ul className={ui.list} aria-label="Bloqueos">
              {dayBlocks.map(({ b, c }) => (
                <li key={b.id} className={ui.listRow}><Icon name="clock" /><span className={ui.listMain}><strong>{tm(b.startsAt)}–{tm(b.endsAt)}</strong><span className={ui.faint}>{c.name} · {b.reason}</span></span></li>
              ))}
            </ul>
          </details>
        ) : null;
      })()}
    </div>
  );
}

function DayGrid({ view, now, courts, date, qs, rows, canMove, run }: { view: DemoDataset; now: Date; courts: DemoCourt[]; date: string; qs: (o: Record<string, string | undefined | null>) => string; rows: Row[]; canMove: boolean; run: ReturnType<typeof useDemo>["run"] }) {
  const tz = view.tenant.timezone;
  const { tm } = useFmt(tz, view.tenant.currency);
  const midnight = localMidnight(date, tz)!;
  const minuteOf = (iso: string) => Math.round((Date.parse(iso) - midnight.toMillis()) / 60_000);
  const wins = courts.map((c) => ({ c, windows: windowsOf(view, c, date) }));
  const all = wins.flatMap((w) => w.windows);
  const gridStart = all.length ? Math.floor(Math.min(...all.map((w) => w.openMinute)) / 60) * 60 : 8 * 60;
  const gridEnd = all.length ? Math.ceil(Math.max(...all.map((w) => w.closeMinute)) / 60) * 60 : 24 * 60;
  const nRows = Math.max(1, (gridEnd - gridStart) / ROW_MIN);
  const top = (m: number) => ((m - gridStart) / ROW_MIN) * ROW_PX;
  const nowMin = Math.round((now.getTime() - midnight.toMillis()) / 60_000);
  const showNow = nowMin >= gridStart && nowMin <= gridEnd;
  const movable = (r: Row) => (r.b.status === "CONFIRMED" || (r.b.status === "PENDING" && (!r.b.expiresAt || Date.parse(r.b.expiresAt) > now.getTime()))) && Date.parse(r.b.startsAt) > now.getTime();
  const allDay = wins.length > 0 && all.length === 0;

  return (
    <DragLayer date={date} gridStart={gridStart} rowMin={ROW_MIN} rowPx={ROW_PX} enabled={canMove}
      move={async (m) => {
        const startsAt = localMidnight(date, tz)!.plus({ minutes: m.minute }).toJSDate();
        const r = await run((ov, vw, c) => rescheduleBooking(ov, vw, c, m.bookingId, { courtId: m.courtId, startsAt }, m.version), "Reserva reprogramada.");
        return r.ok ? { ok: true, message: "Reserva reprogramada." } : { ok: false, message: r.error };
      }}>
      <div className={styles.scroller}>
        {allDay ? <p className={`${ui.alert} ${ui.alertWarn}`} style={{ marginBottom: "0.75rem" }}>Cerrado: ninguna cancha abre este día.</p> : null}
        <div className={styles.dayGrid} style={{ gridTemplateColumns: `64px repeat(${courts.length}, minmax(150px, 1fr))` }}>
          <div className={styles.corner} />
          {courts.map((c) => <div key={c.id} className={styles.colHead}>{c.name}</div>)}
          <div className={styles.times} style={{ height: nRows * ROW_PX }}>
            {Array.from({ length: nRows }, (_, i) => gridStart + i * ROW_MIN).filter((m) => m % 60 === 0).map((m) => <span key={m} style={{ top: top(m) }}>{minutesToHHMM(m % 1440)}</span>)}
            {showNow ? <span className={styles.nowLabel} style={{ top: top(nowMin) }}>{minutesToHHMM(nowMin % 1440)}</span> : null}
          </div>
          {wins.map(({ c, windows }) => {
            const items = rows.filter((x) => x.b.courtId === c.id);
            const cBlocks = blocksOf(view, c.id, date, tz);
            const busy = (s: number, e: number) => items.some((x) => minuteOf(x.b.startsAt) < e && minuteOf(x.b.endsAt) > s) || cBlocks.some((b) => minuteOf(b.startsAt) < e && minuteOf(b.endsAt) > s);
            const free: number[] = [];
            for (const w of windows) for (let m = w.openMinute; m + ROW_MIN <= w.closeMinute; m += ROW_MIN) if (!busy(m, m + ROW_MIN) && m >= nowMin) free.push(m);
            return (
              <div key={c.id} className={styles.col} style={{ height: nRows * ROW_PX }} data-court-id={c.id} data-court-name={c.name}>
                {showNow ? <div className={styles.nowLine} style={{ top: top(nowMin) }} aria-hidden /> : null}
                {windows.map((w, i) => <div key={i} className={styles.open} style={{ top: top(w.openMinute), height: top(w.closeMinute) - top(w.openMinute) }} />)}
                {free.map((m) => (
                  <Link key={m} href={qs({ nueva: "1", court: c.id, time: minutesToHHMM(m % 1440), date: m >= 1440 ? midnight.plus({ days: 1 }).toISODate()! : date })} className={styles.freeCell} style={{ top: top(m), height: ROW_PX - 2 }} aria-label={`Reservar ${c.name} a las ${minutesToHHMM(m % 1440)}`}>+ {minutesToHHMM(m % 1440)}</Link>
                ))}
                {cBlocks.map((b) => {
                  const bs = Math.max(gridStart, minuteOf(b.startsAt)), be = Math.min(gridEnd, minuteOf(b.endsAt));
                  return (
                    <div key={b.id} className={`${styles.event} ${styles.block}`} style={{ top: top(bs), height: Math.max(ROW_PX, top(be) - top(bs)) - 2 }}>
                      <strong>Bloqueado</strong><span>{b.reason}</span>
                    </div>
                  );
                })}
                {items.map((x) => {
                  const b = x.b, s = minuteOf(b.startsAt), e = minuteOf(b.endsAt), mv = canMove && movable(x);
                  return (
                    <Link key={b.id} href={`${qs({ reserva: b.id })}#ficha-turno`} className={`${styles.event} ${styles[b.status] ?? ""} ${mv ? styles.draggable : ""}`}
                      style={{ top: top(s), height: Math.max(ROW_PX, top(e) - top(s)) - 2 }} title={`${b.customerName} · ${tm(b.startsAt)}–${tm(b.endsAt)} · ${eventMeta(x)}`} draggable={false}
                      {...(mv ? { "data-booking-id": b.id, "data-version": b.version, "data-duration": b.durationMinutes, "data-from-court": b.courtId, "data-minute": s, "data-label": `${b.customerName} (${tm(b.startsAt)})` } : {})}>
                      <strong>{tm(b.startsAt)}–{tm(b.endsAt)}</strong><span>{b.customerName}</span><span className={styles.eventMeta}>{eventMeta(x)}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </DragLayer>
  );
}

function CourtSelect({ courts, value, onChange, id }: { courts: DemoCourt[]; value?: string; onChange: (v: string) => void; id: string }) {
  return (
    <>
      <label className="muted" htmlFor={id} style={{ color: "var(--text-muted)" }}>Cancha</label>
      <select id={id} className={ui.select} value={value ?? ""} onChange={(e) => onChange(e.target.value)} style={{ maxWidth: 240 }}>
        <option value="">Todas</option>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </>
  );
}

function MonthGrid({ view, date, today, qs, courts, courtFilter, setQ }: { view: DemoDataset; date: string; today: string; qs: (o: Record<string, string | undefined | null>) => string; courts: DemoCourt[]; courtFilter?: string; setQ: ReturnType<typeof useQuery>[1] }) {
  const tz = view.tenant.timezone;
  const first = DateTime.fromISO(`${date.slice(0, 7)}-01`, { zone: tz });
  const days = first.daysInMonth ?? 30;
  const lead = first.weekday - 1;
  const cells: (string | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, i) => first.plus({ days: i }).toISODate()!)];
  while (cells.length % 7) cells.push(null);
  const ix = indexOf(view);
  const info = (d: string) => {
    let confirmed = 0, pending = 0, total = 0;
    for (const b of ix.bookingsByDate.get(d) ?? []) {
      if (courtFilter && b.courtId !== courtFilter) continue;
      if (b.status === "CONFIRMED" || b.status === "COMPLETED") confirmed += 1;
      else if (b.status === "PENDING") pending += 1;
      if (["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"].includes(b.status)) total += 1;
    }
    return { confirmed, pending, total };
  };
  return (
    <>
      <form className={styles.filters} onSubmit={(e) => e.preventDefault()}><CourtSelect courts={courts} value={courtFilter} onChange={(v) => setQ({ court: v })} id="court-filter-m" /></form>
      <div className={styles.monthGrid} role="grid" aria-label="Mes">
        {["lun", "mar", "mié", "jue", "vie", "sáb", "dom"].map((d) => <div key={d} className={styles.monthHead} role="columnheader">{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} className={styles.monthEmpty} aria-hidden />;
          const n = info(d);
          const closed = closedReason(view, d);
          return (
            <Link key={d} href={qs({ view: "day", date: d })} className={`${styles.monthDay} ${d === today ? styles.today : ""}`} role="gridcell" aria-label={`${d}: ${n.total} reservas${closed ? ", cerrado" : ""}`}>
              <span className={styles.monthNum}>{Number(d.slice(8))}</span>
              {closed ? <span className={`${styles.chip} ${styles.block}`}>Cerrado</span> : null}
              {n.confirmed ? <span className={`${styles.chip} ${styles.CONFIRMED}`}>{n.confirmed}</span> : null}
              {n.pending ? <span className={`${styles.chip} ${styles.PENDING}`}>{n.pending} pend.</span> : null}
            </Link>
          );
        })}
      </div>
    </>
  );
}

function WeekGrid({ view, now, start, qs, courts, courtFilter, today, setQ }: { view: DemoDataset; now: Date; start: string; qs: (o: Record<string, string | undefined | null>) => string; courts: DemoCourt[]; courtFilter?: string; today: string; setQ: ReturnType<typeof useQuery>[1] }) {
  const tz = view.tenant.timezone;
  const { tm } = useFmt(tz, view.tenant.currency);
  const ix = indexOf(view);
  const dates = Array.from({ length: 7 }, (_, i) => DateTime.fromISO(start, { zone: tz }).plus({ days: i }).toISODate()!);
  return (
    <>
      <form className={styles.filters} onSubmit={(e) => e.preventDefault()}><CourtSelect courts={courts} value={courtFilter} onChange={(v) => setQ({ court: v })} id="court-filter" /></form>
      <div className={styles.weekGrid}>
        {dates.map((d) => {
          const label = localMidnight(d, tz)!.setLocale("es-AR").toFormat("ccc d");
          const items = (ix.bookingsByDate.get(d) ?? []).filter((b) => blocks(b, now) && (!courtFilter || b.courtId === courtFilter));
          return (
            <section key={d} className={`${styles.weekDay} ${d === today ? styles.today : ""}`} aria-label={label}>
              <Link href={qs({ view: "day", date: d })} className={styles.weekHead}><span>{label}</span><span className={ui.faint}>{items.length}</span></Link>
              {closedReason(view, d) ? <span className={`${styles.chip} ${styles.block}`}>{closedReason(view, d)}</span> : null}
              {items.length === 0 && !closedReason(view, d) ? <span className={ui.faint}>Sin reservas</span> : null}
              {items.map((b) => {
                const r: Row = { b, state: bookingOperational(b, now), money: bookingFinancial(b, ix.paymentsByBooking.get(b.id)) };
                return (
                  <Link key={b.id} href={`${qs({ reserva: b.id })}#ficha-turno`} className={`${styles.weekEvent} ${styles[b.status] ?? ""}`}>
                    <strong>{tm(b.startsAt)}</strong> {view.courts.find((c) => c.id === b.courtId)?.name}<span>{b.customerName}</span><span className={styles.eventMeta}>{eventMeta(r)}</span>
                  </Link>
                );
              })}
            </section>
          );
        })}
      </div>
    </>
  );
}

function ManualForm({ view, date, time, courtId, customerId, courts, closeHref }: { view: DemoDataset; date: string; time?: string; courtId?: string; customerId?: string; courts: DemoCourt[]; closeHref: string }) {
  const { run } = useDemo();
  const tz = view.tenant.timezone;
  const durations = [...new Set(courts.flatMap((c) => c.allowedDurations))].sort((a, b) => a - b);
  const pre = customerId ? view.customers.find((c) => c.id === customerId) : undefined;
  const [done, setDone] = useState<string | null>(null);
  return (
    <ActionForm submitLabel="Registrar reserva" className={ui.stack} resetOnSuccess
      onSubmit={async (fd) => {
        const startsAt = localDateTimeToInstant(String(fd.get("date")), String(fd.get("time")), tz);
        if (!startsAt) return { ok: false, message: "Revisá los datos ingresados." };
        const r = await run((ov, v, c) => createManualBooking(ov, v, c, { courtId: String(fd.get("courtId")), startsAt, durationMinutes: Number(fd.get("durationMinutes")), customer: { name: String(fd.get("name")), phone: String(fd.get("phone")), email: String(fd.get("email") ?? "") } }), "Reserva registrada.");
        if (!r.ok) return { ok: false, message: r.error };
        setDone(r.result.id);
        return { ok: true, message: `Reserva registrada (código ${r.result.code}).` };
      }}>
      <div className={ui.grid2}>
        <label className={ui.field}><span className={ui.label}>Cancha</span><select className={ui.select} name="courtId" defaultValue={courtId ?? courts[0]?.id} required>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Fecha</span><input className={ui.input} type="date" name="date" defaultValue={date} required /></label>
        <label className={ui.field}><span className={ui.label}>Hora de inicio</span><input className={ui.input} type="time" name="time" defaultValue={time} required /></label>
        <label className={ui.field}><span className={ui.label}>Duración</span><select className={ui.select} name="durationMinutes" defaultValue={durations.includes(90) ? 90 : durations[0]}>{durations.map((d) => <option key={d} value={d}>{d} min</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Nombre del cliente</span><input className={ui.input} name="name" required minLength={2} maxLength={80} autoComplete="off" defaultValue={pre?.name} /></label>
        <label className={ui.field}><span className={ui.label}>Teléfono (ficticio)</span><input className={ui.input} name="phone" required minLength={6} maxLength={30} autoComplete="off" defaultValue={pre?.phone} placeholder="Ej.: DEMO 4821" /></label>
        <label className={ui.field}><span className={ui.label}>Email (opcional)</span><input className={ui.input} name="email" type="email" maxLength={254} autoComplete="off" defaultValue={pre?.email} /></label>
      </div>
      <p className={ui.hint}>Se valida contra el horario habilitado y la demo impide superposiciones.</p>
      {done ? <Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={`${BASE}/reservas/${done}`}>Abrir la reserva</Link> : null}
      <Link href={closeHref} className={ui.muted}>Cerrar</Link>
    </ActionForm>
  );
}

function QuickBooking({ b, closeHref }: { b: DemoBooking; closeHref: string }) {
  const { view, now, run } = useDemo();
  const { money: m, dt, tm } = useFmt(view.tenant.timezone, view.tenant.currency);
  const ix = indexOf(view);
  const pays = ix.paymentsByBooking.get(b.id) ?? [];
  const money = bookingFinancial(b, pays);
  const state = bookingOperational(b, now);
  const paid = paidTotals(pays);
  return (
    <section className={`${ui.card} ${styles.quick}`} aria-labelledby="ficha" id="ficha-turno">
      <div className={ui.cardHeader}>
        <div><p className={ui.eyebrow}>{b.code}</p><h2 id="ficha">{b.customerName}</h2></div>
        <Link href={closeHref} className={ui.iconButton} aria-label="Cerrar ficha" scroll={false}><Icon name="close" /></Link>
      </div>
      <BookingStates state={state} paymentStatus={b.paymentStatus} money={money} currency={b.currency} />
      <dl className={styles.quickDl}>
        <dt>Turno</dt><dd>{dt(b.startsAt)} a {tm(b.endsAt)} · {ix.courtsById.get(b.courtId)?.name}</dd>
        <dt>Precio total</dt><dd>{m(b.priceAmount)}</dd>
        <dt>Abonado</dt><dd>{m(money.paid)}{money.deposit && money.extra ? ` (seña ${m(money.deposit)} + ${m(money.extra)})` : ""}</dd>
        <dt>Saldo</dt><dd>{money.due === null ? "Precio a confirmar" : !money.enforceable ? "No exigible" : money.due === 0 ? "$ 0" : <strong>{m(money.due)}</strong>}</dd>
        <dt>Teléfono</dt><dd>{b.customerPhone} <span className={ui.faint}>(ficticio)</span></dd>
      </dl>
      <div className={styles.quickActions}>
        {canSettle(money) ? <SettleButton due={money.due!} currency={b.currency} customerName={b.customerName} onSettle={async (method, exp) => { const r = await run((ov, v, c) => settleBalance(ov, v, c, b.id, method, exp), "Saldo registrado: la reserva quedó totalmente pagada."); return r.ok ? null : r.error; }} /> : null}
        <Link className={`${ui.button} ${ui.buttonSecondary}`} href={`${BASE}/reservas/${b.id}`}>Abrir detalle<Icon name="chevron" size={16} /></Link>
      </div>
      <p className={ui.faint}>Para reprogramar o cancelar, abrí el detalle o arrastrá el turno en la grilla.</p>
      <span hidden>{paid.net}</span>
    </section>
  );
}
