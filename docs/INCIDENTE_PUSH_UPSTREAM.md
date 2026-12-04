# Incidente: push a `main` por upstream heredado

## Qué pasó
- La rama `feat/exportaciones-fase2` se creó a partir de `origin/main` **con tracking automático**, por lo que su upstream quedó apuntando a `origin/main`.
- Un `git push` posterior, sin destino explícito, envió el commit `5a0a30f` directamente a `main`.
- Netlify (publicación automática activa) construyó y publicó ese commit en producción alrededor de las 22:02.

## Cómo se contuvo
- Se restauró producción al deploy anterior, `main@f746685`, y se **bloqueó** con "Lock published deploy" (la publicación automática queda detenida).
- No se reescribió historia, no se hizo force-push ni se borraron ramas.
- Se registró un informe de auditoría basado en evidencia.
- Se protegió `main` con un ruleset de GitHub (PR obligatorio, sin force-push, sin borrado) y se verificó que se aplica efectivamente con el plan actual.

## Causa raíz
Rama creada con tracking heredado de `origin/main` + `git push` sin destino explícito verificado.

## Regla permanente
Ver "Reglas permanentes de Git" en `AGENTS.md`. Resumen: ramas con `--no-track`, verificación del destino antes de cada push, primer push explícito con `-u origin <rama>`, nada directo a `main`.

## Estado de producción
Bloqueada en `f746685` hasta autorización explícita del responsable. No se publica, no se hace merge y no se desbloquea sin esa autorización.
