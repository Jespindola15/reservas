# TURNUP V2 — Checklist de lanzamiento y operación con planes gratuitos

Presupuesto de infraestructura: USD 0. Nada de este documento se ejecutó en producción.

## 1. Antes del lanzamiento (en orden)

| # | Paso | Quién | Referencia |
|---|---|---|---|
| 1 | Confirmar que el respaldo semanal (`backup.yml`) terminó OK y **restaurar una copia** con tu clave privada en tu PC (`scripts/ops/restore-test.sh`) | Vos | `docs/RESPALDOS.md` |
| 2 | **Rotar credenciales pendientes:** claves de Supabase, clave S3 y contraseña del superadmin. `BETTER_AUTH_SECRET` **no** se rota, porque invalidaría los enlaces privados | Vos | `docs/ROTACION_CREDENCIALES.md` |
| 3 | **Migraciones** aditivas: `20261215000000_message_templates_events` (F) y `20261216000000_bookings_customer_index` (J). Ver el detalle debajo | Vos, con autorización | `docs/V2_ETAPA_I.md` |
| 4 | **Neon:** dejar el cómputo máximo en **0,25 CU** (Branch production → Compute → Edit) | Vos | — |
| 5 | **Netlify, variables:** `IMAGE_STORAGE=object`, las `S3_*` e `IMAGE_PUBLIC_BASE_URL`. Opcional: `ALERT_WEBHOOK_URL`. Confirmar `AUTH_CLIENT_IP_HEADER=x-nf-client-connection-ip`, `DB_POOL_MAX=3` y `DATABASE_URL` con `-pooler` | Vos | `docs/IMAGENES.md`, `docs/NEON_NETLIFY.md` |
| 6 | **Un solo deploy** con V2 completa: merge a `main` y push (15 créditos). Después, verificar que `expire-pending` corra a los :05 de cada hora | Vos | — |
| 7 | **Prueba en producción** con un complejo de prueba: subir una foto de celular, reservar, informar y aprobar una transferencia, revisar el seguimiento y los emails, cancelar. Después, archivar el complejo de prueba | Vos | `docs/comercial/ALTA_DE_CLIENTES.md` |
| 8 | Revocar cualquier clave temporal (API de Neon) | Vos | — |

Detalle del paso 3:
1. Con la API key de Neon en `.turnup-secrets/neon-api-key.txt`, correr `node scripts/ops/neon-safe-migrate.mjs --dry-run`.
2. Si sale todo OK, correr `node scripts/ops/neon-safe-migrate.mjs`: crea una rama de respaldo, aplica y verifica.
3. Recién después, el deploy (paso 6).

## 2. Control semanal (lunes, unos 10 minutos)

| Dónde | Qué mirar | Ritmo esperado* |
|---|---|---|
| Neon → Usage | CU-horas del mes (límite 100) | ≤ día del mes × 3,3 |
| Netlify → Usage | Créditos del mes (límite 300) | ≤ día del mes × 10 |
| Brevo → Estadísticas | Emails por día (límite 300) | Pico < 210 |
| Supabase → Usage | Almacenamiento (1 GB) y transferencia (5 + 5 GB) | < 70 % |
| GitHub → Actions | Último `backup.yml` y `storage-keepalive.yml` en verde | Semanal y cada 3 días |
| TURNUP `/admin/sistema` | Base (de 1 GB), imágenes, correos fallidos, tarea programada | Sin alertas |

\* Si el consumo va por encima de ese ritmo, se llega al límite antes de fin de mes.

TURNUP avisa solo al 70/85/95 % de tres cosas: los emails del día, el tamaño de la base y las imágenes. El aviso llega por email al superadmin, como aviso en el panel y por webhook, si se configura. Las CU-horas y los créditos no tienen aviso automático en los planes gratuitos.

## 3. Qué hacer antes de llegar al límite

| Nivel | Neon (CU-horas) | Netlify (créditos) | Brevo (emails) |
|---|---|---|---|
| **70 %** | Preparar la contingencia (`docs/CONTINGENCIA_POSTGRES.md`) y avisar a los complejos | Postergar deploys no urgentes | Pedir a los complejos que apaguen el recordatorio de 2 h |
| **85 %** | Pedir a los complejos que cierren el panel cuando no lo usan (el sondeo mantiene despierta la base) | Solo deploys de corrección | Silenciar avisos al dueño que no sean de transferencias |
| **95 %** | Decidir: ejecutar la contingencia, o aceptar la suspensión hasta el día 1 avisando a los clientes | Netlify pausa el sitio al 100 %: decidir antes | No suspende: TURNUP prioriza lo crítico y aplaza el resto |

Señal de reinversión: cuando haya ingresos, lo primero es Neon Launch (unos USD 14–16 por mes), y después Netlify Personal (USD 9).
