// ============================================================
// src/lib/subarea.ts
// Sub-departamentos de Digital (Erik, 30-nov-2026).
//
//   PPD · Programación Pauta Digital
//   SRD · Soporte Remoto Digital
//   OPC · Operación de Campo
//
// El área sigue siendo «Digital» en todo; el sub-departamento es un dato
// aparte. La base lo pone en `incidencias.subarea` según la falla (trigger
// inc_set_subarea con `subarea_digital`, que lee `catalogo_incidencias.
// subarea`). En `usuario_roles.subarea` (técnicos de Digital), null = todo
// Digital. Una incidencia sin sub-departamento la ven todos los de Digital.
// ============================================================

export type Subarea = 'PPD' | 'SRD' | 'OPC';

export const SUBAREAS: readonly Subarea[] = ['PPD', 'SRD', 'OPC'];

export const SUBAREA_LABEL: Record<Subarea, string> = {
  PPD: 'Programación Pauta Digital',
  SRD: 'Soporte Remoto Digital',
  OPC: 'Operación de Campo',
};

/** ¿Es un sub-departamento válido? */
export function esSubarea(s: string | null | undefined): s is Subarea {
  return !!s && (SUBAREAS as readonly string[]).includes(s);
}

/** ¿Esa área es Digital? (sin mayúsculas ni espacios) */
export function esAreaDigital(area: string | null | undefined): boolean {
  return (area ?? '').trim().toLowerCase() === 'digital';
}

/**
 * Espejo de public.mi_subarea_cubre para una fila de rol: fuera de Digital,
 * o sin sub-departamento en la incidencia o en el rol, cubre.
 */
export function subareaCubre(
  subareaRol: string | null | undefined,
  areaEfectiva: string | null | undefined,
  subareaInc: string | null | undefined
): boolean {
  if (!esAreaDigital(areaEfectiva)) return true;
  if (!subareaInc || !subareaRol) return true;
  return subareaRol === subareaInc;
}
