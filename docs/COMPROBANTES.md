# Comprobantes de transferencia: dónde se guardan y por qué

El jugador puede adjuntar (opcional) una imagen o un PDF al informar una transferencia. **No acredita el pago**: la verificación sigue siendo manual (`payments.verify`).

## Lo que se guarda (igual en ambos modos)
- Imágenes → WebP sin metadatos (EXIF/GPS), máx. 1800 px, objetivo ≈ 400 KB (una captura típica queda en 80–200 KB). PDF ≤ 1,5 MB, tal cual. Tope absoluto 2 MB. Un comprobante por reserva.
- El tipo se decide por la firma de los bytes. Aislado por complejo. Se entrega **solo** por `/panel/<slug>/reservas/<id>/comprobante` con `payments.read` (dueño, administrador, personal), `Cache-Control: private, no-store`, y queda auditado (`booking.receipt.viewed`).

## Dos lugares posibles para los bytes
| | A. PostgreSQL (hoy, por defecto) | B. Bucket privado de comprobantes (opcional) |
|---|---|---|
| Activación | nada que configurar | `RECEIPT_S3_BUCKET=<bucket privado>` (+ `IMAGE_STORAGE=object`) |
| Infraestructura nueva | ninguna | **un bucket más, privado, en el mismo proyecto de Supabase** y las mismas credenciales (no es un servicio nuevo, pero sí un cambio de infraestructura: requiere tu autorización) |
| Costo por GB-mes (precios públicos, verificar vigentes) | Neon: US$ 0,35 | Supabase Storage: US$ 0,021 tras 1 GB gratis (Pro: 100 GB incluidos). ≈ 16 veces menos |
| Privacidad | RLS por complejo en la tabla | bucket sin lectura pública; clave `receipts/<complejo>/<uuid>` y verificación del prefijo al leer; entrega solo a través de la app (nunca URL pública) |
| Escalabilidad | engorda la base: respaldos, restauración, ramas y consumo de `DB_STORAGE_LIMIT_MB` crecen con los archivos | la base solo guarda metadatos; el almacenamiento escala aparte |
| Mantenimiento | cero | un bucket más para respaldar (ver `docs/RESPALDOS.md`) |
| Riesgos | consumir el cupo gratuito de Neon antes de lo previsto | si el bucket falla, el jugador no puede adjuntar (nunca se cae a PostgreSQL en silencio; puede informar sin comprobante) |

**El bucket público actual de imágenes NO sirve para esto**: cualquiera con la URL leería el archivo. Por eso el modo B exige un bucket distinto (la configuración lo valida).

### Estimación de volumen (orientativa)
Complejo mediano: 400 reservas por transferencia al mes, 60 % con comprobante, ≈ 150 KB cada uno → ≈ 36 MB/mes ≈ 0,43 GB/año.
- 50 complejos: ≈ 21 GB/año. En PostgreSQL ≈ US$ 7,5/mes al cierre del primer año y creciendo (más respaldos/restauración más lentos); en bucket ≈ US$ 0,45/mes.
- Con 1–5 complejos (hoy) el impacto es de unos pocos MB por mes: PostgreSQL alcanza sin costo extra apreciable.

Neon también ofrece un "Object Storage" propio (US$ 0,023/GB-mes, 5 GB incluidos por proyecto): es otro servicio de otra función de producto; no se usa ni se evalúa más sin tu autorización.

## Recomendación
1. **Ahora**: seguir en PostgreSQL (modo A). Es seguro, privado y barato a la escala actual; ya hay compresión y topes.
2. **Cuando haya ≈ 10 complejos activos o la base supere ≈ 50 % del cupo**: pasar al modo B. Requiere (con tu autorización): crear el bucket privado en el proyecto Supabase existente y definir `RECEIPT_S3_BUCKET`. Los comprobantes ya guardados siguen leyéndose desde PostgreSQL; los nuevos van al bucket (no hace falta migrar).
3. Las alertas de consumo de `DB_STORAGE_LIMIT_MB` ya avisan al 70/85/95 %.

## Retención
- **No se borra nada automáticamente.** Los comprobantes son documentación financiera: se conservan mientras exista la reserva (y, en modo B, aun después de reemplazarlos: el objeto anterior queda en el bucket).
- Sugerencia de política (decisión comercial/legal tuya): conservar al menos el plazo de conservación contable aplicable al complejo (en Argentina, 10 años para libros y documentación contable: consultar a un contador) antes de pensar en archivar.
- Baja de un complejo: el borrado es una acción explícita del titular, no un efecto lateral. En modo A se eliminan con el complejo (cascada); en modo B los objetos requieren una limpieza manual por prefijo `receipts/<complejo>/`.
- Si más adelante se quiere archivar: mover comprobantes con más de N años a un bucket de archivo, sin tocar los metadatos.

## Crear el bucket privado en Supabase (sin costo adicional)

Requisitos: el proyecto Supabase que ya aloja el bucket público de imágenes (plan Free: 1 GB de archivos, 50 MB por archivo; los comprobantes pesan ≤ 2 MB).
No crea servicios nuevos ni modifica los buckets existentes.

1. Dashboard → Storage → **New bucket** → nombre `comprobantes` → **Public bucket: desactivado** (privado) → Create.
2. No crear políticas públicas: la app accede con las credenciales S3 existentes (servidor), nunca desde el navegador.
3. Variables del sitio (solo cuando se decida usarlo): `IMAGE_STORAGE=object` (ya requerido por las imágenes), `RECEIPT_S3_BUCKET=comprobantes`. Debe ser distinto de `S3_BUCKET`.
4. Verificar: informar una transferencia con comprobante en el Deploy Preview y comprobar que el objeto aparece bajo `receipts/<tenant>/…` y que `https://<proyecto>.supabase.co/storage/v1/object/public/comprobantes/...` devuelve 400/404.
5. Rollback: quitar `RECEIPT_S3_BUCKET` y redeployar; los comprobantes ya guardados en el bucket se conservan (la app solo deja de ofrecer los nuevos al bucket; los existentes en bucket requerirían la variable para leerse).
