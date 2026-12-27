# Publicación de la versión consolidada: migración, publicación y rollback

Esta versión (un único Pull Request) reúne: demo interactiva en `/demo` con recorrido guiado, verificación de transferencias desde la reserva, comprobante opcional y mejoras de uso en celular. **Nada de esto está publicado ni migrado.** Producción sigue en `main@e44a4af` con Auto Publishing bloqueado. Los pasos 2–4 los hacés vos (o me autorizás por escrito, uno por uno).

## 0. Qué cambia en producción
| Tema | Impacto |
|---|---|
| Base de datos | **1 migración nueva y aditiva**: `20261217000000_booking_receipts` (crea la tabla `booking_receipts` con RLS). No toca ni lee datos existentes. |
| Variables de entorno | **Ninguna obligatoria.** Opcional: `RECEIPT_S3_BUCKET` (bucket privado de comprobantes; ver `docs/COMPROBANTES.md`). |
| Infraestructura | Ninguna nueva. Los comprobantes van a PostgreSQL por defecto. |
| Netlify | Sin cambios de configuración. La demo se sirve desde la misma app (`/demo`), 100 % local en el navegador. |
| Contacto comercial de la demo | Sin definir (`COMMERCIAL_CONTACT_URL = null`): el botón no se muestra hasta que lo definas. |

## 1. Antes de publicar (checklist)
- [ ] El PR consolidado tiene `check` y `demo` en verde sobre el **último** commit y la vista previa de Netlify responde.
- [ ] Probaste la demo en la vista previa (reserva → transferencia → verificar desde la reserva → finanzas).
- [ ] Definiste (o decidiste dejar sin definir) el contacto comercial.
- [ ] Decidiste si los comprobantes van a PostgreSQL (por defecto) o a un bucket privado.
- [ ] Hay un respaldo reciente (`docs/RESPALDOS.md`).

## 2. Migración (primero la base, después el código)
La migración es compatible hacia atrás: el código viejo ignora la tabla nueva, así que se aplica **antes** del deploy y no hay ventana de inconsistencia.
1. Crear un punto de restauración en Neon (rama o *instant restore* del momento actual) y anotar la hora.
2. En tu terminal (no en Netlify): seguir `docs/NEON_NETLIFY.md` → `npm run db:migrate:prod` (conexión directa, pide escribir APLICAR, corre `migrate deploy` y verifica).
3. Verificar: `SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 3;` debe listar `20261217000000_booking_receipts`; `\d booking_receipts` debe mostrar RLS activo.
4. Borrar `MIGRATION_DATABASE_URL` de tu terminal.

## 3. Publicación
1. Fusionar el PR consolidado a `main` (vos; está protegida y requiere PR).
2. Con Auto Publishing bloqueado, Netlify construye el deploy pero **no lo publica**: revisalo en *Deploys* y recién entonces *Publish deploy*. No desbloquees Auto Publishing.
3. Humo en producción (5 min): iniciar sesión como dueño; abrir una reserva; abrir Transferencias; abrir `/demo`; hacer una reserva de prueba **solo si lo autorizás** (crea datos reales).

## 4. Rollback
| Situación | Qué hacer |
|---|---|
| El deploy nuevo falla o se comporta mal | Netlify → *Deploys* → el deploy anterior (`e44a4af`) → *Publish deploy*. Es inmediato y no toca la base. |
| Falla la migración | No continuar. Si quedó a medias: la migración corre en una transacción; revisar `_prisma_migrations`. Restaurar desde el punto del paso 2.1 solo si hubiera datos alterados (no los hay: solo crea una tabla). |
| Hay que deshacer la migración después de publicar | Primero hacer rollback del código (fila 1). Luego, solo si hace falta: `DROP TABLE booking_receipts;` (pierde los comprobantes ya adjuntados). Dejar la tabla es inofensivo. |
| Comprobantes en bucket privado con problemas | Quitar `RECEIPT_S3_BUCKET`: las lecturas de los ya guardados en el bucket dejan de funcionar hasta volver a ponerla; las nuevas vuelven a PostgreSQL. |

## 5. Forma de trabajo simplificada (para cambios futuros)
1. Rama nueva desde `main` (sin upstream) → cambios → commit.
2. `git push origin HEAD:refs/heads/<rama>` → abrir PR (borrador).
3. Esperar `check` y `demo` en verde; abrir la vista previa de Netlify.
4. Aprobación tuya → fusión → *Publish deploy* manual (sección 3).
Pruebas locales antes de empujar: `npm run test:demo` (demo), `npx vitest run --project unit --project integration` (con PostgreSQL local), `npm run test:e2e` (real).
