-- ============================================================
-- coordinadores_digital_subarea — los coordinadores de Digital también por
-- sub-departamento (Erik, 30-nov-2026; ver 20261130191620_subareas_digital).
--
-- Erik: separar a los coordinadores de Digital para que vean solo lo suyo
-- (PPD, SRD u OPC), y uno que vea todo Digital. Eligió:
--   · el coordinador de Digital ve SOLO Digital (antes, el que no tenía
--     unidad veía todas las áreas: hoy luna.ivan y reyes.alan);
--   · el Aviso NUC no cambia: todo coordinador de Digital lo sigue operando.
--
-- Qué cambia:
--   1. usuario_roles.subarea también para el coordinador de Digital.
--   2. inc_sel_coordinador por FILA de rol: la misma fila debe cubrir la
--      unidad (vacía = todas), el área (vacía = todas) y, en Digital, el
--      sub-departamento (vacío = todo Digital; incidencia sin
--      sub-departamento = la ven todos los de Digital).
--      Antes: con ninguna fila de coordinador con unidad, veía TODO sin
--      mirar el área; con alguna, solo las filas con unidad contaban.
--      Hoy eso solo cambia para los 2 coordinadores de Digital sin unidad;
--      los demás (con unidad) ven exactamente lo mismo.
--   El chat (puede_escribir_chat) no se toca: el coordinador solo escribe
--   en lo que la RLS le deja ver, así que hereda el cambio.
-- ============================================================

set local lock_timeout = '5s';

-- ── 1. Sub-departamento también en el coordinador de Digital ────────────
alter table public.usuario_roles
  drop constraint if exists usuario_roles_subarea_chk;
alter table public.usuario_roles
  add constraint usuario_roles_subarea_chk
  check (subarea is null
         or (subarea in ('PPD', 'SRD', 'OPC')
             and rol in ('reparacion'::app_role, 'coordinador'::app_role)
             and departamento = 'Digital'));
comment on column public.usuario_roles.subarea is
  'Sub-departamento de Digital del técnico o coordinador de Digital (PPD/SRD/OPC); null = todo Digital (30-nov-2026).';

-- ── 2. Lo que ve el coordinador ─────────────────────────────────────────
do $politica$
declare
  q text;
begin
  select qual into q from pg_policies
   where schemaname = 'public' and tablename = 'incidencias' and policyname = 'inc_sel_coordinador';
  -- Candado: la versión vista el 30-nov-2026 (md5 del texto de la política).
  if md5(coalesce(q, '')) <> '1bb14639036a9cd0ac577f715316e831' then
    raise exception 'inc_sel_coordinador cambió en producción (md5 %); revisar antes de aplicar.', md5(coalesce(q, ''));
  end if;
end
$politica$;

alter policy inc_sel_coordinador on public.incidencias
  using (
    (select tiene_rol('coordinador'::app_role))
    and exists (
      select 1
        from usuario_roles ur
       where lower(ur.usuario_email) = lower((select auth_email()))
         and ur.rol = 'coordinador'::app_role
         -- Unidad vacía = todas.
         and (nullif(btrim(ur.unidad_negocio), '') is null
              or lower(btrim(ur.unidad_negocio)) = lower(btrim(incidencias.unidad_negocio)))
         -- Área vacía = todas.
         and (nullif(btrim(ur.departamento), '') is null
              or lower(btrim(ur.departamento)) = lower(btrim(incidencias.area_responsable)))
         -- En Digital, el sub-departamento (vacío = todo Digital).
         and (ur.subarea is null
              or incidencias.subarea is null
              or ur.subarea = incidencias.subarea)
    )
  );
