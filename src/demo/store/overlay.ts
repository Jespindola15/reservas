import type { CollectionName, DemoDataset, DemoOverlay, Patch } from "../types";

export const COLLECTIONS: readonly CollectionName[] = ["courts", "customers", "bookings", "payments", "series", "staff", "reviews", "messages", "exceptions", "blocks", "incidents", "messageEvents", "templates"];

export function emptyOverlay(): DemoOverlay {
  return { courts: {}, customers: {}, bookings: {}, payments: {}, series: {}, staff: {}, reviews: {}, messages: {}, exceptions: {}, blocks: {}, incidents: {}, messageEvents: {}, templates: {}, tenant: null, paymentSettings: null, idSeq: 0 };
}

export function overlayIsEmpty(ov: DemoOverlay): boolean {
  return COLLECTIONS.every((c) => Object.keys(ov[c]).length === 0) && ov.tenant === null && ov.paymentSettings === null;
}

function mergeCollection<T extends { id: string }>(base: readonly T[], patch: Patch<T>): T[] {
  const keys = Object.keys(patch);
  if (keys.length === 0) return base as T[];
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of base) {
    seen.add(item.id);
    if (!(item.id in patch)) { out.push(item); continue; }
    const p = patch[item.id];
    if (p) out.push(p); // null = eliminado
  }
  for (const id of keys) {
    const p = patch[id];
    if (p && !seen.has(id)) out.push(p);
  }
  return out;
}

/** Vista efectiva = dataset base + cambios del visitante. No muta ninguno de los dos. */
export function materialize(base: DemoDataset, ov: DemoOverlay): DemoDataset {
  return {
    meta: base.meta,
    tenant: ov.tenant ? { ...base.tenant, ...ov.tenant } : base.tenant,
    paymentSettings: ov.paymentSettings ? { ...base.paymentSettings, ...ov.paymentSettings } : base.paymentSettings,
    courts: mergeCollection(base.courts, ov.courts),
    customers: mergeCollection(base.customers, ov.customers),
    bookings: mergeCollection(base.bookings, ov.bookings),
    payments: mergeCollection(base.payments, ov.payments),
    series: mergeCollection(base.series, ov.series),
    staff: mergeCollection(base.staff, ov.staff),
    reviews: mergeCollection(base.reviews, ov.reviews),
    messages: mergeCollection(base.messages, ov.messages),
    exceptions: mergeCollection(base.exceptions, ov.exceptions),
    blocks: mergeCollection(base.blocks, ov.blocks),
    incidents: mergeCollection(base.incidents, ov.incidents),
    messageEvents: mergeCollection(base.messageEvents, ov.messageEvents),
    templates: mergeCollection(base.templates, ov.templates),
  };
}

/** Crea o reemplaza una entidad (usar con entidades completas). */
export function putEntity<K extends CollectionName>(ov: DemoOverlay, coll: K, entity: DemoDataset[K][number]): void {
  (ov[coll] as Patch<typeof entity>)[entity.id] = entity;
}

/** Elimina una entidad (tombstone): también oculta las del dataset base. */
export function removeEntity(ov: DemoOverlay, coll: CollectionName, id: string): void {
  (ov[coll] as Patch<unknown>)[id] = null;
}

/** Id nuevo del visitante: no colisiona con los ids del dataset base (`bk-`, `cu-`, `pay-`…). */
export function nextId(ov: DemoOverlay, prefix: string): string {
  ov.idSeq += 1;
  return `v-${prefix}-${String(ov.idSeq).padStart(5, "0")}`;
}
