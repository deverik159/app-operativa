// ============================================================
// src/lib/visitaMaquina.ts
// Lo PURO de la visita rápida a máquinas Biobox (29-oct-2026): cuántos días
// lleva cada máquina sin que nadie pase, su semáforo y si la visita se marcó
// lejos de la máquina. Sin red ni React: lo prueba
// tests/visitaMaquina.test.mjs.
//
// «Visitada» cuenta lo último entre una visita rápida y una revisión
// completa (el checklist también es estar en la máquina), sea del técnico
// que sea: la visita es de la máquina, no de la ruta.
//
// Los días se cuentan por día de CDMX (lib/fechasCdmx): una visita a las
// 19:00 es de hoy aunque en UTC ya sea mañana.
// ============================================================
import { diaCdmx } from './fechasCdmx';
import { metros, type Punto } from './haversine';

/**
 * Semáforo de días sin visita. Erik aún no dice cada cuánto debe visitarse
 * una máquina (29-oct-2026): verde hasta 7 días, ámbar hasta 14, rojo más.
 */
export const DIAS_VISITA_VERDE = 7;
export const DIAS_VISITA_AMBAR = 14;

/**
 * Más lejos que esto de la máquina, la visita se marca «lejos» (no se
 * bloquea: sin señal se perdería). Era 150 m; Erik lo amplió a 300 m el
 * 30-oct-2026 porque en las pruebas de los técnicos la coordenada del
 * inventario venía corrida aunque estuvieran en la máquina.
 */
export const LEJOS_M = 300;

/**
 * Al medir se descuenta el margen de error que reporta el GPS, hasta este
 * tope: un GPS de ±2 km no debe dar por buena cualquier visita.
 */
export const MARGEN_GPS_MAX_M = 100;

export type Semaforo = 'verde' | 'ambar' | 'rojo';

/** Lo más reciente entre dos marcas ISO (cualquiera puede faltar). */
export function ultimoContacto(...marcas: (string | null | undefined)[]): string | null {
  let mejor: string | null = null;
  let t = -Infinity;
  for (const m of marcas) {
    if (!m) continue;
    const n = Date.parse(m);
    if (Number.isFinite(n) && n > t) {
      t = n;
      mejor = m;
    }
  }
  return mejor;
}

const msDia = (dia: string) => Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10));

/** Días de calendario de CDMX desde la marca hasta `ahora`; null = nunca. */
export function diasDesde(iso: string | null | undefined, ahora: Date = new Date()): number | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  const d = Math.round((msDia(diaCdmx(ahora)) - msDia(diaCdmx(iso))) / 86400000);
  // Un reloj de teléfono adelantado no da días negativos.
  return Math.max(0, d);
}

/**
 * Días con que se ORDENA «más urgente primero» (4-dic-2026).
 *
 * La lista se ordena con la foto de días tomada al cargar (`congelados`), no
 * con los días vivos. Antes, al mandar una visita rápida, la máquina pasaba a
 * «visitada hoy» y se iba al final; la tarjeta de abajo subía a su lugar y el
 * «Revisar» que el técnico tocaba enseguida abría OTRA máquina (Javier Pérez:
 * revisiones en MEC_0230 y MEC_0062 sin haber estado ahí). Una máquina que no
 * venía en la foto usa los días vivos. La foto se renueva con «Actualizar».
 */
export function diasParaOrden(
  congelados: ReadonlyMap<string, number | null> | null,
  siteId: string,
  vivos: () => number | null
): number | null {
  if (congelados && congelados.has(siteId)) return congelados.get(siteId) ?? null;
  return vivos();
}

/**
 * Recordatorio al técnico (Erik, 4-dic-2026): una máquina de sus rutas con
 * 7 días o más sin visita rápida ni checklist, o nunca visitada. Lo mismo
 * cuenta `recordatorio_maquinas_sin_visita()` en la base, que manda el push
 * de lunes a viernes a las 8:00.
 */
export const DIAS_RECORDATORIO = 7;

export function atrasadaParaRecordatorio(dias: number | null): boolean {
  return dias == null || dias >= DIAS_RECORDATORIO;
}

export function semaforoVisita(dias: number | null): Semaforo {
  if (dias == null || dias > DIAS_VISITA_AMBAR) return 'rojo';
  return dias > DIAS_VISITA_VERDE ? 'ambar' : 'verde';
}

/** «Visitada hoy», «Visitada hace 3 días», «Nunca visitada». */
export function textoDiasVisita(dias: number | null): string {
  if (dias == null) return 'Nunca visitada';
  if (dias === 0) return 'Visitada hoy';
  if (dias === 1) return 'Visitada ayer';
  return `Visitada hace ${dias} días`;
}

/** Metros entre el teléfono y la máquina; null si falta alguna coordenada. */
export function distanciaAMaquina(
  gps: Punto | null,
  maquina: { latitud: number | string | null; longitud: number | string | null }
): number | null {
  if (!gps) return null;
  const lat = Number(maquina.latitud);
  const lng = Number(maquina.longitud);
  if (maquina.latitud == null || maquina.longitud == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return metros(gps, { lat, lng });
}

export function estaLejos(distancia: number | null, precision?: number | null): boolean {
  if (distancia == null) return false;
  const margen = Math.min(Math.max(precision ?? 0, 0), MARGEN_GPS_MAX_M);
  return distancia - margen > LEJOS_M;
}
