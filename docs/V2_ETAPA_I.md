# V2 etapa I — Infraestructura, rendimiento y escalabilidad

Fecha: 30/11/2026. Todo lo medido se hizo en local, con una base aislada (`reservas_load`). Nada se ejecutó contra producción.

## Medido (base aislada con 100 complejos)

Datos: 500 canchas, 40.000 clientes, 483.555 reservas (90 días pasados y 30 futuros), 554.667 pagos.
Ocupan 517 MB, unos 1,1 KB por reserva contando asignaciones, pagos e índices.

- **Consultas** (servidor, PostgreSQL local, pool de 3, p50):
  - seguimiento 6 ms;
  - disponibilidad 27 ms;
  - inicio del panel 29 ms;
  - calendario 18 ms;
  - finanzas 45 ms;
  - estadísticas 162 ms;
  - clientes 58 ms (28 ms con el índice propuesto);
  - ficha de cliente 48 ms (11 ms con el índice propuesto).
- **Sentencias por pantalla:** entre 6 y 26, contando BEGIN, contexto y COMMIT. No hay N+1, salvo Explorar con fecha: 576 sentencias, ahora en caché 2 minutos.
- **Lectura HTTP** (un solo proceso `next start`, sin errores):
  - mezcla de lectura: 56 pedidos/s con concurrencia 5 (p95 140 ms); 66 pedidos/s con concurrencia 20–50, donde el límite es la CPU de un proceso;
  - solo seguimiento: 114 pedidos/s.
- **Escritura concurrente:**
  - 100 pedidos simultáneos por el mismo turno: 1 creado (201) y 99 rechazados (409), sin duplicados;
  - 200 reservas simultáneas a turnos distintos: 200 creadas, sin errores.
- **Visita real:**
  - página de un complejo: 25 pedidos (12 dinámicos), 253 KB la primera vez y 13 KB la siguiente;
  - seguimiento privado: 14 pedidos, 226 KB;
  - cada «Actualizar»: 2 pedidos y unos 9 KB.

Para reproducirlo: `scripts/load/seed.sql` (como superusuario sobre una copia de `reservas_test`) y `scripts/load/http.mjs reads|contention`, con un `next start` apuntado a esa base.

## Configuración de producción (Netlify)

- `AUTH_CLIENT_IP_HEADER=x-nf-client-connection-ip`: es la única cabecera de IP que Netlify se compromete a mantener, y la que ya está cargada. **No** cargar `TRUST_PROXY_HOPS`. `X-Forwarded-For` se puede manipular desde el navegador.
- `DATABASE_URL` por el pooler de Neon (host con `-pooler`) y `DB_POOL_MAX=3` (ya cargadas).
- Imágenes: `IMAGE_STORAGE=object` y las variables `S3_*` según `docs/IMAGENES.md`. Sin ellas, en producción toda subida se rechaza con `IMAGE_STORAGE_REQUIRED`.

## Migración pendiente de F (`20261215000000_message_templates_events`)

Es aditiva: solo crea dos tablas. El código anterior sigue funcionando con el esquema nuevo. El orden es migrar primero y desplegar después.

1. En tu PC, en la carpeta del proyecto, con la API key temporal de Neon en `.turnup-secrets/neon-api-key.txt`:
   `node scripts/ops/neon-safe-migrate.mjs --dry-run`. Crea una rama de prueba desde producción, aplica, verifica esquema, datos y RLS, y borra la rama.
2. Si sale todo OK: `node scripts/ops/neon-safe-migrate.mjs`. Crea la rama de respaldo `backup-…`, aplica en producción y vuelve a verificar.
3. Recién entonces, push y deploy en Netlify.
4. Revocar la API key de Neon.

Si algo falla:
- Antes del deploy: no hace falta revertir, porque el código en producción no usa las tablas nuevas.
- Para volver atrás: `DROP TABLE "message_events"; DROP TABLE "message_templates";`, o restaurar desde la rama de respaldo (`docs/ROLLBACK.md`).
- No se pierden datos: la migración no toca tablas existentes.
