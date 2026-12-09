"use client";

import { minutesToHHMM } from "@/modules/booking/time";
import { useDemo } from "../_state/DemoProvider";
import { BASE, Link, ui, WEEKDAYS } from "../_ui/kit";

export function Horarios() {
  const { view } = useDemo();
  const courts = view.courts.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <div className={ui.stack}>
      <header><p className={ui.eyebrow}>Configuración</p><h1>Horarios</h1>
        <p className={ui.muted}>Horario semanal de cada cancha. Para modificarlo, abrí la cancha.</p></header>
      {courts.map((c) => (
        <section key={c.id} className={ui.card}>
          <div className={ui.cardHeader}><h2>{c.name}</h2><Link className={`${ui.button} ${ui.buttonSecondary} ${ui.buttonSmall}`} href={`${BASE}/canchas/${c.id}`}>Editar horarios</Link></div>
          <ul className={ui.list}>
            {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
              const rules = c.schedule.filter((r) => r.weekday === wd).sort((a, b) => a.openMinute - b.openMinute);
              return <li key={wd} className={ui.listRow}><span className={ui.listMain}><strong>{WEEKDAYS[wd - 1] ?? wd}</strong></span><span>{rules.length ? rules.map((r) => `${minutesToHHMM(r.openMinute)}–${minutesToHHMM(r.closeMinute % 1440)}`).join(" · ") : "Cerrado"}</span></li>;
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
