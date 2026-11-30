-- ============================================================
-- aviso_nuc_subareas — el Aviso NUC con los sub-departamentos de Digital
-- (Erik, 30-nov-2026; ver 20261130191620_subareas_digital).
--
-- Antes lo operaba y lo recibía todo Digital. Ahora, en cuanto se asignen
-- sub-departamentos:
--   · OPERAR (marcar fuera de línea, en línea, sitio apagado; nuc_es_digital):
--     técnico de Digital SRD o sin sub-departamento (= todo Digital), y el
--     coordinador de Digital. PPD y OPC ya no.
--   · RECIBIR el aviso en Ecovallas y Vía Verde (nuc_avisar_tecnicos):
--     técnico de Digital SRD, OPC (es quien va al sitio) o sin
--     sub-departamento, y el coordinador. PPD ya no.
--   · VER el tablero (nuc_puede_ver): además de lo de siempre, el técnico de
--     Digital OPC de la unidad (o de todas), fuera de Biobox, para abrir el
--     aviso que le llega. PPD no.
-- Biobox no cambia: ahí el aviso es de Op. Bio Box.
-- Mientras nadie tenga sub-departamento, nada cambia para nadie.
--
-- Parches de texto con conteo exacto, como 20261124164247.
-- ============================================================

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
  (1, 'nuc_es_digital',
      E'and ur.rol in (''reparacion''::app_role, ''coordinador''::app_role)\n              and trim(ur.departamento) ilike ''digital'');',
      E'and ur.rol in (''reparacion''::app_role, ''coordinador''::app_role)\n              and trim(ur.departamento) ilike ''digital''\n              -- CAMBIO (30-nov-2026): del técnico, solo SRD o todo Digital.\n              and (ur.rol = ''coordinador''::app_role or ur.subarea is null or ur.subarea = ''SRD''));', 1),
  (1, 'nuc_avisar_tecnicos',
      E'and ur.rol in (''reparacion''::app_role, ''coordinador''::app_role)\n              and trim(ur.departamento) ilike ''digital''',
      E'and ur.rol in (''reparacion''::app_role, ''coordinador''::app_role)\n              and trim(ur.departamento) ilike ''digital''\n              -- CAMBIO (30-nov-2026): del técnico, SRD, OPC o todo Digital.\n              and (ur.rol = ''coordinador''::app_role or ur.subarea is null or ur.subarea in (''SRD'', ''OPC''))', 1),
  (1, 'nuc_puede_ver',
      E'select nuc_es_digital()\n      or nuc_es_tecnico(p_unidad)',
      E'select nuc_es_digital()\n      or nuc_es_tecnico(p_unidad)\n      -- CAMBIO (30-nov-2026): el técnico de Digital OPC abre el aviso que le\n      -- llega (fuera de Biobox; de su unidad o de todas).\n      or (lower(p_unidad) not in (''biobox'', ''biobox perú'')\n          and exists (\n            select 1 from usuario_roles ur\n             where lower(ur.usuario_email) = lower(auth_email())\n               and ur.rol = ''reparacion''::app_role\n               and trim(ur.departamento) ilike ''digital''\n               and ur.subarea = ''OPC''\n               and (ur.unidad_negocio is null or lower(ur.unidad_negocio) = lower(p_unidad))))', 1);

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
