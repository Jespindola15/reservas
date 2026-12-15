import { z } from "zod";
import { DEMO_MAX_PERSISTED_BYTES, DEMO_SCHEMA_VERSION } from "../constants";
import type { DemoOverlay, DemoPersisted } from "../types";
import { COLLECTIONS, emptyOverlay } from "./overlay";

const entityPatch = z.record(z.string(), z.union([z.null(), z.looseObject({ id: z.string() })])).superRefine((rec, ctx) => {
  for (const [k, v] of Object.entries(rec)) if (v && (v as { id: string }).id !== k) ctx.addIssue({ code: "custom", message: `La clave ${k} no coincide con el id de la entidad` });
});

const overlaySchema = z.object({
  courts: entityPatch, customers: entityPatch, bookings: entityPatch, payments: entityPatch,
  series: entityPatch, staff: entityPatch, reviews: entityPatch, messages: entityPatch,
  // Estados guardados antes de existir estas colecciones se leen como vacíos.
  exceptions: entityPatch.default({}), blocks: entityPatch.default({}), incidents: entityPatch.default({}), messageEvents: entityPatch.default({}), templates: entityPatch.default({}),
  tenant: z.union([z.null(), z.record(z.string(), z.unknown())]),
  paymentSettings: z.union([z.null(), z.record(z.string(), z.unknown())]),
  idSeq: z.number().int().min(0),
});

const persistedSchema = z.object({
  schemaVersion: z.number().int().min(1),
  seed: z.number().int(),
  baseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rev: z.number().int().min(0),
  savedAt: z.string(),
  writerId: z.string(),
  overlay: overlaySchema,
});

/** Migraciones de formato: `MIGRATIONS[n]` convierte la versión n en n+1 (vacío mientras exista solo la v1). */
export const MIGRATIONS: Record<number, (p: DemoPersisted) => DemoPersisted> = {
  // v1 -> v2: se agregan las colecciones `exceptions` y `blocks` (el esquema las completa vacías); los cambios del visitante se conservan.
  1: (p) => p,
  // v2 -> v3: colección `incidents` (incidencias de pago) y metadatos de actividad de canchas; los cambios del visitante se conservan.
  2: (p) => p,
};

export type ParseResult =
  | { ok: true; value: DemoPersisted; migrated: boolean }
  | { ok: false; reason: "empty" | "too_large" | "not_json" | "invalid" | "future_version" | "migration_failed"; detail?: string };

export function parsePersisted(raw: string | null): ParseResult {
  if (raw === null || raw === "") return { ok: false, reason: "empty" };
  if (raw.length > DEMO_MAX_PERSISTED_BYTES * 2) return { ok: false, reason: "too_large" };
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { ok: false, reason: "not_json" }; }
  const parsed = persistedSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "invalid", detail: parsed.error.issues[0]?.message };
  let value = parsed.data as unknown as DemoPersisted;
  if (value.schemaVersion > DEMO_SCHEMA_VERSION) return { ok: false, reason: "future_version" };
  let migrated = false;
  try {
    while (value.schemaVersion < DEMO_SCHEMA_VERSION) {
      const step = MIGRATIONS[value.schemaVersion];
      if (!step) return { ok: false, reason: "migration_failed", detail: `sin migración desde v${value.schemaVersion}` };
      value = { ...step(value), schemaVersion: value.schemaVersion + 1 };
      migrated = true;
    }
  } catch (e) {
    return { ok: false, reason: "migration_failed", detail: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, value, migrated };
}

export function serializePersisted(p: DemoPersisted): string {
  return JSON.stringify(p);
}

export function newPersisted(args: { seed: number; baseDate: string; writerId: string; savedAt: string; rev?: number; overlay?: DemoOverlay }): DemoPersisted {
  return { schemaVersion: DEMO_SCHEMA_VERSION, seed: args.seed, baseDate: args.baseDate, rev: args.rev ?? 1, savedAt: args.savedAt, writerId: args.writerId, overlay: args.overlay ?? emptyOverlay() };
}

export function overlayCounts(ov: DemoOverlay): Record<string, number> {
  return Object.fromEntries(COLLECTIONS.map((c) => [c, Object.keys(ov[c]).length]));
}
