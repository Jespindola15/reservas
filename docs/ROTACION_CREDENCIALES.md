# Rotación de credenciales expuestas

Guía para reemplazar las credenciales que se expusieron fuera de los canales seguros en noviembre de 2026.
**No contiene valores.** Cada nuevo valor se pega directamente en el panel del servicio correspondiente
(Netlify, GitHub, archivo local), nunca en un chat, ticket, captura ni commit.

Orden recomendado: de lo que menos impacto tiene a lo que más. Después de cada paso, verificá antes de seguir.

| # | Credencial | Dónde se usa en TURNUP | Impacto de rotarla |
| --- | --- | --- | --- |
| 1 | Claves secretas de Supabase (`sb_secret_…`, dos) | En ningún lado: TURNUP usa claves S3 de Storage, no la API de Supabase | Ninguno |
| 2 | Clave S3 anterior de Supabase Storage («netlify») | Netlify: `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (subida de imágenes) | Subidas de imágenes fallan hasta cargar la nueva |
| 3 | Contraseña del superadministrador | Ingreso a /admin (con 2FA) | Ninguno para los complejos |
| 4 | Clave de la API de Neon | Solo tu PC: `.turnup-secrets/neon-api-key.txt` (ramas de respaldo antes de migrar) | Ninguno en producción |
| — | `BETTER_AUTH_SECRET` | Sesiones, tokens y **enlaces privados de reservas** | **No rotar en esta etapa** (ver al final) |

## 1. Claves secretas de Supabase (`sb_secret_…`)

1. Supabase → proyecto de TURNUP → **Project Settings → API Keys**.
2. En **Secret keys**, revocá (Delete / Revoke) las dos claves que se pegaron en el chat. Si alguna integración
   tuya fuera de TURNUP la usa, creá una nueva antes de revocar y actualizala ahí.
3. Verificación: TURNUP no cambia; `https://turn-up-sn.netlify.app/api/health` sigue respondiendo `ok`.

## 2. Clave S3 de Supabase Storage

1. Supabase → **Storage → S3 Connection → Access keys → New access key**. Nombre sugerido: `netlify-2026-12`.
2. Copiá el *Access key ID* y el *Secret access key* (el secreto se muestra una sola vez).
3. Netlify → sitio `turn-up-sn` → **Site configuration → Environment variables**:
   reemplazá `S3_ACCESS_KEY_ID` y `S3_SECRET_ACCESS_KEY` (marcá el secreto como *secret*).
4. Netlify → **Deploys → Trigger deploy → Deploy site** (las variables se leen al desplegar).
5. Verificá subiendo una foto de prueba en el complejo de prueba (Página y fotos → Galería) y borrándola.
6. Recién entonces, en Supabase, revocá la clave anterior («netlify»).
7. La clave `github-backup` de los respaldos **no** se expuso: no hace falta tocarla.

## 3. Contraseña del superadministrador

1. Entrá a `https://turn-up-sn.netlify.app/recuperar` con el email del superadmin y abrí el enlace del correo.
   Alternativa desde tu PC: `npm run admin:superadmin -- --reset-password`.
2. Elegí una contraseña nueva de gestor de contraseñas (16+ caracteres).
3. Ingresá a /admin con la nueva contraseña y el código de 2FA.
4. Reemplazá el contenido de `.turnup-secrets/superadmin-password.txt` o, mejor, borrá ese archivo y guardala
   solo en tu gestor de contraseñas.

## 4. Clave de la API de Neon

1. Neon → **Account settings → API keys → Create new API key** (nombre: `turnup-migraciones-2026-12`).
2. Pegala en `.turnup-secrets/neon-api-key.txt` (ese archivo está fuera de git y nunca va en un ZIP).
3. Probá con `node scripts/ops/neon-safe-migrate.mjs --dry-run`: usa la clave para crear una rama aislada de
   prueba (no toca producción). Si la clave no sirve, falla al principio.
4. Revocá la clave anterior en la misma pantalla.

## `BETTER_AUTH_SECRET`: por qué no se rota ahora

No hay evidencia de que se haya expuesto. Si algún día se expone, rotarlo de golpe tiene dos efectos:

- **Cierra todas las sesiones** (dueños, personal, jugadores y superadmin) y anula enlaces de recuperación pendientes.
- **Invalida todos los enlaces privados de reservas ya enviados** (correos de confirmación, recordatorios,
  instrucciones de transferencia), porque el token se firma con ese secreto.

Propuesta de rotación segura (requiere una etapa con código, no se hace en B):

1. Agregar un secreto propio para los enlaces (`BOOKING_LINK_SECRET`) y verificar los enlaces con el secreto
   nuevo **y** con el anterior durante una ventana (por ejemplo, hasta que pasen los turnos ya reservados).
2. Firmar todos los enlaces nuevos con `BOOKING_LINK_SECRET`.
3. Recién entonces rotar `BETTER_AUTH_SECRET`, avisando a los complejos que deberán volver a iniciar sesión.

## Qué nunca va en un entregable

`.turnup-secrets/`, archivos `.env*` reales, `credenciales-locales.json` del entorno de prueba, cadenas de
conexión con contraseña, claves de API y capturas de pantallas de configuración con valores visibles.
