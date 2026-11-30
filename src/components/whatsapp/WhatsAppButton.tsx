"use client";

import ui from "@/components/ui.module.css";
import { Icon } from "@/components/shell/icons";
import { openWhatsApp } from "./events";

/**
 * Botón que abre el redactor de WhatsApp para una reserva o un cliente. Un solo botón por fila;
 * los mensajes se preparan en el servidor al abrir, con los datos de ese momento.
 */
export function WhatsAppButton(props: ({ bookingId: string; prefer?: string } | { customerId: string }) & {
  slug: string;
  /** Nombre del cliente (para el nombre accesible del botón). */
  name: string;
  label?: string;
  small?: boolean;
  /** Solo ícono (filas densas); el nombre accesible sigue siendo completo. */
  iconOnly?: boolean;
  variant?: "secondary" | "primary" | "ghost";
}) {
  const variant = props.variant === "primary" ? "" : props.variant === "ghost" ? ui.buttonGhost : ui.buttonSecondary;
  return (
    <button
      type="button"
      className={`${ui.button} ${variant} ${props.small || props.iconOnly ? ui.buttonSmall : ""}`}
      // El nombre accesible empieza con el texto visible (o lo describe, si es solo ícono).
      aria-label={props.label ? `${props.label}: ${props.name}` : `Preparar mensaje de WhatsApp para ${props.name}`}
      title={props.iconOnly ? "WhatsApp" : undefined}
      onClick={() => openWhatsApp("bookingId" in props ? { slug: props.slug, bookingId: props.bookingId, prefer: props.prefer } : { slug: props.slug, customerId: props.customerId })}
    >
      <Icon name="chat" />
      {props.iconOnly ? null : (props.label ?? "WhatsApp")}
    </button>
  );
}
