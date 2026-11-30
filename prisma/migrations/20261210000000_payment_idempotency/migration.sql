-- V2 etapa B: protección contra pagos duplicados.
-- Solo AGREGA una columna nullable y un índice único (compatible con la versión anterior y con
-- todos los pagos históricos, que quedan con NULL: en PostgreSQL los NULL no chocan entre sí).

ALTER TABLE "booking_payments" ADD COLUMN "idempotency_key" TEXT;

ALTER TABLE "booking_payments"
  ADD CONSTRAINT "booking_payments_idempotency_key" CHECK ("idempotency_key" IS NULL OR "idempotency_key" ~ '^[A-Za-z0-9_-]{16,80}$');

-- Una misma operación (misma clave) solo puede registrarse una vez por complejo.
CREATE UNIQUE INDEX "booking_payments_tenant_id_idempotency_key_key" ON "booking_payments" ("tenant_id", "idempotency_key");
