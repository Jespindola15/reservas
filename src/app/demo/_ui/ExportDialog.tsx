"use client";

import { useId, useMemo, useRef, useState } from "react";
import { countDemoExport, generateDemoExport } from "@/demo/exports/service";
import type { ExportKind, ExportParams } from "@/demo/exports/datasets";
import { EXPORT_MAX_ROWS, ExportError } from "@/demo/exports/limits";
import type { DemoDataset } from "@/demo/types";
import ui from "@/components/ui.module.css";

export type ExportFilter = { key: string; label: string; options: [string, string][]; defaultValue?: string };
export type ExportDialogConfig = {
  kind: ExportKind; noun: string; unit: string; periods: [string, string][]; defaultPeriod: string; filters: ExportFilter[];
  excelInfo: string; csvInfo: string; internalNotes?: boolean; periodHint?: string; maxRangeDays?: number;
};

const SPORTS: [string, string][] = [["", "Todos"], ["PADEL", "Pádel"], ["FOOTBALL_5", "Fútbol 5"], ["FOOTBALL_7", "Fútbol 7"]];
const P_ALL: [string, string][] = [["hoy", "Hoy"], ["semana", "Esta semana"], ["mes", "Este mes"], ["mes-anterior", "Mes anterior"], ["historial", "Historial completo"], ["rango", "Rango personalizado"]];
const P_SHORT: [string, string][] = [["hoy", "Hoy"], ["semana", "Esta semana"], ["mes", "Este mes"], ["mes-anterior", "Mes anterior"], ["rango", "Rango personalizado"]];

/** Configuración de cada modal «Exportar» (mismos períodos, filtros y textos que `src/components/exports/configs.ts` del producto real). */
export function exportConfig(kind: ExportKind, view: DemoDataset): ExportDialogConfig {
  const courtFilter: ExportFilter = { key: "courtId", label: "Cancha", options: [["", "Todas (incluidas archivadas)"], ...view.courts.map((c): [string, string] => [c.id, `${c.name}${c.isActive ? "" : " (archivada)"}`])] };
  const sportFilter: ExportFilter = { key: "sport", label: "Deporte", options: SPORTS };
  switch (kind) {
    case "reservas": return {
      kind, noun: "reservas", unit: "reservas", periods: P_ALL, defaultPeriod: "mes", internalNotes: true,
      filters: [
        { key: "criterio", label: "Criterio de fecha", defaultValue: "turno", options: [["turno", "Fecha del turno (recomendado)"], ["creacion", "Fecha de creación de la reserva"]] }, courtFilter, sportFilter,
        { key: "status", label: "Estado de la reserva", options: [["", "Todos"], ["PENDING", "Pendiente"], ["CONFIRMED", "Confirmada"], ["COMPLETED", "Jugada"], ["NO_SHOW", "No se presentó"], ["CANCELLED", "Cancelada"], ["REJECTED", "Rechazada"], ["EXPIRED", "Vencida"]] },
        { key: "pago", label: "Estado de pago", options: [["", "Todos"], ["UNPAID", "Sin pagos"], ["DEPOSIT", "Seña abonada"], ["PARTIAL", "Pago parcial"], ["PAID", "Totalmente pagada"], ["NO_PRICE", "Precio a confirmar"]] },
        { key: "origen", label: "Origen", options: [["", "Todos"], ["ONLINE", "Online"], ["MANUAL", "Manual"]] },
      ],
      excelInfo: "5 hojas: Resumen, Reservas, Pagos, Cancelaciones, Por cancha", csvInfo: "solo reservas",
    };
    case "finanzas": return {
      kind, noun: "finanzas", unit: "movimientos", periods: P_SHORT, defaultPeriod: "mes", maxRangeDays: 366, periodHint: "Incluye dos perspectivas que no se suman: por fecha del turno y por fecha de pago.",
      filters: [courtFilter, sportFilter], excelInfo: "Resumen, Por día (turnos), Movimientos, Por cancha, Por deporte, Por medio de pago y Saldos pendientes", csvInfo: "solo movimientos por fecha de pago",
    };
    case "clientes": return {
      kind, noun: "clientes", unit: "clientes", periods: P_ALL, defaultPeriod: "historial", internalNotes: true, periodHint: "El período filtra por fecha de registro del cliente.",
      filters: [{ key: "segmento", label: "Segmento", options: [["todos", "Todos"], ["frecuentes", "Frecuentes (4+ visitas en 90 días)"], ["inactivos", "Sin turnos hace 60 días"], ["ausencias", "Con ausencias"]] }],
      excelInfo: "Resumen y Clientes", csvInfo: "una fila por cliente",
    };
    case "estadisticas": return { kind, noun: "estadísticas", unit: "canchas", periods: P_SHORT, defaultPeriod: "mes", maxRangeDays: 92, filters: [], excelInfo: "Resumen, Por cancha, Por deporte, Por horario y Por día de la semana", csvInfo: "ocupación por cancha" };
    case "transferencias": return {
      kind, noun: "transferencias", unit: "transferencias", periods: P_ALL, defaultPeriod: "mes", periodHint: "El período filtra por la fecha en que se informó la transferencia.",
      filters: [
        { key: "estado", label: "Estado de verificación", options: [["todas", "Todas"], ["informadas", "Informadas por verificar"], ["esperando", "Esperando transferencia"], ["verificadas", "Verificadas"], ["rechazadas", "Rechazadas"], ["vencidas", "Vencidas"], ["canceladas", "Canceladas"]], defaultValue: "todas" },
        { ...courtFilter, options: [["", "Todas"], ...view.courts.map((c): [string, string] => [c.id, c.name])] },
      ],
      excelInfo: "Resumen y Transferencias", csvInfo: "una fila por transferencia",
    };
  }
}

/**
 * Modal «Exportar» de la demo: mismos períodos, filtros, formatos, cantidad estimada y mensajes que el real, pero el archivo se
 * GENERA EN EL NAVEGADOR con el estado local (Blob + URL temporal). No hay peticiones de red. Nunca simula una descarga exitosa.
 */
export function ExportDialog({ view, now, kind }: { view: DemoDataset; now: Date; kind: ExportKind }) {
  const cfg = useMemo(() => exportConfig(kind, view), [kind, view]);
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(cfg.filters.map((x) => [x.key, x.defaultValue ?? ""])));
  const [periodo, setPeriodo] = useState(cfg.defaultPeriod);
  const [rango, setRango] = useState({ desde: "", hasta: "" });
  const [formato, setFormato] = useState<"xlsx" | "csv">("xlsx");
  const [notas, setNotas] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: "ok" | "error"; message: string } | null>(null);

  const days = periodo === "rango" && rango.desde && rango.hasta ? Math.round((Date.parse(rango.hasta) - Date.parse(rango.desde)) / 86_400_000) + 1 : 0;
  const incomplete = periodo === "rango" && (!rango.desde || !rango.hasta || rango.desde > rango.hasta);
  const tooLong = Boolean(cfg.maxRangeDays && days > cfg.maxRangeDays);
  const invalid = incomplete || tooLong;
  const params: ExportParams = { periodo, formato, ...(periodo === "rango" ? { desde: rango.desde, hasta: rango.hasta } : {}), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), ...(cfg.internalNotes && notas ? { notasInternas: true } : {}) } as ExportParams;
  const count = useMemo(() => {
    if (!open || invalid) return null;
    try { return { ok: true as const, ...countDemoExport(kind, view, params, now) }; }
    catch (e) { return { ok: false as const, message: e instanceof ExportError ? e.message : "No pudimos calcular la cantidad.", tooBig: e instanceof ExportError && e.code === "EXPORT_TOO_LARGE" }; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invalid, kind, view, periodo, rango, f, notas, formato]);

  const download = () => {
    setBusy(true); setResult(null);
    // Se cede el hilo un instante para que el estado «Generando…» se vea antes del trabajo síncrono.
    setTimeout(() => {
      try {
        const r = generateDemoExport(kind, view, params, now);
        const blob = new Blob([r.bytes as BlobPart], { type: r.mime });
        const href = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = href; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 10_000);
        window.dispatchEvent(new Event("turnup-demo:export-done"));
        setResult({ kind: "ok", message: `Descargamos ${r.filename} con ${r.total} ${cfg.unit}. Contiene datos ficticios de la demostración.` });
      } catch (e) {
        setResult({ kind: "error", message: e instanceof ExportError ? e.message : "No se pudo generar el archivo. Probá de nuevo." });
      } finally { setBusy(false); }
    }, 30);
  };

  const empty = count?.ok && count.count === 0 && kind !== "estadisticas";
  const blocked = count && !count.ok;
  const canDownload = !busy && !invalid && !empty && !blocked && !!count;
  const changed = () => setResult(null);

  return (
    <>
      <button type="button" data-tour="export" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => { setOpen(true); setResult(null); ref.current?.showModal(); }}>Exportar</button>
      <dialog ref={ref} className={`${ui.dialog} ${ui.dialogWide}`} aria-labelledby={`${id}-t`} onClose={() => setOpen(false)}>
        <div className={ui.dialogHead}>
          <h2 id={`${id}-t`}>Exportar {cfg.noun}</h2>
          <button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={() => ref.current?.close()}>×</button>
        </div>
        <p className={ui.muted}>Se descargan todos los {cfg.unit} que coincidan con los filtros, no solo los de la página visible. En la demostración el archivo se genera en tu navegador con datos ficticios; no se envía nada a ningún servidor.</p>
        <div className={ui.stack} style={{ marginTop: "var(--sp-3)" }}>
          <label className={ui.field}><span className={ui.label}>Período</span>
            <select className={ui.select} value={periodo} onChange={(e) => { changed(); setPeriodo(e.target.value); }}>{cfg.periods.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          {cfg.periodHint ? <p className={ui.muted}>{cfg.periodHint}</p> : null}
          {periodo === "rango" ? (
            <div className={ui.row}>
              <label className={ui.field}><span className={ui.label}>Desde</span><input className={ui.input} type="date" value={rango.desde} onChange={(e) => { changed(); setRango((r) => ({ ...r, desde: e.target.value })); }} aria-invalid={incomplete} /></label>
              <label className={ui.field}><span className={ui.label}>Hasta</span><input className={ui.input} type="date" value={rango.hasta} onChange={(e) => { changed(); setRango((r) => ({ ...r, hasta: e.target.value })); }} aria-invalid={incomplete} /></label>
            </div>
          ) : null}
          {incomplete ? <p role="alert" className={`${ui.alert} ${ui.alertWarn}`}>Elegí un rango válido: «Desde» no puede ser posterior a «Hasta».</p> : null}
          {tooLong ? <p role="alert" className={`${ui.alert} ${ui.alertWarn}`}>El rango máximo para este módulo es de {cfg.maxRangeDays} días. Elegí un rango más corto y descargá en partes.</p> : null}
          <div className={ui.row}>
            {cfg.filters.map((x) => (
              <label key={x.key} className={ui.field}><span className={ui.label}>{x.label}</span>
                <select className={ui.select} value={f[x.key] ?? ""} onChange={(e) => { changed(); setF((p) => ({ ...p, [x.key]: e.target.value })); }}>{x.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            ))}
          </div>
          {cfg.internalNotes ? <label><input type="checkbox" checked={notas} onChange={(e) => { changed(); setNotas(e.target.checked); }} /> Incluir notas internas <span className={ui.muted}>(solo para el equipo; desactivado por defecto)</span></label> : null}
          <fieldset className={ui.field} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={ui.label}>Formato</legend>
            <div className={ui.row}>
              <label><input type="radio" name={`${id}-fmt`} checked={formato === "xlsx"} onChange={() => { changed(); setFormato("xlsx"); }} /> Excel (.xlsx) — {cfg.excelInfo}</label>
              <label><input type="radio" name={`${id}-fmt`} checked={formato === "csv"} onChange={() => { changed(); setFormato("csv"); }} /> CSV (.csv) — {cfg.csvInfo}; separador «;» y decimales con coma</label>
            </div>
          </fieldset>
          <p className={ui.muted} data-testid="export-summary">Zona horaria: {view.tenant.timezone}. Los períodos se calculan en la hora del complejo.</p>
          <div aria-live="polite" data-testid="export-count">
            {count?.ok && !empty ? <p className={ui.muted}>Se exportarán <strong>{count.count}</strong> {cfg.unit}{count.count > EXPORT_MAX_ROWS * 0.8 ? ` (el máximo por archivo es ${EXPORT_MAX_ROWS})` : ""}.</p> : null}
            {empty ? <p className={`${ui.alert} ${ui.alertInfo}`}>No hay {cfg.unit} con estos filtros. Cambiá el período o los filtros para exportar.</p> : null}
            {blocked ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{count.message}</p> : null}
          </div>
          {busy ? <p role="status" className={ui.muted}><progress aria-label="Generando archivo" style={{ width: "100%" }} /> Generando el archivo…</p> : null}
          {result ? <p role={result.kind === "error" ? "alert" : "status"} className={`${ui.alert} ${result.kind === "error" ? ui.alertError : ui.alertOk}`} data-testid="export-result">{result.message}</p> : null}
        </div>
        <div className={ui.dialogActions}>
          <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => ref.current?.close()}>Cerrar</button>
          <button type="button" className={ui.button} disabled={!canDownload} onClick={download}>{busy ? "Generando…" : "Descargar"}</button>
        </div>
      </dialog>
    </>
  );
}
