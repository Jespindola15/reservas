import { paidTotals } from "../domain/finance";
import type { DemoBooking } from "../types";
import { pickGuidedSlot } from "./slots";
import type { GuideCtx, GuideStep, GuideTour, TourId } from "./types";

const P = "/demo/panel";
const T = (id: string) => `[data-tour="${id}"]`;

export const MAIN_STAGES: { id: string; label: string }[] = [
  { id: "inicio", label: "Bienvenido a tu complejo" },
  { id: "calendario", label: "Calendario de reservas" },
  { id: "manual", label: "Crear una reserva manual" },
  { id: "jugador", label: "Experimentar como jugador" },
  { id: "transferencia", label: "Verificar la transferencia" },
  { id: "saldo", label: "Gestionar el saldo" },
  { id: "finanzas", label: "Finanzas" },
  { id: "estadisticas", label: "Estadísticas" },
  { id: "clientes", label: "Clientes" },
  { id: "config", label: "Personalización" },
  { id: "exportar", label: "Exportaciones" },
  { id: "final", label: "Finalización" },
];

// ── Utilidades de estado (todas sobre el estado REAL de la demo) ───────────────────────────────────────────────────

export const bookingByCodeIn = (c: GuideCtx, code?: string): DemoBooking | null => (code ? c.view.bookings.find((b) => b.code === code) ?? null : null);
const live = (b: DemoBooking) => b.status === "PENDING" || b.status === "CONFIRMED" || b.status === "COMPLETED";
/** Reserva creada después de entrar al paso (no estaba en `baseIds`). */
const newBooking = (c: GuideCtx, source: DemoBooking["source"]): DemoBooking | null => {
  const base = new Set(c.refs.baseIds ?? []);
  if (!c.refs.baseIds) return null;
  const found = c.view.bookings.filter((b) => b.source === source && !base.has(b.id) && live(b));
  return found.length ? found[found.length - 1]! : null;
};
const snapshotIds = (c: GuideCtx) => ({ baseIds: c.view.bookings.map((b) => b.id) });
const paidOf = (c: GuideCtx, id: string) => paidTotals(c.view.payments.filter((p) => p.bookingId === id)).net;
const isSettled = (c: GuideCtx, b: DemoBooking | null) => !!b && b.priceAmount !== null && paidOf(c, b.id) >= b.priceAmount;

function calendarRoute(c: GuideCtx, withForm: boolean): string | null {
  const slot = c.refs.slot ?? pickGuidedSlot(c.view, c.now);
  if (!slot) return `${P}/calendario`;
  const q = new URLSearchParams({ view: "day", date: slot.date, ver: slot.courtId });
  if (withForm) { q.set("nueva", "1"); q.set("court", slot.courtId); q.set("time", slot.time); }
  return `${P}/calendario?${q.toString()}`;
}
const noSlot = (c: GuideCtx) => ((c.refs.slot ?? pickGuidedSlot(c.view, c.now)) ? null : "No encontramos un turno libre en los próximos días: la agenda está completa. Podés omitir este paso o reiniciar la demostración para recuperar los datos de ejemplo.");
const slotTarget = (c: GuideCtx) => { const s = c.refs.slot ?? pickGuidedSlot(c.view, c.now); return s ? `a[aria-label="Reservar ${s.courtName} a las ${s.time}"]` : null; };
const needPlayerBooking = (c: GuideCtx) => (bookingByCodeIn(c, c.refs.playerCode) ? null : "No encontramos la reserva que creaste en el paso anterior (puede que la hayas cancelado o reiniciado la demo). Podés omitir el paso o volver a la página pública para crear otra.");

/** Alternativa válida si la reserva guiada ya no existe: reutilizar otra transferencia informada del complejo. */
const otherReported = {
  label: "Usar otra transferencia informada",
  refs: (c: GuideCtx) => { const b = c.view.bookings.find((x) => x.paymentStatus === "TRANSFER_REPORTED" && x.status === "PENDING"); return b ? { playerCode: b.code, playerId: b.id } : null; },
};
const goPublic = { label: "Ir a la página pública para crear otra reserva", go: "/demo/complejo" };

// ── Recorrido principal ────────────────────────────────────────────────────────────────────────────────────────────

const main: GuideStep[] = [
  { id: "inicio-1", stage: "inicio", route: () => P, target: T("dash-kpis"), title: "Bienvenido a tu complejo", body: "Desde este panel podés conocer el estado de tu complejo, las próximas reservas y la actividad de tu negocio." },
  { id: "inicio-2", stage: "inicio", route: () => P, target: T("dash-money"), title: "La plata de hoy, de un vistazo", body: "Lo cobrado, lo que falta cobrar y las transferencias por verificar, sin armar planillas." },

  { id: "cal-1", stage: "calendario", route: (c) => calendarRoute(c, false), target: T("cal-head"), title: "Calendario de reservas", body: "Visualizá todas tus canchas y horarios disponibles desde un único lugar, sin depender de agendas de papel ni conversaciones de WhatsApp.", onEnter: (c) => { const s = pickGuidedSlot(c.view, c.now); return s ? { slot: s } : null; } },
  { id: "cal-2", stage: "calendario", route: (c) => calendarRoute(c, false), target: slotTarget, blocked: noSlot, title: "Elegí un turno libre", body: "Tocá el turno resaltado: es un horario libre y válido de la cancha.", waiting: "Esperando que elijas el turno…", done: (c) => c.path === `${P}/calendario` && c.search.get("nueva") === "1" },

  { id: "man-1", stage: "manual", route: (c) => calendarRoute(c, true), target: T("manual-form"), blocked: noSlot, title: "Cargá una reserva manual", body: "Para quien reserva por teléfono o en el mostrador. Completá los datos ficticios y tocá «Registrar reserva».", assist: { label: "Completar con datos ficticios", id: "fill-manual" }, waiting: "Esperando que registres la reserva…", onEnter: snapshotIds, done: (c) => !!newBooking(c, "MANUAL"), onDone: (c) => { const b = newBooking(c, "MANUAL"); return b ? { adminCode: b.code } : null; } },

  { id: "pub-1", stage: "jugador", route: () => "/demo/complejo", target: T("pub-header"), title: "Ahora, como jugador", body: "Así es como tus clientes pueden reservar desde su celular, las 24 horas del día, sin esperar que respondas un mensaje." },
  { id: "pub-2", stage: "jugador", route: () => "/demo/complejo", target: T("pub-date"), title: "Elegí la fecha", body: "Tocá un día. Solo se muestran horarios con disponibilidad real." },
  { id: "pub-3", stage: "jugador", route: () => "/demo/complejo", target: T("pub-court"), title: "Elegí deporte y cancha", body: "El jugador compara canchas y precios sin pedirte nada." },
  { id: "pub-4", stage: "jugador", route: () => "/demo/complejo", target: T("pub-slots"), title: "Elegí un horario", body: "Los horarios libres respetan la grilla de cada cancha: no hay superposiciones." },
  { id: "pub-5", stage: "jugador", route: () => "/demo/complejo", target: T("pub-checkout"), title: "Completá tus datos y reservá", body: "Usá «Completar con datos ficticios» y confirmá. La reserva se crea en el mismo estado que ve el administrador.", waiting: "Esperando que confirmes la reserva…", onEnter: snapshotIds, done: (c) => !!newBooking(c, "ONLINE"), onDone: (c) => { const b = newBooking(c, "ONLINE"); return b ? { playerCode: b.code, playerId: b.id } : null; } },
  { id: "pub-6", stage: "jugador", route: (c) => (c.refs.playerCode ? `/demo/reserva/${c.refs.playerCode}` : null), target: T("tracking-transfer"), blocked: needPlayerBooking, alternative: goPublic, title: "Informá la transferencia", body: "El jugador ve los datos para transferir (ficticios) y avisa cuando pagó. Escribí un número de operación cualquiera y confirmalo.", waiting: "Esperando que informes la transferencia…", done: (c) => !!bookingByCodeIn(c, c.refs.playerCode)?.transferReportedAt },

  { id: "tr-1", stage: "transferencia", route: (c) => { const b = bookingByCodeIn(c, c.refs.playerCode); return b ? `${P}/reservas/${b.id}` : null; }, target: T("booking-transfer"), blocked: needPlayerBooking, alternative: otherReported, title: "Verificá el pago sin salir de la reserva", body: "En la propia reserva ves la seña requerida, el titular, el n.º de operación y el comprobante que adjuntó el jugador. No tenés que buscarlo en otro módulo." },
  { id: "tr-2", stage: "transferencia", route: (c) => { const b = bookingByCodeIn(c, c.refs.playerCode); return b ? `${P}/reservas/${b.id}` : null; }, target: T("booking-transfer"), blocked: needPlayerBooking, alternative: otherReported, title: "Confirmá el pago y la reserva", body: "Si el dinero llegó a tu cuenta, tocá «Confirmar pago y reserva». Es una sola acción: verifica el pago, confirma el turno y avisa al jugador. La guía sigue cuando la reserva quede confirmada.", waiting: "Esperando que confirmes el pago…", done: (c) => { const b = bookingByCodeIn(c, c.refs.playerCode); return !!b && b.status === "CONFIRMED" && b.paymentStatus === "VERIFIED"; } },

  { id: "sal-1", stage: "saldo", route: (c) => { const b = bookingByCodeIn(c, c.refs.playerCode); return b ? `${P}/reservas/${b.id}` : null; }, target: T("booking-money"), blocked: needPlayerBooking, alternative: otherReported, title: "Señas, pagos y saldos", body: "TURNUP diferencia las señas, los pagos realizados y los saldos pendientes para que siempre sepas cuánto falta cobrar." },
  { id: "sal-2", stage: "saldo", route: (c) => { const b = bookingByCodeIn(c, c.refs.playerCode); return b ? `${P}/reservas/${b.id}` : null; }, target: T("settle"), blocked: needPlayerBooking, alternative: otherReported, title: "Registrá el saldo", body: "Cuando el jugador paga lo que falta en el complejo, se registra con un toque. Se suma solo el saldo: la seña no se cuenta dos veces.", waiting: "Esperando que registres el saldo…", done: (c) => isSettled(c, bookingByCodeIn(c, c.refs.playerCode)) },

  { id: "fin-1", stage: "finanzas", route: () => `${P}/finanzas`, target: T("fin-activity"), title: "Finanzas: lo proyectado y lo abonado", body: "«Facturación proyectada» es el valor de los turnos; «Abonado» es lo que ya se pagó; «Saldo pendiente» lo que falta cobrar. Las definiciones son las mismas del sistema real." },
  { id: "fin-2", stage: "finanzas", route: () => `${P}/finanzas`, target: T("fin-cash"), title: "El dinero efectivamente cobrado", body: "Los cobros registrados y las señas se cuentan por fecha de pago. Una transferencia informada pero sin verificar no figura como cobrada." },
  { id: "fin-3", stage: "finanzas", route: () => `${P}/finanzas`, target: T("fin-movements"), title: "Movimientos", body: "Cada seña y cada saldo queda registrado, para ver la diferencia entre el valor de las reservas y el dinero recibido." },

  { id: "est-1", stage: "estadisticas", route: () => `${P}/estadisticas`, target: T("stats-kpis"), title: "Estadísticas", body: "Descubrí cuáles son tus canchas más utilizadas, tus horarios de mayor demanda y cómo está rindiendo tu complejo." },
  { id: "est-2", stage: "estadisticas", route: () => `${P}/estadisticas`, target: T("stats-courts"), title: "Rendimiento por cancha", body: "Compará la ocupación de cada cancha y detectá dónde conviene ajustar precios u horarios." },

  { id: "cli-1", stage: "clientes", route: () => `${P}/clientes`, target: T("clients-list"), title: "Clientes", body: "Consultá el historial de reservas de tus jugadores y conocé mejor a quienes visitan tu complejo." },

  { id: "cfg-1", stage: "config", route: () => `${P}/configuracion`, target: T("config-grid"), title: "Cada complejo, a su medida", body: "Personalizá canchas, deportes, precios, horarios, señales de pago, información comercial, página pública e identidad visual, según las opciones disponibles. La guía no cambia nada por vos." },

  { id: "exp-1", stage: "exportar", route: () => `${P}/reservas`, target: T("export"), title: "Exportá tu información", body: "Exportá la información de tu complejo para consultarla en Excel cuando lo necesites. Tocá «Exportar» y descargá un archivo de ejemplo: se genera en tu navegador.", waiting: "Esperando la descarga… (podés omitir el paso)", done: (c) => c.exported },

  { id: "fin-end", stage: "final", title: "¡Ya conocés TURNUP!", body: "Imaginá gestionar tu propio complejo de esta manera, todos los días." },
];

// ── Guías por apartado ─────────────────────────────────────────────────────────────────────────────────────────────

type ModuleDef = { id: string; label: string; route: (c: GuideCtx) => string | null; target?: string; sirve: string; puede: string; beneficio: string; como: string; blocked?: (c: GuideCtx) => string | null; alt?: { label: string; go: string } };
const onlineCode = (c: GuideCtx): string | null => c.refs.playerCode ?? c.view.bookings.find((b) => b.source === "ONLINE")?.code ?? null;

export const MODULES: ModuleDef[] = [
  { id: "inicio", label: "Inicio", route: () => P, target: T("dash-kpis"), sirve: "Es el resumen del día: turnos, plata y pendientes.", puede: "Ver las reservas de hoy, quién debe pagar y qué transferencias esperan verificación.", beneficio: "Empezás el día sabiendo qué atender, sin revisar tres agendas.", como: "Tocá cualquier turno o aviso para abrir su detalle." },
  { id: "calendario", label: "Calendario", route: (c) => calendarRoute(c, false), target: T("cal-head"), sirve: "Muestra todas las canchas y horarios en un solo lugar.", puede: "Ver el día, la semana o el mes, crear reservas, mover turnos arrastrándolos y bloquear horarios.", beneficio: "Evitás superposiciones y agendas de papel.", como: "Tocá un horario libre para reservar, o arrastrá un turno para reprogramarlo." },
  { id: "reservas", label: "Reservas", route: () => `${P}/reservas`, target: T("bookings-list"), sirve: "Lista todas las reservas con su estado y su pago.", puede: "Buscar, filtrar, confirmar, cancelar, reprogramar y cobrar saldos.", beneficio: "Todo el historial a mano, ordenado por estado.", como: "Buscá por nombre o código y abrí el detalle de la reserva." },
  { id: "fijos", label: "Turnos fijos", route: () => `${P}/reservas/fijos`, sirve: "Gestiona los turnos que se repiten cada semana.", puede: "Crear una serie, ver sus fechas, pausarla o cancelar fechas puntuales.", beneficio: "Tus clientes habituales quedan asegurados sin recargarte de trabajo.", como: "Creá un turno fijo eligiendo cancha, día, horario y hasta cuándo se repite." },
  { id: "transferencias", label: "Transferencias", route: () => `${P}/transferencias?estado=informadas`, target: T("transfer-tabs"), sirve: "Reúne las señas que los jugadores dicen haber transferido.", puede: "Ver todas las transferencias en un solo lugar y gestionarlas. Cada reserva también tiene su sección «Pago por transferencia» para verificarla sin salir de ella.", beneficio: "Solo confirmás lo que de verdad cobraste, con el comprobante a la vista.", como: "Abrí la reserva (o «Abrir reserva» desde acá) y tocá «Confirmar pago y reserva»." },
  { id: "incidencias", label: "Incidencias", route: () => `${P}/transferencias?estado=incidencias`, sirve: "Registra problemas con un pago: montos distintos, duplicados o comprobantes dudosos.", puede: "Abrir una incidencia sobre una transferencia y resolverla con una nota.", beneficio: "Los casos raros no se pierden en el chat.", como: "Desde una transferencia tocá «Registrar incidencia»." },
  { id: "clientes", label: "Clientes", route: () => `${P}/clientes`, target: T("clients-list"), sirve: "Es tu libreta de jugadores.", puede: "Ver el historial de cada cliente, buscar duplicados y reservar para ellos.", beneficio: "Conocés mejor a quienes visitan tu complejo.", como: "Buscá un cliente y abrí su ficha." },
  { id: "canchas", label: "Canchas", route: () => `${P}/canchas`, sirve: "Define las canchas, su deporte, duración y precios.", puede: "Crear, editar, desactivar canchas y fijar tarifas por horario.", beneficio: "Tu oferta pública siempre refleja la realidad.", como: "Abrí una cancha para cambiar precios o desactivarla." },
  { id: "finanzas", label: "Finanzas", route: () => `${P}/finanzas`, target: T("fin-activity"), sirve: "Separa lo proyectado de lo efectivamente cobrado.", puede: "Ver señas, saldos pendientes y movimientos por período.", beneficio: "Siempre sabés cuánto falta cobrar.", como: "Elegí el período y revisá los movimientos." },
  { id: "estadisticas", label: "Estadísticas", route: () => `${P}/estadisticas`, target: T("stats-kpis"), sirve: "Mide cómo rinde tu complejo.", puede: "Ver ocupación, horarios de mayor demanda y rendimiento por cancha.", beneficio: "Decidís precios y horarios con datos.", como: "Cambiá el período para comparar." },
  { id: "comunicaciones", label: "Comunicaciones", route: () => `${P}/comunicaciones`, sirve: "Prepara mensajes para tus jugadores.", puede: "Redactar avisos con plantillas y abrirlos en WhatsApp o correo (en la demo no se envía nada).", beneficio: "Comunicás más rápido y con el mismo tono.", como: "Elegí una plantilla y revisá el texto antes de enviarlo." },
  { id: "config", label: "Configuración", route: () => `${P}/configuracion`, target: T("config-grid"), sirve: "Personaliza tu complejo.", puede: "Editar datos, horarios, precios, cobros, página pública y reglas de reserva.", beneficio: "TURNUP se adapta a tu forma de trabajar.", como: "Entrá a cada sección y guardá los cambios." },
  { id: "exportaciones", label: "Exportaciones", route: () => `${P}/reservas`, target: T("export"), sirve: "Baja tu información a Excel o CSV.", puede: "Exportar reservas, finanzas, clientes, estadísticas y transferencias por período.", beneficio: "Tu contador o socio recibe los datos sin pedírtelos.", como: "Tocá «Exportar», elegí período y formato, y descargá." },
  { id: "publica", label: "Página pública", route: () => "/demo/complejo", target: T("pub-header"), sirve: "Es la página donde tus clientes reservan.", puede: "Mostrar canchas, precios y horarios libres las 24 horas.", beneficio: "Menos mensajes y más reservas confirmadas.", como: "Elegí fecha, cancha y horario, y completá los datos." },
  { id: "seguimiento", label: "Seguimiento de reservas", route: (c) => { const code = onlineCode(c); return code ? `/demo/reserva/${code}` : null; }, target: T("tracking"), blocked: (c) => (onlineCode(c) ? null : "Todavía no hay una reserva online para mostrar el seguimiento. Creá una desde la página pública y volvé a abrir esta guía."), alt: { label: "Ir a la página pública", go: "/demo/complejo" }, sirve: "Es la pantalla que ve el jugador después de reservar.", puede: "Consultar el estado, informar la transferencia y cancelar.", beneficio: "El jugador no te escribe para preguntar si quedó confirmado.", como: "Guardá el código de la reserva para volver a verla." },
];

function moduleTour(m: ModuleDef): GuideTour {
  const mk = (suffix: string, title: string, body: string, withTarget: boolean): GuideStep => ({ id: `${m.id}-${suffix}`, title, body, route: m.route, target: withTarget && m.target ? m.target : "@title", blocked: m.blocked, ...(m.alt ? { alternative: { label: m.alt.label, go: m.alt.go } } : {}) } as GuideStep);
  return { id: `module:${m.id}`, title: m.label, steps: [
    mk("1", `${m.label}: para qué sirve`, m.sirve, false),
    mk("2", "Qué podés hacer", m.puede, true),
    mk("3", "Qué ganás", m.beneficio, false),
    mk("4", "Cómo se hace", m.como, true),
  ] };
}

export const MAIN_TOUR: GuideTour = { id: "main", title: "Recorrido completo", steps: main };
export function getTour(id: TourId): GuideTour | null {
  if (id === "main") return MAIN_TOUR;
  const m = MODULES.find((x) => `module:${x.id}` === id);
  return m ? moduleTour(m) : null;
}
/** Guía de apartado que corresponde a la pantalla actual (para el botón «?»). */
export function moduleForPath(path: string, search?: URLSearchParams): string | null {
  if (path === "/demo/complejo") return "publica";
  if (path.startsWith("/demo/reserva/")) return "seguimiento";
  if (path === `${P}` || path === `${P}/`) return "inicio";
  if (path.startsWith(`${P}/calendario`)) return "calendario";
  if (path.startsWith(`${P}/reservas/fijos`)) return "fijos";
  if (path.startsWith(`${P}/reservas`)) return "reservas";
  if (path.startsWith(`${P}/transferencias`)) return search?.get("estado") === "incidencias" ? "incidencias" : "transferencias";
  for (const k of ["clientes", "canchas", "finanzas", "estadisticas", "comunicaciones"]) if (path.startsWith(`${P}/${k}`)) return k;
  if (path.startsWith(`${P}/configuracion`) || path.startsWith(`${P}/horarios`) || path.startsWith(`${P}/pagina`) || path.startsWith(`${P}/cobros`)) return "config";
  return null;
}
