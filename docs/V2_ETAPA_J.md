# V2 etapa J — Operar con planes gratuitos (USD 0)

Fecha: 30/11/2026. Lo **medido** se midió en local con builds de producción. Lo marcado **estimado** es un modelo y hay que validarlo con los paneles reales de cada proveedor.

## Límites gratuitos vigentes (consultados el 30/11/2026)

| Proveedor | Límite que importa | Qué pasa al superarlo |
|---|---|---|
| Netlify Free | 300 créditos/mes. Pedidos: 2 por cada 10.000. Cómputo: 10 por GB-hora. Transferencia: 20 por GB. Cada deploy a producción: 15 | **Pausa todos los sitios** hasta el mes siguiente |
| Neon Free | 100 CU-horas/mes por proyecto; mínimo 0,25 CU (≈ 400 h despierta); 1 GB; 5 GB de transferencia; se duerme a los 5 min | **Suspende la base** hasta el mes siguiente (TURNUP deja de funcionar). Sin alertas en Free |
| Brevo Free | 300 emails/día | No suspende. TURNUP prioriza lo crítico y aplaza o descarta el resto |
| Supabase Free | 1 GB de archivos; 5 GB de transferencia sin caché + 5 GB con caché; pausa tras 1 semana sin actividad | Imágenes no disponibles (el resto de TURNUP sigue). `storage-keepalive.yml` evita la pausa |
| GitHub Free | 2.000 min/mes de Actions (repositorio privado) | CI y respaldo dejan de correr |

## Reducciones aplicadas (medidas)

- **Precarga de enlaces desactivada** (`src/components/Link.tsx`). Pedidos dinámicos por carga de página:

  | Página | Antes | Ahora |
  |---|---|---|
  | Panel / Inicio | 52 | 1 |
  | Panel / Calendario | 60 | 1 |
  | Panel / Reservas | 36 | 1 |
  | Panel / Clientes | 31 | 1 |
  | Página pública del complejo | 12 | 2 |
  | Seguimiento privado | 3 | 1 |

  Cada pedido dinámico es una función de Netlify y casi siempre consultas a Neon.
- **Tarea programada:**
  - antes: cada 30 min las 24 h (48 por día, ≈ 30 CU-h/mes aun sin uso);
  - ahora: cada hora y sin ejecuciones de 02:00 a 06:59 (19 por día, ≈ 12 CU-h en el peor caso);
  - el resumen diario sale en la primera ejecución a partir de su hora, una sola vez;
  - el aviso de transferencia por vencer se manda con 75 min de margen.
- **Sondeo del panel:** de 60 s a 3 min, y se corta tras 10 min sin actividad en lugar de 20. Al volver a la pestaña consulta en el momento.
- **Explorar con fecha:** caché de 2 min (etapa I).
- **Deploys:** `netlify.toml` omite el build si solo cambian `docs/`, `tests/`, `scripts/`, `.github/`, `capturas/` o `*.md`. Verificado con `git diff --quiet`.
- **Emails:**
  - recordatorios de 24 h y 2 h configurables por separado (sin migración: `reminder_hours_before` 0/1/2/3);
  - avisos al dueño silenciables por tipo y resumen diario opcional (ya existían);
  - sin duplicados: clave de deduplicación por evento y por horario;
  - cerca del cupo diario sale primero lo crítico (confirmaciones, datos de transferencia, contraseñas).
- **Índice** `bookings(tenant_id, customer_id, starts_at)`, migración `20261216000000_bookings_customer_index`. Aplicado solo en las bases aisladas.

## Consumo estimado por complejo y por mes

Calculado con las cantidades de pedidos medidas, suponiendo 250 ms por pedido dinámico con 1 GB de memoria.

| Uso | Reservas/día | Panel abierto | Créditos Netlify | Emails/día (con valores por defecto → reducidos*) |
|---|---|---|---|---|
| Bajo | 8 | 1 persona, 3 h | ~13 | 22 → 14 |
| Medio | 20 | 2 personas, 6 h | ~31 | 55 → 35 |
| Alto | 40 | 2 personas, 10 h | ~65 | 110 → 70 |

\* «Reducidos»: recordatorio de 2 h apagado y aviso al dueño por cada reserva silenciado. Los avisos de transferencia y de aprobación siguen.

Reserva fija de Netlify: 60 créditos para unos 4 deploys por mes, más 30 de margen.

## Capacidad gratuita estimada (complejos activos)

| Uso | Netlify | Neon (CU-h) | Brevo (reducido) | Supabase |
|---|---|---|---|---|
| Bajo | ~16 | ~6–8 | ~20 | 25+ |
| Medio | ~6–7 | **~4–6** | ~8 | 25+ |
| Alto | ~3 | ~3–4 | ~4 | 20+ |

Neon es el límite real. La base queda despierta mientras haya cualquier pedido en los últimos 5 minutos. Con varios complejos en horario comercial está despierta unas 14–16 h por día, y el plan da unas 13. Hay **riesgo real de suspensión antes de los 10 complejos**.

## Alternativas gratuitas (propuestas, no ejecutadas)

1. **Base en Supabase Free (Postgres):**
   - no mide horas de cómputo, ni hay pausa mientras haya uso; 500 MB alcanzan para unas 400 mil reservas;
   - crear el proyecto en `us-east-1`, cerca de Netlify, para no sumar latencia;
   - entra en el límite de 2 proyectos activos: el proyecto de imágenes y el de la base, o uno solo con ambos;
   - requiere migrar datos, roles y RLS con ventana de corte. Es la opción recomendada si Neon llega al 70 %.
2. **VM gratuita (Oracle Cloud Always Free):** Next.js y PostgreSQL propios, sin cupos medidos. Pero exige administrar servidor, TLS, parches y respaldos. Solo si sobra tiempo de operación.
3. **No sirven:** Vercel Hobby (prohíbe uso comercial), Render Free (se duerme 15 min; arranques de 30–60 s) y Cloudflare Workers Free (10 ms de CPU por pedido; el render de Next.js lo supera).

## Alertas de consumo (70 / 85 / 95 %)

- **Automáticas en TURNUP:**
  - emails del día: al enviar;
  - base de datos (`DB_STORAGE_LIMIT_MB=1024`): una vez por hora como mucho;
  - imágenes (`IMAGE_STORAGE_QUOTA_MB=1024`): una vez por hora como mucho;
  - llegan por email al superadmin, como aviso en el panel y por `ALERT_WEBHOOK_URL` si se configura (por ejemplo, un webhook gratuito de Discord o Slack).
- **Manuales (los proveedores no lo exponen sin claves de API con acceso total):**
  - todos los lunes: Neon → Usage (CU-horas del mes) y Netlify → Usage (créditos del mes);
  - umbrales: 70 % = preparar alternativa; 85 % = reducir avisos y deploys; 95 % = decidir cambio de plan o de proveedor.
  - Si Netlify ofrece notificaciones de uso de créditos en su panel, activarlas.

## Checklist de producción (en este orden; nada de esto se ejecutó)

1. **Respaldo previo:**
   - confirmar que `backup.yml` terminó OK en GitHub Actions;
   - restaurar una copia con tu clave privada en tu PC (`scripts/ops/restore-test.sh`).
2. **Migraciones pendientes** (aditivas):
   - `20261215000000_message_templates_events` (F);
   - `20261216000000_bookings_customer_index` (J);
   - `node scripts/ops/neon-safe-migrate.mjs --dry-run` y después sin `--dry-run`: crea una rama de respaldo, aplica y verifica;
   - revocar la clave de la API de Neon al terminar.
3. **Neon:** dejar la cantidad máxima de cómputo en 0,25 CU (Compute → Edit). El plan Free permite autoescalar hasta 2 CU, y eso gasta las CU-horas 8 veces más rápido.
4. **Netlify, variables:**
   - ya cargadas: `AUTH_CLIENT_IP_HEADER=x-nf-client-connection-ip`, `DB_POOL_MAX=3`, `DATABASE_URL` con `-pooler`;
   - imágenes: `IMAGE_STORAGE=object`, las `S3_*` e `IMAGE_PUBLIC_BASE_URL` (`docs/IMAGENES.md`);
   - opcional: `ALERT_WEBHOOK_URL`.
5. **Deploy:** un solo deploy con todas las etapas (15 créditos). Verificar en Logs → Functions que `expire-pending` corra a los :05 de cada hora.
6. **Credenciales:** rotación pendiente según `docs/ROTACION_CREDENCIALES.md` (Supabase, S3 y contraseña del superadmin). `BETTER_AUTH_SECRET` no se rota, porque invalidaría los enlaces privados.
7. **Prueba final:**
   - subir una foto de celular en un complejo de prueba;
   - hacer una reserva, informar una transferencia y aprobarla;
   - verificar el seguimiento privado y que llegue el correo.
