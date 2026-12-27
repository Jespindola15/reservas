import type { Metadata } from "next";
import { PublicShell } from "../../_public/PublicShell";
import { Seguimiento } from "../../_public/Seguimiento";
import styles from "../../_public/public.module.css";

export const metadata: Metadata = { title: "Tu reserva" };

/** Seguimiento de la reserva del jugador (demo): se resuelve solo con el estado de este navegador. */
export default async function SeguimientoPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <PublicShell><div className={styles.trackCard}><Seguimiento code={code} /></div></PublicShell>;
}
