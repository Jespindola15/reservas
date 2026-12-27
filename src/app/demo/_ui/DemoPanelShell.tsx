"use client";

import { Suspense } from "react";
import { AppShell, type NavGroup, type NavItem } from "@/components/shell/AppShell";
import Link from "@/components/Link";
import { Icon } from "@/components/shell/icons";
import ui from "@/components/ui.module.css";
import { DemoBar } from "./DemoBar";
import { WhatsAppHost } from "./WhatsApp";
import s from "./demo.module.css";
import { useDemo } from "../_state/DemoProvider";
import { getDashboardView } from "@/demo/domain/selectors";

const B = "/demo/panel";

/**
 * Mismo shell que el panel real (AppShell): barra lateral, menú móvil y accesos rápidos.
 * Todos los enlaces quedan dentro de /demo y no hay cierre de sesión real ("Salir de la demo" vuelve al inicio).
 */
export function DemoPanelShell({ children }: { children: React.ReactNode }) {
  const { view, now } = useDemo();
  const pending = getDashboardView(view, now).totals.pendingUpcoming;
  const config = ["canchas", "horarios", "pagina", "opiniones", "cobros", "plan", "equipo", "ajustes", "bienvenida"].map((x) => `${B}/${x}`);
  const groups: NavGroup[] = [
    {
      items: [
        { href: B, label: "Inicio", icon: "dashboard", exact: true },
        { href: `${B}/calendario`, label: "Calendario", icon: "calendar" },
        { href: `${B}/reservas`, label: "Reservas", icon: "list", count: pending },
        { href: `${B}/transferencias`, label: "Transferencias", icon: "transfer" },
        { href: `${B}/clientes`, label: "Clientes", icon: "users" },
        { href: `${B}/comunicaciones`, label: "Comunicaciones", icon: "chat" },
        { href: `${B}/finanzas`, label: "Finanzas", icon: "finance" },
        { href: `${B}/estadisticas`, label: "Estadísticas", icon: "stats" },
        { href: `${B}/configuracion`, label: "Configuración", icon: "settings", also: config },
      ] satisfies NavItem[],
    },
    {
      items: [
        { href: `${B}/avisos`, label: "Avisos", icon: "bell" },
        { href: "/demo/complejo", label: "Ver mi página pública", icon: "chevron" },
      ] satisfies NavItem[],
    },
  ];
  const tabs: NavItem[] = [
    { href: B, label: "Inicio", icon: "dashboard", exact: true },
    { href: `${B}/calendario`, label: "Calendario", icon: "calendar" },
    { href: `${B}/reservas`, label: "Reservas", icon: "list" },
    { href: `${B}/transferencias`, label: "Pagos", icon: "transfer" },
  ];
  return (
    <>
      <DemoBar mode="admin" />
      <div className={s.frame}>
        <AppShell
          homeHref={B}
          context={{ label: "Complejo", title: view.tenant.name, detail: "Dueño" }}
          groups={groups}
          tabs={tabs}
          user={{ name: "Valentina Ríos" }}
          inboxHref={`${B}/avisos`}
          primaryAction={{ href: `${B}/calendario?nueva=1`, label: "Nueva reserva" }}
          signOut={<Link href="/demo" className={ui.iconButton} aria-label="Salir de la demo" title="Salir de la demo"><Icon name="logout" size={18} /></Link>}
        >
          <Suspense fallback={null}>{children}</Suspense>
        </AppShell>
        <WhatsAppHost />
      </div>
    </>
  );
}
