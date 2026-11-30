-- ============================================================
-- evd00057_adicional_a_impreso (Erik, 30-nov-2026)
--
-- EVD00057 («Adicional con grafiti», MX_CM_EV_3368, por validar) se capturó
-- como Digital porque el catálogo juntó las dos filas de esa falla (Fijas y
-- Digital, ambas de Mantenimiento desde el 25-nov) en la del mueble
-- «Ecovallas Digital». El sitio es mixto (7 caras impresas y 1 pantalla) y
-- el Adicional es de Mantenimiento: va con lo impreso. La app ya lo decide
-- así (ubicacionSinCara con el área, commit de este día).
--
-- Se corrige solo medio y mueble: Impreso / Ecovallas Fijas. El folio se
-- queda EVD00057 (no se renumera). El área ya es Mantenimiento. No hay
-- aviso: notificar_incidencia solo avisa al cambiar el estatus; la verá la
-- validadora de Impreso en su lista.
-- Candado: exactamente esa fila, por validar y todavía Digital.
-- ============================================================

do $$
declare
  n int;
begin
  update public.incidencias
     set medio = 'Impreso',
         tipo_mueble = 'Ecovallas Fijas'
   where folio = 'EVD00057'
     and estatus = 'por_validar'
     and unidad_negocio = 'Ecovallas'
     and clave_sitio = 'MX_CM_EV_3368'
     and lado = 'Adicional'
     and medio = 'Digital'
     and area_responsable = 'Mantenimiento';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'EVD00057: se esperaba 1 fila por validar con medio Digital y hay %.', n;
  end if;
end
$$;
