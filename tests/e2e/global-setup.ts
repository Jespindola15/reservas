import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { Client } from "pg";
import { SA_STATE_FILE } from "./state";
import { E2E_ENV } from "../../playwright.config";

/**
 * Base E2E limpia SIN borrar el esquema: aplica migraciones pendientes y vacía
 * los datos. Salvaguarda: solo opera sobre una base cuyo nombre termina en _e2e.
 */
export default async function globalSetup() {
  // La base se vacía: el segundo factor del superadministrador se vuelve a dar de alta.
  rmSync(SA_STATE_FILE, { force: true });
  const url = new URL(E2E_ENV.MIGRATION_DATABASE_URL);
  if (!url.pathname.endsWith("_e2e")) throw new Error("La limpieza E2E solo se permite en bases *_e2e");

  const env = { ...process.env, ...E2E_ENV, NODE_ENV: "development" } as NodeJS.ProcessEnv;
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });

  const db = new Client({ connectionString: E2E_ENV.MIGRATION_DATABASE_URL });
  await db.connect();
  try {
    // TRUNCATE toma bloqueos exclusivos en muchas tablas: si otra conexión (p. ej. un proceso
    // que quedó de una corrida anterior) toca las mismas tablas, PostgreSQL puede cortar por
    // deadlock (40P01). Se reintenta unas veces en lugar de fallar la corrida entera.
    for (let attempt = 1; ; attempt++) {
      try {
        await db.query("TRUNCATE tenants, users, plans, rate_limits, audit_logs, verifications, notifications, job_runs, two_factors RESTART IDENTITY CASCADE");
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== "40P01" || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  } finally {
    await db.end();
  }
  execSync("npx prisma db seed", { env, stdio: "pipe" });
}
