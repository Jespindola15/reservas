<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Reglas permanentes de Git (obligatorias)

Origen: ver `docs/INCIDENTE_PUSH_UPSTREAM.md`.

1. Toda rama nueva se crea **sin upstream**: `git switch -c <nombre> --no-track <base>` (o `git checkout -b <nombre> --no-track <base>`). Nunca `git switch -c <nombre> origin/main` a secas: eso deja a `origin/main` como upstream.
2. Antes de **cualquier** push se verifica el destino real: `git branch -vv`, `git config branch.<nombre>.remote`, `git config branch.<nombre>.merge` y `git remote -v`.
3. El primer push de una rama es siempre explícito: `git push -u origin <nombre>` (o `git push origin HEAD:refs/heads/<nombre>`). Nunca un `git push` sin argumentos en una rama sin verificar.
4. Se recomienda `git config push.default simple` y `git config push.autoSetupMerge false`.
5. Nada se commitea directamente en `main`: la documentación o las reglas van en una rama y su PR.
6. `main` está protegido con un ruleset de GitHub (PR obligatorio, sin force-push, sin borrado). No se debilita ni se elude.
7. No se hace merge, ni se desbloquea la publicación automática de Netlify, sin autorización explícita y por escrito del responsable.
