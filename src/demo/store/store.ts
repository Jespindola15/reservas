import { DEMO_CORRUPT_BACKUP_KEY, DEMO_DEFAULT_SEED, DEMO_LOCK_NAME, DEMO_MAX_PERSISTED_BYTES, DEMO_STALE_AFTER_DAYS, DEMO_STORAGE_KEY, DEMO_STORAGE_PREFIX, DEMO_WARN_PERSISTED_BYTES } from "../constants";
import { diffDays } from "../data/dates";
import { generateDataset } from "../data/generate";
import { checkIntegrity } from "../domain/integrity";
import type { DemoDataset, DemoOverlay, DemoPersisted } from "../types";
import { systemClock, type DemoClock } from "./clock";
import { materialize } from "./overlay";
import { newPersisted, parsePersisted, serializePersisted } from "./persist";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
export type LockManagerLike = { request<T>(name: string, callback: () => Promise<T> | T): Promise<T> };

export type InitOutcome = "fresh" | "restored" | "migrated" | "recovered" | "incompatible";
export type StorageMode = "local" | "memory";
export type DemoWarning =
  | "storage_unavailable" // no hay localStorage (modo privado, bloqueado): la demo vive en memoria
  | "storage_full" // cuota excedida o estado demasiado grande: se conserva solo en memoria
  | "storage_near_limit"
  | "concurrent_write_detected" // otra pestaña escribió sin respetar el orden (sin Web Locks)
  | "data_recovered" // el estado guardado estaba corrupto y se reinició
  | "incompatible_version" // el estado guardado es de una versión futura
  | "stale_dataset"; // pasaron muchos días desde la fecha base: conviene reiniciar

export type DemoSnapshot = {
  /** Cambia en cada actualización: sirve como clave para useSyncExternalStore. */
  version: number;
  dataset: DemoDataset;
  persisted: DemoPersisted;
  initOutcome: InitOutcome;
  storageMode: StorageMode;
  warnings: DemoWarning[];
  persistedBytes: number;
  daysSinceBase: number;
  isStale: boolean;
};

export type StoreOptions = {
  storage?: StorageLike | null;
  locks?: LockManagerLike | null;
  clock?: DemoClock;
  /** Identifica a esta pestaña/instancia en el estado persistido. */
  writerId?: string;
  seed?: number;
};

function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const x = e as { name?: string; code?: number };
  return x.name === "QuotaExceededError" || x.name === "NS_ERROR_DOM_QUOTA_REACHED" || x.code === 22 || x.code === 1014;
}

let baseCache: { key: string; ds: DemoDataset } | null = null;
/** El dataset base es puro: se memoiza por (semilla, fecha base, versión). */
export function getBaseDataset(seed: number, baseDate: string): DemoDataset {
  const key = `${seed}|${baseDate}`;
  if (baseCache?.key === key) return baseCache.ds;
  const ds = generateDataset({ seed, baseDate });
  baseCache = { key, ds };
  return ds;
}

export class DemoStore {
  private readonly storage: StorageLike | null;
  private readonly locks: LockManagerLike | null;
  private readonly clock: DemoClock;
  private readonly writerId: string;
  private readonly seed: number;
  private persisted!: DemoPersisted;
  private view!: DemoDataset;
  private base!: DemoDataset;
  private memoryOnly = false;
  private warnings = new Set<DemoWarning>();
  private outcome: InitOutcome = "fresh";
  private bytes = 0;
  private version = 0;
  private snap: DemoSnapshot | null = null;
  private listeners = new Set<() => void>();

  constructor(opts: StoreOptions = {}) {
    this.storage = opts.storage === undefined ? safeLocalStorage() : opts.storage;
    this.locks = opts.locks === undefined ? safeLocks() : opts.locks;
    this.clock = opts.clock ?? systemClock;
    this.writerId = opts.writerId ?? `w-${Math.random().toString(36).slice(2, 10)}`;
    this.seed = opts.seed ?? DEMO_DEFAULT_SEED;
  }

  /** Carga el estado guardado o crea uno nuevo. Nunca lanza: ante cualquier problema cae a memoria / reinicia. */
  init(): DemoSnapshot {
    if (!this.storage) { this.memoryOnly = true; this.warnings.add("storage_unavailable"); }
    const raw = this.readRaw();
    const res = parsePersisted(raw);
    if (res.ok) {
      this.persisted = res.value;
      this.outcome = res.migrated ? "migrated" : "restored";
      this.rebuild();
      const problems = checkIntegrity(this.view, { max: 3 });
      if (problems.length) { this.backupCorrupt(raw); this.createFresh("recovered"); this.warnings.add("data_recovered"); }
    } else if (res.reason === "empty") {
      this.createFresh("fresh");
    } else if (res.reason === "future_version") {
      // Es de una versión más nueva: no se sobreescribe a ciegas (otra pestaña con código nuevo podría usarlo).
      this.warnings.add("incompatible_version");
      this.memoryOnly = true;
      this.createFresh("incompatible", { persist: false });
    } else {
      this.backupCorrupt(raw);
      this.createFresh("recovered");
      this.warnings.add("data_recovered");
    }
    this.afterWrite();
    return this.getSnapshot();
  }

  getSnapshot(): DemoSnapshot {
    if (!this.snap) this.snap = this.buildSnapshot();
    return this.snap;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  /** Recalcula los campos que dependen del reloj (cambio de día) sin tocar los datos. */
  refreshClock(): DemoSnapshot {
    const stale = this.computeDays() > DEMO_STALE_AFTER_DAYS;
    if (stale !== this.warnings.has("stale_dataset")) {
      if (stale) this.warnings.add("stale_dataset"); else this.warnings.delete("stale_dataset");
      this.invalidate();
    }
    return this.getSnapshot();
  }

  /**
   * Aplica un cambio del visitante. Se serializa con Web Locks (si hay) y SIEMPRE parte del estado más
   * reciente del almacenamiento: así dos pestañas no se pisan. Si `mutator` lanza, no se escribe nada.
   */
  async commit<R = void>(mutator: (overlay: DemoOverlay, view: DemoDataset, ctx: { now: Date }) => R): Promise<{ snapshot: DemoSnapshot; result: R }> {
    return this.withLock(() => {
      this.syncFromStorage();
      const draft = structuredClone(this.persisted.overlay);
      const result = mutator(draft, this.view, { now: this.clock.now() });
      this.persisted = { ...this.persisted, overlay: draft, rev: this.persisted.rev + 1, savedAt: this.clock.now().toISOString(), writerId: this.writerId };
      this.rebuild();
      this.write();
      if (!this.locks && !this.memoryOnly) this.verifyWrite();
      this.afterWrite();
      return { snapshot: this.getSnapshot(), result };
    });
  }

  /** Reinicia: borra SOLO las claves de la demo y regenera tomando la fecha actual como referencia. */
  async reset(): Promise<DemoSnapshot> {
    return this.withLock(() => {
      this.removeOwnKeys();
      this.warnings.delete("data_recovered");
      this.warnings.delete("incompatible_version");
      this.warnings.delete("storage_full");
      this.memoryOnly = !this.storage;
      this.createFresh("fresh", { rev: (this.persisted?.rev ?? 0) + 1 });
      this.afterWrite();
      return this.getSnapshot();
    });
  }

  /** Conecta el evento `storage` (cambios hechos por otras pestañas). Devuelve la función para desconectar. */
  attach(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
    const onStorage = (e: StorageEvent) => this.handleStorageEvent({ key: e.key, newValue: e.newValue });
    target.addEventListener("storage", onStorage as EventListener);
    return () => target.removeEventListener("storage", onStorage as EventListener);
  }

  handleStorageEvent(e: { key: string | null; newValue: string | null }): void {
    if (e.key !== null && e.key !== DEMO_STORAGE_KEY) return;
    const before = this.persisted;
    // key === null: alguien llamó clear() sobre el origen. Se vuelve a persistir lo que esta pestaña tiene.
    if (e.key === null || e.newValue === null) {
      if (!this.memoryOnly) { this.write(); this.afterWrite(); }
      return;
    }
    const res = parsePersisted(e.newValue);
    if (!res.ok) { if (!this.memoryOnly) { this.write(); this.afterWrite(); } return; }
    if (res.value.writerId === this.writerId) return;
    if (res.value.seed === before.seed && res.value.baseDate === before.baseDate && res.value.rev <= before.rev) this.warnings.add("concurrent_write_detected");
    this.persisted = res.value;
    this.rebuild();
    this.afterWrite();
  }

  // ---------------------------------------------------------------- internos

  private withLock<T>(fn: () => T): Promise<T> {
    if (this.locks) return this.locks.request(DEMO_LOCK_NAME, async () => fn());
    try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); }
  }

  private readRaw(): string | null {
    if (!this.storage) return null;
    try { return this.storage.getItem(DEMO_STORAGE_KEY); } catch { this.memoryOnly = true; this.warnings.add("storage_unavailable"); return null; }
  }

  /** Antes de escribir, adopta lo que haya en el almacenamiento si otra pestaña avanzó. */
  private syncFromStorage(): void {
    if (this.memoryOnly) return;
    const res = parsePersisted(this.readRaw());
    if (res.ok && (res.value.rev !== this.persisted.rev || res.value.writerId !== this.persisted.writerId || res.value.baseDate !== this.persisted.baseDate)) {
      this.persisted = res.value;
      this.rebuild();
    }
  }

  private createFresh(outcome: InitOutcome, opts: { persist?: boolean; rev?: number } = {}): void {
    this.persisted = newPersisted({ seed: this.seed, baseDate: this.clock.today(), writerId: this.writerId, savedAt: this.clock.now().toISOString(), rev: opts.rev });
    this.outcome = outcome;
    this.rebuild();
    if (opts.persist !== false) this.write();
  }

  private rebuild(): void {
    this.base = getBaseDataset(this.persisted.seed, this.persisted.baseDate);
    this.view = materialize(this.base, this.persisted.overlay);
  }

  private write(): void {
    if (this.memoryOnly || !this.storage) { this.bytes = serializePersisted(this.persisted).length; return; }
    const text = serializePersisted(this.persisted);
    this.bytes = text.length;
    if (text.length > DEMO_MAX_PERSISTED_BYTES) { this.memoryOnly = true; this.warnings.add("storage_full"); return; }
    try {
      this.storage.setItem(DEMO_STORAGE_KEY, text);
    } catch (e) {
      this.memoryOnly = true;
      this.warnings.add(isQuotaError(e) ? "storage_full" : "storage_unavailable");
    }
    if (text.length > DEMO_WARN_PERSISTED_BYTES) this.warnings.add("storage_near_limit"); else this.warnings.delete("storage_near_limit");
  }

  /** Sin Web Locks: relee lo escrito. Si otra pestaña pisó la escritura, se vuelve a aplicar sobre su estado. */
  private verifyWrite(): void {
    const res = parsePersisted(this.readRaw());
    if (!res.ok || res.value.writerId !== this.writerId || res.value.rev !== this.persisted.rev) this.warnings.add("concurrent_write_detected");
  }

  private backupCorrupt(raw: string | null): void {
    if (!this.storage || !raw || raw.length > 100_000) return;
    try { this.storage.setItem(DEMO_CORRUPT_BACKUP_KEY, raw); } catch { /* sin espacio: no importa */ }
  }

  /** Borra solo claves con el prefijo de la demo. NUNCA storage.clear(). */
  private removeOwnKeys(): void {
    if (!this.storage) return;
    try {
      const keys: string[] = [];
      for (let i = 0; i < this.storage.length; i++) { const k = this.storage.key(i); if (k && k.startsWith(DEMO_STORAGE_PREFIX)) keys.push(k); }
      for (const k of keys) this.storage.removeItem(k);
    } catch { /* almacenamiento inaccesible */ }
  }

  private computeDays(): number {
    return Math.max(0, diffDays(this.persisted.baseDate, this.clock.today()));
  }

  private afterWrite(): void {
    if (this.computeDays() > DEMO_STALE_AFTER_DAYS) this.warnings.add("stale_dataset"); else this.warnings.delete("stale_dataset");
    this.invalidate();
  }

  private invalidate(): void {
    this.version += 1;
    this.snap = null;
    for (const l of this.listeners) l();
  }

  private buildSnapshot(): DemoSnapshot {
    const days = this.computeDays();
    return {
      version: this.version, dataset: this.view, persisted: this.persisted, initOutcome: this.outcome,
      storageMode: this.memoryOnly ? "memory" : "local", warnings: [...this.warnings], persistedBytes: this.bytes,
      daysSinceBase: days, isStale: days > DEMO_STALE_AFTER_DAYS,
    };
  }
}

export function safeLocalStorage(): StorageLike | null {
  // Único punto de acceso a localStorage de toda la demo: el resto usa este almacén, que aísla las claves.
  /* eslint-disable no-restricted-properties */
  try { return typeof window !== "undefined" && window.localStorage ? window.localStorage : null; } catch { return null; }
  /* eslint-enable no-restricted-properties */
}
function safeLocks(): LockManagerLike | null {
  try { return typeof navigator !== "undefined" && navigator.locks ? (navigator.locks as unknown as LockManagerLike) : null; } catch { return null; }
}
