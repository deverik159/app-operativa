-- ============================================================
-- 4-dic-2026 · Máquinas Biobox (recordatorio de recorrido)
-- Qué: de lunes a viernes a las 8:00 de CDMX, un aviso (push y campana,
--      evento `maquina_sin_visita`) a cada técnico de Op. Bio Box que tenga
--      máquinas de sus rutas con 7 días o más sin visita rápida ni checklist
--      (o nunca visitadas). Los coordinadores de Op. Bio Box de la unidad
--      reciben un resumen: cuántas tiene cada técnico.
-- Por qué: Erik quiere que los técnicos hagan su recorrido completo; hoy
--      solo lo ven si abren Máquinas Biobox y se fijan en el semáforo.
-- Cuenta igual que la app (lib/visitaMaquina.ts, atrasadaParaRecordatorio):
--      lo último entre visita rápida y revisión, de cualquier técnico, en
--      días de calendario de CDMX; solo rutas activas de Biobox y máquinas
--      que no estén «Out of service» en el inventario.
-- Sin máquinas atrasadas no se manda nada. Si el cron corriera dos veces
--      el mismo día, la segunda no repite el aviso (técnico y resumen se
--      distinguen por el texto: un coordinador con ruta recibe los dos).
-- Coordinadores: los mismos que reciben `maquina_incidencia` sin técnico
--      (rol coordinador de la unidad, área Op. Bio Box o sin área).
-- Re-ejecutable: create or replace y cron.schedule por nombre.
-- ============================================================

-- ── Máquinas atrasadas por técnico (uso interno) ──
create or replace function public.maquinas_sin_visita_por_tecnico(p_dias integer default 7)
returns table (usuario_email text, unidad_negocio text, site_id text, etiqueta text, dias integer)
language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  with hoy as (
    select (now() at time zone 'America/Mexico_City')::date as d
  ),
  m as (
    select distinct lower(btrim(rt.usuario_email)) as usuario_email, r.unidad_negocio, ru.site_id
      from ruta_tecnicos rt
      join rutas_monitoreo r on r.id = rt.ruta_id and r.activa
      join ruta_ubicaciones ru on ru.ruta_id = r.id
     where btrim(coalesce(r.unidad_negocio, '')) ilike 'biobox%'
  ),
  c as (
    select m.usuario_email, m.unidad_negocio, m.site_id, inv.site_legacy_id, inv.face_status,
           greatest(
             (select max(v.visitado_en) from maquina_visitas v where v.site_id = m.site_id),
             (select max(x.revisado_en) from revisiones x where x.site_id = m.site_id)
           ) as ultimo
      from m
      -- La misma cara que enseña vw_revision_ubicaciones.
      left join lateral (
        select i.site_legacy_id, i.face_status
          from inventario i
         where i.site_id = m.site_id
         order by i.vendor_face_id
         limit 1
      ) inv on true
  )
  select c.usuario_email,
         c.unidad_negocio,
         c.site_id,
         coalesce(nullif(btrim(c.site_legacy_id), ''), c.site_id),
         case when c.ultimo is null then null
              else (select d from hoy) - (c.ultimo at time zone 'America/Mexico_City')::date end
    from c
   where lower(btrim(coalesce(c.face_status, ''))) <> 'out of service'
     and (c.ultimo is null
          or (select d from hoy) - (c.ultimo at time zone 'America/Mexico_City')::date >= p_dias);
$$;
revoke all on function public.maquinas_sin_visita_por_tecnico(integer) from public, anon, authenticated;

-- ── El recordatorio: técnicos y resumen a coordinadores ──
create or replace function public.recordatorio_maquinas_sin_visita()
returns integer
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_hoy   date := (now() at time zone 'America/Mexico_City')::date;
  v_tec   integer := 0;
  v_coord integer := 0;
begin
  drop table if exists pg_temp._atrasadas;
  create temporary table pg_temp._atrasadas on commit drop as
    select * from maquinas_sin_visita_por_tecnico(7);

  -- 1) A cada técnico: cuántas y las 5 que llevan más tiempo.
  insert into notificaciones(record_id, para_email, evento, mensaje, unidad_negocio)
  select null, t.usuario_email, 'maquina_sin_visita',
         'Tienes ' || t.n || case when t.n = 1 then ' máquina' else ' máquinas' end
         || ' con 7 días o más sin visita: ' || array_to_string(t.claves[1:5], ', ')
         || case when t.n > 5 then ' y ' || (t.n - 5) || ' más' else '' end
         || '. Pasa a hacer tu recorrido.',
         t.unidad_negocio
    from (
      select a.usuario_email, a.unidad_negocio, count(*)::integer as n,
             array_agg('#' || a.etiqueta order by a.dias desc nulls first, a.etiqueta) as claves
        from pg_temp._atrasadas a
       group by a.usuario_email, a.unidad_negocio
    ) t
   where not exists (
     select 1 from notificaciones n
      where lower(n.para_email) = t.usuario_email
        and n.evento = 'maquina_sin_visita'
        and n.mensaje like 'Tienes %'
        and (n.creado_en at time zone 'America/Mexico_City')::date = v_hoy
   );
  get diagnostics v_tec = row_count;

  -- 2) A los coordinadores de la unidad: un resumen por técnico.
  insert into notificaciones(record_id, para_email, evento, mensaje, unidad_negocio)
  select null, lower(btrim(ur.usuario_email)), 'maquina_sin_visita',
         'Máquinas con 7 días o más sin visita: ' || s.resumen || '.',
         s.unidad_negocio
    from (
      select t.unidad_negocio,
             string_agg(t.nombre || ' ' || t.n, ', ' order by t.n desc, t.nombre) as resumen
        from (
          select a.unidad_negocio,
                 coalesce(nullif(btrim(u.nombre), ''), split_part(a.usuario_email, '@', 1)) as nombre,
                 count(*)::integer as n
            from pg_temp._atrasadas a
            left join usuarios u on lower(btrim(u.email)) = a.usuario_email
           group by a.unidad_negocio, a.usuario_email, u.nombre
        ) t
       group by t.unidad_negocio
    ) s
    join usuario_roles ur
      on ur.rol = 'coordinador'::app_role
     and lower(btrim(ur.unidad_negocio)) = lower(btrim(s.unidad_negocio))
     and (nullif(btrim(ur.departamento), '') is null or btrim(ur.departamento) ilike 'op. bio box')
   where not exists (
     select 1 from notificaciones n
      where lower(n.para_email) = lower(btrim(ur.usuario_email))
        and n.evento = 'maquina_sin_visita'
        and n.mensaje like 'Máquinas con 7 días%'
        and (n.creado_en at time zone 'America/Mexico_City')::date = v_hoy
   )
   group by lower(btrim(ur.usuario_email)), s.resumen, s.unidad_negocio;
  get diagnostics v_coord = row_count;

  return v_tec + v_coord;
end
$$;
revoke all on function public.recordatorio_maquinas_sin_visita() from public, anon, authenticated;

-- ── Lunes a viernes, 8:00 de CDMX (14:00 UTC; México ya no cambia de horario) ──
select cron.schedule(
  'recordatorio-maquinas-sin-visita',
  '0 14 * * 1-5',
  $$select public.recordatorio_maquinas_sin_visita();$$
);

-- ══ Verificación (solo lectura) ══
-- select * from public.maquinas_sin_visita_por_tecnico(7) order by 1, dias desc nulls first;
-- select jobname, schedule, active from cron.job where jobname = 'recordatorio-maquinas-sin-visita';
-- select para_email, mensaje, creado_en from notificaciones
--  where evento = 'maquina_sin_visita' order by creado_en desc limit 20;
