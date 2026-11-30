import { unstable_cache } from "next/cache";
import { logger } from "@/lib/logger";
import { availabilityForDate, loadAnnouncements, loadCatalog, type Announcement, type CatalogEntry } from "./catalog";

/**
 * Catálogo y novedades en caché 5 minutos (se invalidan con el tag "public-directory" cuando
 * un complejo cambia su página). Solo datos públicos, iguales para todos: no hay riesgo de
 * mezclar información privada entre visitantes.
 */
const catalog = unstable_cache(() => loadCatalog(300), ["marketplace-catalog"], { revalidate: 300, tags: ["public-directory"] });
const news = unstable_cache(() => loadAnnouncements(10), ["marketplace-news"], { revalidate: 300, tags: ["public-directory"] });

export async function cachedCatalog(): Promise<CatalogEntry[]> {
  try {
    return await catalog();
  } catch (e) {
    logger.warn("marketplace.catalog.unavailable", { err: e instanceof Error ? e.message : String(e) });
    return [];
  }
}

export async function cachedAnnouncements(): Promise<Announcement[]> {
  try {
    return await news();
  } catch (e) {
    logger.warn("marketplace.news.unavailable", { err: e instanceof Error ? e.message : String(e) });
    return [];
  }
}

/**
 * Turnos libres por complejo para una fecha (filtro «fecha» de Explorar). Es pública, igual para
 * todos y cuesta una consulta de disponibilidad por complejo y duración: se cachea 2 minutos por
 * fecha y lista de complejos, así muchas visitas no multiplican la carga sobre la base (V2-I).
 * Es solo un indicador: la reserva vuelve a validar el turno en el momento.
 */
const availability = unstable_cache(
  async (date: string, ids: string[]) => [...(await availabilityForDate(ids.map((id) => ({ id }) as CatalogEntry), date))],
  ["marketplace-availability-v1"],
  { revalidate: 120, tags: ["public-directory"] },
);

export async function cachedAvailabilityForDate(entries: CatalogEntry[], date: string, max = 24): Promise<Map<string, number>> {
  return new Map(await availability(date, entries.slice(0, max).map((e) => e.id)));
}
