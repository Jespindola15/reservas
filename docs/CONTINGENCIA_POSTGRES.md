# Plan de contingencia: mover PostgreSQL a otro proveedor gratuito

**No ejecutado.** Se activa si Neon llega al 70–85 % de sus 100 CU-horas mensuales de forma sostenida. Destino recomendado: **Supabase Free**. Su Postgres no mide horas de cómputo, tiene 500 MB, y la cuenta ya existe por las imágenes. Ver los límites en `docs/V2_ETAPA_J.md`.

## Por qué funciona sin cambiar código

TURNUP usa PostgreSQL estándar: roles sin BYPASSRLS, RLS, la extensión `btree_gist` y funciones SQL propias. Lo único que cambia son las variables de conexión. No hay dependencias de Neon en el código; solo los scripts de operación (`neon-safe-migrate.mjs`) usan la API de Neon.

## Preparación (sin corte de servicio; unas 2 h)

1. Crear un proyecto Supabase en **`us-east-1`**, cerca de las funciones de Netlify. Otra región suma unos 100 ms por consulta. El plan Free permite 2 proyectos activos.
2. En su SQL Editor, como `postgres`:
   - crear los roles con una versión de `db/bootstrap-neon.sql` (`reservas_owner`, `reservas_app` y `app_runtime`, sin BYPASSRLS);
   - crear la base o usar `postgres`, y `CREATE EXTENSION btree_gist`;
   - fijar la zona horaria en UTC.
3. Aplicar el esquema con `MIGRATION_DATABASE_URL` apuntando a la conexión **directa** (puerto 5432) y `npx prisma migrate deploy`.
4. Verificar con `db/verify.sql`: tiene que dar 12/12 OK. Si el rol de la app saliera con BYPASSRLS o como dueño, **no seguir**.
5. Ensayo: restaurar un respaldo reciente (`pg_restore --data-only`) en el proyecto nuevo y apuntar un `next start` local a la conexión **pooled** (Supavisor, modo transacción, puerto 6543). Correr la suite de integración y E2E contra esa base de ensayo, y vaciarla después.

## Corte (ventana de madrugada, unos 30 min, sin la tarea programada)

1. Avisar a los complejos: «03:00 a 03:30, mantenimiento».
2. Netlify: dejar `DATABASE_URL` con una cadena inválida o despublicar, para frenar escrituras.
3. `pg_dump -Fc` desde Neon (rol de respaldo) y `pg_restore --data-only --disable-triggers` en Supabase (rol dueño). Comparar conteos por tabla (bookings, booking_payments, court_allocations, customers y users).
4. Netlify: `DATABASE_URL` con la cadena pooled de Supabase para `reservas_app`, y redeploy (15 créditos).
5. Verificar:
   - `/api/health` (detalle con `CRON_SECRET`): `db.role = reservas_app` y `UTC`;
   - login, una reserva de prueba y un enlace privado viejo, que tiene que seguir funcionando porque el token no depende de la base.
6. Mantener Neon intacto 14 días, sin escrituras, como respaldo.

## Vuelta atrás

Volver a poner en Netlify la `DATABASE_URL` de Neon y redeployar. Lo escrito en Supabase después del corte habría que reexportarlo a mano, así que conviene decidir dentro de las primeras horas.

## Ajustes después del cambio

- `scripts/ops/neon-safe-migrate.mjs` deja de servir. Las migraciones pasan a hacerse con un `pg_dump` previo y `prisma migrate deploy` por la conexión directa.
- `backup.yml`: cambiar la cadena del rol de respaldo. Verificar que Supabase permita `BYPASSRLS` para un rol de solo lectura; si no, respaldar con el rol dueño.
- Límites nuevos para las alertas: `DB_STORAGE_LIMIT_MB=500`. Transferencia: 5 GB compartidos con las imágenes si se usa el mismo proyecto.
