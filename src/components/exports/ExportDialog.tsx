"use client";

import { useEffect, useId, useRef, useState } from "react";
import ui from "@/components/ui.module.css";

export type ExportFilter = { key: string; label: string; options: [string, string][]; defaultValue?: string };
export type ExportDialogConfig = {
  slug: string;
  kind: "reservas" | "finanzas" | "clientes" | "estadisticas" | "transferencias";
  /** «reservas», «finanzas»… para el título y los mensajes. */
  noun: string;
  /** Qué se cuenta: «reservas», «movimientos», «clientes»… */
  unit: string;
  timezone: string;
  periods: [string, string][];
  defaultPeriod: string;
  filters: ExportFilter[];
  /** Descripción de lo que trae cada formato. */
  excelInfo: string;
  csvInfo: string;
  /** Muestra la opción «Incluir notas internas» (desactivada por defecto). */
  internalNotes?: boolean;
  periodHint?: string;
  maxRangeDays?: number;
};
type Count = { state: "idle" } | { state: "loading" } | { state: "ok"; key: string; count: number; max: number } | { state: "error"; key: string; message: string; tooBig: boolean };

/**
 * Modal «Exportar» compartido por todos los módulos: período, filtros del módulo, formato, cantidad estimada,
 * estado de carga, confirmación de descarga y errores recuperables. Nunca simula una descarga exitosa.
 */
export function ExportDialog(cfg: ExportDialogConfig) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [f, setF] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(cfg.filters.map((x) => [x.key, x.defaultValue ?? ""])) }));
  const [periodo, setPeriodo] = useState(cfg.defaultPeriod);
  const [rango, setRango] = useState({ desde: "", hasta: "" });
  const [formato, setFormato] = useState<"xlsx" | "csv">("xlsx");
  const [notas, setNotas] = useState(false);
  const [stored, setCount] = useState<Count>({ state: "idle" });
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: "ok" | "error"; message: string } | null>(null);

  const days = periodo === "rango" && rango.desde && rango.hasta ? Math.round((Date.parse(rango.hasta) - Date.parse(rango.desde)) / 86_400_000) + 1 : 0;
  const incomplete = periodo === "rango" && (!rango.desde || !rango.hasta || rango.desde > rango.hasta);
  const tooLong = Boolean(cfg.maxRangeDays && days > cfg.maxRangeDays);
  const query = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ tipo: cfg.kind, periodo, formato, ...extra });
    if (periodo === "rango") { q.set("desde", rango.desde); q.set("hasta", rango.hasta); }
    for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
    if (cfg.internalNotes && notas) q.set("notasInternas", "1");
    return `/panel/${cfg.slug}/exportar?${q.toString()}`;
  };

  // Cantidad estimada (con pausa para no consultar en cada cambio). El resultado queda atado a la consulta que lo originó.
  const open = useRef(false);
  const url = query({ accion: "contar" });
  const invalid = incomplete || tooLong;
  const count: Count = invalid ? { state: "idle" } : stored.state === "idle" || (stored.state !== "loading" && stored.key !== url) ? { state: "loading" } : stored;
  useEffect(() => {
    if (!open.current || invalid) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(url, { signal: ctl.signal, cache: "no-store" });
        const body = await res.json().catch(() => null);
        if (res.ok) setCount({ state: "ok", key: url, count: body.count, max: body.max });
        else setCount({ state: "error", key: url, message: body?.error?.message ?? `No pudimos calcular la cantidad de ${cfg.unit}.`, tooBig: body?.error?.code === "EXPORT_TOO_LARGE" });
      } catch (e) {
        if ((e as Error).name !== "AbortError") setCount({ state: "error", key: url, message: `No pudimos calcular la cantidad de ${cfg.unit}. Revisá tu conexión.`, tooBig: false });
      }
    }, 300);
    return () => { clearTimeout(t); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, invalid, tick]);

  async function download() {
    setBusy(true); setResult(null);
    try {
      const res = await fetch(query({}), { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setResult({ kind: "error", message: body?.error?.message ?? "No se pudo generar el archivo. Probá de nuevo en unos instantes." });
        return;
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `${cfg.kind}.${formato}`;
      const a = document.createElement("a");
      const href = URL.createObjectURL(blob);
      a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
      const rows = res.headers.get("X-Export-Rows");
      setResult({ kind: "ok", message: `Descargamos ${name}${rows ? ` con ${rows} ${cfg.unit}` : ""}.` });
    } catch {
      setResult({ kind: "error", message: "Se cortó la descarga. Revisá tu conexión y probá de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  const empty = count.state === "ok" && count.count === 0 && cfg.kind !== "estadisticas";
  const blocked = count.state === "error" && count.tooBig;
  const canDownload = !busy && !invalid && !empty && count.state !== "loading" && !blocked;
  const changed = () => setResult(null);

  return (
    <>
      <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => { open.current = true; setResult(null); setCount({ state: "idle" }); setTick((t) => t + 1); ref.current?.showModal(); }}>
        Exportar
      </button>
      <dialog ref={ref} className={`${ui.dialog} ${ui.dialogWide}`} aria-labelledby={`${id}-t`} onClose={() => { open.current = false; }}>
        <div className={ui.dialogHead}>
          <h2 id={`${id}-t`}>Exportar {cfg.noun}</h2>
          <button type="button" className={ui.dialogClose} aria-label="Cerrar" onClick={() => ref.current?.close()}>×</button>
        </div>
        <p className={ui.muted}>Se descargan todos los {cfg.unit} que coincidan con los filtros, no solo los de la página visible. El archivo es una copia operativa: no reemplaza las copias de seguridad de la base de datos.</p>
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
                <select className={ui.select} value={f[x.key] ?? ""} onChange={(e) => { changed(); setF((p) => ({ ...p, [x.key]: e.target.value })); }}>
                  {x.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></label>
            ))}
          </div>
          {cfg.internalNotes ? (
            <label><input type="checkbox" checked={notas} onChange={(e) => { changed(); setNotas(e.target.checked); }} /> Incluir notas internas <span className={ui.muted}>(solo para el equipo; desactivado por defecto)</span></label>
          ) : null}
          <fieldset className={ui.field} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={ui.label}>Formato</legend>
            <div className={ui.row}>
              <label><input type="radio" name={`${id}-fmt`} checked={formato === "xlsx"} onChange={() => { changed(); setFormato("xlsx"); }} /> Excel (.xlsx) — {cfg.excelInfo}</label>
              <label><input type="radio" name={`${id}-fmt`} checked={formato === "csv"} onChange={() => { changed(); setFormato("csv"); }} /> CSV (.csv) — {cfg.csvInfo}; separador «;» y decimales con coma</label>
            </div>
          </fieldset>
          <p className={ui.muted} data-testid="export-summary">Zona horaria: {cfg.timezone}. Los períodos se calculan en la hora del complejo.</p>
          <div aria-live="polite" data-testid="export-count">
            {count.state === "loading" ? <p className={ui.muted}>Calculando cantidad de {cfg.unit}…</p> : null}
            {count.state === "ok" && !empty ? <p className={ui.muted}>Se exportarán <strong>{count.count}</strong> {cfg.unit}{count.count > count.max * 0.8 ? ` (el máximo por archivo es ${count.max})` : ""}.</p> : null}
            {empty ? <p className={`${ui.alert} ${ui.alertInfo}`}>No hay {cfg.unit} con estos filtros. Cambiá el período o los filtros para exportar.</p> : null}
            {count.state === "error" ? <p role="alert" className={`${ui.alert} ${ui.alertError}`}>{count.message} {count.tooBig ? null : <button type="button" className={ui.linkButton} onClick={() => { setCount({ state: "loading" }); setTick((t) => t + 1); }}>Reintentar</button>}</p> : null}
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
