import { BASE, Icon, Link, ui } from "../../_ui/kit";

const ITEMS = [
  { href: `${BASE}/canchas`, label: "Canchas", desc: "Alta, edición, precios, seña y archivo." },
  { href: `${BASE}/horarios`, label: "Horarios", desc: "Horario semanal de cada cancha." },
];

export default function DemoConfiguracionPage() {
  return (
    <div className={ui.stack}>
      <header><p className={ui.eyebrow}>Configuración</p><h1>Configuración</h1></header>
      <ul className={ui.list}>
        {ITEMS.map((i) => (
          <li key={i.href}><Link className={ui.listRow} href={i.href}><span className={ui.listMain}><strong>{i.label}</strong><span className={ui.faint}>{i.desc}</span></span><Icon name="chevron" size={16} /></Link></li>
        ))}
      </ul>
    </div>
  );
}
