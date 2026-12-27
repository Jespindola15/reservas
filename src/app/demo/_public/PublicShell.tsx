"use client";

import { usePathname } from "next/navigation";
import Link from "@/components/Link";
import { Wordmark } from "@/components/Brand";
import { Icon } from "@/components/shell/icons";
import { DemoBar } from "../_ui/DemoBar";
import styles from "./extra.module.css";

/** Marco de la experiencia del jugador: barra de demo + encabezado con marca TURNUP + navegación mínima (solo rutas /demo). */
export function PublicShell({ children, fullBleed = false }: { children: React.ReactNode; fullBleed?: boolean }) {
  const path = usePathname();
  return (
    <div className={styles.shell}>
      <DemoBar mode="player" />
      <header className={styles.top}>
        <div className={styles.topInner}>
          <Link href="/demo" aria-label="Inicio de la demo de TURNUP"><Wordmark height={26} /></Link>
          <nav className={styles.topNav} aria-label="Navegación del jugador">
            <Link href="/demo/complejo" className={path.startsWith("/demo/complejo") ? `${styles.topLink} ${styles.topLinkActive}` : styles.topLink}><Icon name="mapPin" size={15} />Complejo</Link>
            <Link href="/demo/panel" className={styles.topLink}><Icon name="dashboard" size={15} />Administrar</Link>
          </nav>
        </div>
      </header>
      <main className={styles.main} id="contenido">{fullBleed ? children : <div className={styles.wrap}>{children}</div>}</main>
      <footer className={styles.foot}>
        <span>Demostración con datos ficticios. Arena Norte no es un establecimiento real y no se realiza ningún pago ni se envía ninguna comunicación.</span>
        <span>Fotografías ilustrativas de canchas deportivas con licencia libre (Wikimedia Commons): <a href="/demo/photos/CREDITS.md">ver créditos</a>.</span>
      </footer>
    </div>
  );
}
