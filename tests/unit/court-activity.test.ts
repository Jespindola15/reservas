import { describe, expect, it } from "vitest";
import { buildActivityIntervals, overlapMs } from "@/modules/dashboard/stats";

const d = (s: string) => new Date(s);
const ev = (action: "court.deactivated" | "court.activated", at: string) => ({ action, createdAt: d(at) });
const INF = Number.POSITIVE_INFINITY;

describe("buildActivityIntervals", () => {
  it("cancha nunca archivada: activa desde su alta", () => {
    const r = buildActivityIntervals({ isActive: true, createdAt: d("2030-01-01T00:00:00Z") }, []);
    expect(r).toEqual({ intervals: [{ start: d("2030-01-01T00:00:00Z").getTime(), end: INF }], reliable: true });
  });
  it("archivada una vez", () => {
    const r = buildActivityIntervals({ isActive: false, createdAt: d("2030-01-01T00:00:00Z") }, [ev("court.deactivated", "2030-02-01T00:00:00Z")]);
    expect(r.reliable).toBe(true);
    expect(r.intervals).toEqual([{ start: d("2030-01-01T00:00:00Z").getTime(), end: d("2030-02-01T00:00:00Z").getTime() }]);
  });
  it("varios ciclos: un intervalo por ciclo (no solo la última fecha)", () => {
    const r = buildActivityIntervals({ isActive: true, createdAt: d("2030-01-01T00:00:00Z") }, [
      ev("court.deactivated", "2030-01-10T00:00:00Z"), ev("court.activated", "2030-01-20T00:00:00Z"),
      ev("court.deactivated", "2030-02-01T00:00:00Z"), ev("court.activated", "2030-02-05T00:00:00Z"),
    ]);
    expect(r.reliable).toBe(true);
    expect(r.intervals).toHaveLength(3);
    expect(r.intervals[2]).toEqual({ start: d("2030-02-05T00:00:00Z").getTime(), end: INF });
  });
  it("archivar y restaurar el mismo día", () => {
    const r = buildActivityIntervals({ isActive: true, createdAt: d("2030-01-01T00:00:00Z") }, [ev("court.deactivated", "2030-01-10T12:00:00Z"), ev("court.activated", "2030-01-10T15:00:00Z")]);
    expect(overlapMs(d("2030-01-10T00:00:00Z").getTime(), d("2030-01-11T00:00:00Z").getTime(), r.intervals)).toBe(21 * 3600_000);
  });
  it("eventos redundantes no cambian el estado", () => {
    const r = buildActivityIntervals({ isActive: false, createdAt: d("2030-01-01T00:00:00Z") }, [ev("court.deactivated", "2030-01-05T00:00:00Z"), ev("court.deactivated", "2030-01-09T00:00:00Z")]);
    expect(r.reliable).toBe(true);
    expect(r.intervals).toEqual([{ start: d("2030-01-01T00:00:00Z").getTime(), end: d("2030-01-05T00:00:00Z").getTime() }]);
  });
  it("auditoría incompleta: archivada sin evento => no confiable y sin fechas inventadas", () => {
    expect(buildActivityIntervals({ isActive: false, createdAt: d("2030-01-01T00:00:00Z") }, [])).toEqual({ intervals: [], reliable: false });
  });
  it("auditoría incompleta: activa pero con un archivado sin restauración => activa desde el alta, no confiable", () => {
    const r = buildActivityIntervals({ isActive: true, createdAt: d("2030-01-01T00:00:00Z") }, [ev("court.deactivated", "2030-01-05T00:00:00Z")]);
    expect(r.reliable).toBe(false);
    expect(r.intervals).toEqual([{ start: d("2030-01-01T00:00:00Z").getTime(), end: INF }]);
  });
  it("evento anterior al alta: se acota al alta", () => {
    const r = buildActivityIntervals({ isActive: true, createdAt: d("2030-01-10T00:00:00Z") }, [ev("court.deactivated", "2030-01-01T00:00:00Z"), ev("court.activated", "2030-01-12T00:00:00Z")]);
    expect(r.intervals).toEqual([{ start: d("2030-01-12T00:00:00Z").getTime(), end: INF }]);
  });
});

describe("overlapMs", () => {
  it("intersecta con los intervalos", () => {
    expect(overlapMs(0, 100, [{ start: 10, end: 20 }, { start: 90, end: INF }])).toBe(20);
    expect(overlapMs(0, 100, [])).toBe(0);
    expect(overlapMs(0, 100, [{ start: 200, end: 300 }])).toBe(0);
  });
});
