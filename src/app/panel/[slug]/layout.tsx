import { notFound, redirect } from "next/navigation";
import { WhatsAppHost } from "@/components/whatsapp/WhatsAppHost";
import { AppShell, type NavGroup, type NavItem } from "@/components/shell/AppShell";
import { requireUserPage } from "@/lib/auth/dal";
import { isAppError } from "@/lib/errors";
import { authorizeTenantAccess, hasPermission } from "@/modules/access/authorize";
import { panelBadges } from "@/modules/inbox/service";
import { PanelLive } from "@/components/shell/PanelLive";
import { SignOutButton } from "../SignOutButton";

const ROLE = { OWNER: "Dueño", ADMIN: "Administrador", STAFF: "Personal" } as const;

/**
 * Estructura del panel. La autorización acá es de PRESENTACIÓN: cada página y
 * cada Server Action vuelve a autorizar por su cuenta (un layout no protege acciones).
 */
export default async function PanelLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUserPage(`/panel/${slug}`);
  let access;
  try {
    access = await authorizeTenantAccess(user, slug, "booking.read");
  } catch (e) {
    if (isAppError(e) && (e.code === "FORBIDDEN" || e.code === "TENANT_NOT_FOUND")) notFound();
    if (isAppError(e) && e.code === "TENANT_SUSPENDED") redirect("/panel?suspended=1");
    throw e;
  }
  const { tenant, role } = access;
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(role, p);
  const badges = await panelBadges(access.ctx).catch(() => ({ unread: 0, transfers: 0, incidents: 0 }));
  const b = `/panel/${slug}`;

  // Ocho secciones con una responsabilidad clara cada una. Configuración agrupa todo lo que se
  // ajusta de vez en cuando (canchas, horarios, página, cobros, reglas, equipo, plan).
  const config = ["canchas", "horarios", "pagina", "opiniones", "cobros", "plan", "equipo", "ajustes", "bienvenida"].map((x) => `${b}/${x}`);
  const groups: NavGroup[] = [
    {
      items: [
        { href: b, label: "Inicio", icon: "dashboard", exact: true },
        { href: `${b}/calendario`, label: "Calendario", icon: "calendar" },
        { href: `${b}/reservas`, label: "Reservas", icon: "list" },
        { href: `${b}/transferencias`, label: "Transferencias", icon: "transfer", count: badges.transfers + badges.incidents },
        { href: `${b}/clientes`, label: "Clientes", icon: "users" },
        { href: `${b}/comunicaciones`, label: "Comunicaciones", icon: "chat" },
        ...(can("stats.read")
          ? ([
              { href: `${b}/finanzas`, label: "Finanzas", icon: "finance" },
              { href: `${b}/estadisticas`, label: "Estadísticas", icon: "stats" },
            ] satisfies NavItem[])
          : []),
        ...(can("tenant.settings")
          ? ([{ href: `${b}/configuracion`, label: "Configuración", icon: "settings", also: config }] satisfies NavItem[])
          : []),
      ],
    },
    {
      items: [
        { href: `${b}/avisos`, label: "Avisos", icon: "bell", count: badges.unread },
        { href: `/${slug}`, label: "Ver mi página pública", icon: "external", external: true },
      ],
    },
  ];
  const tabs: NavItem[] = [
    { href: b, label: "Inicio", icon: "dashboard", exact: true },
    { href: `${b}/calendario`, label: "Calendario", icon: "calendar" },
    { href: `${b}/reservas`, label: "Reservas", icon: "list" },
    { href: `${b}/transferencias`, label: "Pagos", icon: "transfer", count: badges.transfers },
  ];

  return (
    <AppShell
      homeHref={b}
      context={{ label: "Complejo", title: tenant.name, detail: ROLE[role] }}
      groups={groups}
      tabs={tabs}
      user={{ name: user.name }}
      inboxHref={`${b}/avisos`}
      unread={badges.unread}
      primaryAction={can("booking.manage") ? { href: `${b}/calendario?nueva=1`, label: "Nueva reserva" } : undefined}
      signOut={<SignOutButton compact />}
    >
      <PanelLive slug={slug} initial={badges} />
      {children}
      <WhatsAppHost />
    </AppShell>
  );
}
