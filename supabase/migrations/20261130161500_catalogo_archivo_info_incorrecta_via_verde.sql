-- ============================================================
-- 30-nov-2026 · Incidencias (catálogo)
-- Qué: «Archivo con información incorrecta» (Monitoreo) también para
--      Vía Verde, en sus dos muebles: Columna y Pórticos. Es la misma falla
--      que la fila 701 (Ecovallas Digital, 27-nov-2026), con los mismos
--      valores (Interno · Desviaciones de Procedimiento · Operatividad ·
--      Medio · Monitoreo/MON); solo cambian la unidad y el mueble.
--      «Columnas Verdes» no: ese mueble solo lleva lo de Verde Vertical.
-- Por qué: pedido de Erik (30-nov-2026).
-- El id no tiene secuencia: se toma el siguiente al mayor, uno por mueble.
-- Re-ejecutable: no la vuelve a insertar si ya existe para ese mueble.
-- ============================================================

insert into public.catalogo_incidencias
  (id, unidad_negocio, tipo_mueble, area, area_resp_code, detalle,
   origen, tipo, afectacion, impacto, sla)
select
  (select max(id) from public.catalogo_incidencias)
    + row_number() over (order by m.orden),
  'Vía Verde', m.mueble, c.area, c.area_resp_code, c.detalle,
  c.origen, c.tipo, c.afectacion, c.impacto, c.sla
from public.catalogo_incidencias c
cross join (values (1, 'Columna'), (2, 'Pórticos')) as m(orden, mueble)
where c.id = 701
  and not exists (
    select 1 from public.catalogo_incidencias x
    where x.unidad_negocio = 'Vía Verde'
      and x.tipo_mueble = m.mueble
      and lower(x.detalle) = lower(c.detalle)
  );
