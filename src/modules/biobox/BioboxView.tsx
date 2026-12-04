// Máquinas por ruta, estado del inventario e incidencias abiertas.
import { CircleCheck, Compass, MapPinCheck, Router } from 'lucide-react';
import { useState, useEffect, useMemo, useCallback, useRef, useDeferredValue } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { sb } from '../../lib/supabase';
import { tope } from '../../lib/envios';
import IrAqui from '../../components/IrAqui';
import { resumenMaquinas, HORAS_ALARMA } from '../../lib/estadoMaquina';
import type { MapaResumen } from '../../lib/estadoMaquina';
import { fmtHoras, sinAcentos, NARANJA } from '../../lib/helpers';
import { colorTono, fondoTono, bordeTono } from '../../lib/tonos';
import { ESTADOS_NUC, ETIQUETA_NUC, TONO_NUC, estadoNuc, type AvisoNuc, type EstadoNuc } from '../../lib/avisoNuc';
import { tramosGoogleMaps } from '../../lib/navegacion';
import { UNIDADES_BIOBOX } from '../../lib/constants';
import { COLUMNAS_IDS_ANTERIORES, anterioresDe, armarIdsAnteriores, type IdAnterior, type IdsAnteriores } from '../../lib/idsAnteriores';
import { fueraDeLinea, maquinasUnicas, indicadoresMaquinas, pendienteRevision } from '../../lib/maquinasBiobox';
import type { IndicadorMaquinas, MaquinaBiobox } from '../../lib/maquinasBiobox';
import {
  DIAS_RECORDATORIO,
  DIAS_VISITA_AMBAR,
  atrasadaParaRecordatorio,
  diasDesde,
  diasParaOrden,
  estaLejos,
  semaforoVisita,
  textoDiasVisita,
  ultimoContacto,
} from '../../lib/visitaMaquina';
import {
  suscribirVisitas,
  visitasMaquinaEnviadasEnSesion,
  visitasPendientes,
  type VisitaPendiente,
} from '../../lib/visitas';
import { guardarMaquinasBioboxLocal, haySesionReal, leerMaquinasBioboxLocal } from '../../lib/datosLocales';
import EstadoMaquinaPanel from './EstadoMaquinaPanel';
import RevisionModal from './RevisionModal';
import HistorialModal from './HistorialModal';
import VisitaMaquinaModal from './VisitaMaquinaModal';
import CerrarModal from '../../components/CerrarModal';
import Ic from '../../components/Ic';

type Orden = 'abandono' | 'secuencia' | 'nombre';

function nombreRuta(u: MaquinaBiobox): string {
  return u.ruta_nombre || 'Ruta ' + u.ruta_numero;
}

/**
 * El color de la ruta como variable CSS (--ruta) para `.ruta-nombre`. En el
 * tema claro index.css lo pinta como punto junto al nombre en vez de como
 * color de letra: los colores que cada quien elige en Rutas (ámbar, verde
 * azulado…) no se leen como texto sobre claro. En oscuro no se usa: ahí
 * sigue mandando el `color` en línea de siempre (tema claro/oscuro,
 * 24-sep-2026).
 */
function varRuta(color: string | null | undefined): CSSProperties {
  return color ? ({ '--ruta': color } as CSSProperties) : {};
}

/** La última visita rápida de una máquina (vw_maquina_ultima_visita). */
type UltimaVisita = {
  visitado_en: string;
  usuario_email: string | null;
  funciona: boolean;
  distancia_m: number | null;
  /** Margen del GPS; las copias del teléfono de antes del 30-oct no lo traen. */
  precision_m?: number | null;
};

/** Máquina del inventario que no está en ninguna ruta. */
type SinRuta = {
  site_id: string;
  site_legacy_id: string | null;
  direccion: string | null;
  municipio: string | null;
  latitud: number | null;
  longitud: number | null;
  face_status: string | null;
  tipo_medio: string | null;
};

const COLOR_SEMAFORO ={ verde: 'var(--ok)', ambar: 'var(--st-ambar)', rojo: 'var(--bad)' } as const;

/** Colores de la pastilla del NUC, los mismos del módulo Aviso NUC. */
function pastillaNuc(e: EstadoNuc) {
  const t = TONO_NUC[e];
  return { color: colorTono(t), background: fondoTono(t), borderColor: bordeTono(t) };
}

const REFRESCO_NUC_MS = 60 * 1000;
/** Tarjetas por tanda en la lista («Ver N más»). */
const TANDA_MAQUINAS = 40;

function BioboxView({ email, misDep, unidadesNuc = [], recargarSignal = 0, soloLectura = false, onAbrirIncidencia }: {
  email: string;
  /** Lleva a Incidencias con ese folio enfocado: reporte completo y chat (Erik, 19-nov-2026). */
  onAbrirIncidencia?: (recordId: string) => void;
  misDep: string[];
  /** Unidades cuyo Aviso NUC puede leer (unidadesAvisoNuc); en las demás no se enseña. */
  unidadesNuc?: string[];
  recargarSignal?: number;
  /** Viewer (Consulta, Erik 3-nov-2026): ve máquinas, incidencias e historial; no revisa ni visita. */
  soloLectura?: boolean;
}) {
  const [cargando, setCargando] = useState(true);
  const [err, setErr] = useState('');
  const [ubics, setUbics] = useState<MaquinaBiobox[]>([]);
  const [estado, setEstado] = useState<MapaResumen>({});
  const [unidad, setUnidad] = useState(UNIDADES_BIOBOX[0] || 'Biobox');
  const [medio, setMedio] = useState('todos');
  const [rutaFoco, setRutaFoco] = useState<string | null>(null);
  const [orden, setOrden] = useState<Orden>('abandono');
  const [soloPendientes, setSoloPendientes] = useState(false);
  const [revisando, setRevisando] = useState<MaquinaBiobox | null>(null);
  const [historial, setHistorial] = useState<MaquinaBiobox | null>(null);
  const [busca, setBusca] = useState('');
  const [actualizado, setActualizado] = useState<Date | null>(null);
  const [detalle, setDetalle] = useState<string | null>(null);
  const [maquinaAbierta, setMaquinaAbierta] = useState<string | null>(null);
  // Visita rápida (29-oct-2026).
  const [visitas, setVisitas] = useState<Record<string, UltimaVisita>>({});
  const [visitando, setVisitando] = useState<MaquinaBiobox | null>(null);
  const [aviso, setAviso] = useState('');
  const [pend, setPend] = useState<VisitaPendiente[]>([]);
  const [enviadasMaq, setEnviadasMaq] = useState<{ site_id: string; visitado_en: string; funciona: boolean }[]>([]);
  /** Fecha de la copia del teléfono que se está enseñando (sin señal). */
  const [copiaDe, setCopiaDe] = useState<string | null>(null);
  // Estado del NUC (Aviso NUC) en la lista, para no tener que abrir ese
  // módulo (Erik, 30-oct-2026). null = no se pudo leer o no le toca verlo:
  // entonces no se enseña nada, para no pintar «En línea» sin saberlo.
  const [nuc, setNuc] = useState<Map<string, AvisoNuc> | null>(null);
  const [filtroNuc, setFiltroNuc] = useState<EstadoNuc | null>(null);
  // Rutas donde esta persona es el técnico de Op. Bio Box (ruta_tecnicos,
  // 30-oct-2026): sus máquinas salen primero. Puede ver y visitar todas.
  const [misRutas, setMisRutas] = useState<Set<number>>(new Set());
  const [soloMias, setSoloMias] = useState(false);
  // Máquinas del inventario sin ruta (píldora «Sin asignar», 4-dic-2026).
  const [sinRuta, setSinRuta] = useState<SinRuta[] | null>(null);
  const [verSinRuta, setVerSinRuta] = useState(false);
  const solicitud = useRef(0);
  const veNuc = unidadesNuc.includes(unidad);
  // IDs viejos de las máquinas (3-nov-2026): buscar por ellos y enseñarlos.
  // Sin señal o sin respuesta, la lista sigue igual, solo sin el alias.
  const [idsAnteriores, setIdsAnteriores] = useState<IdsAnteriores>(new Map());
  useEffect(() => {
    let vivo = true;
    void sb.from('inventario_ids_anteriores').select(COLUMNAS_IDS_ANTERIORES).limit(1000)
      .then(({ data }) => { if (vivo) setIdsAnteriores(armarIdsAnteriores(data as IdAnterior[] | null)); });
    return () => { vivo = false; };
  }, []);
  const anteriores = useCallback(
    (u: MaquinaBiobox) => anterioresDe(idsAnteriores, u.vendor_face_id || u.site_id),
    [idsAnteriores]
  );

  const cargarNuc = useCallback(async () => {
    if (!veNuc) { setNuc(null); return; }
    const { data, error } = await sb.from('nuc_avisos').select('*')
      .eq('unidad_negocio', unidad).neq('estado', 'en_linea');
    if (error) { setNuc(null); return; }
    setNuc(new Map(((data || []) as AvisoNuc[]).map((a) => [a.site_id, a])));
  }, [veNuc, unidad]);

  // Sus rutas como técnico. Si falla (sin señal), la lista sale completa.
  useEffect(() => {
    let vivo = true;
    void sb.from('ruta_tecnicos').select('ruta_id').eq('usuario_email', email.toLowerCase())
      .then(({ data, error }) => {
        if (!vivo || error) return;
        const ids = new Set(((data || []) as { ruta_id: number }[]).map((r) => r.ruta_id));
        setMisRutas(ids);
        setSoloMias(ids.size > 0);
      });
    return () => { vivo = false; };
  }, [email, recargarSignal]);

  // Como el tablero de Aviso NUC: cada minuto con la pestaña a la vista y
  // al volver a ella.
  useEffect(() => {
    setNuc(null);
    void cargarNuc();
    const tic = () => { if (document.visibilityState === 'visible') void cargarNuc(); };
    const id = window.setInterval(tic, REFRESCO_NUC_MS);
    document.addEventListener('visibilitychange', tic);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tic); };
  }, [cargarNuc, recargarSignal]);

  /** reordenar=false: refresca datos sin mover las tarjetas (tras guardar una revisión). */
  const cargar = useCallback(async (reordenar = true) => {
    const turno = ++solicitud.current;
    setCargando(true);
    setErr('');
    try {
      // La vista aporta rutas, ubicación y última revisión. El estado de
      // inventario se consulta aparte para el indicador No comercializable.
      const filas: MaquinaBiobox[] = [];
      for (let inicio = 0; ; inicio += 500) {
        const { data, error } = await sb.from('vw_revision_ubicaciones')
          .select('ubicacion_id,ruta_id,ruta_numero,ruta_nombre,ruta_color,unidad_negocio,tipo_medio,ruta_activa,site_id,secuencia,vendor_face_id,site_legacy_id,direccion,municipio,estado,tipo_mueble,medio,latitud,longitud,navegable,revision_id,ultima_revision,ultimo_revisor,estado_maquina,puntos_anomalia,dias_sin_revision')
          .eq('unidad_negocio', unidad)
          .order('ubicacion_id')
          .range(inicio, inicio + 499)
          // Con tope (11-nov-2026): una red colgada nunca llegaba al catch,
          // así que ni se usaba la copia del teléfono ni se soltaba «Actualizar».
          .abortSignal(tope(20000));
        if (error) throw new Error('No se pudieron cargar las máquinas: ' + error.message);
        if (turno !== solicitud.current) return;
        filas.push(...(data || []).map((u) => ({ ...u, face_status: null })));
        if (!data || data.length < 500) break;
      }
      const claves = [...new Set(filas.map((u) => u.vendor_face_id).filter((v): v is string => !!v))];
      const estadosInventario = new Map<string, string | null>();
      // Se cruza por la misma cara que selecciona la vista para esta máquina.
      for (let inicio = 0; inicio < claves.length; inicio += 100) {
        const { data, error } = await sb.from('inventario')
          .select('vendor_face_id,face_status')
          .in('vendor_face_id', claves.slice(inicio, inicio + 100))
          .abortSignal(tope(20000));
        if (error) throw new Error('No se pudo consultar el estado del inventario: ' + error.message);
        if (turno !== solicitud.current) return;
        for (const u of data || []) estadosInventario.set(u.vendor_face_id, u.face_status);
      }
      const resumen: MapaResumen = {};
      const sitios = [...new Set(filas.map((u) => u.site_id))];
      for (let inicio = 0; inicio < sitios.length; inicio += 100) {
        Object.assign(resumen, await resumenMaquinas(sitios.slice(inicio, inicio + 100), true));
        if (turno !== solicitud.current) return;
      }
      // Última visita rápida de cada máquina. Si falla no tumba la lista:
      // solo faltan los días sin visita (cuentan las revisiones).
      const ultimas: Record<string, UltimaVisita> = {};
      let visitasCompletas = true;
      for (let inicio = 0; inicio < sitios.length; inicio += 100) {
        const { data, error } = await sb.from('vw_maquina_ultima_visita')
          .select('site_id,visitado_en,usuario_email,funciona,distancia_m,precision_m')
          .in('site_id', sitios.slice(inicio, inicio + 100))
          .abortSignal(tope(20000));
        if (turno !== solicitud.current) return;
        if (error) {
          visitasCompletas = false;
          break;
        }
        for (const v of data || []) ultimas[v.site_id] = v as UltimaVisita;
      }
      const maquinas = filas.map((u) => ({ ...u, face_status: estadosInventario.get(u.vendor_face_id || '') ?? null }));
      setUbics(maquinas);
      setEstado(resumen);
      setVisitas(ultimas);
      setCopiaDe(null);
      setActualizado(new Date());
      if (reordenar) setFotoOrden((n) => n + 1);
      if (!visitasCompletas) setErr('No se pudieron leer las visitas rápidas: los días sin visita solo cuentan las revisiones.');
      // Copia para abrir el módulo sin señal: solo lo que llegó completo y
      // con sesión REAL (una consulta anónima trae [] sin error).
      else if (await haySesionReal(email))
        void guardarMaquinasBioboxLocal(email, unidad, { maquinas, estado: resumen, visitas: ultimas });
    } catch (error) {
      if (turno !== solicitud.current) return;
      const copia = await leerMaquinasBioboxLocal<MaquinaBiobox, MapaResumen[string], UltimaVisita>(email, unidad);
      if (turno !== solicitud.current) return;
      if (copia && copia.maquinas.length) {
        setUbics(copia.maquinas);
        setEstado(copia.estado as MapaResumen);
        setVisitas(copia.visitas);
        setCopiaDe(copia.guardado);
        setActualizado(null);
        if (reordenar) setFotoOrden((n) => n + 1);
      } else setErr(error instanceof Error ? error.message : 'No se pudieron actualizar las máquinas.');
    } finally {
      if (turno === solicitud.current) setCargando(false);
    }
  }, [unidad, email]);

  // La cola de visitas rápidas: ⏳ en cada máquina mientras no entre, y las
  // que ya entraron en esta pestaña cuentan aunque no se haya recargado.
  useEffect(() => {
    let vivo = true;
    let t: number | undefined;
    const leer = async () => {
      const l = await visitasPendientes(email).catch(() => [] as VisitaPendiente[]);
      if (!vivo) return;
      setPend(l.filter((p) => p.destino === 'maquina'));
      setEnviadasMaq(visitasMaquinaEnviadasEnSesion(email));
    };
    const alCambiar = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => void leer(), 200);
    };
    const quitar = suscribirVisitas(alCambiar);
    void leer();
    return () => {
      vivo = false;
      window.clearTimeout(t);
      quitar();
    };
  }, [email]);

  /** Por máquina: la marca más reciente (visita rápida, en cola o revisión). */
  const contacto = useMemo(() => {
    const m = new Map<string, { dias: number | null; pendiente: VisitaPendiente | null }>();
    const enSesion = new Map<string, string>();
    for (const e of enviadasMaq) enSesion.set(e.site_id, ultimoContacto(enSesion.get(e.site_id), e.visitado_en) || e.visitado_en);
    const enCola = new Map<string, VisitaPendiente>();
    for (const p of pend) {
      const prev = enCola.get(p.site_id);
      if (!prev || ultimoContacto(prev.visitado_en, p.visitado_en) === p.visitado_en) enCola.set(p.site_id, p);
    }
    const ahora = new Date();
    for (const u of ubics) {
      if (m.has(u.site_id)) continue;
      const cola = enCola.get(u.site_id) || null;
      const ultimo = ultimoContacto(
        visitas[u.site_id]?.visitado_en,
        enSesion.get(u.site_id),
        cola?.visitado_en,
        u.ultima_revision
      );
      m.set(u.site_id, { dias: diasDesde(ultimo, ahora), pendiente: cola });
    }
    return m;
  }, [ubics, visitas, enviadasMaq, pend]);

  const diasVisita = useCallback((u: MaquinaBiobox) => contacto.get(u.site_id)?.dias ?? null, [contacto]);

  // Orden fijo mientras el técnico trabaja (4-dic-2026): «más urgente
  // primero» usa la foto de días tomada al cargar, no los días vivos, para
  // que una visita o revisión recién hecha no mueva las tarjetas bajo el dedo
  // (ver diasParaOrden). La foto se toma cuando cargar(true) termina: al
  // abrir, con «Actualizar», al cambiar de unidad o con el ↻ de arriba; NO
  // tras guardar una revisión. La tarjeta sí enseña al momento «Visitada hoy».
  const [diasCongelados, setDiasCongelados] = useState<Map<string, number | null> | null>(null);
  const [fotoOrden, setFotoOrden] = useState(0);
  const diasVisitaRef = useRef(diasVisita);
  const ubicsRef = useRef(ubics);
  useEffect(() => {
    diasVisitaRef.current = diasVisita;
    ubicsRef.current = ubics;
  });
  useEffect(() => {
    if (!fotoOrden) return;
    setDiasCongelados(new Map(ubicsRef.current.map((u) => [u.site_id, diasVisitaRef.current(u)])));
  }, [fotoOrden]);
  const diasOrden = useCallback(
    (u: MaquinaBiobox) => diasParaOrden(diasCongelados, u.site_id, () => diasVisita(u)),
    [diasCongelados, diasVisita]
  );

  useEffect(() => {
    void cargar();
    // Descarta respuestas de una unidad anterior o de una recarga superada.
    return () => { solicitud.current++; };
  }, [cargar, recargarSignal]);

  useEffect(() => {
    if (!verSinRuta) return;
    const cerrar = (e: KeyboardEvent) => { if (e.key === 'Escape') setVerSinRuta(false); };
    document.addEventListener('keydown', cerrar);
    return () => document.removeEventListener('keydown', cerrar);
  }, [verSinRuta]);

  useEffect(() => {
    if (!detalle) return;
    const cerrar = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetalle(null); };
    document.addEventListener('keydown', cerrar);
    return () => document.removeEventListener('keydown', cerrar);
  }, [detalle]);

  const rutas = useMemo(() => {
    const m = new Map<string, { nombre: string; color: string; sitios: Set<string> }>();
    ubics.forEach((u) => {
      const nombre = nombreRuta(u);
      const ruta = m.get(nombre) || { nombre, color: u.ruta_color, sitios: new Set<string>() };
      ruta.sitios.add(u.site_id);
      m.set(nombre, ruta);
    });
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [ubics]);

  // El filtro corre con la búsqueda diferida (12-nov-2026): al escribir, la
  // caja responde al instante y la lista se rehace cuando React tiene tiempo.
  const buscaDiferida = useDeferredValue(busca);
  // Técnico libre (Erik, 3-dic-2026): su ruta no tiene máquinas (p. ej.
  // «Ruta Abierta» de Ismael) y visita cualquiera. Sin máquinas en sus rutas,
  // «Solo mis rutas» no aplica: ve todas.
  const tengoMaquinas = useMemo(() => ubics.some((u) => misRutas.has(u.ruta_id)), [ubics, misRutas]);
  const visibles = useMemo(() => {
    const q = sinAcentos(buscaDiferida.trim());
    const filas = maquinasUnicas(ubics
      .filter((u) => !soloMias || !tengoMaquinas || misRutas.has(u.ruta_id))
      .filter((u) => rutaFoco == null || nombreRuta(u) === rutaFoco)
      .filter((u) => medio === 'todos' || u.medio === medio)
      .filter((u) => !soloPendientes || pendienteRevision(u))
      .filter((u) => !filtroNuc || !nuc || estadoNuc(nuc.get(u.site_id)) === filtroNuc)
      .filter((u) => !q || sinAcentos([u.site_legacy_id, u.direccion, u.site_id, ...anteriores(u)].join(' ')).includes(q)));
    // "Más urgente": la que lleva más días sin que nadie pase (visita rápida
    // o revisión); nunca visitada va primero. Con los días de la última
    // carga (diasOrden), para que la lista no se mueva al visitar.
    return filas.sort((a, b) => orden === 'abandono'
      ? (diasOrden(b) ?? Number.MAX_SAFE_INTEGER) - (diasOrden(a) ?? Number.MAX_SAFE_INTEGER)
      : orden === 'secuencia'
      ? (a.secuencia ?? 9999) - (b.secuencia ?? 9999) || a.site_id.localeCompare(b.site_id)
      : (a.site_legacy_id || a.site_id).localeCompare(b.site_legacy_id || b.site_id, undefined, { numeric: true }));
  }, [ubics, rutaFoco, medio, buscaDiferida, orden, soloPendientes, diasOrden, filtroNuc, nuc, soloMias, misRutas, tengoMaquinas, anteriores]);

  // Se pintan por tandas (12-nov-2026): las ~190 tarjetas juntas tardaban en
  // el teléfono al abrir y al cambiar cualquier filtro. Los indicadores, los
  // tramos y los conteos siguen usando la lista completa.
  const [limite, setLimite] = useState(TANDA_MAQUINAS);
  useEffect(() => {
    setLimite(TANDA_MAQUINAS);
  }, [unidad, rutaFoco, medio, buscaDiferida, orden, soloPendientes, filtroNuc, soloMias]);
  const enLista = visibles.slice(0, limite);
  // El detalle de un indicador también va por tandas: «Total» trae las 190.
  // Vuelve a la primera tanda al abrirlo (en el onClick del indicador).
  const [limiteDetalle, setLimiteDetalle] = useState(TANDA_MAQUINAS);

  // Máquinas activas del inventario que no están en ninguna ruta (Erik,
  // 4-dic-2026): no salen en la lista porque la vista parte de las rutas.
  // Se leen después de cada carga; sin señal o con error, la píldora no sale.
  useEffect(() => {
    if (!ubics.length) { setSinRuta(null); return; }
    let vivo = true;
    const enRuta = new Set(ubics.map((u) => u.site_id));
    void sb.from('inventario')
      .select('site_id,site_legacy_id,direccion,municipio,latitud,longitud,face_status,tipo_medio')
      .eq('unidad_negocio', unidad)
      .limit(2000)
      .abortSignal(tope(20000))
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error) { setSinRuta(null); return; }
        const vistos = new Set<string>();
        const fuera = ((data || []) as SinRuta[]).filter((m) => {
          if (enRuta.has(m.site_id) || vistos.has(m.site_id) || fueraDeLinea(m)) return false;
          vistos.add(m.site_id);
          return true;
        });
        setSinRuta(fuera.sort((a, b) => (a.site_legacy_id || a.site_id).localeCompare(b.site_legacy_id || b.site_id, undefined, { numeric: true })));
      }, () => { if (vivo) setSinRuta(null); });
    return () => { vivo = false; };
  }, [ubics, unidad]);

  /** Leyenda del NUC: cuántas máquinas de la unidad hay en cada estado. */
  const conteoNuc = useMemo(() => {
    if (!nuc) return null;
    const n: Record<EstadoNuc, number> = { fuera_linea: 0, apagado: 0, en_linea: 0 };
    for (const u of maquinasUnicas(ubics)) n[estadoNuc(nuc.get(u.site_id))]++;
    return n;
  }, [ubics, nuc]);

  const indicadores = useMemo(() => {
    const base = indicadoresMaquinas(visibles, estado);
    // Sin visita (29-oct-2026): ni visita rápida ni revisión en más de
    // DIAS_VISITA_AMBAR días, o nunca. Va segundo, junto al total.
    // Cuenta visita rápida O checklist: las dos son estar en la máquina.
    const sinVisita: IndicadorMaquinas = {
      id: 'sin_visita',
      titulo: 'Sin visita +' + DIAS_VISITA_AMBAR + ' días',
      nota: 'Ni rápida ni checklist',
      explica: 'Cuenta lo último que se hizo en la máquina, visita rápida o checklist, sea del técnico que sea. ' +
        'Si en ' + DIAS_VISITA_AMBAR + ' días no hubo ninguna de las dos (o nunca), sale aquí.',
      color: 'var(--bad)',
      filas: maquinasUnicas(visibles).filter((u) => semaforoVisita(diasVisita(u)) === 'rojo'),
    };
    return [base[0], sinVisita, ...base.slice(1)];
  }, [visibles, estado, diasVisita]);
  // Recordatorio al técnico (Erik, 4-dic-2026): sus máquinas con 7+ días sin
  // visita rápida ni checklist, de rutas activas y comercializables. Con los
  // días vivos: al visitar una, el número baja enseguida. Lo mismo cuenta el
  // push de lunes a viernes (recordatorio_maquinas_sin_visita en la base).
  const misAtrasadas = useMemo<IndicadorMaquinas | null>(() => {
    if (soloLectura || !tengoMaquinas) return null;
    const filas = maquinasUnicas(ubics.filter((u) => misRutas.has(u.ruta_id) && u.ruta_activa !== false && !fueraDeLinea(u)))
      .filter((u) => atrasadaParaRecordatorio(diasVisita(u)))
      .sort((a, b) => (diasVisita(b) ?? Number.MAX_SAFE_INTEGER) - (diasVisita(a) ?? Number.MAX_SAFE_INTEGER));
    if (!filas.length) return null;
    return {
      id: "mis_atrasadas",
      titulo: "Tus máquinas con " + DIAS_RECORDATORIO + "+ días sin visita",
      nota: "",
      explica: "Máquinas de tus rutas en las que nadie ha hecho visita rápida ni checklist en " + DIAS_RECORDATORIO +
        " días o más. Mientras haya alguna, te llega un recordatorio de lunes a viernes a las 8:00.",
      color: "var(--st-ambar)",
      filas,
    };
  }, [soloLectura, tengoMaquinas, ubics, misRutas, diasVisita]);
  const indicadorAbierto = detalle === "mis_atrasadas" ? misAtrasadas : indicadores.find((i) => i.id === detalle);
  const tramos = useMemo(() => {
    if (rutaFoco == null) return [];
    return tramosGoogleMaps(visibles.filter((u) => u.navegable).slice()
      .sort((a, b) => (a.secuencia ?? 9999) - (b.secuencia ?? 9999) || a.site_id.localeCompare(b.site_id))
      .map((u) => ({ lat: u.latitud as number, lng: u.longitud as number, nombre: u.site_legacy_id || u.site_id })));
  }, [visibles, rutaFoco]);

  const tarjetaMaquina = (u: MaquinaBiobox, enDetalle = false) => {
    const e = estado[u.site_id];
    const alarma = (e?.horas_peor ?? 0) > HORAS_ALARMA;
    const panelId = (enDetalle ? 'detalle-' : 'lista-') + u.site_id;
    const c = contacto.get(u.site_id);
    const dias = c?.dias ?? null;
    const uv = visitas[u.site_id];
    const eNuc = nuc ? estadoNuc(nuc.get(u.site_id)) : null;
    return (
      <div key={u.site_id} style={{ background: 'var(--panel2)', border: '1px solid var(--line)', borderLeft: '3px solid ' + u.ruta_color, borderRadius: 10, padding: '11px 12px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <b>{u.site_legacy_id ? '#' + u.site_legacy_id : u.site_id}</b>
            {u.site_legacy_id && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{u.site_id}</div>}
            {anteriores(u).length > 0 && (
              <div style={{ fontSize: 11, color: 'var(--muted)' }} title="ID con que se conocía antes esta máquina">
                Antes: {anteriores(u).join(', ')}
              </div>
            )}
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3 }}>
              {u.direccion || '(sin dirección)'}{u.municipio ? ' · ' + u.municipio : ''}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 7 }}>
              <span className="tag ruta-nombre" style={{ color: u.ruta_color, ...varRuta(u.ruta_color) }}>{nombreRuta(u)}</span>
              {eNuc && <span className="tag" style={{ ...pastillaNuc(eNuc), fontWeight: eNuc === 'en_linea' ? undefined : 600 }}>
                {/* Sitio apagado en gris claro (Erik, 4-nov-2026). */}
                <Ic i={Router} />{eNuc === 'apagado' ? ETIQUETA_NUC.apagado : 'NUC ' + ETIQUETA_NUC[eNuc].toLowerCase()}
              </span>}
              {/* Días sin que nadie pase: visita rápida o revisión (29-oct-2026). */}
              <span className="tag" style={{ color: COLOR_SEMAFORO[semaforoVisita(dias)], fontWeight: 600 }}>
                {textoDiasVisita(dias)}
              </span>
              {c?.pendiente && <span className="tag" style={{ color: c.pendiente.conError ? 'var(--bad)' : 'var(--muted)', whiteSpace: 'normal' }}>
                {c.pendiente.conError ? '⚠ Visita sin enviar' : c.pendiente.enviando ? '⏳ Enviando visita…' : '⏳ Visita por enviar'}
              </span>}
              {uv && !uv.funciona && <span className="tag" style={{ color: 'var(--bad)' }}>No funcionaba en la última visita</span>}
              {uv && uv.distancia_m != null && estaLejos(uv.distancia_m, uv.precision_m) && <span className="tag" style={{ color: colorTono('ambar'), whiteSpace: 'normal' }}>
                Última visita marcada a {uv.distancia_m >= 1000 ? (uv.distancia_m / 1000).toFixed(1) + ' km' : Math.round(uv.distancia_m) + ' m'}
              </span>}
              {u.medio && <span className="tag" style={{ whiteSpace: 'normal' }}>{u.medio}{u.tipo_mueble ? ' · ' + u.tipo_mueble : ''}</span>}
              {/* Ámbar y naranja con pareja legible en el tema claro (tema
                  claro/oscuro, 24-sep-2026). */}
              <span className="tag" style={{ color: pendienteRevision(u) ? colorTono('ambar') : 'var(--ok)' }}>
                {u.dias_sin_revision == null ? 'Nunca revisada' : 'Revisada hace ' + u.dias_sin_revision + ' día' + (u.dias_sin_revision === 1 ? '' : 's')}
              </span>
              {!!u.puntos_anomalia && <span className="tag" style={{ color: NARANJA }}>
                {u.puntos_anomalia} anomalía{u.puntos_anomalia === 1 ? '' : 's'}
              </span>}
              <span className="tag" style={{ color: fueraDeLinea(u) ? 'var(--bad)' : 'var(--muted)', whiteSpace: 'normal' }}>
                {fueraDeLinea(u) ? 'No comercializable' : u.face_status || 'Sin estado en inventario'}
              </span>
              {!!e?.abiertas && <span className="tag" style={{ color: alarma ? 'var(--bad)' : NARANJA, whiteSpace: 'normal', maxWidth: '100%' }}>
                ⚠ {e.abiertas} abierta{e.abiertas === 1 ? '' : 's'}
                {e.horas_peor != null ? ' · ' + fmtHoras(e.horas_peor) : ''}
                {e.areas ? ' · ' + e.areas : ''}
              </span>}
              {!u.navegable && <span className="tag">Sin coordenadas</span>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <IrAqui destino={{ lat: u.latitud, lng: u.longitud, nombre: u.site_legacy_id || u.direccion || u.site_id }} />
            <button className="btn ghost sm" onClick={() => setMaquinaAbierta(maquinaAbierta === panelId ? null : panelId)} aria-expanded={maquinaAbierta === panelId}>
              Ver incidencias
            </button>
            <button className="btn ghost sm" onClick={() => { setDetalle(null); setHistorial(u); }}>
              📖 Historial
            </button>
            {!soloLectura && <>
            <button className="btn ghost sm" onClick={() => { setDetalle(null); setRevisando(u); }}>
              <Ic i={CircleCheck} />Revisar
            </button>
            <button className="btn sm" onClick={() => { setDetalle(null); setAviso(''); setVisitando(u); }}>
              <Ic i={MapPinCheck} />Visita rápida
            </button>
            </>}
          </div>
        </div>
        {maquinaAbierta === panelId && <div style={{ marginTop: 12 }}>
          <EstadoMaquinaPanel key={u.site_id + '-' + actualizado?.getTime()} siteId={u.site_id} onAbrir={onAbrirIncidencia} />
        </div>}
      </div>
    );
  };

  return (
    <div>
      <h2 className="page">Máquinas Biobox</h2>
      <p className="phint">Revisión de máquinas por ruta, estado del inventario e incidencias abiertas.</p>
      {/* Píldoras (rediseño, oct-2026). */}
      <div className="toolbar filtros-pildora">
        <select aria-label="Unidad" value={unidad} onChange={(e) => {
          setUnidad(e.target.value); setRutaFoco(null); setDetalle(null); setMaquinaAbierta(null);
          setUbics([]); setEstado({}); setActualizado(null);
        }}>
          {UNIDADES_BIOBOX.map((u) => <option key={u} value={u}>Unidad: {u}</option>)}
        </select>
        <select aria-label="Medio" className={medio !== 'todos' ? 'on' : undefined} value={medio} onChange={(e) => setMedio(e.target.value)}>
          <option value="todos">Medio: Digital e Impreso</option>
          <option value="Digital">Digital</option><option value="Impreso">Impreso</option>
        </select>
        <button className="btn sm ghost" onClick={() => void cargar()} disabled={cargando}>
          {cargando ? 'Actualizando…' : 'Actualizar'}
        </button>
      </div>
      <div role="status" style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
        {cargando ? 'Consultando máquinas, inventario e incidencias…' : actualizado ? 'Actualizado: ' + actualizado.toLocaleTimeString('es-MX') : ''}
      </div>
      {copiaDe && <div className="banner" role="status">
        Sin señal: es la lista guardada en el teléfono
        {Number.isFinite(Date.parse(copiaDe)) ? ' el ' + new Date(copiaDe).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}.
        La visita rápida funciona igual y se envía sola al volver la señal.
      </div>}
      {aviso && <div className="banner" role="status" style={{ color: 'var(--ok)' }}>{aviso}</div>}
      {misAtrasadas && <div className="banner" role="status" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', borderColor: 'var(--st-ambar)' }}>
        <span style={{ flex: '1 1 220px' }}>
          <b style={{ color: 'var(--st-ambar)' }}>Tienes {misAtrasadas.filas.length} máquina{misAtrasadas.filas.length === 1 ? '' : 's'} con {DIAS_RECORDATORIO} días o más sin visita.</b>{' '}
          Pasa a hacer tu recorrido: cuenta la visita rápida o el checklist.
        </span>
        <button type="button" className="btn sm" onClick={() => { setDetalle('mis_atrasadas'); setMaquinaAbierta(null); setLimiteDetalle(TANDA_MAQUINAS); }}>Ver cuáles</button>
      </div>}
      {err && <div className="err" role="alert">{err}{actualizado ? ' Se conservan los últimos datos cargados.' : ''}</div>}
      {!cargando && !ubics.length && !err && <div className="banner">
        No hay máquinas asignadas a rutas para {unidad}. Se dan de alta desde <b>Rutas de Operación → Importar mapa (KML)</b>.
      </div>}

      {!!ubics.length && <>
        <div className="toolbar">
          <input className="search" aria-label="Buscar máquina" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por número, dirección o clave" />
        </div>
        <div className="toolbar filtros-pildora">
          <select aria-label="Orden de máquinas" value={orden} onChange={(e) => setOrden(e.target.value as Orden)}>
            <option value="abandono">Ordenar: más urgente primero</option>
            <option value="secuencia">Ordenar: secuencia de la ruta</option>
            <option value="nombre">Ordenar: número de máquina</option>
          </select>
          {tengoMaquinas && <label className="pildora-check">
            <input type="checkbox" checked={soloMias} onChange={(e) => { setSoloMias(e.target.checked); setRutaFoco(null); }} />
            Solo mis rutas
          </label>}
          {/* Casilla real dentro de una píldora (.pildora-check). */}
          <label className="pildora-check">
            <input type="checkbox" checked={soloPendientes} onChange={(e) => setSoloPendientes(e.target.checked)} />
            Solo las que toca revisar
          </label>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 12 }}>
          <button className="btn ghost sm" aria-pressed={rutaFoco == null} onClick={() => setRutaFoco(null)} style={{ color: rutaFoco == null ? 'var(--accent-txt)' : undefined }}>
            Todas ({maquinasUnicas(ubics).length})
          </button>
          {rutas.map((r) => <button key={r.nombre} className="btn ghost sm ruta-nombre" aria-pressed={rutaFoco === r.nombre} onClick={() => { setRutaFoco(rutaFoco === r.nombre ? null : r.nombre); setSoloMias(false); }} style={{ color: r.color, borderColor: rutaFoco === r.nombre ? r.color : undefined, ...varRuta(r.color) }}>
            {r.nombre} ({r.sitios.size})
          </button>)}
          {!!sinRuta?.length && <button type="button" className="btn ghost sm" onClick={() => { setVerSinRuta(true); setDetalle(null); }} style={{ borderStyle: 'dashed', color: 'var(--muted)' }}>
            Sin asignar ({sinRuta.length})
          </button>}
        </div>
        {conteoNuc && <div role="group" aria-label="Estado del NUC" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7, marginBottom: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}><Ic i={Router} />NUC</span>
          {ESTADOS_NUC.map((e) => {
            const p = pastillaNuc(e);
            const activo = filtroNuc === e;
            return <button key={e} type="button" className="btn ghost sm" aria-pressed={activo} onClick={() => setFiltroNuc(activo ? null : e)} style={{ color: p.color, background: conteoNuc[e] && e !== 'en_linea' ? p.background : undefined, borderColor: activo ? p.color : p.borderColor }}>
              {ETIQUETA_NUC[e]} ({conteoNuc[e]})
            </button>;
          })}
        </div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 9, margin: '14px 0' }}>
          {indicadores.map((i) => <button key={i.id} type="button" disabled={cargando} onClick={() => { setDetalle(i.id); setMaquinaAbierta(null); setLimiteDetalle(TANDA_MAQUINAS); }} className="card" style={{ minWidth: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
            <div className="n" style={{ color: i.color }}>{i.filas.length}</div>
            <div className="l">{i.titulo}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2, lineHeight: 1.3 }}>{i.nota}</div>
          </button>)}
        </div>
        {rutaFoco != null && !!tramos.length && <div className="card" style={{ marginBottom: 12 }}>
          <b><Ic i={Compass} />Recorrido de la ruta</b>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 8 }}>
            {tramos.map((t, i) => <a key={i} className="btn sm ghost" href={t.url} target="_blank" rel="noopener noreferrer">Tramo {i + 1} ({t.paradas.length})</a>)}
          </div>
        </div>}
        <div style={{ display: 'grid', gap: 9 }}>{enLista.map((u) => tarjetaMaquina(u))}</div>
        {visibles.length > enLista.length && <div style={{ textAlign: 'center', margin: '14px 0' }}>
          <button type="button" className="btn ghost" onClick={() => setLimite((n) => n + TANDA_MAQUINAS)}>
            Ver {Math.min(visibles.length - enLista.length, TANDA_MAQUINAS)} más (faltan {visibles.length - enLista.length})
          </button>
        </div>}
        {!visibles.length && <div className="banner">Nada coincide con el filtro.</div>}
      </>}

      {indicadorAbierto && createPortal(
        <div className="overlay" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setDetalle(null); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="biobox-indicador-titulo" style={{ maxWidth: 800 }}>
            <CerrarModal onClick={() => setDetalle(null)} />
            <h2 id="biobox-indicador-titulo">{indicadorAbierto.titulo}</h2>
            <p className="phint">{indicadorAbierto.filas.length} máquinas · {unidad}{indicadorAbierto.id === 'mis_atrasadas' ? ' · tus rutas' : <>{rutaFoco ? ' · ' + rutaFoco : ''}{medio !== 'todos' ? ' · ' + medio : ''}{busca ? ' · ' + busca : ''}{soloPendientes ? ' · Pendientes de revisión' : ''}</>}</p>
            <p style={{ fontSize: 13, margin: '0 0 10px' }}>{indicadorAbierto.explica}</p>
            <div className="lista-scroll" style={{ display: 'grid', gap: 9, maxHeight: '60dvh', overflowY: 'auto' }}>
              {indicadorAbierto.filas.slice(0, limiteDetalle).map((u) => tarjetaMaquina(u, true))}
              {indicadorAbierto.filas.length > limiteDetalle && <div style={{ textAlign: 'center', margin: '6px 0' }}>
                <button type="button" className="btn ghost" onClick={() => setLimiteDetalle((n) => n + TANDA_MAQUINAS)}>
                  Ver {Math.min(indicadorAbierto.filas.length - limiteDetalle, TANDA_MAQUINAS)} más (faltan {indicadorAbierto.filas.length - limiteDetalle})
                </button>
              </div>}
              {!indicadorAbierto.filas.length && <p>Sin máquinas para este indicador con los filtros seleccionados.</p>}
            </div>
            <div className="modal-actions pie-fijo" style={{ marginTop: 12 }}><button autoFocus className="btn ghost" onClick={() => setDetalle(null)}>Cerrar</button></div>
          </section>
        </div>, document.body
      )}
      {verSinRuta && sinRuta && createPortal(
        <div className="overlay" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setVerSinRuta(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="biobox-sin-ruta-titulo" style={{ maxWidth: 800 }}>
            <CerrarModal onClick={() => setVerSinRuta(false)} />
            <h2 id="biobox-sin-ruta-titulo">Sin asignar</h2>
            <p className="phint">{sinRuta.length} máquina{sinRuta.length === 1 ? '' : 's'} · {unidad}</p>
            <p style={{ fontSize: 13, margin: '0 0 10px' }}>
              Están activas en el inventario pero no en ninguna ruta, así que no salen en la lista ni se pueden
              visitar ni revisar. Se agregan desde <b>Rutas de Operación › la ruta › Armar / editar paradas</b>.
            </p>
            <div className="lista-scroll" style={{ display: 'grid', gap: 9, maxHeight: '60dvh', overflowY: 'auto' }}>
              {sinRuta.map((m) => <div key={m.site_id} style={{ background: 'var(--panel2)', border: '1px dashed var(--line)', borderRadius: 10, padding: '11px 12px', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start', overflowWrap: 'anywhere' }}>
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <b>{m.site_legacy_id ? '#' + m.site_legacy_id : m.site_id}</b>
                  {m.site_legacy_id && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{m.site_id}</div>}
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3 }}>
                    {m.direccion || '(sin dirección)'}{m.municipio ? ' · ' + m.municipio : ''}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 7 }}>
                    <span className="tag">Sin ruta</span>
                    {m.tipo_medio && <span className="tag">{m.tipo_medio}</span>}
                    {(m.latitud == null || m.longitud == null) && <span className="tag">Sin coordenadas</span>}
                  </div>
                </div>
                {m.latitud != null && m.longitud != null && <IrAqui destino={{ lat: m.latitud, lng: m.longitud, nombre: m.site_legacy_id || m.direccion || m.site_id }} />}
              </div>)}
            </div>
            <div className="modal-actions pie-fijo" style={{ marginTop: 12 }}><button autoFocus className="btn ghost" onClick={() => setVerSinRuta(false)}>Cerrar</button></div>
          </section>
        </div>, document.body
      )}
      {revisando && <RevisionModal
        ubic={revisando}
        email={email}
        misDep={misDep}
        onClose={() => setRevisando(null)}
        onGuardada={() => { void cargar(false); }}
      />}
      {visitando && <VisitaMaquinaModal
        email={email}
        maquina={visitando}
        onClose={() => setVisitando(null)}
        onGuardada={(texto) => { setVisitando(null); setAviso(texto); }}
        onRevisar={() => { const u = visitando; setVisitando(null); setRevisando(u); }}
      />}
      {historial && <HistorialModal
        siteId={historial.site_id}
        titulo={(historial.site_legacy_id ? '#' + historial.site_legacy_id + ' · ' : '') + (historial.direccion || historial.site_id)}
        onClose={() => setHistorial(null)}
      />}
    </div>
  );
}

export default BioboxView;
