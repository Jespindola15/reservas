import Link from "@/components/Link";
import { Wordmark } from "@/components/Brand";
import { Icon } from "@/components/shell/icons";
import ui from "@/components/ui.module.css";
import { DemoBar } from "./_ui/DemoBar";
import s from "./_ui/demo.module.css";

/** Bienvenida de la demo comercial. Estática: no consulta nada. */
export default function DemoHome() {
  return (
    <>
      <DemoBar mode="admin" />
      <main className={s.hero} id="contenido">
        <Wordmark height={44} className={s.heroLogo} />
        <span className={s.heroVenue}><Icon name="mapPin" size={14} />Arena Norte — Complejo Deportivo (ficticio)</span>
        <h1 className={s.heroTitle}>Tu complejo. Todo bajo control.</h1>
        <p className={s.heroText}>Descubrí cómo funciona TURNUP explorando un complejo deportivo completamente equipado.</p>
        <div className={s.heroActions}>
          <Link href="/demo/panel" className={`${ui.button}`}><Icon name="dashboard" />Explorar panel administrativo</Link>
          <Link href="/demo/jugador" className={`${ui.button} ${ui.buttonSecondary}`}><Icon name="calendarPlus" />Simular una reserva</Link>
        </div>
        <p className={s.heroNote}>Sin registro. Sin pagos reales. Datos ficticios.</p>
      </main>
    </>
  );
}
