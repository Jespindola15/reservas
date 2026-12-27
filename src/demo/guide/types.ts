/** Tipos de la guía interactiva de la demo. Todo es local: nada de red, servidor ni base de datos. */
export type GuideMode = "idle" | "running" | "paused";

/** Recorrido principal o guía contextual de un apartado. */
export type TourId = "main" | `module:${string}`;

/** Referencias que la guía recuerda entre pasos (solo códigos e identificadores de la demo). */
export type GuideRefs = {
  /** Reserva manual creada en la etapa 3. */
  adminCode?: string;
  /** Reserva online creada en la etapa 4: se reutiliza en las etapas 5 y 6. */
  playerCode?: string;
  playerId?: string;
  /** Ids de reservas existentes al entrar en un paso que espera una reserva nueva. */
  baseIds?: string[];
  /** Turno sugerido (siempre alineado a la grilla real de la cancha). */
  slot?: { courtId: string; courtName: string; date: string; time: string };
};

export type GuideState = {
  v: 1;
  mode: GuideMode;
  tour: TourId | null;
  /** Índice del paso actual dentro del recorrido activo. */
  step: number;
  /** Etapas del recorrido principal ya completadas (ids de etapa). */
  completed: string[];
  /** Guías por apartado ya vistas. */
  modulesDone: string[];
  /** El visitante eligió «Explorar por mi cuenta»: no se le vuelve a ofrecer el recorrido. */
  free: boolean;
  /** Se mostró la pantalla final al menos una vez. */
  finished: boolean;
  refs: GuideRefs;
};

export type GuideCtx = {
  view: import("../types").DemoDataset;
  now: Date;
  refs: GuideRefs;
  /** Ruta actual (sin query). */
  path: string;
  search: URLSearchParams;
  /** `true` si el visitante descargó una exportación desde que empezó el paso actual. */
  exported: boolean;
};

export type Placement = "auto" | "top" | "bottom" | "left" | "right" | "center";

export type GuideStep = {
  id: string;
  /** Etapa del recorrido principal a la que pertenece (para el progreso por etapas). */
  stage?: string;
  title: string;
  body: string;
  /** Ruta a la que hay que ir para este paso (la guía navega sola si no estás ahí). */
  route?: (c: GuideCtx) => string | null;
  /** Selector del elemento real que se resalta: siempre `[data-tour="…"]` o un identificador estable ya existente. */
  target?: string | ((c: GuideCtx) => string | null);
  placement?: Placement;
  /** El paso avanza solo cuando esta condición, calculada sobre el estado REAL de la demo, pasa a verdadera. */
  done?: (c: GuideCtx) => boolean;
  /** Si devuelve texto, el paso no se puede completar tal como está y se explica por qué (con alternativa). */
  blocked?: (c: GuideCtx) => string | null;
  /** Guarda referencias al entrar o al completar el paso. */
  onEnter?: (c: GuideCtx) => Partial<GuideRefs> | null;
  onDone?: (c: GuideCtx) => Partial<GuideRefs> | null;
  /** Acción asistida opcional (por ejemplo, completar datos ficticios). */
  assist?: { label: string; id: "fill-manual" };
  /** Aclaración que se muestra mientras se espera la acción. */
  waiting?: string;
  /** Alternativa cuando el paso está bloqueado: ir a otra pantalla o reutilizar otra reserva. */
  alternative?: { label: string; go?: string; refs?: (c: GuideCtx) => Partial<GuideRefs> | null };
};

export type GuideTour = { id: TourId; title: string; steps: GuideStep[] };
