import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/auth/dal";
import { isAppError } from "@/lib/errors";
import { enforceRateLimit, jsonError } from "@/lib/http";
import { EXPORT_MAX_BYTES, EXPORT_MAX_ROWS, LIMIT_MESSAGE, type LimitReason } from "@/modules/exports/limits";
import { countExport, isExportKind, runExport } from "@/modules/exports/service";
import { exportActivityCsv, exportBookingsCsv, exportCustomersCsv, exportPaymentsCsv } from "@/modules/exports/csv";
import { activityFiltersSchema, resolvePeriod } from "@/modules/dashboard/activity";

/**
 * Exportación CSV (permiso data.export: dueño y administrador). Siempre auditada.
 * GET /panel/<slug>/exportar?tipo=reservas&from=YYYY-MM-DD&to=...&status=...&courtId=...
 * GET /panel/<slug>/exportar?tipo=clientes
 * GET /panel/<slug>/exportar?tipo=pagos|actividad&periodo=mes&desde=...&hasta=...&cancha=...&deporte=...
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const access = await requireTenant(slug, "data.export");
    const sp = new URL(req.url).searchParams;
    await enforceRateLimit(sp.get("accion") === "contar" ? `export-count:${access.user.id}` : `export:${access.user.id}`, sp.get("accion") === "contar" ? { window: 60, max: 40 } : { window: 60, max: 6 });
    const tipo = sp.get("tipo");
    const actor = { type: "USER" as const, userId: access.user.id };
    const pick = (k: string) => sp.get(k) || undefined;
    // Exportaciones Excel/CSV de todos los módulos; el complejo sale de la sesión, nunca de la URL.
    if (isExportKind(tipo) && (sp.has("formato") || sp.has("accion"))) {
      const input = {
        periodo: pick("periodo"), desde: pick("desde"), hasta: pick("hasta"), criterio: pick("criterio"), courtId: pick("courtId"),
        sport: pick("deporte"), status: pick("status"), pago: pick("pago"), origen: pick("origen"), estado: pick("estado"), segmento: pick("segmento"),
        formato: pick("formato"), notasInternas: pick("notasInternas"),
      };
      const headers = { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" };
      try {
        if (sp.get("accion") === "contar") {
          const r = await countExport(tipo, access.ctx, access.tenant, input);
          return NextResponse.json({ count: r.count, range: r.range.label, max: EXPORT_MAX_ROWS, timezone: access.tenant.timezone }, { headers });
        }
        const r = await runExport(tipo, access.ctx, access.tenant, input, actor);
        return new Response(Buffer.from(r.bytes), {
          headers: {
            "Content-Type": r.mime,
            "Content-Disposition": `attachment; filename="${r.filename}"`,
            "Content-Length": String(r.bytes.byteLength),
            "X-Export-Rows": String(r.total),
            ...headers,
          },
        });
      } catch (e) {
        if (isAppError(e) && e.code === "LIMIT_REACHED") return tooLarge(e.details, headers);
        throw e;
      }
    }
    let csv: string;
    if (tipo === "clientes") {
      csv = await exportCustomersCsv(access.ctx, actor, { notasInternas: ["1", "true"].includes(sp.get("notasInternas") ?? "") });
    } else if (tipo === "pagos" || tipo === "actividad") {
      const tz = access.tenant.timezone;
      const period = resolvePeriod({ periodo: pick("periodo"), desde: pick("desde"), hasta: pick("hasta") }, tz);
      const parsed = activityFiltersSchema.safeParse({ courtId: pick("cancha"), sport: pick("deporte") });
      const filters = parsed.success ? parsed.data : {};
      csv = tipo === "pagos"
        ? await exportPaymentsCsv(access.ctx, tz, period, filters, actor)
        : await exportActivityCsv(access.ctx, tz, period, filters, actor);
    } else {
      csv = await exportBookingsCsv(access.ctx, access.tenant.timezone, { status: pick("status") as never, courtId: pick("courtId"), from: pick("from"), to: pick("to") }, actor);
    }
    // Las rutas CSV antiguas también respetan el tamaño máximo de respuesta (nunca se entrega algo cortado).
    if (Buffer.byteLength(csv) > EXPORT_MAX_BYTES) return tooLarge({ reason: "size", max: EXPORT_MAX_BYTES }, { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" });
    const stamp = new Date().toISOString().slice(0, 10);
    const kind = tipo === "clientes" || tipo === "pagos" || tipo === "actividad" ? tipo : "reservas";
    const filename = `turnup-${access.tenant.slug}-${kind}-${stamp}.csv`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return jsonError(e, { route: "panel.export" });
  }
}

function tooLarge(details: Record<string, unknown> | undefined, headers: Record<string, string>) {
  const reason = (details?.reason as LimitReason | undefined) ?? "rows";
  return NextResponse.json(
    { error: { code: "EXPORT_TOO_LARGE", reason, message: LIMIT_MESSAGE[reason] ?? LIMIT_MESSAGE.rows, max: details?.max ?? null } },
    { status: 422, headers },
  );
}
