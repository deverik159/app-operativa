-- ============================================================
-- Pauta VV: ajustes que pidió comercial (Erik, 30-nov-2026).
--
-- 1) Campaña: campo nuevo «observaciones». Quantum, Mediamonitor y
--    especificaciones siguen en la tabla; la pantalla los pide después,
--    en «Editar datos».
-- 2) Pauta:
--    · estatus_venta: «reservada» o «confirmada» (dato de la pauta; todavía
--      no aparta el slot del plano, decisión de Erik del 30-nov-2026).
--      Las 26 pautas que ya existen quedan como confirmadas.
--    · tipo_venta: VENTA, BONIFICACION o INTERCAMBIO (antes VENTA o BONUS;
--      hoy no hay ninguna BONUS). En una reservada puede ir vacío; en una
--      confirmada es obligatorio.
--    · dias: días de la semana elegidos (0 = lunes … 6 = domingo). null =
--      todos los que toca la vigencia (así quedan las que ya existen).
--    · version: ya no se pide al agregar la pauta. Queda vacía hasta
--      «Agregar versión».
-- 3) Avisos:
--    · «por programar» solo sale cuando la pauta ya tiene versión: al
--      insertarla con versión o al ponérsela o cambiársela después en la
--      misma fila (UPDATE de version).
--    · El anti-ruido compara el principio del mensaje con «=», no con LIKE
--      (un «_» o «%» en el nombre de la campaña tapaba otros avisos).
--    · Campaña nueva: aviso «vv_campana» a quien esté en vv_avisar_campana
--      (hoy, Karen). El correo NO va en este archivo: el repo es público y
--      la fila se carga aparte.
-- 4) Catálogo de vendedores (vv_vendedores) para el desplegable. Los nombres
--    se cargan aparte, igual que el correo.
-- ============================================================

-- 1) Campaña ------------------------------------------------------------
alter table public.vv_campanas add column if not exists observaciones text;

-- 2) Pauta --------------------------------------------------------------
alter table public.vv_pautas
  add column estatus_venta text not null default 'confirmada';
alter table public.vv_pautas
  add constraint vv_pautas_estatus_venta_check
  check (estatus_venta in ('reservada', 'confirmada'));

alter table public.vv_pautas add column dias smallint[];
alter table public.vv_pautas
  add constraint vv_pautas_dias_check
  check (dias is null or (cardinality(dias) > 0 and dias <@ '{0,1,2,3,4,5,6}'::smallint[]));

alter table public.vv_pautas drop constraint vv_pautas_tipo_venta_check;
update public.vv_pautas set tipo_venta = 'BONIFICACION' where tipo_venta = 'BONUS';
alter table public.vv_pautas alter column tipo_venta drop not null;
alter table public.vv_pautas alter column tipo_venta drop default;
alter table public.vv_pautas
  add constraint vv_pautas_tipo_venta_check
  check (tipo_venta in ('VENTA', 'BONIFICACION', 'INTERCAMBIO'));
alter table public.vv_pautas
  add constraint vv_pautas_tipo_si_confirmada
  check (estatus_venta = 'reservada' or tipo_venta is not null);

alter table public.vv_pautas alter column version drop not null;
alter table public.vv_pautas
  add constraint vv_pautas_version_no_vacia
  check (version is null or length(btrim(version)) > 0);
-- Sin versión no hay qué programar: el aviso «programada» saldría vacío
-- (revisor-rls, 30-nov-2026). Las 26 de hoy están por programar.
alter table public.vv_pautas
  add constraint vv_pautas_version_si_programada
  check (estatus = 'por_programar' or version is not null);

-- Historial: la versión o el tipo vacíos ya no deben dejar el detalle en
-- null (texto || null = null). Se anotan también estatus de venta y días.
create or replace function public.vv_log_pauta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quien   text := coalesce(auth_email(), 'sistema');
  v_detalle text;
begin
  if tg_op = 'INSERT' then
    insert into vv_pauta_historial (pauta_id, campana_id, accion, detalle, hecho_por)
    values (new.id, new.campana_id, 'creada',
            new.espacio_clave || ' · ' || coalesce(new.version, 'sin versión') || ' · '
              || new.inicio || ' → ' || new.fin || ' · '
              || coalesce(new.tipo_venta, 'sin tipo') || ' · ' || new.estatus_venta,
            v_quien);
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into vv_pauta_historial (pauta_id, campana_id, accion, detalle, hecho_por)
    values (old.id, old.campana_id, 'eliminada',
            old.espacio_clave || ' · ' || coalesce(old.version, 'sin versión') || ' · '
              || old.inicio || ' → ' || old.fin,
            v_quien);
    return old;
  end if;

  -- UPDATE: solo lo que de verdad cambió, en una línea legible.
  v_detalle := old.espacio_clave;
  if new.version is distinct from old.version then
    v_detalle := v_detalle || ' · versión: ' || coalesce(old.version, 'sin versión')
                 || ' → ' || coalesce(new.version, 'sin versión');
  end if;
  if new.inicio is distinct from old.inicio or new.fin is distinct from old.fin then
    v_detalle := v_detalle || ' · vigencia: ' || old.inicio || '–' || old.fin
                 || ' → ' || new.inicio || '–' || new.fin;
  end if;
  if new.estatus is distinct from old.estatus then
    v_detalle := v_detalle || ' · estatus: ' || old.estatus || ' → ' || new.estatus;
  end if;
  if new.estatus_venta is distinct from old.estatus_venta then
    v_detalle := v_detalle || ' · ' || old.estatus_venta || ' → ' || new.estatus_venta;
  end if;
  if new.horario_lv is distinct from old.horario_lv
     or new.horario_sd is distinct from old.horario_sd then
    v_detalle := v_detalle || ' · horario: ' || new.horario_lv || ' / ' || new.horario_sd;
  end if;
  if new.dias is distinct from old.dias then
    v_detalle := v_detalle || ' · días cambiados';
  end if;
  if new.tipo_venta is distinct from old.tipo_venta then
    v_detalle := v_detalle || ' · ' || coalesce(old.tipo_venta, 'sin tipo')
                 || ' → ' || coalesce(new.tipo_venta, 'sin tipo');
  end if;
  if new.observaciones is distinct from old.observaciones then
    v_detalle := v_detalle || ' · observaciones actualizadas';
  end if;

  -- Si no cambió nada visible (p. ej. un update redundante), no se anota.
  if v_detalle <> old.espacio_clave then
    insert into vv_pauta_historial (pauta_id, campana_id, accion, detalle, hecho_por)
    values (new.id, new.campana_id, 'editada', v_detalle, v_quien);
  end if;
  return new;
end;
$$;

-- 3) Avisos ---------------------------------------------------------------
-- Por programar al INSERTAR: solo las filas que ya traen versión.
create or replace function public.vv_notificar_por_programar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text := lower(coalesce(auth_email(), ''));
  g record;
begin
  for g in
    select n.campana_id, n.version,
           min(n.inicio) as desde, max(n.fin) as hasta, count(*) as espacios,
           c.nombre as campana
    from nuevas n
    join vv_campanas c on c.id = n.campana_id
    where n.estatus = 'por_programar'
      and n.version is not null
    group by n.campana_id, n.version, c.nombre
  loop
    insert into notificaciones (record_id, para_email, evento, mensaje, unidad_negocio)
    select null, u.email, 'vv_version',
           g.campana || ': versión "' || g.version || '" por programar — ' ||
             g.espacios || ' espacio' || case when g.espacios = 1 then '' else 's' end ||
             ', del ' || to_char(g.desde, 'DD/MM') || ' al ' || to_char(g.hasta, 'DD/MM') ||
             '. Revísala en Pauta VV.',
           'Vía Verde'
    from (
      select distinct lower(usuario_email) as email
      from usuario_roles
      where rol = 'pautas'
    ) u
    where u.email <> v_actor
      -- Anti-ruido: la captura periodo-por-periodo de la misma campaña no
      -- re-avisa a quien ya tiene el aviso fresco en la campana. Se compara
      -- el principio del mensaje con «=»: con LIKE, un «_» o «%» del nombre
      -- era comodín.
      and not exists (
        select 1 from notificaciones nn
        where nn.para_email = u.email
          and nn.evento = 'vv_version'
          and left(nn.mensaje, length(g.campana) + 1) = g.campana || ':'
          and nn.creado_en > now() - interval '15 minutes'
      );
  end loop;
  return null;
end;
$$;

-- Por programar al PONER o CAMBIAR la versión en la misma fila: «Agregar
-- versión» (null → texto) y «Cambiar versión» desde el primer día de la
-- vigencia (texto → otro texto, sin cortar). La pantalla deja esas filas
-- otra vez en por_programar.
create or replace function public.vv_notificar_version_asignada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text := lower(coalesce(auth_email(), ''));
  g record;
begin
  for g in
    select n.campana_id, n.version,
           min(n.inicio) as desde, max(n.fin) as hasta, count(*) as espacios,
           c.nombre as campana
    from nuevas n
    join viejas o on o.id = n.id
    join vv_campanas c on c.id = n.campana_id
    where n.estatus = 'por_programar'
      and n.version is not null
      and o.version is distinct from n.version
    group by n.campana_id, n.version, c.nombre
  loop
    insert into notificaciones (record_id, para_email, evento, mensaje, unidad_negocio)
    select null, u.email, 'vv_version',
           g.campana || ': versión "' || g.version || '" por programar — ' ||
             g.espacios || ' espacio' || case when g.espacios = 1 then '' else 's' end ||
             ', del ' || to_char(g.desde, 'DD/MM') || ' al ' || to_char(g.hasta, 'DD/MM') ||
             '. Revísala en Pauta VV.',
           'Vía Verde'
    from (
      select distinct lower(usuario_email) as email
      from usuario_roles
      where rol = 'pautas'
    ) u
    where u.email <> v_actor
      -- Mismo anti-ruido que el alta: un aviso por campaña cada 15 minutos.
      and not exists (
        select 1 from notificaciones nn
        where nn.para_email = u.email
          and nn.evento = 'vv_version'
          and left(nn.mensaje, length(g.campana) + 1) = g.campana || ':'
          and nn.creado_en > now() - interval '15 minutes'
      );
  end loop;
  return null;
end;
$$;

create trigger trg_vv_version_asignada
  after update on public.vv_pautas
  referencing old table as viejas new table as nuevas
  for each statement execute function public.vv_notificar_version_asignada();

-- Campaña nueva: a quien esté en la lista (hoy Karen, «solo a Karen»).
create table public.vv_avisar_campana (
  usuario_email text primary key check (usuario_email = lower(btrim(usuario_email)) and usuario_email <> ''),
  creado_en timestamptz not null default now()
);
alter table public.vv_avisar_campana enable row level security;
create policy vvac_manager on public.vv_avisar_campana
  for all to authenticated
  using (tiene_rol('manager'::app_role))
  with check (tiene_rol('manager'::app_role));
revoke all on public.vv_avisar_campana from anon;
revoke truncate, trigger, references, maintain on public.vv_avisar_campana from authenticated;

create or replace function public.vv_notificar_campana_nueva()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text := lower(coalesce(auth_email(), ''));
begin
  insert into notificaciones (record_id, para_email, evento, mensaje, unidad_negocio)
  select null, a.usuario_email, 'vv_campana',
         'Campaña nueva: ' || new.cliente || ' · ' || new.nombre ||
           ', del ' || to_char(new.fecha_inicio, 'DD/MM') || ' al ' || to_char(new.fecha_fin, 'DD/MM') ||
           coalesce(', vendedor ' || new.vendedor, '') ||
           '. Revísala en Pauta VV.',
         'Vía Verde'
  from vv_avisar_campana a
  where a.usuario_email <> v_actor;
  return null;
end;
$$;

create trigger trg_vv_campana_nueva
  after insert on public.vv_campanas
  for each row execute function public.vv_notificar_campana_nueva();

revoke all on function public.vv_notificar_version_asignada() from public, anon, authenticated;
revoke all on function public.vv_notificar_campana_nueva() from public, anon, authenticated;

-- Comprobaciones (carga desde Pauta VV): solo lo confirmado y con versión.
-- Una reservada no está vendida y una pauta sin versión no tiene qué
-- comprobar; sin este filtro se planeaban tomas en sitios solo apartados
-- (revisor-rls, 30-nov-2026). Se manda también `dias`, que Comprobaciones
-- todavía no usa. El resto de la función queda igual.
create or replace function public.comp_fuente_pauta_vv(p_desde date, p_hasta date)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_mes text; v_plano text; v_cam jsonb; v_pau jsonb; v_ocu jsonb; v_esp jsonb; v_res jsonb;
  v_nc int; v_np int; v_no int; v_ne int; v_res_otras int;
begin
  if not comp_gestiona('Vía Verde') then
    raise exception 'Solo el Supervisor de Vía Verde (o el Admin) lee Pauta VV y el plano para armar la carga.';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Rango no válido: elige el inicio y el fin del periodo.';
  end if;
  if p_hasta - p_desde + 1 > 93 then
    raise exception 'Rango demasiado largo (% días): pide un mes o una catorcena.', p_hasta - p_desde + 1;
  end if;
  v_mes := to_char(p_desde, 'YYYY-MM');
  select coalesce(max(o.plano_mes) filter (where o.plano_mes <= v_mes), min(o.plano_mes))
    into v_plano
    from vv_ocupacion o where o.origen = 'plano' and o.plano_mes is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'campana_id', p.campana_id, 'espacio_clave', p.espacio_clave, 'tipo_venta', p.tipo_venta,
           'version', p.version, 'inicio', p.inicio, 'fin', p.fin, 'horario_lv', p.horario_lv,
           'horario_sd', p.horario_sd, 'testigos', p.testigos, 'observaciones', p.observaciones,
           'estatus', p.estatus, 'dias', p.dias) order by p.id), '[]'), count(*)::int
    into v_pau, v_np
    from vv_pautas p
   where p.inicio <= p_hasta and p.fin >= p_desde
     and p.estatus_venta = 'confirmada' and p.version is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'cliente', c.cliente, 'nombre', c.nombre, 'vendedor', c.vendedor,
           'administrador', c.administrador, 'quantum', c.quantum, 'fecha_inicio', c.fecha_inicio,
           'fecha_fin', c.fecha_fin, 'mediamonitor', c.mediamonitor, 'espec_tomas', c.espec_tomas,
           'estatus', c.estatus) order by c.id), '[]'), count(*)::int
    into v_cam, v_nc
    from vv_campanas c
   where exists (select 1 from vv_pautas p
                  where p.campana_id = c.id and p.inicio <= p_hasta and p.fin >= p_desde
                    and p.estatus_venta = 'confirmada' and p.version is not null);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'espacio_clave', o.espacio_clave, 'slot', o.slot, 'campana', o.campana,
           'negociacion', o.negociacion, 'convencional', o.convencional, 'inicio', o.inicio, 'fin', o.fin,
           'dias', o.dias, 'horas', o.horas, 'estatus', o.estatus, 'origen', o.origen,
           'plano_mes', o.plano_mes) order by o.id), '[]'), count(*)::int
    into v_ocu, v_no
    from vv_ocupacion o
   where o.inicio <= p_hasta and o.fin >= p_desde
     and (o.origen = 'app' or o.plano_mes = v_plano)
     and o.estatus in ('vendida', 'pautada');

  -- Reservadas (23-oct-2026): mismas líneas candidatas (rango y plano), solo
  -- para avisar. Se nombran únicamente las de campañas que también tienen
  -- algo vendido o pautado en esas líneas; las demás, solo el número.
  with cand as (
    select o.campana, o.espacio_clave, o.estatus, comp_llave(o.campana) as cl
      from vv_ocupacion o
     where o.inicio <= p_hasta and o.fin >= p_desde
       and (o.origen = 'app' or o.plano_mes = v_plano)
       and o.estatus in ('vendida', 'pautada', 'reservada')
  ), vivas as (
    select distinct cl from cand where estatus in ('vendida', 'pautada') and cl <> ''
  ), res as (
    select c.*, (c.cl in (select cl from vivas)) as de_viva from cand c where c.estatus = 'reservada'
  )
  select coalesce((select jsonb_agg(jsonb_build_object('campana', x.campana, 'n', x.n, 'espacios', x.espacios)
                                    order by x.campana)
                     from (select min(r.campana) as campana, count(*)::int as n,
                                  jsonb_agg(distinct r.espacio_clave) as espacios
                             from res r where r.de_viva group by r.cl) x), '[]'),
         (select count(*)::int from res r where not r.de_viva)
    into v_res, v_res_otras;

  select coalesce(jsonb_agg(jsonb_build_object('clave', e.clave, 'tipo_espacio', e.tipo_espacio,
                                               'tramo', e.tramo, 'activo', e.activo) order by e.clave), '[]'),
         count(*)::int
    into v_esp, v_ne
    from vv_espacios e;

  return jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'plano_mes', v_plano,
                            'campanas', v_cam, 'pautas', v_pau, 'ocupacion', v_ocu, 'espacios', v_esp,
                            'reservadas', v_res, 'reservadas_otras', coalesce(v_res_otras, 0),
                            'totales', jsonb_build_object('campanas', v_nc, 'pautas', v_np,
                                                          'ocupacion', v_no, 'espacios', v_ne));
end $function$;

-- 4) Vendedores -----------------------------------------------------------
create table public.vv_vendedores (
  nombre text primary key check (nombre = btrim(nombre) and nombre <> ''),
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);
alter table public.vv_vendedores enable row level security;
create policy vvv_sel on public.vv_vendedores
  for select to authenticated
  using (tiene_rol('comercial'::app_role) or tiene_rol('pautas'::app_role) or tiene_rol('manager'::app_role));
create policy vvv_manager on public.vv_vendedores
  for all to authenticated
  using (tiene_rol('manager'::app_role))
  with check (tiene_rol('manager'::app_role));
revoke all on public.vv_vendedores from anon;
revoke truncate, trigger, references, maintain on public.vv_vendedores from authenticated;
