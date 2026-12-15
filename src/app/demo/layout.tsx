import type { Metadata } from "next";
import { GuideOverlay } from "./_guide/GuideOverlay";
import { GuideProvider } from "./_guide/GuideProvider";
import { DemoProvider } from "./_state/DemoProvider";

export const metadata: Metadata = {
  title: { default: "Demo interactiva", template: "%s · TURNUP Demo" },
  description: "Probá TURNUP con un complejo deportivo ficticio. Sin registro, sin pagos reales y con datos de ejemplo.",
  robots: { index: false, follow: false },
};

/** Todo /demo es 100% local: nada de sesión, base de datos ni peticiones al servidor de la aplicación. */
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return <DemoProvider><GuideProvider>{children}<GuideOverlay /></GuideProvider></DemoProvider>;
}
