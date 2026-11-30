-- ============================================================
-- subareas_digital — sub-departamentos de Digital: PPD, SRD y OPC
-- (Erik, 30-nov-2026).
--
--   PPD · Programación Pauta Digital
--   SRD · Soporte Remoto Digital
--   OPC · Operación de Campo
--
-- Erik revisó las 123 filas de Digital del catálogo en un Excel
-- (revision_incidencias.xlsx) y las repartió en PPD, SRD, OPC o eliminar.
-- Ajustes que contestó el 30-nov-2026: #35 y #36 → SRD; #39 → OPC; #91 →
-- SRD; «Falta arte» de Digital en Biobox (#609–613) se elimina (Biobox ya
-- la tiene en Admin Comercial) y se agrega «Falta arte» de Admin Comercial
-- a Ecovallas Digital (copia de la #24 de Vía Verde); «Estructura dañada»
-- #138 se elimina (queda la #132 en OPC).
--
-- CÓMO, SIN AFECTAR LO DE HOY: el área sigue siendo «Digital» en todo
-- (permisos, avisos, SLA, indicadores, reasignaciones, Sheets, Aviso NUC y
-- auto-ruteo dependen de ella). El sub-departamento es un dato APARTE:
--   1. catalogo_incidencias.subarea (PPD/SRD/OPC) en las filas de Digital.
--   2. incidencias.subarea: la pone el trigger inc_set_subarea en cada alta
--      y cambio, según la falla (si el área responsable es Digital). Se
--      corrige corrigiendo la falla (Corrección), como decidió Erik.
--   3. usuario_roles.subarea (null = todo Digital) para los técnicos de
--      Digital. Filtra como la zona: ver y editar (RLS de reparación),
--      avisos (destinatarios_notif con p_subarea), chat (técnicos del área
--      y @área; quién escribe) y «Pasar a Op. Bio Box». Una incidencia sin
--      sub-departamento la ven todos los de Digital. Hoy nadie tiene
--      sub-departamento: nada cambia hasta asignarlos en Usuarios.
--
-- Las filas que se eliminan no las usa nada más (sin llaves foráneas; las
-- palabras y equivalencias de la app Biobox apuntan a otras fallas). Solo
-- la #138 («Estructura dañada») tiene una incidencia abierta, y sigue con
-- OPC por la #132, que se queda. El historial guarda el nombre, no el id.
--
-- Revisada por revisor-rls el 30-nov-2026; se agregaron sus ajustes:
-- mi_subarea_cubre tan amplia como la política (técnico sin departamento o
-- unidad vacía = todas), CHECK del rol (solo técnico de Digital), CHECK del
-- catálogo (toda fila de Digital con sub-departamento) y reasign_ins (el
-- técnico solo pide reasignación de lo que ve).
--
-- Los cambios a funciones vivas van como PARCHES con conteo exacto (ver
-- 20261124164247_zonas_metro_foranea). Si algo cambió, aborta completa.
-- ============================================================

set local lock_timeout = '5s';

-- ── 1. Catálogo ─────────────────────────────────────────────────────────
alter table public.catalogo_incidencias
  add column if not exists subarea text;
comment on column public.catalogo_incidencias.subarea is
  'Sub-departamento de Digital: PPD (Programación Pauta Digital), SRD (Soporte Remoto Digital) u OPC (Operación de Campo). Solo en filas de Digital (30-nov-2026).';

do $catalogo$
declare
  v_ppd int[] := '{9,22,89,90,144,145,313,314,366,367,419,420,431,444,514,515,569,570,582,583,584,585,586,587,588}';
  v_srd int[] := '{10,20,21,34,35,36,38,91,94,95,96,140,146,147,148,149,151,152,315,318,319,320,368,371,372,373,421,424,425,426,432,442,443,456,457,458,460,516,519,520,521,571,574,575,576}';
  v_opc int[] := '{37,39,40,132,137,141,142,143,459,461,462}';
  v_eli int[] := '{12,23,41,42,44,46,92,98,134,135,136,138,150,153,155,156,316,322,369,375,422,428,434,445,463,464,466,468,517,523,572,578,589,590,591,592,593,609,610,611,612,613}';
  n int;
begin
  -- Que hoy sean exactamente las 123 filas de Digital, ni una más.
  select count(*) into n from catalogo_incidencias where area = 'Digital';
  if n <> 123 then
    raise exception 'Catálogo: se esperaban 123 filas de Digital y hay %. Cambió; revisar.', n;
  end if;
  select count(*) into n from catalogo_incidencias
   where area = 'Digital' and id = any (v_ppd || v_srd || v_opc || v_eli);
  if n <> 123 then
    raise exception 'Catálogo: la clasificación cubre % de las 123 filas de Digital.', n;
  end if;

  update catalogo_incidencias set subarea = 'PPD' where area = 'Digital' and id = any (v_ppd);
  get diagnostics n = row_count;
  if n <> 25 then raise exception 'PPD: % filas, se esperaban 25.', n; end if;

  update catalogo_incidencias set subarea = 'SRD' where area = 'Digital' and id = any (v_srd);
  get diagnostics n = row_count;
  if n <> 45 then raise exception 'SRD: % filas, se esperaban 45.', n; end if;

  update catalogo_incidencias set subarea = 'OPC' where area = 'Digital' and id = any (v_opc);
  get diagnostics n = row_count;
  if n <> 11 then raise exception 'OPC: % filas, se esperaban 11.', n; end if;

  delete from catalogo_incidencias where area = 'Digital' and id = any (v_eli);
  get diagnostics n = row_count;
  if n <> 42 then raise exception 'Eliminar: % filas, se esperaban 42.', n; end if;

  if exists (select 1 from catalogo_incidencias where area = 'Digital' and subarea is null) then
    raise exception 'Quedó una fila de Digital sin sub-departamento.';
  end if;

  -- «Falta arte» (Admin Comercial) también para Ecovallas Digital: copia de
  -- la #24 (Vía Verde, Columna), solo cambian unidad y mueble.
  insert into catalogo_incidencias
    (id, unidad_negocio, tipo_mueble, area, area_resp_code, detalle,
     origen, tipo, afectacion, impacto, sla)
  select (select max(id) + 1 from catalogo_incidencias),
         'Ecovallas', 'Ecovallas Digital', c.area, c.area_resp_code, c.detalle,
         c.origen, c.tipo, c.afectacion, c.impacto, c.sla
    from catalogo_incidencias c
   where c.id = 24 and c.detalle = 'Falta arte' and c.area = 'Admin Comercial'
     and not exists (select 1 from catalogo_incidencias x
                      where x.unidad_negocio = 'Ecovallas' and x.tipo_mueble = 'Ecovallas Digital'
                        and lower(x.detalle) = 'falta arte');
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Falta arte en Ecovallas Digital: % filas, se esperaba 1.', n; end if;
end
$catalogo$;

-- Toda fila de Digital con sub-departamento, y solo ellas (revisor-rls): una
-- falla nueva de Digital sin clasificar no entra.
alter table public.catalogo_incidencias
  drop constraint if exists catalogo_incidencias_subarea_chk;
alter table public.catalogo_incidencias
  add constraint catalogo_incidencias_subarea_chk
  check ((area is not distinct from 'Digital' and subarea in ('PPD', 'SRD', 'OPC'))
         or (area is distinct from 'Digital' and subarea is null));

-- ── 2. Sub-departamento de una falla ────────────────────────────────────
-- La fila de Digital de esa unidad y mueble; si no, cualquier fila de
-- Digital con ese nombre; si no, las dos fallas que solo existen en el árbol
-- de Digital (Erik, 30-nov-2026). Fuera de Digital, null.
create or replace function public.subarea_digital(p_area text, p_unidad text, p_mueble text, p_falla text)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when lower(btrim(coalesce(p_area, ''))) <> 'digital'
      or nullif(btrim(coalesce(p_falla, '')), '') is null then null
    else coalesce(
      (select c.subarea from public.catalogo_incidencias c
        where c.area = 'Digital' and c.subarea is not null
          and lower(btrim(c.unidad_negocio)) = lower(btrim(coalesce(p_unidad, '')))
          and c.tipo_mueble is not distinct from p_mueble
          and lower(btrim(c.detalle)) = lower(btrim(p_falla))
        order by c.id limit 1),
      (select c.subarea from public.catalogo_incidencias c
        where c.area = 'Digital' and c.subarea is not null
          and lower(btrim(c.detalle)) = lower(btrim(p_falla))
        order by c.id limit 1),
      case lower(btrim(p_falla))
        when 'pantalla en negro' then 'SRD'
        when 'estructura con publicidad' then 'OPC'
      end)
  end
$$;

revoke all on function public.subarea_digital(text, text, text, text) from public, anon;
grant execute on function public.subarea_digital(text, text, text, text) to authenticated, service_role;

-- ── 3. Incidencias ──────────────────────────────────────────────────────
alter table public.incidencias
  add column if not exists subarea text;
alter table public.incidencias
  drop constraint if exists incidencias_subarea_chk;
alter table public.incidencias
  add constraint incidencias_subarea_chk check (subarea is null or subarea in ('PPD', 'SRD', 'OPC'));
comment on column public.incidencias.subarea is
  'Sub-departamento de Digital según la falla (PPD/SRD/OPC). Lo pone el trigger inc_set_subarea (30-nov-2026).';

-- Las que ya existen, sin los triggers de usuario (no es un cambio de la
-- incidencia: ni avisos, ni historial, ni Sheets).
alter table public.incidencias disable trigger user;
update public.incidencias i
   set subarea = public.subarea_digital(i.area_responsable, i.unidad_negocio, i.tipo_mueble, i.nombre_incidencia)
 where i.subarea is distinct from public.subarea_digital(i.area_responsable, i.unidad_negocio, i.tipo_mueble, i.nombre_incidencia);
alter table public.incidencias enable trigger user;

create or replace function public.inc_set_subarea()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.subarea := public.subarea_digital(new.area_responsable, new.unidad_negocio, new.tipo_mueble, new.nombre_incidencia);
  return new;
end
$$;

drop trigger if exists inc_set_subarea on public.incidencias;
create trigger inc_set_subarea
  before insert or update on public.incidencias
  for each row execute function public.inc_set_subarea();

revoke all on function public.inc_set_subarea() from public, anon, authenticated;

-- ── 4. Rol del técnico ──────────────────────────────────────────────────
alter table public.usuario_roles
  add column if not exists subarea text;
alter table public.usuario_roles
  drop constraint if exists usuario_roles_subarea_chk;
alter table public.usuario_roles
  add constraint usuario_roles_subarea_chk
  check (subarea is null
         or (subarea in ('PPD', 'SRD', 'OPC') and rol = 'reparacion'::app_role and departamento = 'Digital'));
comment on column public.usuario_roles.subarea is
  'Sub-departamento de Digital que cubre el técnico (PPD/SRD/OPC); null = todo Digital (30-nov-2026).';

-- ¿Alguno de mis roles de reparación cubre este sub-departamento? Solo
-- filtra si el área efectiva es Digital y la incidencia lo trae.
create or replace function public.mi_subarea_cubre(p_unidad text, p_area text, p_subarea text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select lower(btrim(coalesce(p_area, ''))) <> 'digital'
      or p_subarea is null
      or exists (
        select 1
          from usuario_roles ur
         where lower(ur.usuario_email) = lower((select auth_email()))
           and ur.rol = 'reparacion'::app_role
           -- Sin departamento o sin unidad = todas, como inc_sel_reparacion.
           and (nullif(btrim(ur.departamento), '') is null or lower(btrim(ur.departamento)) = 'digital')
           and (nullif(btrim(ur.unidad_negocio), '') is null
                or lower(btrim(ur.unidad_negocio)) = lower(btrim(coalesce(p_unidad, ''))))
           and (ur.subarea is null or ur.subarea = p_subarea)
      )
$$;

revoke all on function public.mi_subarea_cubre(text, text, text) from public, anon;
grant execute on function public.mi_subarea_cubre(text, text, text) to authenticated, service_role;

-- ── 5. destinatarios_notif con sub-departamento ─────────────────────────
-- Igual que el de zonas (20261124164247) más p_subarea: solo filtra cuando
-- el área del aviso es Digital. Las llamadas de 3 a 5 argumentos siguen igual.
drop function if exists public.destinatarios_notif(app_role, text, text, text, text);

create or replace function public.destinatarios_notif(
  p_rol app_role,
  p_unidad text,
  p_area text,
  p_medio text default null,
  p_zona text default null,
  p_subarea text default null
)
returns setof text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v text[];
begin
  -- 1) A quien le toca. `unidad_negocio is null` = todas las unidades;
  --    `departamento is null` = todas las áreas; `medio is null` (en el rol
  --    o en la incidencia) = ambos medios. El medio solo existe en el rol
  --    de validador; en los demás roles viene null y no filtra.
  --    CAMBIO (4-nov-2026): igualdad sin mayúsculas, no ilike (patrón).
  --    CAMBIO (24-nov-2026): `zona is null` = metro y foránea.
  --    CAMBIO (30-nov-2026): en Digital, `subarea is null` = todo Digital.
  select array_agg(distinct lower(ur.usuario_email)) into v
  from usuario_roles ur
  where ur.rol = p_rol
    and (ur.unidad_negocio is null or lower(ur.unidad_negocio) = lower(p_unidad))
    and (p_area is null
         or ur.departamento is null
         or lower(ur.departamento) = lower(p_area))
    and (p_medio is null
         or ur.medio is null
         or lower(ur.medio) = lower(p_medio))
    and (p_zona is null
         or ur.zona is null
         or ur.zona = p_zona)
    and (p_subarea is null
         or lower(coalesce(p_area, '')) <> 'digital'
         or ur.subarea is null
         or ur.subarea = p_subarea);

  -- 2) Respaldo: coordinadores de la unidad.
  if v is null or array_length(v, 1) is null then
    select array_agg(distinct lower(ur.usuario_email)) into v
    from usuario_roles ur
    where ur.rol = 'coordinador'::app_role
      and (ur.unidad_negocio is null or lower(ur.unidad_negocio) = lower(p_unidad));
  end if;

  -- 3) Última red: managers.
  if v is null or array_length(v, 1) is null then
    select array_agg(distinct lower(ur.usuario_email)) into v
    from usuario_roles ur
    where ur.rol = 'manager'::app_role;
  end if;

  return query select unnest(coalesce(v, '{}'::text[]));
end $function$;

revoke all on function public.destinatarios_notif(app_role, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.destinatarios_notif(app_role, text, text, text, text, text) to service_role;

-- ── 6. Parches a las funciones vivas ────────────────────────────────────
do $parches$
declare
  f      record;
  p      record;
  v_def  text;
  v_hay  int;
begin
  create temp table _parches (
    orden int, fn text, viejo text, nuevo text, veces int
  ) on commit drop;

  insert into _parches values
  -- Avisos a técnicos: pasan el sub-departamento.
  (1, 'notificar_incidencia',
      '''reparacion''::app_role, new.unidad_negocio, new.area_responsable, null, new.zona) d',
      '''reparacion''::app_role, new.unidad_negocio, new.area_responsable, null, new.zona, new.subarea) d', 2),
  (1, 'notificar_area_asignada',
      '''reparacion''::app_role, new.unidad_negocio, new.assigned_area, null, new.zona) d',
      '''reparacion''::app_role, new.unidad_negocio, new.assigned_area, null, new.zona, new.subarea) d', 1),
  (1, 'notificar_correccion_area',
      '''reparacion''::app_role, new.unidad_negocio, new.area_responsable, null, new.zona) d',
      '''reparacion''::app_role, new.unidad_negocio, new.area_responsable, null, new.zona, new.subarea) d', 1),
  (1, 'notificar_reasignacion_aprobada',
      '''reparacion''::app_role, new.unidad_negocio, new.area_responsable, null, new.zona) d',
      '''reparacion''::app_role, new.unidad_negocio, new.area_responsable, null, new.zona, new.subarea) d', 1),
  -- Chat: «ya contestó alguien del área», técnicos del área y @área.
  (1, 'notificar_chat',
      E'and lower(trim(ur.departamento)) = lower(trim(area_efectiva))\n     and (ur.zona is null or ur.zona = inc.zona)',
      E'and lower(trim(ur.departamento)) = lower(trim(area_efectiva))\n     and (ur.zona is null or ur.zona = inc.zona)\n     and (lower(trim(area_efectiva)) <> ''digital'' or inc.subarea is null or ur.subarea is null or ur.subarea = inc.subarea)', 1),
  (2, 'notificar_chat',
      E'or lower(trim(ur.departamento)) = lower(trim(area_efectiva)))\n                  and (ur.zona is null or ur.zona = inc.zona)',
      E'or lower(trim(ur.departamento)) = lower(trim(area_efectiva)))\n                  and (ur.zona is null or ur.zona = inc.zona)\n                  and (lower(trim(coalesce(area_efectiva, ''''))) <> ''digital'' or inc.subarea is null or ur.subarea is null or ur.subarea = inc.subarea)', 1),
  (3, 'notificar_chat',
      E'and lower(trim(ur.departamento)) = lower(p.area)\n       and (ur.zona is null or ur.zona = inc.zona)',
      E'and lower(trim(ur.departamento)) = lower(p.area)\n       and (ur.zona is null or ur.zona = inc.zona)\n       and (lower(p.area) <> ''digital'' or inc.subarea is null or ur.subarea is null or ur.subarea = inc.subarea)', 1),
  -- Quién escribe en el chat (técnico de su área).
  (1, 'puede_escribir_chat',
      'and mi_zona_cubre(''reparacion''::app_role, i.unidad_negocio, i.zona))',
      'and mi_zona_cubre(''reparacion''::app_role, i.unidad_negocio, i.zona)
            and mi_subarea_cubre(i.unidad_negocio, coalesce(i.assigned_area, i.area_responsable), i.subarea))', 1),
  -- «Pasar a Op. Bio Box»: el técnico de Digital de ese sub-departamento.
  (1, 'inc_pasar_a_op_biobox',
      E'and btrim(ur.departamento) ilike v_area\n       and (ur.zona is null or ur.zona = v_i.zona)',
      E'and btrim(ur.departamento) ilike v_area\n       and (ur.zona is null or ur.zona = v_i.zona)\n       and (lower(v_area) <> ''digital'' or v_i.subarea is null or ur.subarea is null or ur.subarea = v_i.subarea)', 1);

  for f in select distinct fn from _parches loop
    select pg_get_functiondef(x.oid) into v_def
      from pg_proc x join pg_namespace n on n.oid = x.pronamespace
     where n.nspname = 'public' and x.proname = f.fn;
    if v_def is null then
      raise exception 'No existe public.%', f.fn;
    end if;
    if (select count(*) from pg_proc x join pg_namespace n on n.oid = x.pronamespace
         where n.nspname = 'public' and x.proname = f.fn) <> 1 then
      raise exception 'public.% tiene más de una versión: revisar antes de aplicar.', f.fn;
    end if;

    for p in select * from _parches where fn = f.fn order by orden loop
      v_hay := (length(v_def) - length(replace(v_def, p.viejo, ''))) / length(p.viejo);
      if v_hay <> p.veces then
        raise exception 'public.%: el texto «%» aparece % vez(es), se esperaban %. Cambió en producción; revisar.',
          f.fn, p.viejo, v_hay, p.veces;
      end if;
      v_def := replace(v_def, p.viejo, p.nuevo);
    end loop;

    execute v_def;
  end loop;
end
$parches$;

-- ── 7. Políticas de reparación ──────────────────────────────────────────
do $politicas$
declare
  q text;
  c text;
begin
  select qual, with_check into q, c from pg_policies
   where schemaname = 'public' and tablename = 'incidencias' and policyname = 'inc_sel_reparacion';
  if q is null or c is not null or q not like '%mi_zona_cubre%' or q like '%mi_subarea_cubre%' then
    raise exception 'inc_sel_reparacion no es la esperada.';
  end if;
  execute format('alter policy inc_sel_reparacion on public.incidencias using ((%s) AND mi_subarea_cubre(unidad_negocio, COALESCE(assigned_area, area_responsable), subarea))', q);

  select qual, with_check into q, c from pg_policies
   where schemaname = 'public' and tablename = 'incidencias' and policyname = 'inc_upd_reparacion';
  if q is null or c is not null or q not like '%mi_zona_cubre%' or q like '%mi_subarea_cubre%' then
    raise exception 'inc_upd_reparacion no es la esperada.';
  end if;
  execute format('alter policy inc_upd_reparacion on public.incidencias using ((%s) AND mi_subarea_cubre(unidad_negocio, COALESCE(assigned_area, area_responsable), subarea))', q);
end
$politicas$;

-- ── 8. Reasignaciones: el técnico solo pide las de lo que ve ─────────────
-- (revisor-rls, ya existía: reasign_ins aceptaba cualquier record_id y
-- reasign_valida_datos completa los datos aunque el técnico no la vea). La
-- subconsulta corre con su RLS: hereda área, zona y sub-departamento.
alter policy reasign_ins on public.reasignaciones
  with check (tiene_rol('manager'::app_role)
              or tiene_rol('validador'::app_role)
              or (tiene_rol('reparacion'::app_role)
                  and exists (select 1 from public.incidencias i
                               where i.record_id = reasignaciones.record_id)));
