import Link from "@/components/Link";
import ui from "@/components/ui.module.css";
import { WhatsAppButton } from "./WhatsAppButton";
import styles from "./composer.module.css";

/**
 * Confirmación de una operación ya hecha, con la acción opcional "Comunicar por WhatsApp".
 * Solo se dibuja cuando la página verificó que la reserva está en el estado que la operación
 * dejó (nunca confirma una operación que no ocurrió). Cerrar no deshace nada.
 */
export function SuccessNotice(props: {
  text: string;
  tone?: "ok" | "info";
  closeHref: string;
  whatsapp?: { slug: string; bookingId: string; prefer: string; name: string } | null;
}) {
  return (
    <div role="status" className={`${ui.alert} ${props.tone === "info" ? ui.alertInfo : ui.alertOk} ${styles.notice}`}>
      <span>{props.text}</span>
      <span className={styles.noticeActions}>
        {props.whatsapp ? (
          <WhatsAppButton slug={props.whatsapp.slug} bookingId={props.whatsapp.bookingId} prefer={props.whatsapp.prefer} name={props.whatsapp.name} label="Comunicar por WhatsApp" small variant="primary" />
        ) : null}
        <Link href={props.closeHref} className={`${ui.button} ${ui.buttonGhost} ${ui.buttonSmall}`} scroll={false}>Cerrar</Link>
      </span>
    </div>
  );
}
