-- ============================================================
-- guarda_validar_duplicada — la regla de duplicados también al VALIDAR
-- (caso EV00203/EV00204, 30-nov-2026).
--
-- Qué pasó: EV00203 y EV00204 («Arte con grafiti», misma cara EVA 03 de
-- MX_CM_EV_3662) se capturaron con 5 minutos de diferencia. Al capturar la
-- regla solo compara contra las que están EN PROCESO, y la primera seguía
-- por validar, así que las dos entraron. El validador validó EV00204 y
-- después EV00203: validar no revisaba la regla, y quedaron dos en proceso.
--
-- Qué hace: un trigger BEFORE UPDATE que, cuando una incidencia pasa de
-- `por_validar` a `en_proceso`, revisa la misma regla de lib/duplicados.ts
-- (y de inc_descartar_duplicada) contra las demás EN PROCESO. Si ya hay
-- otra igual, no deja validar y dice cuál es. La app ya lo revisa antes y
-- ofrece «Duplicada…»; esto cubre la validación que llega desde la cola
-- sin señal y la de dos validadores al mismo tiempo (candado por cara).
--
-- No toca: la captura (directa o no), la reparación rechazada (reparado →
-- en proceso), las reasignaciones ni «Descartar como duplicada».
-- ============================================================

create or replace function public.inc_guarda_validar_duplicada()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_elem  boolean;
  v_folio text;
begin
  if not (old.estatus = 'por_validar' and new.estatus = 'en_proceso') then
    return new;
  end if;
  if new.nombre_incidencia is null then
    return new;
  end if;

  -- La regla de lib/duplicados.ts: Adicional/Puerta se comparan por sitio
  -- (con medio compatible); lo demás por cara y mismo medio.
  -- coalesce: con `lado` null la expresión da null (revisor-rls).
  v_elem := coalesce(new.lado in ('Adicional', 'Puerta')
            and new.clave_sitio is not null and new.clave_sitio <> 'SIN-MAQUINA', false);
  if not v_elem and new.clave_medio is null then
    return new;
  end if;

  -- Dos validaciones de la misma cara y falla al mismo tiempo: una espera a
  -- la otra y ya la ve en proceso.
  perform pg_advisory_xact_lock(
    hashtext('inc_validar|' || lower(btrim(coalesce(new.unidad_negocio, ''))) || '|'
             || new.nombre_incidencia || '|'
             || case when v_elem then 's:' || new.clave_sitio else 'c:' || new.clave_medio end));

  select o.folio into v_folio
    from incidencias o
   where o.record_id <> new.record_id
     and o.estatus = 'en_proceso'
     and lower(btrim(o.unidad_negocio)) = lower(btrim(new.unidad_negocio))
     and o.nombre_incidencia = new.nombre_incidencia
     and case
           when v_elem then
             o.clave_sitio = new.clave_sitio
             and (o.medio is null or new.medio is null or o.medio = new.medio)
           else
             o.clave_medio = new.clave_medio
             and coalesce(o.medio, '') = coalesce(new.medio, '')
         end
   order by o.fecha_reporte
   limit 1;

  if v_folio is not null then
    raise exception 'Ya hay una «%» en proceso en %: %. No se validó; si es el mismo trabajo, descártala como duplicada.',
      new.nombre_incidencia, case when v_elem then 'ese sitio' else 'esa cara' end, v_folio;
      -- P0001 a propósito: 23505 la app lo lee como «ya entró» en otras colas.
  end if;
  return new;
end
$$;

revoke all on function public.inc_guarda_validar_duplicada() from public, anon, authenticated;

drop trigger if exists inc_guarda_validar_duplicada on public.incidencias;
create trigger inc_guarda_validar_duplicada
  before update of estatus on public.incidencias
  for each row execute function public.inc_guarda_validar_duplicada();
