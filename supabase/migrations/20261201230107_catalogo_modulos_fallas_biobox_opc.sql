-- ============================================================
-- catalogo_modulos_fallas_biobox_opc (Erik, 1-dic-2026)
--
-- 1) «Módulos con fallas» de Biobox pasa de Op. Bio Box a Digital,
--    sub-departamento OPC (Operación de Campo). Son 6 filas: 82 (BioBox Perú
--    M5), 306 (M4), 359 (M5), 412 (M5 OXXO), 507 (M4 URBANA) y 562 (M4-R2).
--    area_resp_code pasa a 'DG', como el resto de Digital. El CHECK
--    catalogo_incidencias_subarea_chk pide sub-departamento en toda fila de
--    Digital.
-- 2) Rama del árbol de Digital «Módulos con fallas». En Biobox la lista de
--    Digital de Nueva incidencia sale del árbol (catalogoBiobox): sin rama, la
--    falla dejaría de aparecer. Erik: copiar la de «Pantalla con fallas»
--    (#402, #403, #406, #407): Hardware › Módulo LED Dañado › 4 causas ›
--    Cambio de Módulo LED · SLA 24/28/32 · equipo Módulo LED.
-- Solo cambia el catálogo: la abierta BBMM00138 (en proceso) se queda en
-- Op. Bio Box; si Erik quiere, se reasigna desde la app.
-- ============================================================

do $catalogo$
declare
  n int;
begin
  update public.catalogo_incidencias
     set area = 'Digital', subarea = 'OPC', area_resp_code = 'DG'
   where id in (82, 306, 359, 412, 507, 562)
     and detalle = 'Módulos con fallas'
     and area = 'Op. Bio Box';
  get diagnostics n = row_count;
  if n <> 6 then raise exception 'Módulos con fallas: % filas, se esperaban 6 (¿cambió?).', n; end if;

  if exists (select 1 from public.arbol_digital where incidencia = 'Módulos con fallas') then
    raise exception 'El árbol ya tiene «Módulos con fallas»; revisar.';
  end if;

  insert into public.arbol_digital
    (incidencia, categoria_principal, incidencia_srd, causa_raiz, diagnostico,
     solucion, sla_min, sla, sla_fuera, equipo)
  select 'Módulos con fallas', a.categoria_principal, a.incidencia_srd, a.causa_raiz,
         a.diagnostico, a.solucion, a.sla_min, a.sla, a.sla_fuera, a.equipo
    from public.arbol_digital a
   where a.id in (402, 403, 406, 407)
     and a.incidencia = 'Pantalla con fallas'
     and a.incidencia_srd = 'Módulo LED Dañado'
     and a.solucion = 'Cambio de Módulo LED'
   order by a.id;
  get diagnostics n = row_count;
  if n <> 4 then raise exception 'Árbol: % filas copiadas, se esperaban 4 (¿cambiaron #402-#407?).', n; end if;
end
$catalogo$;
