"use server";

import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/lib/actions";
import { requireTenant } from "@/lib/auth/dal";
import { MESSAGE_KINDS, type MessageKind } from "@/modules/messaging/booking-messages";
import { resetTemplate, saveTemplate } from "@/modules/messaging/communications";
import { ISSUE_MESSAGE, validateTemplate } from "@/modules/messaging/templates";

/** Guardar una plantilla del complejo (solo quien configura el complejo). El servidor valida todo. */
export async function saveTemplateAction(slug: string, _p: ActionResult, fd: FormData): Promise<ActionResult> {
  const kind = String(fd.get("kind") ?? "");
  const body = String(fd.get("body") ?? "");
  if ((MESSAGE_KINDS as readonly string[]).includes(kind)) {
    const issues = validateTemplate(kind as MessageKind, body);
    if (issues.length) return { ok: false, message: issues.map((i) => ISSUE_MESSAGE[i.code](i.detail)).join(" ") };
  }
  return runAction("message.template.save", async () => {
    const { ctx, user } = await requireTenant(slug, "tenant.settings");
    const r = await saveTemplate(ctx, { kind, body }, { type: "USER", userId: user.id });
    revalidatePath(`/panel/${slug}/configuracion/mensajes`);
    return r.custom ? "Mensaje guardado. Se usa desde ahora en todos los redactores." : "Es igual al texto predeterminado: quedó el predeterminado.";
  });
}

export async function resetTemplateAction(slug: string, kind: string, _p: ActionResult, _fd: FormData): Promise<ActionResult> {
  return runAction("message.template.reset", async () => {
    const { ctx, user } = await requireTenant(slug, "tenant.settings");
    await resetTemplate(ctx, kind, { type: "USER", userId: user.id });
    revalidatePath(`/panel/${slug}/configuracion/mensajes`);
    return "Se restauró el texto predeterminado.";
  });
}
