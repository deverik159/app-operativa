-- ============================================================
-- Quitar Fijación Externa y la conexión con la base de Mario
-- (Erik, 1-dic-2026: «no aporta nada, solo un recurso; ya no se ocupará»).
--
-- El módulo se borró de la app en el mismo cambio. Aquí se va todo lo que
-- solo existía para él:
--   - RPC public.marcar_fijacion_externa (security definer; escribía en la
--     base de Mario),
--   - vista public.vw_fijacion_externa (leía la tabla foránea),
--   - tabla foránea externo.fijacion y el esquema externo,
--   - mapeos de usuario (authenticated, postgres) y el servidor
--     servidor_externo,
--   - la extensión postgres_fdw (no queda ningún otro servidor que la use).
--
-- QUÉ NO SE TOCA: public.fijaciones, public.fijacion_evidencias y
-- public.fijacion_set_denorm() son de la fijación INTERNA (pendiente 9.2),
-- no de la conexión con Mario. Las incidencias del área «Fijación» siguen
-- en Incidencias como cualquier otra área.
--
-- Revisado el 1-dic-2026 en producción (solo lectura): ningún otro objeto,
-- función, vista ni trabajo de cron depende de la vista, de la tabla
-- foránea ni del servidor; en Storage no hay fotos bajo fijacion-externa/.
-- ============================================================

drop function if exists public.marcar_fijacion_externa(uuid, text, boolean, text);

drop view if exists public.vw_fijacion_externa;

drop foreign table if exists externo.fijacion;
drop schema if exists externo;

drop user mapping if exists for authenticated server servidor_externo;
drop user mapping if exists for postgres server servidor_externo;
drop server if exists servidor_externo;

drop extension if exists postgres_fdw;
