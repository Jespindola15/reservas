import Link from "@/components/Link";
import { Wordmark } from "@/components/Brand";
import { Icon } from "@/components/shell/icons";
import { WelcomePaths } from "./_guide/WelcomePaths";
import { DemoBar } from "./_ui/DemoBar";
import { PHOTOS } from "./_public/photos";
import w from "./_ui/welcome.module.css";

/** Bienvenida comercial de la demo. Estática: no consulta nada y no carga imágenes externas. */
export default function DemoHome() {
  return (
    <div className={w.page}>
      <DemoBar mode="admin" />
      <main id="contenido">
        <section className={w.hero} aria-labelledby="demo-titulo">
          <div className={w.bg} aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PHOTOS.padel.src} alt="" width={PHOTOS.padel.w} height={PHOTOS.padel.h} fetchPriority="high" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PHOTOS.futAbierta.src} alt="" width={PHOTOS.futAbierta.w} height={PHOTOS.futAbierta.h} />
          </div>
          <div className={w.inner}>
            <Wordmark height={44} className={w.logo} />
            <span className={w.tag}><Icon name="mapPin" size={14} />Arena Norte — Complejo Deportivo (ficticio)</span>
            <h1 id="demo-titulo" className={w.title}>Tu complejo. Todo bajo control.</h1>
            <p className={w.lead}>Descubrí cómo funciona TURNUP explorando un complejo deportivo completamente equipado: pádel y fútbol, reservas online, transferencias y cobros.</p>
            <div className={w.sports} aria-label="Deportes del complejo">
              <span className={w.sportPill}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><ellipse cx="10" cy="9" rx="6" ry="7" transform="rotate(-25 10 9)" /><path d="m14 15 6 6" strokeLinecap="round" /><circle cx="7.5" cy="7.5" r=".6" fill="currentColor" /><circle cx="10.5" cy="9.5" r=".6" fill="currentColor" /><circle cx="8" cy="11" r=".6" fill="currentColor" /></svg>Pádel</span>
              <span className={w.sportPill}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><circle cx="12" cy="12" r="9" /><path d="m12 8 3.2 2.3-1.2 3.7h-4l-1.2-3.7Z" /><path d="M12 8V3.5M15.2 10.3l4-1.4M14 14l2.6 3.4M10 14l-2.6 3.4M8.8 10.3l-4-1.4" /></svg>Fútbol 5 y 7</span>
            </div>
            <WelcomePaths />
            <p className={w.note}>O ingresá directamente:</p>
            <div className={w.cards}>
              <Link href="/demo/panel" className={w.card} data-testid="enter-admin">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PHOTOS.futTechada.sm} alt="" width={640} height={480} />
                <span className={w.cardBody}><strong>Soy el complejo</strong><span>Calendario, reservas, clientes, canchas y cobros.</span><span className={w.cardCta}><Icon name="dashboard" size={15} />Explorar panel administrativo</span></span>
              </Link>
              <Link href="/demo/complejo" className={w.card} data-testid="enter-player">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PHOTOS.padel.sm} alt="" width={640} height={424} />
                <span className={w.cardBody}><strong>Soy jugador</strong><span>Elegí cancha y horario, reservá y seguí tu turno.</span><span className={w.cardCta}><Icon name="calendarPlus" size={15} />Simular una reserva</span></span>
              </Link>
            </div>
            <p className={w.note}>Sin registro. Sin pagos reales. Datos ficticios.</p>
          </div>
        </section>
        <section className={w.features} aria-label="Qué podés probar">
          <article className={w.feature}><h2>Reservá como un jugador</h2><p>Elegí deporte, cancha, día y horario con disponibilidad real, y completá la reserva con datos de ejemplo.</p></article>
          <article className={w.feature}><h2>Verificá como el complejo</h2><p>Pasá al panel, encontrá la reserva en el calendario, verificá la transferencia simulada y cobrá el saldo.</p></article>
          <article className={w.feature}><h2>Todo conectado</h2><p>Jugador y administrador comparten el mismo estado: lo que hacés de un lado se ve del otro, sin reiniciar.</p></article>
        </section>
        <p className={w.foot}>Todos los datos son ficticios y viven solo en tu navegador. Fotos ilustrativas con licencia libre (Wikimedia Commons): <a href="/demo/photos/CREDITS.md">créditos</a>.</p>
      </main>
    </div>
  );
}
