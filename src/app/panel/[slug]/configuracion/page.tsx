import type { Metadata } from "next";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { Icon, type IconName } from "@/components/shell/icons";
import ui from "@/components/ui.module.css";
import { requireTenantPage } from "@/lib/auth/page";
import styles from "./config.module.css";

export const metadata: Metadata = { title: "Configuración" };

type Entry = { href: string; title: string; text: string; icon: IconName };

/**
 * Configuración: todo lo que se ajusta de vez en cuando, en un solo lugar. Cada tarjeta lleva a la
 * página que ya existía (cada una vuelve a verificar sus propios permisos).
 */
export default async function ConfigPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await requireTenantPage(slug, "tenant.settings");
  if (!access) notFound();
  const b = `/panel/${slug}`;
  const sections: { title: string; items: Entry[] }[] = [
    {
      title: "Tu complejo",
      items: [
        { href: `${b}/canchas`, title: "Canchas y precios", text: "Canchas, deportes, horario semanal, tarifas y fotos de cada cancha.", icon: "courts" },
        { href: `${b}/horarios`, title: "Feriados y bloqueos", text: "Días cerrados, horarios especiales y bloqueos por mantenimiento.", icon: "clock" },
        { href: `${b}/pagina`, title: "Página y fotos", text: "Tu página pública: logo, portada, galería, contacto, servicios, enlace y QR.", icon: "camera" },
        { href: `${b}/opiniones`, title: "Opiniones", text: "Lo que dicen los jugadores y tus respuestas.", icon: "reviews" },
      ],
    },
    {
      title: "Cobros y reglas",
      items: [
        { href: `${b}/cobros`, title: "Datos de cobro", text: "Alias, CBU/CVU, seña y plazos para transferir y verificar.", icon: "wallet" },
        { href: `${b}/ajustes`, title: "Reglas de reserva", text: "Aprobación, anticipación, cancelación online, datos públicos y avisos por email.", icon: "settings" },
        { href: `${b}/configuracion/mensajes`, title: "Mensajes de WhatsApp", text: "Textos de cada mensaje con los datos de la reserva: editar, previsualizar y restaurar.", icon: "chat" },
      ],
    },
    {
      title: "Equipo y cuenta",
      items: [
        { href: `${b}/equipo`, title: "Usuarios y permisos", text: "Quién entra al panel y qué puede hacer cada uno.", icon: "userCog" },
        { href: `${b}/plan`, title: "Plan y suscripción", text: "Tu plan de TURNUP, vencimiento y uso.", icon: "plan" },
      ],
    },
  ];
  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}>Configuración</p>
          <h1>Configuración del complejo</h1>
          <p className={ui.muted}>Lo que se ajusta de vez en cuando. El trabajo del día está en Inicio, Calendario y Reservas.</p>
        </div>
      </header>
      <div className={ui.stack}>
        {sections.map((s) => (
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
