-- V2 etapa J: índice para la ficha y la lista de clientes (antes leían todas las reservas del complejo).
-- Aditiva y sin cambios de datos. Medido con 484 mil reservas: ficha 48 → 11 ms, lista 58 → 28 ms.
-- Reversión: DROP INDEX "bookings_tenant_id_customer_id_starts_at_idx";
CREATE INDEX IF NOT EXISTS "bookings_tenant_id_customer_id_starts_at_idx" ON "bookings"("tenant_id", "customer_id", "starts_at");
