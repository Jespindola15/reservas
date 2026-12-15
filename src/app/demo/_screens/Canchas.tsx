"use client";

import { formatMoney } from "@/modules/booking/pricing";
import { minutesToHHMM } from "@/modules/booking/time";
import { createCourt, moveCourt, type CourtInput } from "@/demo/domain/mutations";
import type { DemoCourt, DemoSport } from "@/demo/types";
import { useDemo } from "../_state/DemoProvider";
import styles from "../_ui/courts.module.css";
import { ActionForm, BASE, Link, SPORT_LABEL, ui } from "../_ui/kit";
import { useRouter } from "next/navigation";

const DAYS = ["L", "M", "X", "J", "V", "S", "D"];
export const SURFACES = ["Césped sintético", "Césped natural", "Cemento", "Parquet", "Polvo de ladrillo", "Otra"];
export const ALLOWED_DURATIONS = [60, 90, 120];
export const SLOT_STEPS = [15, 30, 60];

export function courtImage(c: Pick<DemoCourt, "imageKey">) { return `/demo/${c.imageKey}.svg`; }

/** Campos de alta/edición de cancha (mismos que el panel real, salvo imágenes y dimensiones). */
export function CourtFields({ court }: { court?: DemoCourt }) {
  const surfaces = court?.surface && !SURFACES.includes(court.surface) ? [...SURFACES, court.surface] : SURFACES;
  const steps = court && !SLOT_STEPS.includes(court.slotStepMinutes) ? [...SLOT_STEPS, court.slotStepMinutes].sort((a, b) => a - b) : SLOT_STEPS;
  return (
    <>
      <div className={ui.grid2}>
        <label className={ui.field}><span className={ui.label}>Nombre</span><input className={ui.input} name="name" required maxLength={60} defaultValue={court?.name} placeholder="Cancha 1" /></label>
        <label className={ui.field}><span className={ui.label}>Deporte</span>
          <select className={ui.select} name="sport" defaultValue={court?.sport ?? "FOOTBALL_5"}>{Object.entries(SPORT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={ui.field}><span className={ui.label}>Capacidad (jugadores)</span><input className={ui.input} name="capacity" type="number" min={1} max={50} defaultValue={court?.capacity ?? ""} placeholder="10" /></label>
        <label className={ui.field}><span className={ui.label}>Precio base por hora ($)</span>
          <input className={ui.input} name="basePrice" type="number" min={0} step={1} defaultValue={court?.basePrice != null ? court.basePrice / 100 : ""} placeholder="20000" />
          <span className={ui.hint}>Se usa cuando no hay una tarifa específica. Se prorratea por duración.</span></label>
      </div>
      <fieldset className={ui.fieldset}>
        <legend>Características (se muestran a los jugadores)</legend>
        <div className={ui.grid2}>
          <label className={ui.field}><span className={ui.label}>Superficie</span>
            <select className={ui.select} name="surface" defaultValue={court?.surface ?? ""}><option value="">Sin especificar</option>{surfaces.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
          <label className={ui.field}><span className={ui.label}>Modalidad</span>
            <select className={ui.select} name="covered" defaultValue={court ? (court.covered ? "si" : "no") : ""}><option value="">Sin especificar</option><option value="si">Techada</option><option value="no">Descubierta</option></select></label>
          <label className={ui.checkbox} style={{ alignSelf: "end" }}><input type="checkbox" name="lighting" defaultChecked={court?.lighting ?? false} /> Iluminación nocturna</label>
        </div>
      </fieldset>
      <label className={ui.field}><span className={ui.label}>Descripción</span><textarea className={ui.textarea} name="description" maxLength={500} defaultValue={court?.description ?? ""} placeholder="Césped sintético, techada, con iluminación LED." /></label>
      <div className={ui.grid2}>
        <fieldset className={ui.fieldset}>
          <legend>Duraciones de turno</legend>
          <div className={ui.row}>
            {[...new Set([...ALLOWED_DURATIONS, ...(court?.allowedDurations ?? [])])].sort((a, b) => a - b).map((d) => (
              <label key={d} className={ui.checkbox}><input type="checkbox" name="allowedDurations" value={d} defaultChecked={court ? court.allowedDurations.includes(d) : d === 60 || d === 90} />{d} min</label>
            ))}
          </div>
        </fieldset>
        <label className={ui.field}><span className={ui.label}>Intervalo entre inicios de turno</span>
          <select className={ui.select} name="slotStepMinutes" defaultValue={court?.slotStepMinutes ?? 30}>{steps.map((s) => <option key={s} value={s}>Cada {s} minutos</option>)}</select>
          <span className={ui.hint}>Con 30 min, los turnos pueden empezar 18:00, 18:30, 19:00…</span></label>
      </div>
    </>
  );
}

export function readCourt(fd: FormData): CourtInput {
  const base = String(fd.get("basePrice") ?? "").trim();
  const cap = String(fd.get("capacity") ?? "").trim();
  const covered = String(fd.get("covered") ?? "");
  return {
    name: String(fd.get("name") ?? ""), sport: String(fd.get("sport")) as DemoSport, description: String(fd.get("description") ?? ""),
    capacity: cap ? Number(cap) : undefined, surface: String(fd.get("surface") ?? ""), covered: covered === "si", lighting: fd.get("lighting") === "on",
    allowedDurations: fd.getAll("allowedDurations").map(Number), slotStepMinutes: Number(fd.get("slotStepMinutes")),
    basePrice: base === "" ? null : Math.round(Number(base) * 100),
  };
}

export function Canchas() {
  const { view, run } = useDemo();
  const router = useRouter();
  const courts = [...view.courts].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.sortOrder - b.sortOrder);
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Configuración</p><h1>Canchas y precios</h1></div></header>
      {courts.length === 0 ? <p className={ui.empty}>Todavía no cargaste canchas. Creá la primera abajo.</p> : null}
      <div className={styles.grid}>
        {courts.map((c, idx) => {
          const days = new Set(c.schedule.map((r) => r.weekday));
          const first = c.schedule[0];
          return (
            <div key={c.id} className={styles.courtWrap}>
              <Link href={`${BASE}/canchas/${c.id}`} className={styles.courtCard}>
                <div className={styles.thumb}>
                  {/* Imagen local SVG: next/image no aporta nada acá. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={courtImage(c)} alt="" loading="lazy" />
                </div>
                <div className={styles.courtBody}>
                  <div className={ui.spread}><strong>{c.name}</strong><span className={`${ui.badge} ${c.isActive ? ui.badgeCONFIRMED : ui.badgeEXPIRED}`}>{c.isActive ? "Activa" : "Inactiva"}</span></div>
                  <span className={ui.muted}>{SPORT_LABEL[c.sport]}{c.capacity ? ` · ${c.capacity} jugadores` : ""} · {c.allowedDurations.join("/")} min</span>
                  <div className={styles.days} aria-label="Días abiertos">{DAYS.map((d, i) => <span key={d} className={days.has(i + 1) ? styles.dayOn : styles.dayOff}>{d}</span>)}</div>
                  <span className={ui.faint}>
                    {first ? `${minutesToHHMM(first.openMinute % 1440)}–${minutesToHHMM(first.closeMinute % 1440)}` : "Sin horario: no ofrece turnos"}{" · "}
                    {c.basePrice != null ? `Base ${formatMoney(c.basePrice, view.tenant.currency)}/h` : `${c.priceRules.length} tarifas`}
                  </span>
                </div>
              </Link>
              {courts.length > 1 ? (
                <div className={styles.orderBar} aria-label={`Orden de ${c.name}`}>
                  <span className={ui.faint}>Orden en la página pública</span>
                  <ActionForm submitLabel="↑" ariaLabel={`Subir ${c.name}`} variant="ghost" small quietSuccess disabled={idx === 0}
                    onSubmit={async () => { const r = await run((ov, v, x) => moveCourt(ov, v, x, c.id, "up")); return r.ok ? null : { ok: false, message: r.error }; }} />
                  <ActionForm submitLabel="↓" ariaLabel={`Bajar ${c.name}`} variant="ghost" small quietSuccess disabled={idx === courts.length - 1}
                    onSubmit={async () => { const r = await run((ov, v, x) => moveCourt(ov, v, x, c.id, "down")); return r.ok ? null : { ok: false, message: r.error }; }} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <section className={ui.card} style={{ marginTop: "1.5rem" }} aria-labelledby="nueva">
        <div className={ui.cardHeader}><h2 id="nueva">Nueva cancha</h2><span className={ui.muted}>Después vas a poder cargar horarios y tarifas.</span></div>
        <ActionForm submitLabel="Crear cancha" pendingLabel="Creando…" className={ui.stack} resetOnSuccess
          onSubmit={async (fd) => {
            const r = await run((ov, v, c) => createCourt(ov, v, c, readCourt(fd)), "Cancha creada. Configurá el horario semanal para que empiece a ofrecer turnos.");
            if (!r.ok) return { ok: false, message: r.error };
            router.push(`${BASE}/canchas/${r.result.id}?nueva=1`);
            return null;
          }}>
          <CourtFields />
        </ActionForm>
      </section>
    </>
  );
}
