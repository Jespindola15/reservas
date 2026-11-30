import NextLink from "next/link";
import type { ComponentProps } from "react";

/**
 * Link de TURNUP: SIN precarga por defecto (V2-J). En Netlify cada precarga de una página dinámica
 * es una ejecución de función (créditos) y suele despertar la base de Neon (CU-horas), aunque la
 * persona nunca haga clic. Medido: la página de un complejo hacía 10 precargas por visita.
 * La navegación pide la página recién al hacer clic. Para un enlace puntual se puede pasar
 * `prefetch` explícito.
 */
export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink {...props} prefetch={props.prefetch ?? false} />;
}
