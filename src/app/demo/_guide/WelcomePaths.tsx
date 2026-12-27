"use client";

import Link from "@/components/Link";
import { Icon } from "@/components/shell/icons";
import { useGuide } from "./GuideProvider";
import g from "./guide.module.css";

/** Los dos caminos de la bienvenida: recorrido guiado (principal) o exploración libre (secundaria). */
export function WelcomePaths() {
  const guide = useGuide();
  return (
    <>
      <div className={g.paths}>
        <Link href="/demo/panel" className={g.pathMain} data-testid="start-tour" onClick={() => guide.startMain({ fresh: guide.state.finished })}>
          <strong>Comenzar recorrido guiado</strong>
          <span>Conocé cómo TURNUP puede transformar la gestión de tu complejo deportivo.</span>
          <span>Te acompañamos paso a paso para que experimentes las principales funcionalidades de la plataforma.</span>
          <span className={g.pathCta}>Empezar ahora →</span>
        </Link>
        <Link href="/demo/panel" className={g.pathAlt} data-testid="explore-free" onClick={() => { guide.exit(); guide.setFree(); }}>
          <strong>Explorar por mi cuenta</strong>
          <span>Navegá libremente por la plataforma y descubrí todas sus herramientas.</span>
          <span className={g.pathCta} style={{ color: "var(--lime)" }}><Icon name="dashboard" size={15} /> Ir al panel</span>
        </Link>
      </div>
      <ul className={g.facts} aria-label="Condiciones de la demostración">
        <li>Sin necesidad de registrarte.</li>
        <li>Datos completamente ficticios.</li>
        <li>Sin pagos reales.</li>
        <li>Podés reiniciar la demostración cuando quieras.</li>
      </ul>
    </>
  );
}
