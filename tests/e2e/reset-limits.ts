import { Client } from "pg";
import { E2E_ENV } from "../../playwright.config";

/**
 * Aislamiento de las pruebas E2E: limpia los contadores de intentos (login por cuenta/IP y descargas) de la base
 * efímera *_e2e ANTES de cada prueba, para que una prueba no consuma el cupo de otra.
 * No toca el código de producción ni sus límites (10 inicios por cuenta cada 15 min, 6 descargas por minuto, etc.):
 * las pruebas que verifican el límite siguen viéndolo, porque el contador solo se limpia entre pruebas.
 */
export async function resetRateLimits() {
  const url = new URL(E2E_ENV.MIGRATION_DATABASE_URL);
  if (!url.pathname.endsWith("_e2e")) throw new Error("Solo se limpian contadores en bases *_e2e");
  const db = new Client({ connectionString: E2E_ENV.MIGRATION_DATABASE_URL });
  await db.connect();
  try {
    await db.query("DELETE FROM rate_limits WHERE key LIKE 'auth:%' OR key LIKE 'export:%' OR key LIKE 'export-count:%'");
  } finally {
    await db.end();
  }
}
