-- Comprobante opcional de transferencia (imagen o PDF).
-- Solo AGREGA una tabla nueva: no modifica ni lee datos existentes y es compatible con la versión anterior.
-- Los bytes quedan en la base (por defecto) o en un bucket PRIVADO de comprobantes (opcional, RECEIPT_S3_BUCKET);
-- en ambos casos aislados por complejo (RLS en la tabla; clave con prefijo del complejo en el bucket) y con topes.

CREATE TABLE "booking_receipts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "data" BYTEA,
    "storage_key" TEXT,
    "file_name" TEXT,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "booking_receipts_tenant_id_booking_id_key" ON "booking_receipts"("tenant_id", "booking_id");

ALTER TABLE "booking_receipts" ADD CONSTRAINT "booking_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "booking_receipts" ADD CONSTRAINT "booking_receipts_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "booking_receipts"
  ADD CONSTRAINT "booking_receipts_type" CHECK ("content_type" IN ('image/webp', 'application/pdf')),
  ADD CONSTRAINT "booking_receipts_size" CHECK ("size_bytes" > 0 AND "size_bytes" <= 2097152 AND ("data" IS NULL OR "size_bytes" = octet_length("data"))),
  ADD CONSTRAINT "booking_receipts_one_location" CHECK (("data" IS NOT NULL) <> ("storage_key" IS NOT NULL)),
  ADD CONSTRAINT "booking_receipts_key_prefix" CHECK ("storage_key" IS NULL OR "storage_key" LIKE 'receipts/' || "tenant_id"::text || '/%'),
  ADD CONSTRAINT "booking_receipts_file_name" CHECK ("file_name" IS NULL OR char_length("file_name") <= 120);

-- Seguridad por complejo
ALTER TABLE "booking_receipts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "booking_receipts"
  USING (tenant_id = app_current_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_platform_admin());

REVOKE ALL ON "booking_receipts" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON "booking_receipts" TO app_runtime;
