"use client";

import { useMemo, useState } from "react";
import { INCIDENT_LABEL } from "@/demo/domain/incidents";
import { DEFAULT_TEMPLATES, messageDataFor, MESSAGE_LABEL, resetTemplate, saveTemplate, TEMPLATE_KINDS } from "@/demo/domain/comms";
import { markNoticesRead, markOnboardingStep, replyReview, saveBookingRules, saveNotificationPrefs, savePaymentSettings, saveProfile } from "@/demo/domain/settings";
import { amountDueFor } from "@/demo/domain/rules";
import { bookingValues, ISSUE_MESSAGE, renderForKind, TEMPLATE_MAX_LENGTH, validateTemplate } from "@/modules/messaging/templates";
import { formatMoney } from "@/modules/booking/pricing";
import type { MessageKind } from "@/modules/messaging/booking-messages";
import { useDemo } from "../_state/DemoProvider";
import { ActionForm, BASE, Link, ui, useFmt } from "../_ui/kit";
import styles from "../_ui/config.module.css";

const SIM = <p className={`${ui.alert} ${ui.alertInfo}`} role="note">Demostración: lo que cambiás acá se guarda solo en tu navegador y no afecta a ningún complejo real.</p>;
const fail = (r: { ok: boolean; error?: string }) => (r.ok ? null : { ok: false as const, message: r.error ?? "No se pudo guardar." });

/* ───────────────────────── Cobros ───────────────────────── */
const DEPOSIT_LABEL = { NONE: "Sin pago anticipado (se paga en el complejo)", FIXED: "Seña de importe fijo", PERCENT: "Seña en porcentaje del turno", FULL: "Total del turno por adelantado" } as const;
export function Cobros() {
  const { view, run } = useDemo();
  const s = view.paymentSettings;
  const sample = 2_000_000;
  const sampleDue = amountDueFor(sample, s.depositType, s.depositValue);
  const valueDefault = s.depositType === "FIXED" ? String(s.depositValue / 100) : s.depositType === "PERCENT" ? String(s.depositValue) : "";
  const configured = !!(s.alias || s.cbuCvu) && !!s.holderName;
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Cobros</p><h1>Datos de cobro por transferencia</h1>
        <p className={ui.muted}>Los jugadores transfieren directo a tu cuenta. TURNUP no recibe, retiene ni intermedia dinero: vos verificás cada pago en tu banco y confirmás la reserva.</p></div></header>
      {SIM}
      <p className={`${ui.alert} ${ui.alertInfo}`} role="note">Los cambios se aplican solo a reservas nuevas: las que ya esperan transferencia conservan los datos con los que se crearon.</p>
      {s.depositType !== "NONE" && !configured ? <p className={`${ui.alert} ${ui.alertError}`} role="alert">Pedís pago anticipado pero faltan los datos para transferir: las reservas online están bloqueadas hasta que los completes.</p> : null}
      <div className={ui.grid2} style={{ alignItems: "start" }}>
        <section className={ui.card} aria-labelledby="cfg"><h2 id="cfg">Configuración</h2>
          <ActionForm submitLabel="Guardar datos de cobro" className={ui.stack}
            confirm={{ title: "¿Guardar los datos de cobro?", body: "Revisá el alias y el CBU/CVU: los jugadores van a transferir a esa cuenta (ficticia en la demo).", confirmLabel: "Sí, guardar" }}
            onSubmit={async (fd) => fail(await run((ov, v, ctx) => savePaymentSettings(ov, v, ctx, {
              depositType: String(fd.get("depositType")), depositValue: String(fd.get("depositValue") ?? ""), alias: String(fd.get("alias") ?? ""), cbuCvu: String(fd.get("cbuCvu") ?? ""),
              holderName: String(fd.get("holderName") ?? ""), bankName: String(fd.get("bankName") ?? ""), transferWindowMinutes: String(fd.get("transferWindowMinutes")), reviewWindowMinutes: String(fd.get("reviewWindowMinutes")), instructions: String(fd.get("instructions") ?? ""),
            }), "Datos de cobro guardados."))}>
            <label className={ui.field}><span className={ui.label}>Pago anticipado</span>
              <select className={ui.select} name="depositType" defaultValue={s.depositType}>{(Object.keys(DEPOSIT_LABEL) as (keyof typeof DEPOSIT_LABEL)[]).map((k) => <option key={k} value={k}>{DEPOSIT_LABEL[k]}</option>)}</select></label>
            <label className={ui.field}><span className={ui.label}>Valor de la seña</span><input className={ui.input} name="depositValue" inputMode="decimal" defaultValue={valueDefault} placeholder="Pesos (fija) o % (porcentaje)" />
              <span className={ui.hint}>Seña fija: importe en pesos. Porcentaje: de 1 a 100. Para total o sin pago anticipado, dejalo vacío.</span></label>
            <label className={ui.field}><span className={ui.label}>Alias</span><input className={ui.input} name="alias" defaultValue={s.alias} maxLength={20} autoComplete="off" /></label>
            <label className={ui.field}><span className={ui.label}>CBU / CVU</span><input className={ui.input} name="cbuCvu" defaultValue={s.cbuCvu} maxLength={30} inputMode="numeric" autoComplete="off" /><span className={ui.hint}>22 números. Se valida el dígito verificador.</span></label>
            <label className={ui.field}><span className={ui.label}>Titular de la cuenta</span><input className={ui.input} name="holderName" defaultValue={s.holderName} maxLength={80} autoComplete="off" /></label>
            <label className={ui.field}><span className={ui.label}>Banco o billetera (opcional)</span><input className={ui.input} name="bankName" defaultValue={s.bankName} maxLength={60} /></label>
            <div className={ui.grid2}>
              <label className={ui.field}><span className={ui.label}>Plazo para transferir (minutos)</span><input className={ui.input} name="transferWindowMinutes" type="number" min={10} max={1440} required defaultValue={s.transferWindowMinutes} /></label>
              <label className={ui.field}><span className={ui.label}>Plazo para revisar (minutos)</span><input className={ui.input} name="reviewWindowMinutes" type="number" min={15} max={2880} required defaultValue={s.reviewWindowMinutes} /></label>
            </div>
            <label className={ui.field}><span className={ui.label}>Instrucciones para el jugador (opcional)</span><textarea className={ui.textarea} name="instructions" defaultValue={s.instructions} maxLength={500} /></label>
          </ActionForm>
        </section>
        <section className={ui.card} aria-labelledby="prev"><h2 id="prev">Vista previa para el jugador</h2>
          {s.depositType === "NONE" ? <p className={ui.muted}>Sin pago anticipado: el jugador reserva y paga en el complejo. No se muestran datos bancarios.</p>
            : configured && sampleDue ? (
              <dl className={ui.dl} data-testid="cobros-preview">
                <dt>Turno de ejemplo</dt><dd>{formatMoney(sample, view.tenant.currency)}</dd>
                <dt>A transferir ahora</dt><dd><strong>{formatMoney(sampleDue, view.tenant.currency)}</strong></dd>
                <dt>Alias</dt><dd>{s.alias || "—"}</dd><dt>CBU/CVU</dt><dd>{s.cbuCvu || "—"}</dd><dt>Titular</dt><dd>{s.holderName}</dd>
                {s.bankName ? <><dt>Banco</dt><dd>{s.bankName}</dd></> : null}
                <dt>Plazo para transferir</dt><dd>{s.transferWindowMinutes} min</dd>
              </dl>
            ) : <p className={ui.muted}>Completá alias o CBU/CVU y el titular para ver la vista previa.</p>}
          {view.tenant.cancellationPolicy ? <p className={ui.faint}>Política de cancelación: {view.tenant.cancellationPolicy}</p> : null}
        </section>
      </div>
    </>
  );
}

/* ───────────────────────── Página pública ───────────────────────── */
export function Pagina() {
  const { view, run } = useDemo();
  const t = view.tenant;
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Configuración</p><h1>Página pública</h1></div>
        <Link href="/demo/complejo" className={`${ui.button} ${ui.buttonSecondary}`}>Ver página</Link></header>
      {SIM}
      <section className={ui.card} aria-labelledby="enlace" style={{ marginBottom: "1rem" }}>
        <div className={ui.cardHeader}><h2 id="enlace">Enlace</h2></div>
        <p><code>/demo/complejo</code></p>
        <p className={ui.hint}>Es la página que ven tus jugadores en la demo. La subida de logo, portada y galería, y la descarga del QR, no están disponibles: la demostración no guarda archivos.</p>
      </section>
      <ActionForm submitLabel="Guardar página pública" className={ui.stack}
        onSubmit={async (fd) => fail(await run((ov, v, ctx) => saveProfile(ov, v, ctx, {
          name: String(fd.get("name") ?? ""), description: String(fd.get("description") ?? ""), address: String(fd.get("address") ?? ""), city: String(fd.get("city") ?? ""),
          contactPhone: String(fd.get("contactPhone") ?? ""), contactEmail: String(fd.get("contactEmail") ?? ""), services: String(fd.get("services") ?? ""),
          cancellationPolicy: String(fd.get("cancellationPolicy") ?? ""),
        }), "Página pública actualizada."))}>
        <section className={ui.card}><div className={ui.cardHeader}><h2>Datos del complejo</h2></div>
          <div className={ui.grid2}>
            <label className={ui.field}><span className={ui.label}>Nombre</span><input className={ui.input} name="name" required minLength={2} maxLength={100} defaultValue={t.name} /></label>
            <label className={ui.field}><span className={ui.label}>Teléfono de contacto</span><input className={ui.input} name="contactPhone" maxLength={30} defaultValue={t.contactPhone ?? ""} placeholder="Pendiente" /></label>
            <label className={ui.field}><span className={ui.label}>Email de contacto</span><input className={ui.input} type="email" name="contactEmail" maxLength={254} defaultValue={t.contactEmail ?? ""} placeholder="Pendiente" /></label>
            <label className={ui.field}><span className={ui.label}>Dirección</span><input className={ui.input} name="address" maxLength={200} defaultValue={t.address} /></label>
            <label className={ui.field}><span className={ui.label}>Ciudad</span><input className={ui.input} name="city" maxLength={100} defaultValue={t.city} /></label>
          </div>
          <label className={ui.field} style={{ marginTop: "0.9rem" }}><span className={ui.label}>Descripción</span><textarea className={ui.textarea} name="description" maxLength={600} defaultValue={t.description} /></label>
          <label className={ui.field} style={{ marginTop: "0.9rem" }}><span className={ui.label}>Servicios (uno por línea)</span><textarea className={ui.textarea} name="services" defaultValue={t.services.join("\n")} /></label>
          <label className={ui.field} style={{ marginTop: "0.9rem" }}><span className={ui.label}>Política de cancelación</span><textarea className={ui.textarea} name="cancellationPolicy" maxLength={500} defaultValue={t.cancellationPolicy} /></label>
        </section>
      </ActionForm>
    </>
  );
}

/* ───────────────────────── Opiniones ───────────────────────── */
export function Opiniones() {
  const { view, run } = useDemo();
  const { dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  const rows = [...view.reviews].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const avg = rows.length ? rows.reduce((a, r) => a + r.rating, 0) / rows.length : 0;
  const bk = (id: string) => view.bookings.find((b) => b.id === id);
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Marketplace</p><h1>Opiniones</h1>
        <p className={ui.muted}>{rows.length ? `★ ${avg.toFixed(1)} · ${rows.length} publicadas` : "Todavía no hay opiniones publicadas."}</p></div></header>
      {SIM}
      <p className={ui.faint}>Solo opinan jugadores con una reserva jugada. Podés responder públicamente. La denuncia y la moderación de opiniones las hace TURNUP y no están disponibles en la demostración.</p>
      {rows.length === 0 ? <p className={ui.empty}>Cuando tus jugadores opinen, vas a verlas acá.</p> : (
        <ul className={ui.stack} style={{ listStyle: "none", padding: 0 }}>
          {rows.map((r) => (
            <li key={r.id} className={ui.card} data-testid="review">
              <div className={ui.spread}><strong aria-label={`${r.rating} de 5 estrellas`}>{"★".repeat(r.rating)}<span className={ui.faint}>{"★".repeat(5 - r.rating)}</span></strong>
                <span className={ui.faint}>{bk(r.bookingId)?.customerName ?? "Jugador"} · turno {bk(r.bookingId)?.code ?? ""} · {dt(r.createdAt)}</span></div>
              {r.comment ? <p>{r.comment}</p> : <p className={ui.faint}>Sin comentario.</p>}
              {r.reply ? <p className={ui.muted}><strong>Tu respuesta:</strong> {r.reply}</p> : null}
              <details><summary style={{ cursor: "pointer", fontWeight: 700 }}>{r.reply ? "Editar respuesta" : "Responder"}</summary>
                <ActionForm submitLabel="Publicar respuesta" className={ui.stack} onSubmit={async (fd) => fail(await run((ov, v, ctx) => replyReview(ov, v, ctx, r.id, String(fd.get("reply") ?? "")), "Respuesta publicada."))}>
                  <label className={ui.field}><span className={ui.label}>Respuesta pública</span><textarea className={ui.textarea} name="reply" required minLength={2} maxLength={1000} defaultValue={r.reply ?? ""} /></label>
                </ActionForm></details>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ───────────────────────── Equipo (simulado, solo lectura) ───────────────────────── */
const ROLE: Record<string, string> = { OWNER: "Dueño", ADMIN: "Administrador", STAFF: "Personal" };
export function Equipo() {
  const { view } = useDemo();
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Configuración</p><h1>Equipo</h1></div></header>
      <p className={`${ui.alert} ${ui.alertInfo}`} role="note" data-testid="team-note">Demostración en modo lectura: no hay usuarios, invitaciones ni sesiones reales. En el producto real, los dueños gestionan administradores y personal; los administradores gestionan solo personal; nadie cambia sus propios permisos.</p>
      <section className={ui.card} aria-labelledby="miembros"><div className={ui.cardHeader}><h2 id="miembros">Miembros (ficticios)</h2></div>
        <div className={ui.tableWrap}><table className={`${ui.table} ${ui.tableResponsive}`}>
          <thead><tr><th>Persona</th><th>Rol</th><th>Estado</th></tr></thead>
          <tbody>{view.staff.map((m) => <tr key={m.id}><td><strong>{m.name}</strong><div className={ui.faint}>{m.email}</div></td><td data-label="Rol">{ROLE[m.role]}</td><td data-label="Estado"><span className={`${ui.badge} ${ui.badgeCONFIRMED}`}>Activo</span></td></tr>)}</tbody>
        </table></div>
        <p className={ui.hint}>Invitar o quitar el acceso de personas requiere envío de emails y cuentas reales: no está disponible en la demostración.</p>
      </section>
    </>
  );
}

/* ───────────────────────── Ajustes ───────────────────────── */
export function Ajustes() {
  const { view, run } = useDemo();
  const t = view.tenant;
  const n = t.notificationPrefs ?? { enabled: true, notifyPlayers: true, reminder24: true, reminder2: false, notifyOwner: true, digestEnabled: false, digestHour: 8 };
  const num = (name: string, label: string, min: number, max: number, hint: string, value: number) => (
    <label className={ui.field}><span className={ui.label}>{label}</span><input className={ui.input} type="number" name={name} min={min} max={max} required defaultValue={String(value)} /><span className={ui.hint}>{hint}</span></label>
  );
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Configuración</p><h1>Ajustes del complejo</h1></div></header>
      {SIM}
      <ActionForm submitLabel="Guardar reglas de reserva" className={ui.stack}
        onSubmit={async (fd) => fail(await run((ov, v, ctx) => saveBookingRules(ov, v, ctx, {
          bookingRequiresApproval: fd.get("bookingRequiresApproval") === "on", pendingExpirationMinutes: Number(fd.get("pendingExpirationMinutes")), minLeadMinutes: Number(fd.get("minLeadMinutes")),
          maxAdvanceDays: Number(fd.get("maxAdvanceDays")), publicCancellationMinutes: Number(fd.get("publicCancellationMinutes")),
        }), "Reglas de reserva guardadas."))}>
        <section className={ui.card}><div className={ui.cardHeader}><h2>Reglas de reserva</h2><span className={ui.muted}>Zona horaria: {t.timezone}</span></div>
          <label className={ui.checkbox} style={{ marginBottom: "0.9rem" }}><input type="checkbox" name="bookingRequiresApproval" defaultChecked={t.bookingRequiresApproval} />Las reservas online quedan pendientes hasta que las apruebe el complejo</label>
          <div className={ui.grid2}>
            {num("pendingExpirationMinutes", "Vencimiento de solicitudes pendientes (min)", 5, 1440, "Entre 5 min y 24 h. Al vencer, el turno se libera solo.", t.pendingExpirationMinutes)}
            {num("minLeadMinutes", "Anticipación mínima (min)", 0, 10080, "Cuánto antes del inicio se puede reservar online.", t.minLeadMinutes)}
            {num("maxAdvanceDays", "Reservas con hasta (días) de anticipación", 1, 365, "Ventana hacia adelante del calendario público.", t.maxAdvanceDays)}
            {num("publicCancellationMinutes", "Cancelación online hasta (min antes)", 0, 10080, "Después de ese límite, el jugador debe llamar al complejo.", t.publicCancellationMinutes)}
          </div>
        </section>
      </ActionForm>
      <div style={{ height: "1rem" }} />
      <ActionForm submitLabel="Guardar avisos" className={ui.stack}
        onSubmit={async (fd) => fail(await run((ov, v, ctx) => saveNotificationPrefs(ov, v, ctx, {
          enabled: fd.get("enabled") === "on", notifyPlayers: fd.get("notifyPlayers") === "on", reminder24: fd.get("reminder24") === "on", reminder2: fd.get("reminder2") === "on",
          notifyOwner: fd.get("notifyOwner") === "on", digestEnabled: fd.get("digestEnabled") === "on", digestHour: Number(fd.get("digestHour")),
        }), "Avisos guardados."))}>
        <section className={ui.card}><div className={ui.cardHeader}><h2>Avisos por email (simulados)</h2></div>
          <p className={ui.faint}>En la demostración no se envía ningún email: estas opciones solo cambian qué avisos se registran como simulados.</p>
          <div className={ui.stackSm}>
            <label className={ui.checkbox}><input type="checkbox" name="enabled" defaultChecked={n.enabled} />Enviar emails de este complejo</label>
            <label className={ui.checkbox}><input type="checkbox" name="notifyPlayers" defaultChecked={n.notifyPlayers} />Avisos a jugadores: solicitud, datos para transferir, pago, confirmación y cancelaciones</label>
            <label className={ui.checkbox}><input type="checkbox" name="reminder24" defaultChecked={n.reminder24} />Recordatorio 24 h antes del turno</label>
            <label className={ui.checkbox}><input type="checkbox" name="reminder2" defaultChecked={n.reminder2} />Recordatorio 2 h antes del turno</label>
            <label className={ui.checkbox}><input type="checkbox" name="notifyOwner" defaultChecked={n.notifyOwner} />Recibir avisos del complejo</label>
            <label className={ui.checkbox}><input type="checkbox" name="digestEnabled" defaultChecked={n.digestEnabled} />Resumen diario con los turnos de las próximas 24 h</label>
          </div>
          <div className={ui.grid2} style={{ marginTop: "0.9rem" }}>{num("digestHour", "Hora del resumen diario (0–23)", 0, 23, `Hora local (${t.timezone}).`, n.digestHour)}</div>
        </section>
      </ActionForm>
      <p className={ui.hint} style={{ marginTop: "0.75rem" }}>Nombre, teléfono, dirección y descripción se editan en <Link href={`${BASE}/pagina`}>Página pública</Link>.</p>
    </>
  );
}

/* ───────────────────────── Plan (simulado) ───────────────────────── */
export function Plan() {
  const { view } = useDemo();
  const courts = view.courts.filter((c) => c.isActive).length;
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Negocio</p><h1>Plan y suscripción</h1>
        <p className={ui.muted}>La suscripción a TURNUP se abona por fuera de la plataforma y la registra el equipo de TURNUP.</p></div></header>
      <p className={`${ui.alert} ${ui.alertInfo}`} role="note" data-testid="plan-note">Demostración: no hay suscripción, precios ni pagos reales. No se puede contratar ni cambiar de plan desde acá.</p>
      <div className={ui.grid2}>
        <section className={ui.card} aria-labelledby="actual"><div className={ui.cardHeader}><h2 id="actual">Plan de demostración</h2><span className={`${ui.badge} ${ui.badgeCONFIRMED}`}>Ficticio</span></div>
          <dl className={ui.dl}><dt>Precio</dt><dd>Sin costo (datos ficticios)</dd><dt>Vigencia</dt><dd>Sin vencimiento</dd></dl></section>
        <section className={ui.card} aria-labelledby="uso"><h2 id="uso">Uso</h2>
          <dl className={ui.dl}><dt>Canchas activas</dt><dd>{courts} (sin límite en la demo)</dd><dt>Usuarios del equipo</dt><dd>{view.staff.filter((s) => s.role !== "OWNER").length}</dd></dl></section>
      </div>
    </>
  );
}

/* ───────────────────────── Bienvenida (puesta en marcha) ───────────────────────── */
export function Bienvenida() {
  const { view, run } = useDemo();
  const done = new Set(view.tenant.onboardingDone ?? []);
  const active = view.courts.filter((c) => c.isActive);
  const steps = [
    { n: 1, title: "Datos del complejo", hint: "Nombre, dirección y contacto.", href: "pagina", done: !!(view.tenant.name && view.tenant.address) },
    { n: 2, title: "Datos de cobro (opcional)", hint: "Alias, CBU/CVU y seña.", href: "cobros", done: !!(view.paymentSettings.alias || view.paymentSettings.cbuCvu) || done.has(2) },
    { n: 3, title: "Canchas", hint: "Al menos una cancha activa.", href: "canchas", done: active.length > 0 },
    { n: 4, title: "Horarios", hint: "Horario semanal de cada cancha.", href: "canchas", done: active.some((c) => c.schedule.length > 0) },
    { n: 5, title: "Precios", hint: "Precio base o por franja.", href: "canchas", done: active.some((c) => c.basePrice !== null || c.priceRules.length > 0) },
    { n: 6, title: "Reglas de reserva", hint: "Aprobación, anticipación y cancelación.", href: "ajustes", done: done.has(6) },
    { n: 7, title: "Compartir tu enlace", hint: "Publicá el enlace de tu página.", href: "pagina", done: done.has(7) },
  ];
  const completed = steps.filter((s) => s.done).length;
  const ready = steps.filter((s) => s.n <= 6).every((s) => s.done || s.n === 1 || s.n === 2);
  const mark = (n: number, label: string, variant?: "secondary" | "ghost") => (
    <ActionForm submitLabel={label} variant={variant} small quietSuccess onSubmit={async () => fail(await run((ov, v, ctx) => markOnboardingStep(ov, v, ctx, n), "Paso guardado."))} />
  );
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Paso {Math.min(steps.find((s) => !s.done)?.n ?? 7, 7)} de 7</p><h1>Puesta en marcha</h1>
        <p className={ui.muted}>Podés dejarlo y retomarlo cuando quieras: el avance se guarda solo.</p></div></header>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={7} aria-valuenow={completed} aria-label="Avance de la puesta en marcha" style={{ height: 8, background: "var(--surface-3)", borderRadius: 999, overflow: "hidden" }}>
        <span style={{ display: "block", height: "100%", width: `${Math.round((completed / 7) * 100)}%`, background: "var(--lime-strong)" }} />
      </div>
      <p className={ui.faint}>{completed} de 7 pasos completos</p>
      <ol className={ui.stack} style={{ listStyle: "none", padding: 0 }}>
        {steps.map((s) => (
          <li key={s.n} className={ui.card} data-done={s.done}>
            <strong>{s.done ? "✓ " : `${s.n}. `}{s.title}</strong> <span className="sr-only">{s.done ? "(completo)" : "(pendiente)"}</span>
            <p className={ui.muted}>{s.hint}</p>
            <div className={ui.row}>
              {s.n === 7 ? <code>/demo/complejo</code> : null}
              <Link className={`${ui.button} ${s.done ? ui.buttonGhost : ""} ${ui.buttonSmall}`} href={s.n === 7 ? "/demo/complejo" : `${BASE}/${s.href}`}>{s.n === 7 ? "Ver página" : s.done ? "Revisar" : "Ir"}</Link>
              {s.n === 6 && !s.done ? mark(6, "Ya revisé las reglas", "secondary") : null}
              {s.n === 2 && !s.done ? mark(2, "Omitir por ahora", "ghost") : null}
              {s.n === 7 && !s.done ? (ready ? mark(7, "Terminar puesta en marcha") : <span className={ui.faint}>Completá canchas, horarios, precios y reglas para terminar.</span>) : null}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/* ───────────────────────── Avisos (bandeja derivada del estado local) ───────────────────────── */
export function Avisos() {
  const { view, now, run } = useDemo();
  const { dt } = useFmt(view.tenant.timezone, view.tenant.currency);
  const read = new Set(view.tenant.readNotices ?? []);
  const items = useMemo(() => {
    const list: { id: string; title: string; body: string; at: string; href: string }[] = [];
    for (const b of view.bookings) {
      if (b.source === "ONLINE" && b.status === "PENDING" && b.paymentStatus === "TRANSFER_REPORTED") list.push({ id: `tr-${b.id}`, title: `Transferencia informada: ${b.customerName}`, body: `Reserva ${b.code}. Verificá el dinero en tu banco.`, at: b.transferReportedAt ?? b.createdAt, href: `${BASE}/transferencias` });
      else if (b.source === "ONLINE" && b.status === "PENDING" && b.paymentStatus === "AWAITING_TRANSFER" && !(b.expiresAt && Date.parse(b.expiresAt) <= now.getTime())) list.push({ id: `nr-${b.id}`, title: `Nueva solicitud online: ${b.customerName}`, body: `Reserva ${b.code}, espera la transferencia.`, at: b.createdAt, href: `${BASE}/reservas/${b.id}` });
      if (b.source === "ONLINE" && b.status === "CANCELLED" && b.cancelReason === "Cancelada por el jugador") list.push({ id: `ca-${b.id}`, title: `Cancelación del jugador: ${b.customerName}`, body: `Reserva ${b.code}.`, at: b.cancelledAt ?? b.updatedAt, href: `${BASE}/reservas/${b.id}` });
    }
    for (const i of view.incidents) if (i.status === "OPEN") list.push({ id: `in-${i.id}`, title: `Incidencia de pago: ${INCIDENT_LABEL[i.kind]}`, body: "Resolvela desde Transferencias.", at: i.createdAt, href: `${BASE}/transferencias?estado=incidencias` });
    return list.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 50);
  }, [view, now]);
  const unread = items.filter((n) => !read.has(n.id));
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Bandeja</p><h1>Avisos</h1>
        <p className={ui.muted}>Novedades de reservas y transferencias de tu complejo. Se calculan con el estado de la demostración; no se envían por WhatsApp ni email.</p></div>
        {unread.length ? <ActionForm submitLabel={`Marcar ${unread.length} como leídos`} variant="secondary" quietSuccess onSubmit={async () => fail(await run((ov, v, ctx) => markNoticesRead(ov, v, ctx, unread.map((n) => n.id)), "Avisos marcados como leídos."))} /> : null}</header>
      {items.length === 0 ? <p className={ui.empty}>Todavía no hay avisos.</p> : (
        <ul className={ui.stack} style={{ listStyle: "none", padding: 0 }} data-testid="notices">
          {items.map((n) => (
            <li key={n.id} className={ui.card} style={read.has(n.id) ? { opacity: 0.75 } : undefined}>
              <div className={ui.spread}><strong><Link href={n.href}>{n.title}</Link></strong><span className={ui.faint}>{dt(n.at)}{read.has(n.id) ? "" : " · nuevo"}</span></div>
              <p className={ui.muted} style={{ margin: 0 }}>{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ───────────────────────── Mensajes de WhatsApp (plantillas) ───────────────────────── */
export function Mensajes() {
  const { view, now, run } = useDemo();
  const [kind, setKind] = useState<MessageKind>(TEMPLATE_KINDS[0]!);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const custom = view.templates.find((t) => t.kind === kind);
  const body = drafts[kind] ?? custom?.body ?? DEFAULT_TEMPLATES[kind];
  const issues = validateTemplate(kind, body);
  const preview = useMemo(() => {
    if (issues.length) return null;
    const b = view.bookings.find((x) => x.status === "CONFIRMED") ?? view.bookings[0];
    if (!b) return "Sin reservas de ejemplo.";
    try { return renderForKind(kind, body, bookingValues(messageDataFor(view, b, now), now)); } catch { return "Vista previa no disponible para este mensaje."; }
  }, [kind, body, issues.length, view, now]);
  return (
    <>
      <header className={ui.pageHeader}><div><p className={ui.eyebrow}>Configuración</p><h1>Mensajes de WhatsApp</h1>
        <p className={ui.muted}>Textos de cada mensaje con los datos de la reserva: editar, previsualizar y restaurar. No se envía nada: los mensajes se copian a mano.</p></div></header>
      {SIM}
      <div className={ui.grid2} style={{ alignItems: "start" }}>
        <section className={ui.card} aria-labelledby="tpl-title">
          <label className={ui.field}><span className={ui.label}>Mensaje</span>
            <select className={ui.select} value={kind} onChange={(e) => setKind(e.target.value as MessageKind)}>{TEMPLATE_KINDS.map((k) => <option key={k} value={k}>{MESSAGE_LABEL[k]}{view.templates.some((t) => t.kind === k) ? " (personalizado)" : ""}</option>)}</select></label>
          <h2 id="tpl-title">{MESSAGE_LABEL[kind]}</h2>
          <ActionForm submitLabel="Guardar mensaje" className={ui.stack} disabled={issues.length > 0}
            onSubmit={async () => {
              let result: { issues: { code: string }[] } = { issues: [] };
              const r = await run((ov, v, ctx) => { result = saveTemplate(ov, v, ctx, kind, body); if (result.issues.length) throw new Error("issues"); }, "Mensaje guardado.");
              return r.ok ? null : { ok: false, message: result.issues.length ? "Revisá el texto del mensaje." : r.error };
            }}>
            <label className={ui.field}><span className={ui.label}>Texto</span><textarea className={ui.textarea} rows={9} value={body} maxLength={TEMPLATE_MAX_LENGTH + 200} onChange={(e) => setDrafts((d) => ({ ...d, [kind]: e.target.value }))} /></label>
            {issues.length ? <ul role="alert" className={ui.textDanger}>{issues.map((i) => <li key={i.code + (i.detail ?? "")}>{ISSUE_MESSAGE[i.code](i.detail)}</li>)}</ul> : null}
          </ActionForm>
          {custom ? (
            <ActionForm submitLabel="Restaurar el texto original" variant="ghost" small quietSuccess onSubmit={async () => { setDrafts((d) => { const n = { ...d }; delete n[kind]; return n; }); return fail(await run((ov, v) => resetTemplate(ov, v, kind), "Mensaje restaurado.")); }} />
          ) : null}
        </section>
        <section className={ui.card} aria-labelledby="prev"><h2 id="prev">Vista previa</h2>
          {preview === null ? <p className={ui.muted}>Corregí el texto para ver la vista previa.</p> : <pre data-testid="template-preview" style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0 }}>{preview}</pre>}
          <p className={ui.faint}>Se usa una reserva de ejemplo de la demostración (datos ficticios).</p>
        </section>
      </div>
    </>
  );
}
void styles;
