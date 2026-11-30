-- ============================================================
-- chat_menciones_subareas — @Digital SRD, @Digital OPC y @Digital PPD en el
-- chat (Erik, 30-nov-2026; ver 20261130191620_subareas_digital).
--
-- Antes, la lista del @ ofrecía solo «@Digital» con todos los técnicos de
-- Digital de la unidad (13 en Ecovallas), aunque el aviso solo les llegaba a
-- los que cubren el sub-departamento de la incidencia.
--
--   1) chat_mencionables(): devuelve una columna más, `subarea`.
--      · «@Digital» cuenta solo a quien de verdad recibe la mención: su
--        sub-departamento cubre el de la incidencia (o no tiene) y su zona
--        cubre la de la incidencia. Las demás áreas también cuentan con la
--        zona, igual que el aviso.
--      · Nuevas: «@Digital SRD», «@Digital OPC», «@Digital PPD», una por
--        sub-departamento con técnicos en la unidad (subarea = 'SRD', …).
--        Solo los técnicos con ESE sub-departamento (no los de todo Digital).
--      · Las personas de Digital dicen su sub-departamento («Digital · SRD»).
--      · El número de técnicos ya no cuenta a quien escribe (no se avisa a sí
--        mismo).
--   2) notificar_chat: una mención de área puede traer `subarea`. Con ella,
--      solo los técnicos de Digital de ese sub-departamento (aunque la
--      incidencia sea de otro: para pedirle ayuda a otro equipo). Un valor
--      que no es PPD/SRD/OPC no menciona a nadie. Sin ella, como antes.
--      Quien queda mencionado por área ve el folio y escribe en él, como
--      siempre (chat_menciones).
--
-- Una app vieja con la función nueva ignora la columna y manda «@Digital
-- SRD» como «@Digital» (lo de antes). Una app nueva con la función vieja no
-- ve sub-departamentos. Aplicar antes de subir la app.
-- ============================================================

-- 1) Lista para elegir. Cambia el tipo de salida: drop y create.
drop function if exists public.chat_mencionables(text);

create function public.chat_mencionables(p_record_id text)
returns table(tipo text, clave text, nombre text, detalle text, subarea text)
language sql
stable security definer
set search_path to 'public'
as $function$
  with inc as (
    select i.unidad_negocio, i.zona, i.subarea
    from incidencias i
    where i.record_id = p_record_id
      and (select auth_email()) is not null
      and nullif(trim(i.unidad_negocio), '') is not null
      and (
        exists (
          select 1 from usuario_roles yo
          where lower(yo.usuario_email) = lower((select auth_email()))
            and yo.rol <> 'viewer'::app_role
            and (yo.unidad_negocio is null
                 or lower(yo.unidad_negocio) = lower(i.unidad_negocio))
        )
        or lower(i.captured_by) = lower((select auth_email()))
        or exists (
          select 1 from chat_menciones cm
          where cm.record_id = i.record_id
            and cm.email = lower((select auth_email()))
        )
      )
  ),
  roles as (
    select lower(ur.usuario_email) as email, ur.rol, ur.departamento,
           ur.subarea, ur.zona
    from usuario_roles ur, inc
    where ur.rol <> 'viewer'::app_role
      and (ur.unidad_negocio is null
           or lower(ur.unidad_negocio) = lower(inc.unidad_negocio))
  )
  select 'persona'::text,
         r.email,
         coalesce(max(nullif(trim(u.nombre), '')), r.email),
         string_agg(distinct coalesce(nullif(trim(r.departamento), ''), r.rol::text)
                    || coalesce(' · ' || r.subarea, ''), ', '),
         null::text
  from roles r
  left join usuarios u on lower(u.email) = r.email
  group by r.email
  union all
  -- @área: los técnicos a los que de verdad les llega (mismo filtro que
  -- notificar_chat: zona y, en Digital, sub-departamento de la incidencia).
  select 'area'::text,
         trim(r.departamento),
         trim(r.departamento),
         count(distinct r.email)::text,
         null::text
  from roles r, inc
  where r.rol = 'reparacion'::app_role
    and nullif(trim(r.departamento), '') is not null
    and r.email <> lower((select auth_email()))
    and (r.zona is null or r.zona = inc.zona)
    and (lower(trim(r.departamento)) <> 'digital'
         or inc.subarea is null or r.subarea is null or r.subarea = inc.subarea)
  group by trim(r.departamento)
  union all
  -- @Digital SRD / OPC / PPD: solo quien tiene ese sub-departamento.
  select 'area'::text,
         trim(r.departamento),
         trim(r.departamento) || ' ' || r.subarea,
         count(distinct r.email)::text,
         r.subarea
  from roles r, inc
  where r.rol = 'reparacion'::app_role
    and lower(trim(r.departamento)) = 'digital'
    and r.email <> lower((select auth_email()))
    and r.subarea is not null
    and (r.zona is null or r.zona = inc.zona)
  group by trim(r.departamento), r.subarea;
$function$;

revoke execute on function public.chat_mencionables(text) from public, anon;
grant execute on function public.chat_mencionables(text) to authenticated;

-- 2) notificar_chat: la mención de área con sub-departamento.
do $parches$
declare
  p      record;
  v_def  text;
  v_hay  int;
begin
  create temp table _parches (
    orden int, viejo text, nuevo text, veces int
  ) on commit drop;

  insert into _parches values
  (1, E'             trim(e->>''area'') as area\n      from jsonb_array_elements',
      E'             trim(e->>''area'') as area,\n             -- NUEVO (30-nov-2026): @Digital SRD / OPC / PPD.\n             upper(nullif(trim(e->>''subarea''), '''')) as subarea\n      from jsonb_array_elements', 1),
  (2, E'      select lower(ur.usuario_email), p.area\n',
      E'      select lower(ur.usuario_email), p.area || coalesce('' '' || p.subarea, '''')\n', 1),
  (3, E'       and (lower(p.area) <> ''digital'' or inc.subarea is null or ur.subarea is null or ur.subarea = inc.subarea)\n',
      E'       -- CAMBIO (30-nov-2026): con sub-departamento, solo los técnicos de\n       -- Digital que lo tienen, sea cual sea el de la incidencia.\n       and (case when p.subarea is not null\n                 then lower(p.area) = ''digital'' and ur.subarea = p.subarea\n                 else lower(p.area) <> ''digital'' or inc.subarea is null\n                      or ur.subarea is null or ur.subarea = inc.subarea\n            end)\n', 1);

  if (select count(*) from pg_proc x join pg_namespace n on n.oid = x.pronamespace
       where n.nspname = 'public' and x.proname = 'notificar_chat') <> 1 then
    raise exception 'public.notificar_chat no existe o tiene más de una versión.';
  end if;
  select pg_get_functiondef('public.notificar_chat()'::regprocedure) into v_def;

  for p in select * from _parches order by orden loop
    v_hay := (length(v_def) - length(replace(v_def, p.viejo, ''))) / length(p.viejo);
    if v_hay <> p.veces then
      raise exception 'notificar_chat: el texto «%» aparece % vez(es), se esperaban %. Cambió en producción; revisar.',
        p.viejo, v_hay, p.veces;
    end if;
    v_def := replace(v_def, p.viejo, p.nuevo);
  end loop;

  execute v_def;
end
$parches$;
