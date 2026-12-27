import { z } from "zod";
import { audit } from "@/lib/audit";
import { requireTenant } from "@/lib/auth/dal";
import { withTenant } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { enforceRateLimit, jsonError } from "@/lib/http";
import { readReceipt } from "@/modules/payments/receipts";

/**
 * Comprobante de transferencia de una reserva. PRIVADO: solo el equipo del complejo con permiso para ver
 * pagos (`payments.read`), de ese mismo complejo (el tenant sale del slug + membresía y la base lo aísla
 * por RLS). Cada consulta queda auditada. Nunca se cachea y el navegador no puede reinterpretar el tipo.
 * GET /panel/<slug>/reservas/<bookingId>/comprobante
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; bookingId: string }> }) {
  const { slug, bookingId } = await params;
  try {
    const access = await requireTenant(slug, "payments.read");
    await enforceRateLimit(`receipt:${access.user.id}`, { window: 60, max: 60 });
    if (!z.uuid().safeParse(bookingId).success) throw new AppError("NOT_FOUND");
    const r = await readReceipt(access.ctx, bookingId);
    if (!r) throw new AppError("NOT_FOUND");
    await withTenant(access.ctx, (tx) =>
      audit(tx, { tenantId: access.ctx.tenantId, actor: { type: "USER", userId: access.user.id }, action: "booking.receipt.viewed", entityType: "booking", entityId: bookingId, metadata: { contentType: r.contentType } }),
    );
    const isPdf = r.contentType === "application/pdf";
    return new Response(new Uint8Array(r.data), {
      headers: {
        "Content-Type": r.contentType,
        "Content-Length": String(r.data.length),
        "Content-Disposition": `inline; filename="comprobante-${bookingId.slice(0, 8)}.${isPdf ? "pdf" : "webp"}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      },
    });
  } catch (e) {
    return jsonError(e, { route: "panel.receipt" });
  }
}
