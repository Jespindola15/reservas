import type { IconName } from "@/components/shell/icons";
import { BASE, Icon, Link, ui } from "../../_ui/kit";
import styles from "../../_ui/config.module.css";

type Entry = { href: string; title: string; text: string; icon: IconName };

/** Mismo índice de configuración que el panel real. Los módulos que la demo aún no incluye muestran un aviso. */
const SECTIONS: { title: string; items: Entry[] }[] = [
  {
    title: "Tu complejo",
    items: [
      { href: `${BASE}/canchas`, title: "Canchas y precios", text: "Canchas, deportes, horario semanal, tarifas y fotos de cada cancha.", icon: "courts" },
      { href: `${BASE}/horarios`, title: "Feriados y bloqueos", text: "Días cerrados, horarios especiales y bloqueos por mantenimiento.", icon: "clock" },
      { href: `${BASE}/pagina`, title: "Página y fotos", text: "Tu página pública: logo, portada, galería, contacto, servicios, enlace y QR.", icon: "camera" },
      { href: `${BASE}/opiniones`, title: "Opiniones", text: "Lo que dicen los jugadores y tus respuestas.", icon: "reviews" },
    ],
  },
  {
    title: "Cobros y reglas",
    items: [
      { href: `${BASE}/cobros`, title: "Datos de cobro", text: "Alias, CBU/CVU, seña y plazos para transferir y verificar.", icon: "wallet" },
      { href: `${BASE}/ajustes`, title: "Reglas de reserva", text: "Aprobación, anticipación, cancelación online, datos públicos y avisos por email.", icon: "settings" },
      { href: `${BASE}/configuracion/mensajes`, title: "Mensajes de WhatsApp", text: "Textos de cada mensaje con los datos de la reserva: editar, previsualizar y restaurar.", icon: "chat" },
    ],
  },
  {
    title: "Equipo y cuenta",
    items: [
      { href: `${BASE}/equipo`, title: "Usuarios y permisos", text: "Quién entra al panel y qué puede hacer cada uno.", icon: "userCog" },
      { href: `${BASE}/plan`, title: "Plan y suscripción", text: "Tu plan de TURNUP, vencimiento y uso.", icon: "plan" },
    ],
  },
];

export default function DemoConfiguracionPage() {
  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Configuración</p>
          <h1>Configuración del complejo</h1>
          <p className={ui.muted}>Lo que se ajusta de vez en cuando. El trabajo del día está en Inicio, Calendario y Reservas.</p>
        </div>
      </header>
      <div className={ui.stack} data-tour="config-grid">
        {SECTIONS.map((s) => (
          <section key={s.title} aria-labelledby={`cfg-${s.title}`}>
            <h2 id={`cfg-${s.title}`} className={styles.groupTitle}>{s.title}</h2>
            <div className={ui.grid3}>
              {s.items.map((it) => (
                <Link key={it.href} href={it.href} className={styles.card}>
                  <span className={styles.icon}><Icon name={it.icon} size={22} /></span>
                  <span className={styles.body}><strong>{it.title}</strong><span className={ui.muted}>{it.text}</span></span>
                  <Icon name="chevron" size={18} />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
