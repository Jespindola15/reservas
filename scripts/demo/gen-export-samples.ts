import { mkdirSync, writeFileSync } from "node:fs";
import { fixedClock } from "../../src/demo/store/clock";
import { DemoStore } from "../../src/demo/store/store";
import * as A from "../../src/demo/domain/mutations";
import { daySlots } from "../../src/demo/domain/availability";
import { EXPORT_KINDS } from "../../src/demo/exports/datasets";
import { generateDemoExport } from "../../src/demo/exports/service";

/** Genera los 10 archivos de muestra (5 módulos × XLSX/CSV) con modificaciones del visitante. Uso: tsx scripts/demo/gen-export-samples.ts <dir> */
const out = process.argv[2] ?? "evidence-e5/exportaciones";
mkdirSync(out, { recursive: true });
const NOW = "2026-12-09T15:00:00Z", ctx = { now: new Date(NOW) };
const locks = { request: <T>(_n: string, cb: () => Promise<T> | T) => Promise.resolve(cb()) };
const mem = new Map<string, string>();
const storage = { get length() { return mem.size; }, key: (i: number) => [...mem.keys()][i] ?? null, getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() };
const s = new DemoStore({ storage, clock: fixedClock(NOW), locks, writerId: "gen" });
s.init();
async function main() {
await s.commit((ov, v) => {
  const court = v.courts.find((c) => c.isActive && c.sport === "PADEL")!;
  let slot: ReturnType<typeof daySlots>[number] | undefined;
  for (let i = 0; i < 40 && !slot; i++) {
    const date = new Date(Date.parse("2026-12-12T12:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);
    slot = daySlots(v, court, date, ctx.now, 90).find((x) => !x.booking && !x.block && !x.past);
  }
  if (!slot) throw new Error("sin turnos libres");
  const b = A.createManualBooking(ov, v, ctx, { courtId: court.id, startsAt: slot.startsAt.toISOString(), durationMinutes: 90, customer: { name: "Visitante =Prueba", phone: "DEMO 9001", email: null, notes: "+nota con fórmula" }, notes: "@obs", depositAmount: 1_000_000, depositMethod: "TRANSFER" } as never);
  void b;
});
const view = s.getSnapshot().dataset;
for (const kind of EXPORT_KINDS) for (const formato of ["xlsx", "csv"] as const) {
  const r = generateDemoExport(kind, view, { periodo: kind === "clientes" || kind === "reservas" ? "historial" : "mes", formato }, ctx.now);
  writeFileSync(`${out}/${r.filename}`, r.bytes);
  console.log(r.filename, r.total, r.bytes.byteLength);
}
}
main().catch((e) => { console.error(e); process.exit(1); });
