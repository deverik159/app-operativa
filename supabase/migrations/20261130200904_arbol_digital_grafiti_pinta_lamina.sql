-- ============================================================
-- arbol_digital_grafiti_pinta_lamina (Erik, 30-nov-2026)
--
-- Nueva rama del árbol de Digital para la reparación guiada:
--   Estructura con grafiti → Vandalismo / Graffiti → Acabados dañados por
--   ácido → solución «Se pinta la lámina» · SLA 24 / 28 / 32 · Digital / OPC.
-- Es la misma rama que la #521 (que resuelve con «Reemplazo de adicional»)
-- con otra solución; la categoría principal se toma de esa fila
-- («Factores Externos y Seguridad»). El sub-departamento (OPC) no va en el
-- árbol: sale del catálogo («Estructura con grafiti» #137 es OPC).
-- Re-ejecutable: no la inserta dos veces.
-- ============================================================

do $$
declare
  n int;
begin
  insert into public.arbol_digital
    (incidencia, categoria_principal, incidencia_srd, causa_raiz, diagnostico,
     solucion, sla_min, sla, sla_fuera, equipo)
  select a.incidencia, a.categoria_principal, a.incidencia_srd, a.causa_raiz, null,
         'Se pinta la lámina', 24, 28, 32, null
    from public.arbol_digital a
   where a.id = 521
     and a.incidencia = 'Estructura con grafiti'
     and a.incidencia_srd = 'Vandalismo / Graffiti'
     and a.causa_raiz = 'Acabados dañados por ácido'
     and not exists (
       select 1 from public.arbol_digital x
        where x.incidencia = a.incidencia
          and x.incidencia_srd = a.incidencia_srd
          and x.causa_raiz = a.causa_raiz
          and x.solucion = 'Se pinta la lámina');
  get diagnostics n = row_count;
  if n > 1 then
    raise exception 'Se esperaba insertar 1 fila y van %.', n;
  end if;
  if not exists (select 1 from public.arbol_digital
                  where incidencia = 'Estructura con grafiti'
                    and incidencia_srd = 'Vandalismo / Graffiti'
                    and causa_raiz = 'Acabados dañados por ácido'
                    and solucion = 'Se pinta la lámina') then
    raise exception 'No quedó la rama nueva (¿cambió la #521?).';
  end if;
end
$$;
