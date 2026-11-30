import type { Metadata } from "next";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import ui from "@/components/ui.module.css";
import { requireTenantPage } from "@/lib/auth/page";
import { listTemplates } from "@/modules/messaging/communications";
import { resetTemplateAction, saveTemplateAction } from "./actions";
import { TemplateEditor } from "./TemplateEditor";

export const metadata: Metadata = { title: "Mensajes de WhatsApp" };

/** Plantillas de mensajes del complejo (V2 etapa F). Solo quien configura el complejo. */
export default async function TemplatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await requireTenantPage(slug, "tenant.settings");
  if (!access) notFound();
  const rows = await listTemplates(access.ctx);
  return (
    <>
      <header className={ui.pageHeader}>
        <div>
          <p className={ui.eyebrow}><Link href={`/panel/${slug}/configuracion`}>Configuración</Link></p>
          <h1>Mensajes de WhatsApp</h1>
          <p className={ui.muted}>Ajustá el texto de cada mensaje. Los datos (nombre, cancha, importes, enlace) salen siempre de la reserva real; los mensajes generales nunca incluyen datos privados.</p>
        </div>
      </header>
      <TemplateEditor
        rows={rows.map((r) => ({ kind: r.kind, body: r.body, custom: r.custom }))}
        complexName={access.tenant.name}
        slug={slug}
        timezone={access.tenant.timezone}
        save={saveTemplateAction.bind(null, slug)}
        reset={resetTemplateAction.bind(null, slug)}
      />
    </>
  );
}
