-- ============================================================
-- catalogo_comercial_bitacora_sellos (Erik, 2-dic-2026)
--
-- Cambios al catálogo pedidos por Erik:
-- 1) Nombres:
--    - #159 (Ecovallas Digital, Urban) «Adicional con sellos» → «Estructura
--      con sellos». Deja de ser del Adicional: ya pide cara (la #163 de Fijas
--      sigue «Adicional con sellos»).
--    - #103 (Ecovallas Digital) «Información incorrecta» → «Bitácora con
--      información incorrecta».
-- 2) Filas nuevas (ids explícitos: la tabla no tiene secuencia):
--    - #705 Vía Verde Columna y #706 Vía Verde Pórticos: «Bitácora con
--      información incorrecta», copia de la #103.
--    - #707 Ecovallas Digital: «Medidor retirado», copia de la #213 (Fijas,
--      Iluminación).
-- 3) Área nueva «Comercial» (código 'CML'; 'COM' ya es Comprobaciones):
--    pasan de Admin Comercial 102, 704, 109, 104, 24 (lista de Erik), 232 y
--    446 (Erik: «También la 232 y la 446»), 103 y las nuevas 705 y 706
--    (Erik: «Todas a Comercial»).
-- 4) Se borran #114 «Apagado parcial» y #115 «Apagado total» de Ecovallas
--    Digital (Iluminación). Ninguna incidencia las usa.
-- 5) #227 «Tira negra dañada» (Ecovallas Fijas) de Fijación a Mantenimiento.
--
-- Solo cambia el catálogo: las incidencias guardan el nombre de la falla y su
-- área. Las abiertas con «Tira negra dañada» (EV00309 y EV00186, en proceso)
-- se quedan en Fijación; si Erik quiere, se reasignan desde la app.
-- Nadie tiene rol de técnico en Comercial (tampoco en Admin Comercial): los
-- avisos siguen la cascada de las áreas sin técnico.
--
-- MUDANZA A AWS: con las migraciones congeladas (HANDOFF §12.28), Erik la
-- autorizó como urgente el 2-dic-2026 y se aplicó en Supabase. Para Infra:
-- esta versión YA VIENE en los datos importados; se registra en el historial
-- sin correrla (si se corre otra vez, el primer candado la detiene).
-- ============================================================

do $catalogo$
declare
  n int;
begin
  -- Candados: lo que se va a tocar está como se revisó.
  if exists (select 1 from public.catalogo_incidencias where id between 705 and 707) then
    raise exception 'Los ids 705-707 ya están ocupados; revisar.';
  end if;
  if exists (select 1 from public.catalogo_incidencias where area = 'Comercial') then
    raise exception 'Ya hay filas en «Comercial»; revisar.';
  end if;

  -- 1) Nombres.
  update public.catalogo_incidencias set detalle = 'Estructura con sellos'
   where id = 159 and detalle = 'Adicional con sellos' and tipo_mueble = 'Ecovallas Digital';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '#159: % filas, se esperaba 1.', n; end if;

  update public.catalogo_incidencias set detalle = 'Bitácora con información incorrecta'
   where id = 103 and detalle = 'Información incorrecta' and tipo_mueble = 'Ecovallas Digital';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '#103: % filas, se esperaba 1.', n; end if;

  -- 2) Filas nuevas.
  insert into public.catalogo_incidencias
    (id, unidad_negocio, tipo_mueble, origen, tipo, detalle, afectacion, area, impacto, sla, area_resp_code, subarea)
  select v.id, 'Vía Verde', v.mueble, c.origen, c.tipo, c.detalle, c.afectacion, c.area, c.impacto, c.sla,
         c.area_resp_code, null
    from public.catalogo_incidencias c
    cross join (values (705, 'Columna'), (706, 'Pórticos')) as v(id, mueble)
   where c.id = 103;
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'Bitácora Vía Verde: % filas, se esperaban 2.', n; end if;

  insert into public.catalogo_incidencias
    (id, unidad_negocio, tipo_mueble, origen, tipo, detalle, afectacion, area, impacto, sla, area_resp_code, subarea)
  select 707, c.unidad_negocio, 'Ecovallas Digital', c.origen, c.tipo, c.detalle, c.afectacion, c.area,
         c.impacto, c.sla, c.area_resp_code, null
    from public.catalogo_incidencias c
   where c.id = 213 and c.detalle = 'Medidor retirado' and c.tipo_mueble = 'Ecovallas Fijas';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Medidor retirado: % filas, se esperaba 1.', n; end if;

  -- 3) Área Comercial.
  update public.catalogo_incidencias
     set area = 'Comercial', area_resp_code = 'CML'
   where id in (102, 704, 109, 104, 24, 232, 446, 103, 705, 706)
     and area = 'Admin Comercial';
  get diagnostics n = row_count;
  if n <> 10 then raise exception 'Comercial: % filas, se esperaban 10.', n; end if;

  -- 4) Borrar Apagado parcial / total de Ecovallas Digital.
  delete from public.catalogo_incidencias
   where id in (114, 115)
     and tipo_mueble = 'Ecovallas Digital'
     and detalle in ('Apagado parcial', 'Apagado total');
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'Borrar 114/115: % filas, se esperaban 2.', n; end if;

  -- 5) Tira negra dañada a Mantenimiento.
  update public.catalogo_incidencias
     set area = 'Mantenimiento', area_resp_code = 'MANT'
   where id = 227 and detalle = 'Tira negra dañada' and area = 'Fijación';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '#227: % filas, se esperaba 1.', n; end if;
end
$catalogo$;
