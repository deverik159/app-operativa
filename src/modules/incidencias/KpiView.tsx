// ============================================================
// src/modules/incidencias/KpiView.tsx
// Panel de indicadores: tarjetas de resumen + rankings, todo filtrable.
//
// Es la pestaña "Indicadores" real del HTML. Componente PURO: recibe las
// incidencias y el mapa de SLA ya cargados, y solo calcula y pinta. Quien
// carga los datos es IndicadoresView.
// ============================================================
import { useState, useMemo } from 'react';
import {
  UNIDADES,
  EST_LABEL,
  EST_COLOR,
  NIVEL_COLOR,
  CLAVE_SIN_MAQUINA,
} from '../../lib/constants';
import {
  horasValidacionReparacion,
  horasEnProceso,
  semanaDe,
  etiquetaSemana,
  fmtHoras as fmtH,
  areaEfectiva,
} from '../../lib/helpers';
import { nombreDe } from '../../lib/nombres';
import { diaCdmx } from '../../lib/fechasCdmx';
import { claveCatorcena, etiquetaCatorcena, leerClaveCatorcena } from '../../lib/catorcena';
import { nombreSitio, nombrePlaza } from '../../lib/claveSitio';
import { ZONA_LABEL, zonaDe, type Zona } from '../../lib/zona';
import { SUBAREAS, SUBAREA_LABEL, type Subarea } from '../../lib/subarea';
import type { MapaNombres } from '../../lib/nombres';
import { colorTono, pintarTexto } from '../../lib/tonos';
import KpiDetalleModal from './KpiDetalleModal';
import type { Incidencia, SlaMap } from '../../types/db';

/** Cuántas barras se muestran por ranking. */
const TOP_N = 8;

/**
 * Tope para descartar valores absurdos en el tiempo de reparación:
 * 120 días. Filas viejas migradas traen fechas incoherentes que, sin este
 * corte, arruinan el promedio.
 */
const MAX_HORAS_REPARACION = 24 * 120;

/** Tramos de "Abiertas por antigüedad": etiqueta y hasta cuántas horas. */
const TRAMOS_ANTIGUEDAD: [string, number][] = [
  ['Menos de 1 día', 24],
  ['1 a 3 días', 72],
  ['3 a 7 días', 168],
  ['7 a 30 días', 720],
  ['Más de 30 días', Infinity],
];

/** Cuántas semanas enseña la tendencia (las más recientes del periodo). */
const SEMANAS_TENDENCIA = 12;

/** Una falla que vuelve antes de esto cuenta como reincidencia. */
const VENTANA_REINCIDENCIA_MS = 30 * 24 * 3600000;

/** Umbrales de color del % de cumplimiento de SLA. */
const SLA_BIEN = 80;
const SLA_REGULAR = 50;

/**
 * Un renglón de ranking. Antes era `[etiqueta, conteo]` y nada más; ahora
 * arrastra las incidencias que lo produjeron, que es lo que permite abrir el
 * detalle sin volver a filtrar (y sin que los dos números se separen).
 */
type Fila = {
  etiqueta: string;
  n: number;
  filas: Incidencia[];
  /**
   * La llave con la que se agrupó (p. ej. el correo) cuando la etiqueta es
   * otra cosa (el nombre): dos homónimos no deben chocar como llave de React.
   */
  clave?: string;
};

/** Lo que se está viendo en el popup de detalle. */
type Detalle = {
  titulo: string;
  items: Incidencia[];
  corte?: 'sitio' | 'incidencia';
  orden?: 'cantidad' | 'tiempo';
};

/**
 * Barras horizontales de un ranking.
 * Está a nivel de módulo (y no dentro del render, como en el HTML) para que
 * React no la recree en cada pintado.
 */
/**
 * Llave de la catorcena de una incidencia: "2026-21" (número + año,
 * 14-oct-2026). Una fila sin año (no debería haber) queda con su número.
 */
function claveCatInc(i: Pick<Incidencia, 'catorcena' | 'anio'>): string | null {
  if (i.catorcena == null) return null;
  return i.anio != null ? claveCatorcena(Number(i.anio), Number(i.catorcena)) : String(i.catorcena);
}

/** "2026-21" → "Cat-21 · 2026"; un número suelto → "Cat-21". */
function etiquetaClaveCat(clave: string): string {
  const c = leerClaveCatorcena(clave);
  return c ? etiquetaCatorcena(c.numero, c.anio) : etiquetaCatorcena(clave);
}

function Bars({
  data,
  color,
  onAbrir,
  etiquetaAncha = false,
}: {
  data: Fila[];
  color: string;
  /** Clic en un renglón. Sin esto la barra se pinta igual pero no responde. */
  onAbrir?: (f: Fila) => void;
  /** Más espacio para la etiqueta (correos): con el ancho normal se cortan. */
  etiquetaAncha?: boolean;
}) {
  if (data.length === 0)
    return <div style={{ color: 'var(--muted)', fontSize: 12 }}>Sin datos.</div>;
  // La barra más larga marca la escala; ||1 evita dividir entre cero.
  const max = Math.max(...data.map((d) => d.n), 1);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {data.map((f) => (
        <button
          key={f.clave ?? f.etiqueta}
          onClick={onAbrir ? () => onAbrir(f) : undefined}
          title={onAbrir ? `Ver las ${f.n} de ${f.etiqueta}` : f.etiqueta}
          style={{
            display: 'grid',
            /* Proporcional y no '130px 1fr 34px': en un teléfono la columna
               fija dejaba la etiqueta en ~17 caracteres ("Mantenimiento e
               In…") y el title con el texto completo no existe en táctil.
               El minmax(0,…) mantiene funcionando el ellipsis. */
            gridTemplateColumns: etiquetaAncha
              ? 'minmax(0, clamp(140px, 55%, 260px)) 1fr auto'
              : 'minmax(0, clamp(110px, 38%, 150px)) 1fr auto',
            alignItems: 'center',
            gap: 10,
            background: 'none',
            border: 'none',
            color: 'inherit',
            font: 'inherit',
            // DESPUÉS de `font`: el atajo `font: inherit` reponía el tamaño
            // heredado (16 px) y el 13 de antes no se aplicaba (8-oct-2026).
            fontSize: 13,
            padding: 0,
            textAlign: 'left',
            cursor: onAbrir ? 'pointer' : 'default',
          }}
        >
          <span
            style={
              etiquetaAncha
                ? // Un correo cortado con "…" no se puede leer ni copiar: se
                  // parte en dos renglones donde haga falta (celular).
                  { overflowWrap: 'anywhere', lineHeight: 1.25 }
                : {
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }
            }
          >
            {f.etiqueta}
          </span>
          <div
            style={{
              background: 'var(--panel2)',
              borderRadius: 4,
              height: 9,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                borderRadius: 4,
                background: color,
                width: (f.n / max) * 100 + '%',
              }}
            />
          </div>
          <span style={{ textAlign: 'right' }}>{f.n}</span>
        </button>
      ))}
    </div>
  );
}

/** Tarjeta con título para un ranking o gráfica del panel. */
function TarjetaBarras({
  titulo,
  style,
  children,
}: {
  titulo: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <div className="card" style={style}>
      <div className="l" style={{ marginBottom: 12 }}>
        {titulo}
      </div>
      {children}
    </div>
  );
}

/**
 * Acomoda tarjetas de media pantalla de dos en dos, en el orden dado. La que
 * se queda sin pareja (porque otra no tiene datos y no se pinta) va a lo
 * ancho: media tarjeta sola dejaba un hueco al lado (Erik, 8-oct-2026).
 */
function Rejilla({ tarjetas }: { tarjetas: (React.ReactElement | false)[] }) {
  const visibles = tarjetas.filter(Boolean) as React.ReactElement[];
  const pares: React.ReactElement[][] = [];
  for (let i = 0; i < visibles.length; i += 2) pares.push(visibles.slice(i, i + 2));
  return (
    <>
      {pares.map((par, i) =>
        par.length === 2 ? (
          <div key={String(par[0].key)} className="row2" style={{ gap: 16, marginTop: i ? 16 : 0 }}>
            {par}
          </div>
        ) : (
          <div key={String(par[0].key)} style={{ marginTop: i ? 16 : 0 }}>
            {par}
          </div>
        )
      )}
    </>
  );
}

/** Una semana de la tendencia: lo que se reportó y lo que se reparó en ella. */
type SemanaTendencia = { sem: number; rep: Incidencia[]; arr: Incidencia[] };

/**
 * Tendencia por semana (Erik, 8-oct-2026): reportadas contra reparadas, dos
 * barras finas por semana en la MISMA escala (un solo eje). Colores
 * --accent2 y --serie2, validados con la guía de visualización en los dos
 * temas; la leyenda y el número de cada barra hacen que no dependa solo
 * del color. Cada barra abre sus incidencias.
 */
function BarsSemanas({
  data,
  onAbrir,
}: {
  data: SemanaTendencia[];
  onAbrir: (titulo: string, filas: Incidencia[]) => void;
}) {
  if (data.length === 0)
    return <div style={{ color: 'var(--muted)', fontSize: 12 }}>Sin datos.</div>;
  const max = Math.max(...data.map((d) => Math.max(d.rep.length, d.arr.length)), 1);
  const serie = (
    filas: Incidencia[],
    color: string,
    titulo: string
  ) => (
    <button
      onClick={() => onAbrir(titulo, filas)}
      title={`${titulo}: ${filas.length}`}
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr auto',
        alignItems: 'center',
        gap: 8,
        background: 'none',
        border: 'none',
        padding: 0,
        color: 'inherit',
        font: 'inherit',
        cursor: 'pointer',
      }}
    >
      <div style={{ background: 'var(--panel2)', borderRadius: 4, height: 9, overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            borderRadius: 4,
            background: color,
            width: (filas.length / max) * 100 + '%',
          }}
        />
      </div>
      <span style={{ fontSize: 13, minWidth: 18, textAlign: 'right' }}>{filas.length}</span>
    </button>
  );
  return (
    <div>
      <div style={{ display: 'flex', gap: 14, fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--accent2)' }} />
          Reportadas
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--serie2)' }} />
          Reparadas
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {data.map((d) => (
          <div
            key={d.sem}
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, clamp(120px, 34%, 180px)) 1fr',
              alignItems: 'center',
              gap: 10,
              fontSize: 13,
            }}
          >
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {etiquetaSemana(d.sem)}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {serie(d.rep, 'var(--accent2)', `Reportadas · Sem ${d.sem}`)}
              {serie(d.arr, 'var(--serie2)', `Reparadas · Sem ${d.sem}`)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Una etapa del ciclo con su promedio en horas y cuántas se midieron. */
type Etapa = { etiqueta: string; h: number | null; n: number };

/**
 * Tiempo por etapa (Erik, 8-oct-2026): promedio de cada tramo del ciclo,
 * en la misma escala para ver dónde se va el tiempo. No se abre: detrás de
 * un promedio no hay un conjunto (ver Card).
 */
function Etapas({ data }: { data: Etapa[] }) {
  const max = Math.max(...data.map((e) => e.h ?? 0), 1);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {data.map((e) => (
        <div
          key={e.etiqueta}
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, clamp(130px, 45%, 190px)) 1fr auto',
            alignItems: 'center',
            gap: 10,
            fontSize: 13,
          }}
        >
          <span>{e.etiqueta}</span>
          <div style={{ background: 'var(--panel2)', borderRadius: 4, height: 9, overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                borderRadius: 4,
                background: 'var(--accent2)',
                width: ((e.h ?? 0) / max) * 100 + '%',
              }}
            />
          </div>
          <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            {e.h == null ? '—' : fmtH(e.h)}
            <span style={{ color: 'var(--muted)' }}> ({e.n})</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Tarjeta de indicador. Si recibe `onAbrir` se vuelve un botón.
 *
 * Las que NO se pueden abrir son las de promedio y porcentaje: detrás de
 * "82% de SLA" no hay un conjunto de incidencias, hay una división. Abrir
 * "las 82%" no significa nada, y un popup que muestra otra cosa de la que
 * dice el número es peor que no tener popup.
 */
function Card({
  n,
  l,
  color,
  onAbrir,
}: {
  n: React.ReactNode;
  l: React.ReactNode;
  color?: string;
  onAbrir?: () => void;
}) {
  const contenido = (
    <>
      <div className="n" style={color ? { color } : undefined}>
        {n}
      </div>
      <div className="l">
        {l}
        {/* .8 y no .55: con .55 daba 2.6:1 en claro y 2.9:1 en oscuro, y al
            sol el "ver" —la pista de que la tarjeta se toca— desaparecía.
            Con .8 da 4.6 y 4.8 y sigue un tono abajo de la etiqueta (tema
            claro/oscuro, 24-sep-2026). */}
        {onAbrir && (
          <span style={{ opacity: 0.8 }}> · ver</span>
        )}
      </div>
    </>
  );
  if (!onAbrir) return <div className="card">{contenido}</div>;
  return (
    <button
      className="card"
      onClick={onAbrir}
      style={{
        // `.card` ya trae fondo, borde y padding; lo que hay que apagar es lo
        // que el navegador le pone a un <button> y que `.card` no cubre.
        cursor: 'pointer',
        font: 'inherit',
        color: 'inherit',
        textAlign: 'left',
        width: '100%',
      }}
    >
      {contenido}
    </button>
  );
}

function KpiView({
  items,
  slaMap,
  nombres,
  encabezado,
  pestanas,
  vista = 'incidencias',
}: {
  items: Incidencia[];
  slaMap: SlaMap;
  /** correo → nombre, para no enseñar correos en los rankings. */
  nombres: MapaNombres;
  /**
   * Lo que va entre el título y los filtros: el selector de periodo y su
   * resumen, que pone IndicadoresView (auditoría primer mes, 24-sep-2026).
   * KpiView sigue sin saber de dónde salen los datos.
   */
  encabezado?: React.ReactNode;
  /** Las pestañas de Indicadores (Incidencias · MKT…), bajo el título. */
  pestanas?: React.ReactNode;
  /**
   * Qué pestaña es (Erik, 18-nov-2026). En «incidencias» NO salen los
   * correos de los solicitantes de MKT ni la vía de reporte: ensuciaban lo
   * que ve un reportante que no es de MKT y exponían correos de gente de
   * fuera. Esas dos tarjetas solo van en «mkt», que ven manager,
   * coordinadores y el área MKT (IndicadoresView decide quién).
   */
  vista?: 'incidencias' | 'mkt';
}) {
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [fUN, setFUN] = useState('Todas');
  /** Metro (CM, EM) o Foránea (24-nov-2026). */
  const [fZona, setFZona] = useState<'Todas' | Zona>('Todas');
  /** Sub-departamento de Digital (PPD/SRD/OPC, 30-nov-2026). */
  const [fSub, setFSub] = useState<'Todos' | Subarea>('Todos');
  const [fArea, setFArea] = useState('Todas');
  const [fEst, setFEst] = useState('Todos');
  const [fNivel, setFNivel] = useState('Todos');
  const [fCat, setFCat] = useState('Todas');
  const [fSem, setFSem] = useState('Todas');
  /** Área que REPORTÓ (area_reportante): con esto MKT ve SUS indicadores. */
  const [fReporta, setFReporta] = useState('Todas');

  // Las áreas y catorcenas salen de los DATOS, no de una constante: así
  // aparecen también las áreas que no están en AREAS_RESP (Urban, Imprenta…).
  // La catorcena es número + año (14-oct-2026): la llave es "2026-21" y el
  // orden es por año y luego número, para no juntar la Cat-1 de dos años.
  const cats = useMemo(
    () =>
      ([...new Set(items.map(claveCatInc).filter(Boolean))] as string[]).sort((a, b) => {
        const x = leerClaveCatorcena(a);
        const y = leerClaveCatorcena(b);
        return (x?.anio ?? 0) - (y?.anio ?? 0) || (x?.numero ?? Number(a)) - (y?.numero ?? Number(b));
      }),
    [items]
  );
  const areas = useMemo(
    () =>
      [
        ...new Set(items.map((i) => i.area_responsable).filter(Boolean)),
      ].sort() as string[],
    [items]
  );
  const areasReportantes = useMemo(
    () =>
      [
        ...new Set(items.map((i) => i.area_reportante).filter(Boolean)),
      ].sort() as string[],
    [items]
  );

  /**
   * Las semanas que existen en los datos, de la más reciente hacia atrás.
   *
   * Se calculan de `fecha_reporte` con la misma fórmula del trigger, y NO se
   * leen de la columna `semana`: esa columna es texto, viene null en las
   * filas migradas y el trigger solo la rellena al insertar. Calcularla aquí
   * da el mismo número para todas las filas, incluidas las viejas. El día es
   * el de CDMX, como el trigger desde el 8-oct-2026.
   */
  const semanas = useMemo(
    () =>
      [
        ...new Set(
          items.map((i) => semanaDe(i.fecha_reporte && diaCdmx(i.fecha_reporte))).filter((x) => x != null)
        ),
      ].sort((a, b) => (b as number) - (a as number)) as number[],
    [items]
  );

  const f = useMemo(
    () =>
      items.filter((i) => {
        if (fUN !== 'Todas' && i.unidad_negocio !== fUN) return false;
        if (fZona !== 'Todas' && zonaDe(i) !== fZona) return false;
        if (fSub !== 'Todos' && i.subarea !== fSub) return false;
        if (fArea !== 'Todas' && i.area_responsable !== fArea) return false;
        if (fReporta !== 'Todas' && (i.area_reportante || '') !== fReporta)
          return false;
        if (fEst !== 'Todos' && i.estatus !== fEst) return false;
        if (fNivel !== 'Todos' && i.nivel !== fNivel) return false;
        if (fCat !== 'Todas' && claveCatInc(i) !== fCat) return false;
        if (fSem !== 'Todas' && String(semanaDe(i.fecha_reporte && diaCdmx(i.fecha_reporte))) !== fSem)
          return false;
        return true;
      }),
    [items, fUN, fZona, fSub, fArea, fReporta, fEst, fNivel, fCat, fSem]
  );

  const total = f.length;
  const cerradas = f.filter((i) => i.estatus === 'cerrada').length;
  const noRep = f.filter((i) => i.estatus === 'no_reparado').length;
  // Rechazos de reparación: SUMA de veces, no incidencias — una misma
  // incidencia rechazada dos veces cuenta 2. El contador lo lleva el
  // trigger inc_cuenta_rechazo (ver rechazos_reparacion.sql) y arranca
  // desde que ese script se corrió: lo anterior no es reconstruible.
  const rechazosRep = f.reduce(
    (a, i) => a + (i.rechazos_reparacion || 0),
    0
  );
  const conRechazo = f.filter((i) => (i.rechazos_reparacion || 0) > 0);
  const abiertas = f.filter(
    (i) => !['cerrada', 'no_reparado'].includes(i.estatus)
  ).length;
  // Efectividad = cerradas sobre las ya resueltas de un modo u otro.
  const efect = Math.round((cerradas / (cerradas + noRep || 1)) * 100);

  // Tiempo promedio de reparación: reporte → reparado.
  const tProm = useMemo(() => {
    const tiempos = f
      .filter((i) => i.repaired_at && i.fecha_reporte)
      .map(
        (i) =>
          (new Date(i.repaired_at as string).getTime() -
            new Date(i.fecha_reporte as string).getTime()) /
          3600000
      )
      .filter((h) => h >= 0 && h < MAX_HORAS_REPARACION);
    if (!tiempos.length) return null;
    return tiempos.reduce((a, b) => a + b, 0) / tiempos.length;
  }, [f]);

  /**
   * Validación → reparación. Es el tiempo del que responde el ÁREA: mide de
   * que le llegó el trabajo a que lo entregó.
   *
   * Es distinto de "Tiempo prom. reparación", que va de reporte a reparado y
   * por tanto incluye lo que la incidencia estuvo esperando al validador. Los
   * dos juntos dicen dónde se va el tiempo: si el de arriba es mucho mayor
   * que éste, el cuello no está en el área — está antes.
   */
  const tArea = useMemo(() => {
    const tiempos = f
      .map(horasValidacionReparacion)
      .filter((h): h is number => h != null && h < MAX_HORAS_REPARACION);
    if (!tiempos.length) return null;
    return tiempos.reduce((a, b) => a + b, 0) / tiempos.length;
  }, [f]);

  /**
   * Cuánto llevan atoradas las que están en proceso, y cuál es la peor.
   *
   * Va aparte de los otros dos tiempos porque mide algo distinto: aquéllos
   * miran lo YA resuelto, éste mira lo que sigue pendiente ahora mismo. Un
   * área puede tener un promedio de reparación excelente y al mismo tiempo
   * tres incidencias abandonadas hace un mes — el promedio de lo cerrado no
   * las ve, porque nunca se cerraron.
   */
  const { tEnProceso, peorEnProceso, nEnProceso } = useMemo(() => {
    const horas = f
      .map(horasEnProceso)
      .filter((h): h is number => h != null);
    if (!horas.length)
      return { tEnProceso: null, peorEnProceso: null, nEnProceso: 0 };
    return {
      tEnProceso: horas.reduce((a, b) => a + b, 0) / horas.length,
      peorEnProceso: Math.max(...horas),
      nEnProceso: horas.length,
    };
  }, [f]);

  // Cumplimiento de SLA. Solo cuenta lo que tiene reloj de inicio Y un SLA
  // definido para su área: el resto no es medible y contarlo mentiría.
  const { slaPct, nConSla } = useMemo(() => {
    const conSla = f.filter(
      (i) =>
        i.sla_reparacion_inicio &&
        slaMap[(i.area_responsable || '').toLowerCase()]
    );
    let enTiempo = 0;
    conSla.forEach((i) => {
      const hrs = slaMap[(i.area_responsable || '').toLowerCase()];
      // Si aún no se repara, el reloj corre hasta ahora.
      const fin = i.repaired_at ? new Date(i.repaired_at) : new Date();
      const trans =
        (fin.getTime() -
          new Date(i.sla_reparacion_inicio as string).getTime()) /
        3600000;
      if (trans <= hrs) enTiempo++;
    });
    return {
      slaPct: conSla.length
        ? Math.round((enTiempo / conSla.length) * 100)
        : null,
      nConSla: conSla.length,
    };
  }, [f, slaMap]);

  /**
   * Agrupa por clave y devuelve el top N descendente, CON las filas de cada
   * grupo. Guardarlas cuesta memoria pero es lo que hace que el popup enseñe
   * exactamente las mismas incidencias que contó la barra: si el detalle
   * volviera a filtrar por su cuenta, tarde o temprano los dos números se
   * separan y no hay forma de saber cuál está mal.
   */
  const top = (
    keyFn: (i: Incidencia) => string | null,
    n = TOP_N,
    fuente: Incidencia[] = f
  ): Fila[] => {
    const m = new Map<string, Incidencia[]>();
    fuente.forEach((i) => {
      const k = keyFn(i);
      if (!k) return;
      const prev = m.get(k);
      if (prev) prev.push(i);
      else m.set(k, [i]);
    });
    return [...m.entries()]
      .map(([etiqueta, filas]) => ({ etiqueta, n: filas.length, filas, clave: etiqueta }))
      .sort((a, b) => b.n - a.n)
      .slice(0, n);
  };

  const porUN = top((i) => i.unidad_negocio);
  const porArea = top((i) => i.area_responsable);
  const topInc = top((i) => i.nombre_incidencia);
  const incidenciasDigital = f.filter(
    (i) => areaEfectiva(i).trim().toLowerCase() === 'digital'
  );
  // Este es el indicador propio del área Digital. Incluye las que todavía no
  // ha clasificado el técnico: esconderlas inflaría artificialmente la
  // distribución de las categorías técnicas ya atendidas.
  const topIncDigital = top(
    (i) => i.incidencia_srd || 'Sin clasificar',
    TOP_N,
    incidenciasDigital
  );
  const porMueble = top((i) => i.tipo_mueble);
  // Solo se pinta si hay datos: en las unidades que no capturan lado, una
  // tarjeta con "Sin datos" es ruido permanente.
  const porLado = top((i) => i.lado);
  // Aquí interesa la clase de activo, no el código de una cara concreta.
  // En Biobox el inventario trae IID como tipo técnico, pero operativamente
  // el medio es una Máquina; el modelo/mueble se mide aparte en porMueble.
  const porTipoMedio = top((i) =>
    (i.unidad_negocio || '').trim().toLowerCase() === 'biobox'
      ? 'Máquina'
      : i.tipo_medio || i.medio
  );

  // Abiertas por antigüedad (Erik, 8-oct-2026): qué tan viejo es lo que
  // sigue pendiente, desde el reporte. Mismas "abiertas" que la tarjeta de
  // arriba. Los tramos van en su orden natural, no por cantidad.
  const porAntiguedad = useMemo((): Fila[] => {
    const grupos = TRAMOS_ANTIGUEDAD.map(([etiqueta]) => ({
      etiqueta,
      n: 0,
      filas: [] as Incidencia[],
      clave: etiqueta,
    }));
    const ahora = Date.now();
    f.forEach((i) => {
      if (['cerrada', 'no_reparado'].includes(i.estatus) || !i.fecha_reporte) return;
      const h = (ahora - Date.parse(i.fecha_reporte)) / 3600000;
      const k = TRAMOS_ANTIGUEDAD.findIndex(([, hasta]) => h < hasta);
      grupos[k < 0 ? grupos.length - 1 : k].filas.push(i);
    });
    grupos.forEach((g) => (g.n = g.filas.length));
    return grupos.some((g) => g.n) ? grupos : [];
  }, [f]);

  // Tendencia por semana (Erik, 8-oct-2026): reportadas por la semana de su
  // reporte y reparadas por la de su reparación, las dos con el día de CDMX.
  // Son las del periodo y filtros de arriba; se muestran las últimas.
  const tendencia = useMemo((): SemanaTendencia[] => {
    const m = new Map<number, SemanaTendencia>();
    const de = (sem: number) => {
      let x = m.get(sem);
      if (!x) m.set(sem, (x = { sem, rep: [], arr: [] }));
      return x;
    };
    f.forEach((i) => {
      const sr = i.fecha_reporte ? semanaDe(diaCdmx(i.fecha_reporte)) : null;
      if (sr != null) de(sr).rep.push(i);
      const sa = i.repaired_at ? semanaDe(diaCdmx(i.repaired_at)) : null;
      if (sa != null) de(sa).arr.push(i);
    });
    return [...m.values()].sort((a, b) => a.sem - b.sem).slice(-SEMANAS_TENDENCIA);
  }, [f]);

  // Reincidencias (Erik, 8-oct-2026): la misma falla en el mismo sitio y la
  // misma cara (o lado) que vuelve a reportarse antes de 30 días de la
  // anterior. Cuenta las incidencias de esa cadena; la etiqueta es como se
  // conoce el sitio (nombreSitio) más la falla.
  const reincidencias = useMemo((): Fila[] => {
    const porLlave = new Map<string, Incidencia[]>();
    f.forEach((i) => {
      if (
        !i.clave_sitio ||
        i.clave_sitio === CLAVE_SIN_MAQUINA ||
        !i.nombre_incidencia ||
        !i.fecha_reporte
      )
        return;
      const k = [i.clave_sitio, i.clave_medio || i.lado || '', i.nombre_incidencia].join('|');
      const lista = porLlave.get(k);
      if (lista) lista.push(i);
      else porLlave.set(k, [i]);
    });
    const out: Fila[] = [];
    porLlave.forEach((lista, k) => {
      if (lista.length < 2) return;
      lista.sort((a, b) => Date.parse(a.fecha_reporte!) - Date.parse(b.fecha_reporte!));
      const enCadena = new Set<Incidencia>();
      for (let j = 1; j < lista.length; j++) {
        const dif = Date.parse(lista[j].fecha_reporte!) - Date.parse(lista[j - 1].fecha_reporte!);
        if (dif <= VENTANA_REINCIDENCIA_MS) {
          enCadena.add(lista[j - 1]);
          enCadena.add(lista[j]);
        }
      }
      if (!enCadena.size) return;
      const una = lista[0];
      const sitio = nombreSitio(una.clave_sitio, lista.find((i) => i.nombre_biobox)?.nombre_biobox);
      out.push({
        etiqueta: `${sitio} · ${una.nombre_incidencia}`,
        n: enCadena.size,
        filas: [...enCadena],
        clave: k,
      });
    });
    return out.sort((a, b) => b.n - a.n).slice(0, TOP_N);
  }, [f]);

  // Tiempo por etapa (Erik, 8-oct-2026). Cada tramo se promedia con las que
  // lo tienen completo; "reparación → cierre" usa cerrada_en, que la base
  // guarda desde el 8-oct-2026 (las cerradas antes se rellenaron con la hora
  // de su aviso de cierre).
  const etapas = useMemo((): Etapa[] => {
    const horas = (a?: string | null, b?: string | null) =>
      a && b ? (Date.parse(b) - Date.parse(a)) / 3600000 : null;
    const valida = (h: number | null): h is number =>
      h != null && h >= 0 && h < MAX_HORAS_REPARACION;
    const prom = (hs: number[]) => (hs.length ? hs.reduce((x, y) => x + y, 0) / hs.length : null);
    const aValidar = f.map((i) => horas(i.fecha_reporte, i.validator_at)).filter(valida);
    const aReparar = f.map(horasValidacionReparacion).filter(valida);
    const aCerrar = f.map((i) => horas(i.repaired_at, i.cerrada_en)).filter(valida);
    return [
      { etiqueta: 'Reporte → validación', h: prom(aValidar), n: aValidar.length },
      { etiqueta: 'Validación → reparación', h: prom(aReparar), n: aReparar.length },
      { etiqueta: 'Reparación → cierre', h: prom(aCerrar), n: aCerrar.length },
    ];
  }, [f]);

  // Por plaza (Erik, 8-oct-2026): CM/EM de la clave, ya derivada por el
  // trigger en la columna `plaza`.
  const porPlaza = top((i) => nombrePlaza(i.plaza));

  // Sitios con más incidencias (propuesta de Codex, 10-sep-2026; hecha el
  // 8-oct-2026): la ubicación que necesita un arreglo de fondo y no otra
  // reparación suelta. Se agrupa por CLAVE (es única) y se muestra como la
  // conoce la operación (nombreSitio: la máquina o la pantalla por su
  // nombre, el impreso como EV_3244, Vía Verde como COL/POR), con cuántas
  // siguen abiertas. "Sin máquina" (MKT) no es un sitio y queda fuera.
  const porSitio = useMemo(
    () =>
      top((i) =>
        i.clave_sitio && i.clave_sitio !== CLAVE_SIN_MAQUINA ? i.clave_sitio : null
      ).map((x) => {
        const nombre = nombreSitio(
          x.etiqueta,
          x.filas.find((i) => i.nombre_biobox)?.nombre_biobox
        );
        const abiertasSitio = x.filas.filter(
          (i) => !['cerrada', 'no_reparado'].includes(i.estatus)
        ).length;
        return {
          ...x,
          etiqueta: nombre + (abiertasSitio ? ` · ${abiertasSitio} abiertas` : ''),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [f]
  );

  // Quién repara más. La agrupación sigue siendo por CORREO —es la identidad
  // real y dos personas pueden llamarse igual—; el nombre se pone solo al
  // pintar la etiqueta. Agrupar por nombre fusionaría a dos homónimos en una
  // sola barra.
  const porTecnico = useMemo(
    () =>
      top((i) => i.repaired_by_email).map((x) => ({
        ...x,
        etiqueta: nombreDe(nombres, x.etiqueta),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [f, nombres]
  );

  // Quién apoya más (Op. Bio Box de Biobox, 29-oct-2026): el técnico que
  // registraron como apoyo al reparar. Aparte de "Quién repara más", que no
  // cambia (Erik). Igual: por correo, con el nombre al pintar.
  const porApoyo = useMemo(
    () =>
      top((i) => i.apoyo_reparacion_email || null).map((x) => ({
        ...x,
        etiqueta: nombreDe(nombres, x.etiqueta),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [f, nombres]
  );

  // Quién levanta los reportes (captured_by). Igual que "Quién repara más":
  // se agrupa por CORREO (en minúsculas, para no partir a una persona en
  // dos barras) y el nombre se pone solo al pintar (Erik, 27-sep-2026).
  const porReportante = useMemo(
    () =>
      top((i) => (i.captured_by || '').trim().toLowerCase() || null).map((x) => ({
        ...x,
        etiqueta: nombreDe(nombres, x.etiqueta),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [f, nombres]
  );

  // Quiénes le piden más reportes a MKT: el correo del solicitante
  // (contacto_correo), que el formulario de MKT exige. Es gente de fuera,
  // sin nombre en el padrón: la etiqueta es el correo, en minúsculas para no
  // partir a una persona en dos barras (Erik, 27-sep-2026).
  // Solo en la pestaña MKT (18-nov-2026): fuera de ella ni se calcula.
  const esMkt = vista === 'mkt';
  const porSolicitante = esMkt
    ? top((i) => (i.contacto_correo || '').trim().toLowerCase() || null)
    : [];

  // Por dónde le llegan a MKT las solicitudes: via_reporte solo lo llena el
  // formulario de MKT (WhatsApp, Instagram, Facebook, Correo). Se pinta solo
  // si hay datos, como el lado: con otros filtros sería ruido permanente.
  const porVia = esMkt ? top((i) => i.via_reporte || null) : [];

  /** Contexto de los filtros puestos, para que el popup diga sobre qué es. */
  const contexto = [
    fUN !== 'Todas' ? fUN : '',
    fZona !== 'Todas' ? ZONA_LABEL[fZona] : '',
    fSub !== 'Todos' ? `Digital · ${fSub}` : '',
    fArea !== 'Todas' ? fArea : '',
    fReporta !== 'Todas' ? `Reporta ${fReporta}` : '',
    fEst !== 'Todos' ? EST_LABEL[fEst] || fEst : '',
    fNivel !== 'Todos' ? `Nivel ${fNivel}` : '',
    fCat !== 'Todas' ? etiquetaClaveCat(fCat) : '',
    fSem !== 'Todas' ? etiquetaSemana(Number(fSem)) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const colorSla =
    slaPct == null
      ? 'var(--muted)'
      : slaPct >= SLA_BIEN
        ? 'var(--ok)'
        : slaPct >= SLA_REGULAR
          ? 'var(--warn)'
          : 'var(--hi)';

  const abrir = (
    titulo: string,
    lista: Incidencia[],
    corte: 'sitio' | 'incidencia' = 'sitio',
    orden: 'cantidad' | 'tiempo' = 'cantidad'
  ) => setDetalle({ titulo, items: lista, corte, orden });

  /** Las que siguen detenidas, de la más atorada a la menos. */
  const abrirEnProceso = (titulo: string) =>
    abrir(
      titulo,
      f.filter((i) => horasEnProceso(i) != null),
      'sitio',
      'tiempo'
    );

  return (
    <>
      <h2 className="page">Indicadores</h2>
      {pestanas}
      <p className="phint">
        {esMkt
          ? 'Lo que reporta MKT: quién lo pide, por qué vía llega y cómo se atiende.'
          : 'Panel en vivo desde tus incidencias. Filtra y explora la operación.'}
      </p>
      {encabezado}

      {/* Píldoras (rediseño, oct-2026): en celular una fila deslizable en vez
          de 7 selects apilados a todo lo ancho; el que filtra se resalta. */}
      <div className="toolbar filtros-pildora">
        <select aria-label="Unidad de negocio" className={fUN !== 'Todas' ? 'on' : undefined} value={fUN} onChange={(e) => setFUN(e.target.value)}>
          <option value="Todas">Unidad: todas</option>
          {UNIDADES.map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
        <select
          aria-label="Zona"
          className={fZona !== 'Todas' ? 'on' : undefined}
          value={fZona}
          onChange={(e) => setFZona(e.target.value as 'Todas' | Zona)}
        >
          <option value="Todas">Zona: todas</option>
          <option value="metro">Metro (CDMX y Edomex)</option>
          <option value="foranea">Foránea</option>
        </select>
        <select
          aria-label="Sub-departamento de Digital"
          className={fSub !== 'Todos' ? 'on' : undefined}
          value={fSub}
          onChange={(e) => setFSub(e.target.value as 'Todos' | Subarea)}
        >
          <option value="Todos">Digital: todo</option>
          {SUBAREAS.map((s) => (
            <option key={s} value={s}>
              {s} · {SUBAREA_LABEL[s]}
            </option>
          ))}
        </select>
        {/* Las opciones de área, reporta, catorcena y semana salen de los
            datos. Al cambiar de periodo (IndicadoresView recarga SIN
            desmontar esto, para no perder los filtros) el valor elegido
            puede ya no existir en los datos nuevos: sin su opción, el select
            enseñaba "todas" mientras seguía filtrando por él y el panel salía
            en ceros sin explicación. Por eso se conserva la opción elegida
            (auditoría primer mes, 24-sep-2026). */}
        <select aria-label="Área responsable" className={fArea !== 'Todas' ? 'on' : undefined} value={fArea} onChange={(e) => setFArea(e.target.value)}>
          <option value="Todas">Área: todas</option>
          {areas.map((a) => (
            <option key={a}>{a}</option>
          ))}
          {fArea !== 'Todas' && !areas.includes(fArea) && (
            <option value={fArea}>{fArea}</option>
          )}
        </select>
        <select
          aria-label="Área que reporta"
          className={fReporta !== 'Todas' ? 'on' : undefined}
          value={fReporta}
          onChange={(e) => setFReporta(e.target.value)}
        >
          <option value="Todas">Reporta: todas</option>
          {areasReportantes.map((a) => (
            <option key={a}>{a}</option>
          ))}
          {fReporta !== 'Todas' && !areasReportantes.includes(fReporta) && (
            <option value={fReporta}>{fReporta}</option>
          )}
        </select>
        <select aria-label="Estatus" className={fEst !== 'Todos' ? 'on' : undefined} value={fEst} onChange={(e) => setFEst(e.target.value)}>
          <option value="Todos">Estatus: todos</option>
          {/* Sin «Duplicada»: los indicadores no las cargan (23-nov-2026). */}
          {Object.entries(EST_LABEL).filter(([k]) => k !== 'duplicada').map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select aria-label="Nivel" className={fNivel !== 'Todos' ? 'on' : undefined} value={fNivel} onChange={(e) => setFNivel(e.target.value)}>
          <option value="Todos">Nivel: todos</option>
          {Object.keys(NIVEL_COLOR).map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        <select aria-label="Catorcena" className={fCat !== 'Todas' ? 'on' : undefined} value={fCat} onChange={(e) => setFCat(e.target.value)}>
          <option value="Todas">Catorcena: todas</option>
          {cats.map((c) => (
            <option key={c} value={c}>
              {etiquetaClaveCat(c)}
            </option>
          ))}
          {fCat !== 'Todas' && !cats.includes(fCat) && (
            <option value={fCat}>{etiquetaClaveCat(fCat)}</option>
          )}
        </select>
        {/* Semana de lunes a domingo. La etiqueta trae el rango de fechas
            porque "Sem 27" a secas no le dice nada a nadie en una junta. */}
        <select aria-label="Semana" className={fSem !== 'Todas' ? 'on' : undefined} value={fSem} onChange={(e) => setFSem(e.target.value)}>
          <option value="Todas">Semana: todas</option>
          {semanas.map((n) => (
            <option key={n} value={n}>
              {etiquetaSemana(n)}
            </option>
          ))}
          {fSem !== 'Todas' && !semanas.some((n) => String(n) === fSem) && (
            <option value={fSem}>{etiquetaSemana(Number(fSem))}</option>
          )}
        </select>
      </div>

      {/* 10 tarjetas: 5 columnas en escritorio y 2 en el celular, para que
          ninguna fila quede a medias (con 4 columnas sobraban 2 huecos). */}
      <div className="cards cinco">
        <Card
          n={total}
          l="Incidencias"
          onAbrir={() => abrir('Todas las incidencias del filtro', f)}
        />
        {/* Los números con color van con el tono del estatus, legible en
            los dos temas (tema claro/oscuro, 24-sep-2026): el ámbar y el
            verde de EST_COLOR no se leen sobre blanco al sol. */}
        <Card
          n={abiertas}
          l="Abiertas"
          color={pintarTexto(EST_COLOR.en_proceso)}
          onAbrir={() =>
            abrir(
              'Abiertas',
              f.filter((i) => !['cerrada', 'no_reparado'].includes(i.estatus))
            )
          }
        />
        <Card
          n={cerradas}
          l="Cerradas"
          color={pintarTexto(EST_COLOR.cerrada)}
          onAbrir={() =>
            abrir(
              'Cerradas',
              f.filter((i) => i.estatus === 'cerrada')
            )
          }
        />
        {/* Efectividad sí se puede abrir, pero enseñando el DENOMINADOR: las
            resueltas de un modo u otro. Es el conjunto sobre el que se
            calculó el porcentaje. */}
        <Card
          n={efect + '%'}
          l="Efectividad"
          // Naranja como TEXTO: --accent en claro solo sirve de fondo.
          color={colorTono('acento')}
          onAbrir={() =>
            abrir(
              'Efectividad — cerradas contra no reparadas',
              f.filter((i) => ['cerrada', 'no_reparado'].includes(i.estatus))
            )
          }
        />
        <Card
          n={rechazosRep}
          l={`Rechazos de reparación${
            conRechazo.length ? ` (${conRechazo.length} inc.)` : ''
          }`}
          color={rechazosRep > 0 ? 'var(--hi)' : undefined}
          onAbrir={
            conRechazo.length
              ? () =>
                  abrir(
                    'Con reparación rechazada por el validador',
                    conRechazo
                  )
              : undefined
          }
        />
        <Card
          n={fmtH(tProm)}
          l="Tiempo prom. reparación"
          onAbrir={() =>
            abrir(
              'Con tiempo de reparación medible',
              f.filter((i) => i.repaired_at && i.fecha_reporte)
            )
          }
        />
        <Card
          n={fmtH(tEnProceso)}
          l={`En proceso ahora${nEnProceso ? ` (${nEnProceso})` : ''}`}
          // Se colorea con SU propio valor, no con el peor: antes las dos
          // tarjetas se ponían rojas por la misma condición y el promedio
          // parecía malo aunque estuviera bien, solo porque había una atorada.
          color={tEnProceso != null && tEnProceso > 72 ? 'var(--hi)' : undefined}
          onAbrir={
            nEnProceso
              ? () => abrirEnProceso('En proceso — cuánto llevan detenidas')
              : undefined
          }
        />
        {/* SUBIDA DESDE ABAJO: estaba en una tarjeta suelta al fondo, sin
            poder abrirse. Es el número más accionable del panel —hay algo
            detenido 80 días— y estaba enterrado bajo seis rankings. */}
        <Card
          n={fmtH(peorEnProceso)}
          l="Peor en proceso"
          color={
            peorEnProceso != null && peorEnProceso > 72 ? 'var(--hi)' : undefined
          }
          onAbrir={
            peorEnProceso != null
              ? () => abrirEnProceso('Lo que lleva más tiempo detenido')
              : undefined
          }
        />
        <Card
          n={fmtH(tArea)}
          l="Validación → reparación"
          onAbrir={() =>
            abrir(
              'Con tiempo de validación a reparación medible',
              f.filter((i) => horasValidacionReparacion(i) != null)
            )
          }
        />
        <Card
          n={slaPct == null ? '—' : slaPct + '%'}
          l={`SLA en tiempo${nConSla ? ` (${nConSla})` : ''}`}
          color={colorSla}
          onAbrir={
            nConSla
              ? () =>
                  abrir(
                    'Medibles contra SLA',
                    f.filter(
                      (i) =>
                        i.sla_reparacion_inicio &&
                        slaMap[(i.area_responsable || '').toLowerCase()]
                    )
                  )
              : undefined
          }
        />
      </div>

      {/* Tarjetas de media pantalla, de dos en dos y en parejas de altura
          parecida (Erik, 8-oct-2026: las de 3 renglones junto a las de 8
          dejaban huecos). Reemplaza el orden del 10-sep-2026 solo en eso:
          unidad y plaza; top incidencias y carga por área; Digital y
          mueble; quién repara y lado; quién reporta (app y MKT); vía y tipo
          de medio; tiempos y antigüedad. La que se queda sin pareja va a lo
          ancho (ver Rejilla). */}
      <Rejilla
        tarjetas={[
          <TarjetaBarras key="unidad" titulo="Por unidad de negocio">
            <Bars
              data={porUN}
              color="var(--accent2)"
              onAbrir={(x) => abrir(`Unidad: ${x.etiqueta}`, x.filas)}
            />
          </TarjetaBarras>,
          porPlaza.length > 0 && (
            <TarjetaBarras key="plaza" titulo="Por plaza">
              <Bars
                data={porPlaza}
                color="var(--accent2)"
                etiquetaAncha
                onAbrir={(x) => abrir(`Plaza: ${x.etiqueta}`, x.filas)}
              />
            </TarjetaBarras>
          ),
          <TarjetaBarras key="top" titulo="Top incidencias">
            <Bars data={topInc} color="var(--hi)" onAbrir={(x) => abrir(x.etiqueta, x.filas)} />
          </TarjetaBarras>,
          <TarjetaBarras key="area" titulo="Carga por área responsable">
            <Bars
              data={porArea}
              color="var(--warn)"
              onAbrir={(x) =>
                // Abre en el corte POR INCIDENCIA: la pregunta al hacer clic
                // en un área es "qué me está llegando", no "de qué sitio".
                abrir(`Área: ${x.etiqueta}`, x.filas, 'incidencia')
              }
            />
          </TarjetaBarras>,
          incidenciasDigital.length > 0 && (
            <TarjetaBarras key="digital" titulo="Clasificación técnica Digital">
              <Bars
                data={topIncDigital}
                color="var(--accent2)"
                onAbrir={(x) => abrir(`Digital: ${x.etiqueta}`, x.filas, 'incidencia')}
              />
            </TarjetaBarras>
          ),
          <TarjetaBarras key="mueble" titulo="Mueble más afectado">
            <Bars
              data={porMueble}
              color="var(--purple)"
              onAbrir={(x) => abrir(`Mueble: ${x.etiqueta}`, x.filas)}
            />
          </TarjetaBarras>,
          <TarjetaBarras key="tecnico" titulo="Quién repara más">
            <Bars
              data={porTecnico}
              color="var(--ok)"
              onAbrir={(x) => abrir(`Reparadas por ${x.etiqueta}`, x.filas)}
            />
          </TarjetaBarras>,
          // Solo si hay datos: hoy solo Op. Bio Box de Biobox lo registra.
          porApoyo.length > 0 && (
            <TarjetaBarras key="apoyo" titulo="Quién apoya más">
              <Bars
                data={porApoyo}
                color="var(--ok)"
                onAbrir={(x) => abrir(`Con apoyo de ${x.etiqueta}`, x.filas)}
              />
            </TarjetaBarras>
          ),
          porLado.length > 0 && (
            <TarjetaBarras key="lado" titulo="Lado de la cara">
              <Bars
                data={porLado}
                color="var(--purple)"
                onAbrir={(x) => abrir(`Lado ${x.etiqueta}`, x.filas)}
              />
            </TarjetaBarras>
          ),
          <TarjetaBarras key="reportante" titulo="Usuarios que reportan">
            <Bars
              data={porReportante}
              color="var(--accent2)"
              onAbrir={(x) => abrir(`Reportadas por ${x.etiqueta}`, x.filas)}
            />
          </TarjetaBarras>,
          porSolicitante.length > 0 && (
            <TarjetaBarras key="solicitante" titulo="Usuarios que más reportan (correo, MKT)">
              <Bars
                data={porSolicitante}
                color="var(--warn)"
                etiquetaAncha
                onAbrir={(x) => abrir(`Solicitadas por ${x.etiqueta}`, x.filas)}
              />
            </TarjetaBarras>
          ),
          porVia.length > 0 && (
            <TarjetaBarras key="via" titulo="Vía de reporte (MKT)">
              <Bars
                data={porVia}
                color="var(--purple)"
                onAbrir={(x) => abrir(`Vía de reporte: ${x.etiqueta}`, x.filas)}
              />
            </TarjetaBarras>
          ),
          <TarjetaBarras key="tipo-medio" titulo="Tipo de medio más afectado">
            <Bars
              data={porTipoMedio}
              color="var(--accent2)"
              onAbrir={(x) => abrir(`Tipo de medio: ${x.etiqueta}`, x.filas)}
            />
          </TarjetaBarras>,
          <TarjetaBarras key="etapas" titulo="Tiempo por etapa (promedio)">
            <Etapas data={etapas} />
          </TarjetaBarras>,
          <TarjetaBarras key="antiguedad" titulo="Abiertas por antigüedad">
            <Bars
              data={porAntiguedad}
              color="var(--accent2)"
              onAbrir={(x) => abrir(`Abiertas: ${x.etiqueta.toLowerCase()}`, x.filas, 'incidencia')}
            />
          </TarjetaBarras>,
        ]}
      />

      {/* A lo ancho: semanas, y etiquetas de sitio + falla que no caben en media tarjeta. */}
      <TarjetaBarras titulo="Tendencia por semana" style={{ marginTop: 16 }}>
        <BarsSemanas data={tendencia} onAbrir={(t, filas) => abrir(t, filas, 'incidencia')} />
      </TarjetaBarras>

      <TarjetaBarras
        titulo="Reincidencias (misma falla, sitio y cara en menos de 30 días)"
        style={{ marginTop: 16 }}
      >
        <Bars
          data={reincidencias}
          color="var(--hi)"
          etiquetaAncha
          onAbrir={(x) => abrir(`Reincidencia: ${x.etiqueta}`, x.filas, 'incidencia')}
        />
      </TarjetaBarras>

      {porSitio.length > 0 && (
        <TarjetaBarras titulo="Sitios con más incidencias" style={{ marginTop: 16 }}>
          <Bars
            data={porSitio}
            color="var(--hi)"
            etiquetaAncha
            onAbrir={(x) =>
              // Por incidencia: en un sitio la pregunta es "qué le pasa".
              abrir(
                `Sitio: ${nombreSitio(x.clave, x.filas.find((i) => i.nombre_biobox)?.nombre_biobox)}`,
                x.filas,
                'incidencia'
              )
            }
          />
        </TarjetaBarras>
      )}

      <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 14 }}>
        Las semanas van de lunes a domingo, con la misma numeración que la
        columna “Sem” de cada incidencia. Toca cualquier número o barra para
        ver qué hay detrás. “Tiempo prom.
        reparación” va de reporte a reparado, así que incluye la espera al
        validador; “Validación → reparación” mide solo lo que tardó el área. El
        % de SLA se calcula sobre incidencias del flujo nuevo (con reloj de
        inicio).
      </div>

      {detalle && (
        <KpiDetalleModal
          titulo={detalle.titulo}
          subtitulo={contexto}
          items={detalle.items}
          corteInicial={detalle.corte}
          orden={detalle.orden}
          onClose={() => setDetalle(null)}
        />
      )}
    </>
  );
}

export default KpiView;
