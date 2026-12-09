import { redirect } from "next/navigation";

/** Acceso compatible: la experiencia del jugador vive en /demo/complejo (redirección interna, sin salir de /demo). */
export default function DemoPlayerRedirect() {
  redirect("/demo/complejo");
}
