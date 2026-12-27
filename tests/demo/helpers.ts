import type { LockManagerLike, StorageLike } from "@/demo/store/store";

/** localStorage de prueba. `clear` explota: la demo NUNCA debe llamarlo. */
export class FakeStorage implements StorageLike {
  data = new Map<string, string>();
  quota = Infinity;
  throwOnAccess = false;
  clearCalls = 0;
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { if (this.throwOnAccess) throw new DOMException("denied", "SecurityError"); return this.data.get(k) ?? null; }
  setItem(k: string, v: string) {
    if (this.throwOnAccess) throw new DOMException("denied", "SecurityError");
    const used = [...this.data.entries()].reduce((s, [kk, vv]) => s + (kk === k ? 0 : kk.length + vv.length), 0);
    if (used + k.length + v.length > this.quota) throw new DOMException("full", "QuotaExceededError");
    this.data.set(k, v);
  }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.clearCalls += 1; this.data.clear(); }
}

/** Exclusión mutua como navigator.locks (cola FIFO por nombre). */
export function fakeLocks(): LockManagerLike {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request<T>(_name: string, cb: () => Promise<T> | T): Promise<T> {
      const run = tail.then(() => cb());
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
