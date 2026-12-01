-- ============================================================
-- catalogo_backlight_biobox_tira_negra (Erik, 30-nov-2026)
--
-- 1) «Backlight apagado» para Biobox, área Op. Bio Box. Erik pidió renombrar
--    las filas 589-593, pero se borraron ese mismo día en
--    20261130191620_subareas_digital (venían marcadas «eliminar» en su
--    revisión). Erik: crearlas nuevas. Se reusan los ids 589-593 (libres) y,
--    como las vecinas 594-598, una por mueble: M4, M4 URBANA, M4-R2, M5 y
--    M5 OXXO. Interno · Desviaciones de Procedimiento · Presencia del Medio ·
--    Alto. (Erik lo escribió «Backligth»; se corrige a «Backlight».)
--    No choca con «Apagado» (Iluminación) de los mismos muebles: otro
--    nombre, otra fila en la lista.
-- 2) #226 «Tira negra con grafiti» (Ecovallas Fijas) pasa de Fijación a
--    Mantenimiento. No hay otra fila con ese nombre (no la junta `colapsar`).
--    Solo cambia el catálogo: las 2 abiertas con esa falla (EV00151 y
--    EV00195, en proceso) se quedan en Fijación; si Erik quiere, se
--    reasignan desde la app (con historial y avisos).
-- ============================================================

do $catalogo$
declare
  n int;
begin
  if exists (select 1 from catalogo_incidencias where id between 589 and 593) then
    raise exception 'Los ids 589-593 ya están ocupados; revisar.';
  end if;
  if exists (select 1 from catalogo_incidencias
              where lower(detalle) = 'backlight apagado' and unidad_negocio ilike 'biobox') then
    raise exception '«Backlight apagado» de Biobox ya existe; revisar.';
  end if;

  insert into catalogo_incidencias
    (id, unidad_negocio, tipo_mueble, origen, tipo, detalle, afectacion, area, impacto, sla, area_resp_code, subarea)
  values
    (589, 'Biobox', 'M4',        'Interno', 'Desviaciones de Procedimiento', 'Backlight apagado', 'Presencia del Medio', 'Op. Bio Box', 'Alto', null, 'OPB', null),
    (590, 'Biobox', 'M4 URBANA', 'Interno', 'Desviaciones de Procedimiento', 'Backlight apagado', 'Presencia del Medio', 'Op. Bio Box', 'Alto', null, 'OPB', null),
    (591, 'Biobox', 'M4-R2',     'Interno', 'Desviaciones de Procedimiento', 'Backlight apagado', 'Presencia del Medio', 'Op. Bio Box', 'Alto', null, 'OPB', null),
    (592, 'Biobox', 'M5',        'Interno', 'Desviaciones de Procedimiento', 'Backlight apagado', 'Presencia del Medio', 'Op. Bio Box', 'Alto', null, 'OPB', null),
    (593, 'Biobox', 'M5 OXXO',   'Interno', 'Desviaciones de Procedimiento', 'Backlight apagado', 'Presencia del Medio', 'Op. Bio Box', 'Alto', null, 'OPB', null);
  get diagnostics n = row_count;
  if n <> 5 then raise exception 'Backlight: % filas, se esperaban 5.', n; end if;

  update catalogo_incidencias
     set area = 'Mantenimiento', area_resp_code = 'MANT'
   where id = 226 and detalle = 'Tira negra con grafiti' and area = 'Fijación';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '#226: % filas, se esperaba 1 (¿cambió?).', n; end if;
end
$catalogo$;
