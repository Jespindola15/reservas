import Link from "@/components/Link";
import { Icon } from "@/components/shell/icons";
import ui from "@/components/ui.module.css";
import { DemoBar } from "../_ui/DemoBar";
import s from "../_ui/demo.module.css";

/**
 * Experiencia del jugador: PENDIENTE (Entrega 3). Nunca redirige al flujo real de reservas.
 */
export default function DemoPlayerPending() {
  return (
    <>
      <DemoBar mode="player" />
      <main className={s.hero} id="contenido">
        <span className={s.heroVenue}><Icon name="clock" size={14} />Disponible próximamente</span>
        <h1 className={s.heroTitle}>La experiencia del jugador llega pronto</h1>
        <p className={s.heroText}>Mientras tanto, explorá el panel administrativo: todo lo que hagas ahí queda guardado solo en este navegador.</p>
        <div className={s.heroActions}>
          <Link href="/demo/panel" className={ui.button}><Icon name="dashboard" />Explorar panel administrativo</Link>
          <Link href="/demo" className={`${ui.button} ${ui.buttonSecondary}`}>Volver al inicio de la demo</Link>
        </div>
        <p className={s.heroNote}>Sin registro. Sin pagos reales. Datos ficticios.</p>
      </main>
    </>
  );
}
