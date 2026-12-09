# Casa en orden (Cost-Ledger)

La app es `artifacts/economia-familiar`. Sin backend: `api-server`, `mockup-sandbox`, `lib/` y `replit.md` son plantilla de Replit sin uso.

- Planner: proyecto CEO.
- Typecheck: `pnpm --filter @workspace/economia-familiar run typecheck` (no hay tests).
- Publicar, solo si el usuario lo pide: `pnpm run build:pages`, commit del código y de `docs/`, push a `main`. `docs/` es el build en producción: no lo edites a mano.
- Los datos viven cifrados en el navegador del usuario: los campos nuevos deben ser compatibles con los ya guardados.
- Si cambias las columnas de movimientos, actualiza `lib/files.ts`, `lib/importar.ts` y el texto de la pestaña Exportar.
