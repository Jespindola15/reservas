import { notFound } from "next/navigation";
import { Proximamente } from "../../_screens/Proximamente";

const TITLES: Record<string, string> = {
  transferencias: "Transferencias", comunicaciones: "Comunicaciones", finanzas: "Finanzas", estadisticas: "Estadísticas",
  avisos: "Avisos", pagina: "Mi página pública", opiniones: "Opiniones", cobros: "Cobros", plan: "Plan", equipo: "Equipo",
  ajustes: "Ajustes", bienvenida: "Bienvenida",
};

export function generateStaticParams() {
  return Object.keys(TITLES).map((modulo) => ({ modulo }));
}

export default async function DemoModuloPage({ params }: { params: Promise<{ modulo: string }> }) {
  const { modulo } = await params;
  const title = TITLES[modulo];
  if (!title) notFound();
  return <Proximamente title={title} />;
}
