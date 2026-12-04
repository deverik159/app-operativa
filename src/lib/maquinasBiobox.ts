import type { UbicacionRevision } from '../types/db';
import type { MapaResumen } from './estadoMaquina';

// La vista existente aporta rutas y ubicación; el estado se lee de inventario.
export type MaquinaBiobox = UbicacionRevision & { face_status: string | null };

export const DIAS_REVISION = 30;

type FilaRol = { rol: string; unidad_negocio: string | null; departamento?: string | null };

const esOpBiobox = (dep: string | null | undefined) => /^op\. bio box$/i.test((dep || '').trim());
const unidadBiobox = (u: string | null | undefined) => /^biobox/i.test((u || '').trim());

/**
 * ¿Abre Máquinas Biobox? (Erik, 6-nov-2026). Lo operan los técnicos de
 * Op. Bio Box y sus coordinadores; un técnico de Digital o TI «de todas las
 * unidades» ya no entra (antes cualquier fila sin unidad contaba como Biobox).
 * Rol, unidad y área se leen de la MISMA fila:
 *  · manager;
 *  · técnico (reparacion) o coordinador del área Op. Bio Box, de Biobox,
 *    Biobox Perú o sin unidad (Op. Bio Box solo existe en Biobox);
 *  · coordinador de Biobox o Biobox Perú sin área.
 * Espejo de `opera_maquinas_biobox()` en la base.
 */
export function abreMaquinasBiobox(roles: readonly FilaRol[]): boolean {
  return roles.some((r) => {
    if (r.rol === 'manager') return true;
    if (r.rol !== 'reparacion' && r.rol !== 'coordinador') return false;
    const sinUnidad = !(r.unidad_negocio || '').trim();
    if (esOpBiobox(r.departamento)) return sinUnidad || unidadBiobox(r.unidad_negocio);
    return r.rol === 'coordinador' && !(r.departamento || '').trim() && unidadBiobox(r.unidad_negocio);
  });
}

export function pendienteRevision(maquina: MaquinaBiobox): boolean {
  return maquina.dias_sin_revision == null || maquina.dias_sin_revision >= DIAS_REVISION;
}

export function fueraDeLinea(maquina: Pick<MaquinaBiobox, 'face_status'>): boolean {
  return (maquina.face_status || '').trim().toLowerCase() === 'out of service';
}

/** Un sitio puede estar en los segmentos Digital e Impreso de una ruta. */
export function maquinasUnicas(filas: MaquinaBiobox[]): MaquinaBiobox[] {
  const sitios = new Map<string, MaquinaBiobox>();
  for (const fila of filas) {
    if (!sitios.has(fila.site_id)) sitios.set(fila.site_id, fila);
  }
  return [...sitios.values()];
}

/**
 * Un indicador de arriba. `nota` va en la tarjeta y `explica` al abrirla: los
 * técnicos confundían visita rápida, checklist, anomalía e incidencia (Erik,
 * 4-dic-2026).
 */
export type IndicadorMaquinas = {
  id: string;
  titulo: string;
  nota: string;
  explica: string;
  color: string;
  filas: MaquinaBiobox[];
};

/** Los números y el detalle comparten exactamente las mismas máquinas. */
export function indicadoresMaquinas(filas: MaquinaBiobox[], estado: MapaResumen): IndicadorMaquinas[] {
  const base = maquinasUnicas(filas);
  // Colores como variables CSS para que el número se lea en los dos temas
  // (tema claro/oscuro, 24-sep-2026): #f59e0b y #f97316 sobre blanco no llegan
  // a 3:1. Van escritos y no con colorTono()/NARANJA porque este archivo no
  // importa nada en tiempo de ejecución: la prueba lo transpila solo y lo
  // carga desde un data: URL. El respaldo del naranja es el oscuro de hoy.
  const ambar = 'var(--st-ambar)';
  const naranja = 'var(--st-naranja, #f97316)';
  return [
    { id: 'total', titulo: 'Máquinas', color: 'var(--txt)', filas: base,
      nota: 'Asignadas a una ruta',
      explica: 'Máquinas de esta unidad que están en alguna ruta. Las que no tienen ruta salen en «Sin asignar».' },
    { id: 'nunca', titulo: 'Nunca revisadas', color: 'var(--bad)',
      filas: base.filter((u) => u.dias_sin_revision == null),
      nota: 'El checklist no se ha hecho',
      explica: 'Nunca se ha guardado un checklist (botón «Revisar»). La visita rápida no cuenta aquí.' },
    { id: 'vencidas', titulo: 'Checklist +' + DIAS_REVISION + ' días', color: ambar,
      filas: base.filter((u) => u.dias_sin_revision != null && u.dias_sin_revision >= DIAS_REVISION),
      nota: 'Sin revisar en un mes o más',
      explica: 'El último checklist (botón «Revisar») tiene ' + DIAS_REVISION + ' días o más. La visita rápida no cuenta aquí.' },
    { id: 'anomalias', titulo: 'Con anomalías', color: naranja,
      filas: base.filter((u) => (u.puntos_anomalia || 0) > 0),
      nota: 'En su último checklist; no son incidencias',
      explica: 'Puntos que el técnico marcó «⚠ Anomalía» en el último checklist. Una anomalía no es una incidencia: ' +
        'solo se vuelve folio si el técnico la levanta al guardar. Las máquinas con folio abierto salen en «Con incidencias abiertas».' },
    { id: 'incidencias', titulo: 'Con incidencias abiertas', color: naranja,
      filas: base.filter((u) => (estado[u.site_id]?.abiertas || 0) > 0),
      nota: 'Folios sin cerrar',
      explica: 'La máquina tiene al menos un folio de Incidencias que sigue abierto. Puede o no tener anomalías en su checklist.' },
    // «No comercializable» y no «Fuera de línea», que es el estado del NUC
    // (Erik, 30-oct-2026).
    { id: 'fuera', titulo: 'No comercializable', color: 'var(--bad)',
      filas: base.filter(fueraDeLinea),
      nota: 'Fuera de servicio en el inventario',
      explica: 'En el inventario (QTM) la máquina está «Out of service».' },
    { id: 'coordenadas', titulo: 'Sin coordenadas', color: 'var(--muted)',
      filas: base.filter((u) => !u.navegable),
      nota: 'El inventario no trae ubicación',
      explica: 'El inventario no trae latitud y longitud: no se puede llegar con el mapa ni medir la distancia de la visita rápida.' },
  ];
}
