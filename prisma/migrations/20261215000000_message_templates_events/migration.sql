-- V2 etapa F: plantillas de mensajes por complejo e historial de comunicaciones.
-- Migración SOLO ADITIVA (dos tablas nuevas); no modifica tablas ni datos existentes.
-- Reversión: DROP TABLE "message_events"; DROP TABLE "message_templates";

CREATE TABLE "message_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "updated_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "message_templates_kind" CHECK ("kind" ~ '^[a-z-]{3,40}$'),
  CONSTRAINT "message_templates_body_length" CHECK (char_length("body") BETWEEN 1 AND 1000)
);
CREATE UNIQUE INDEX "message_templates_tenant_id_kind_key" ON "message_templates" ("tenant_id", "kind");

-- Historial mínimo: qué tipo de mensaje, sobre qué reserva o cliente, en qué estado y quién.
-- No guarda el texto ni el teléfono (minimización de datos personales).
CREATE TABLE "message_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "booking_id" UUID,
  "customer_id" UUID,
  "kind" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'WHATSAPP',
  "actor_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT "message_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "message_events_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "message_events_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "message_events_target" CHECK ("booking_id" IS NOT NULL OR "customer_id" IS NOT NULL),
  CONSTRAINT "message_events_kind" CHECK ("kind" ~ '^[a-z-]{3,40}$'),
  -- PREPARED = copiado; OPENED = se pidió abrir WhatsApp (NO es un envío); MARKED_SENT = la persona lo marcó a mano.
  CONSTRAINT "message_events_status" CHECK ("status" IN ('PREPARED', 'OPENED', 'MARKED_SENT')),
  CONSTRAINT "message_events_channel" CHECK ("channel" IN ('WHATSAPP'))
);
CREATE INDEX "message_events_tenant_id_created_at_idx" ON "message_events" ("tenant_id", "created_at");
CREATE INDEX "message_events_tenant_id_booking_id_idx" ON "message_events" ("tenant_id", "booking_id");

ALTER TABLE "message_templates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "message_templates"
  USING (tenant_id = app_current_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_platform_admin());
ALTER TABLE "message_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "message_events"
  USING (tenant_id = app_current_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_platform_admin());

REVOKE ALL ON "message_templates", "message_events" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON "message_templates" TO app_runtime;
-- El historial no se edita ni se borra desde la aplicación.
GRANT SELECT, INSERT ON "message_events" TO app_runtime;
