# Entorno de pruebas aislado (Netlify Deploy Previews)

Objetivo: validar los PR (en especial exportaciones) sin tocar **nada** de producción.
Este documento no contiene contraseñas ni secretos; los valores viven solo en Netlify y Neon.

## Matriz de aislamiento

| Área | Producción | Deploy Previews | Cómo se verifica |
|---|---|---|---|
| Base de datos | proyecto Neon `turnup` | proyecto Neon aislado `turnup-preview-aislado` (`plain-mud-38676788`), roles `reservas_owner` (solo migraciones) y `reservas_app` (runtime, sin BYPASSRLS ni superusuario) | host de `DATABASE_URL` distinto; `MIGRATION_DATABASE_URL` no existe en Netlify |
| Autenticación | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` propios | secreto propio e independiente; `BETTER_AUTH_URL` = URL del deploy preview del PR | valores distintos en el contexto; usuarios `pv-*` solo existen en la base aislada |
| Tareas programadas | `CRON_SECRET`, `EXPIRATION_SCHEDULER` de producción | `CRON_SECRET` propio, `EXPIRATION_SCHEDULER=off` | la función `expire-pending` solo corre en deploys publicados de producción |
| Almacenamiento | `IMAGE_STORAGE=object` + `S3_*` | `IMAGE_STORAGE=database`, `ALLOW_DB_IMAGES=true`, `S3_*` e `IMAGE_PUBLIC_BASE_URL` con valores inertes (`.invalid` / `unused`) | las imágenes se guardan en la base aislada; ningún bucket de producción es alcanzable |
| Correo | proveedor real (Brevo) | `EMAIL_PROVIDER=disabled`; `BREVO_API_KEY` existe solo en Production; `BREVO_WEBHOOK_SECRET` distinto | no se envía ningún correo |
| Build | `next build` | `next build` | el build no ejecuta migraciones ni toca bases de datos |

## Datos
Solo datos ficticios (`@example.com`), generados con un script idempotente con guarda de host (rechaza cualquier base distinta de la aislada):
- tenants: `demo-carga` (volumen alto), `demo-otro` (aislamiento entre tenants), `demo-limite` (20.001 clientes: límite de exportación), `demo-transf` (transferencias);
- usuarios con roles OWNER, ADMIN, STAFF y un OWNER de otro tenant.

## Reglas
- Las variables de este entorno se configuran **solo** en el contexto Deploy Previews.
- Nunca se copian datos reales ni se reutilizan credenciales de producción.
- Los contextos Branch deploys y Preview Server & Agent Runners no se usan en este flujo; si se activan, deben aislarse de la misma forma.
- Las credenciales temporales usadas para preparar el entorno se eliminan al terminar; no se versionan.
