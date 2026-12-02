// ============================================================
// src/modules/incidencias/EditModal.tsx
// Corrección del REPORTANTE sobre su propio reporte.
//
// QUÉ CAMBIÓ Y POR QUÉ (ago-2026):
//
// Antes este modal servía para dos personas a la vez: el validador editaba
// nivel/origen/tipo/área a mano, y el reportante lo mismo. Ahora están
// separados, porque no corrigen lo mismo:
//
//   Validador   → CorreccionModal. Corrige QUÉ incidencia es, y los campos
//                 derivados los pone el catálogo. Ver ese archivo.
//   Reportante  → este modal. Corrige lo que él capturó: la observación,
//                 el SITIO y la CARA (un reporte con la clave equivocada
//                 manda al técnico a la valla de junto) y, desde el
//                 13-oct-2026, QUÉ falla es, con el mismo selector del
//                 catálogo que el validador (SelectorFalla): elige la entrada
//                 y nivel, origen, tipo y área los pone el catálogo.
//                 Desde el 24-nov-2026 también la CAMPAÑA (Erik), con la pauta
//                 de QTM de la cara como sugerencia, igual que en el alta.
//   Validador   → este mismo modal con `modo="validador"` (Erik, 25-nov-2026):
//                 SOLO sitio, cara y lado, por validar o en proceso (botón
//                 «Sitio o cara» de la tarjeta). No cambia el estatus, ni la
//                 falla (eso es la Corrección), ni observaciones, campaña o
//                 evidencia.
//
// REGLA DE DUPLICADOS (25-nov-2026): al cambiar sitio, cara o falla se
// revisa, como al capturar y en la Corrección, que no quede otra igual EN
// PROCESO en esa cara (lib/duplicados.ts). Si choca, no se guarda.
// Excepción del validador (Erik, 2-dic-2026, caso EV00299/EV00155): si el
// choque ES el mismo trabajo, puede guardar la cara y descartarla como
// duplicada en el mismo paso. Antes quedaba atorada: «Duplicada…» pide que
// las dos estén en la misma cara (inc_descartar_duplicada), y aquí no se
// podía mover a esa cara porque ya había otra en proceso.
//
// LA EVIDENCIA NO SE EDITA AQUÍ, a propósito. `EvidenciaModal` ya deja al
// reportante subir y borrar LO SUYO mientras la incidencia esté en
// `por_validar` o `rechazada`, y su función `puedeBorrar` es un espejo exacto
// de la política `ev_del` de la base. Duplicar esa lógica aquí sería tener dos
// reglas de permiso que con el tiempo se separan: la de la base seguiría
// mandando y el botón de acá mentiría. Por eso este modal manda a ese.
//
// AL GUARDAR REGRESA A `por_validar`. Si la incidencia venía `rechazada`, el
// reportante la corrige y vuelve a entrar al flujo normal de validación; no
// hace falta un botón aparte de "reenviar". Si ya estaba en `por_validar`, el
// estatus no se mueve.
//
// LÍMITE DE LA BASE: la política `inc_upd_reportante` solo permite UPDATE en
// `por_validar` y `rechazada`. IncCard no ofrece el botón fuera de eso, y si
// alguien lo forzara, el UPDATE afectaría 0 filas — por eso se cuenta lo
// devuelto en vez de confiar en que no haya `error`.
//
// ══ QUIÉN DERIVA LA UBICACIÓN: EL FRONTEND, NO UN TRIGGER ══
//
// Esto se verificó contra la base el 26-ago-2026 y contradice lo que decía el
// comentario de `types/db.ts`. `set_derivados` NO toca la ubicación: lo único
// que hace es rellenar `semana` y `catorcena` a partir de `fecha_reporte`, y
// solo cuando vienen en null.
//
// `direccion`, `municipio`, `plaza`, `medio`, `tipo_mueble` y `nombre_biobox`
// los manda NuevaInc desde el navegador al capturar, leyéndolos de
// `inventario`. No hay nada del lado del servidor que los recalcule.
//
// Consecuencia directa para este modal: al cambiar el sitio o la cara hay que
// mandar TODOS esos campos otra vez. Mandar solo `clave_sitio` dejaría la
// fila con la clave nueva y la dirección, el municipio y la plaza del sitio
// anterior — y el técnico llegaría a la dirección equivocada leyendo una
// clave correcta. Por eso `derivarUbicacion()` existe y no es duplicación:
// es el mismo camino que ya usa el alta.
//
// SIN SEÑAL (modo sin señal, 24-sep-2026): las caras y el buscador salen de
// la red con tope corto o, si no hay señal o falla, de la copia del teléfono
// (lib/datosLocales.ts), como en el alta. GUARDAR sí necesita señal: esta
// corrección no se encola, y sin red se dice claro en vez de un error crudo.
// ============================================================
import { Paperclip, WifiOff } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { sb } from '../../lib/supabase';
import {
  buscarSitiosLocal,
  buscarSitiosEnRed,
  carasDeSitioLocal,
  direccionElegidaDeSitio,
  fechaCopia,
  haySenal,
  motivoSinRed,
  nombresPantallaLocal,
  redOLocal,
  type SitioLocal,
} from '../../lib/datosLocales';
import { caraLabel, ladoFijoDePortico } from '../../lib/helpers';
import { faltaObsElemento, ladoAlReclasificar, ubicacionSinCara } from '../../lib/catalogo';
import { colorTono } from '../../lib/tonos';
import { vigilarRender } from '../../lib/vigia';
import {
  UNIDADES_BIOBOX,
  ELEMENTOS_SIN_CARA,
  LADOS,
  UNIDADES_CON_LADO,
  CLAVE_SIN_MAQUINA,
} from '../../lib/constants';
import type { CatalogoIncidencia, Incidencia, InventarioItem } from '../../types/db';
import CerrarModal from '../../components/CerrarModal';
import Ic from '../../components/Ic';
import SelectorFalla, { Derivado } from './SelectorFalla';
import CampoCampania from './CampoCampania';
import { descartarDuplicada, duplicadasEnProceso, ErrorConsultaDuplicados } from '../../lib/duplicados';
import { tope } from '../../lib/envios';
import { useAtrasCierra } from '../../lib/atrasVentana';

type Sitio = { site_id: string; direccion: string | null; nombre?: string | null };

const SIN_SENAL_GUARDAR = 'Necesitas señal para guardar los cambios de este reporte.';

/**
 * ¿Hay sesión real para escribir? (modo sin señal, 24-sep-2026). En la
 * ventana en que auth-js aún no renueva el token, el UPDATE saldría como
 * anónimo y daría 0 filas: parecería que el validador ya la movió. Tope de
 * 3 s: sin red y con el token vencido, getSession espera la renovación.
 */
function haySesionReal(): Promise<boolean> {
  return Promise.race([
    sb.auth.getSession().then(
      ({ data }) => !!data.session,
      () => false
    ),
    new Promise<boolean>((res) => setTimeout(() => res(false), 3000)),
  ]);
}

/** "24/09 14:05" para el aviso de la copia del teléfono. */
function fechaCorta(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

type EditModalProps = {
  inc: Incidencia;
  /** Abre la galería de evidencia de esta misma incidencia. */
  onAbrirEvidencia: (i: Incidencia) => void;
  onClose: () => void;
  onDone: (recordId: string, patch: Partial<Incidencia>) => void;
  /** 'validador': solo sitio, cara y lado, sin tocar el estatus (25-nov-2026). */
  modo?: 'reportante' | 'validador';
};

function EditModal({ inc, onAbrirEvidencia, onClose, onDone, modo = 'reportante' }: EditModalProps) {
  const esValidador = modo === 'validador';
  // Ciclo de renders que no suelta el hilo → error del módulo (app pasmada
  // sin señal, 24-sep-2026; ver lib/vigia.ts).
  vigilarRender('EditModal');
  const [observaciones, setObservaciones] = useState(inc.observaciones || '');
  // Campaña (Erik, 24-nov-2026): texto libre, como en el alta sin pauta.
  const [campania, setCampania] = useState(inc.campania || '');
  const [lado, setLado] = useState(inc.lado || '');
  const pideLado = UNIDADES_CON_LADO.includes(inc.unidad_negocio || '');
  /**
   * Del Adicional o de la Puerta (Erik, 6-oct-2026): no lleva cara y su
   * "cara afectada" es ese elemento. Se conserva tal cual al guardar: sin
   * esto, aquí se mandaba lado null (o se limpiaba por no ser Norte/Sur).
   */
  const elementoInc = (ELEMENTOS_SIN_CARA as readonly string[]).includes(inc.lado || '')
    ? inc.lado
    : null;

  // --- Sitio ---
  // Arranca con el sitio que ya tiene. Cambiarlo es la razón principal de
  // este modal, así que se muestra siempre, no escondido tras un "cambiar".
  const [siteQuery, setSiteQuery] = useState('');
  const [siteOpts, setSiteOpts] = useState<Sitio[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [sitio, setSitio] = useState<string>(inc.clave_sitio || '');
  const [direccion, setDireccion] = useState<string | null>(inc.direccion);

  /**
   * Dirección ELEGIDA del sitio en su ruta (rutas, 5-oct-2026): si cambian
   * el sitio o la cara, la incidencia vuelve a copiar la dirección y debe
   * ser la que se eligió al importar la ruta (archivo o QTM), igual que en
   * el alta. Sin ruta, la de QTM como siempre. Depende del TEXTO `sitio` y
   * el estado es 'sitio\ndirección', escrito solo si cambia (comparado con
   * un ref): reglas anti-ciclo de la app pasmada (24-sep-2026).
   */
  const [dirElegida, setDirElegida] = useState('');
  const dirElegidaRef = useRef('');
  useEffect(() => {
    if (!sitio || sitio === CLAVE_SIN_MAQUINA) return;
    let vivo = true;
    direccionElegidaDeSitio(sitio)
      .catch(() => null)
      .then((d) => {
        if (!vivo) return;
        const clave = d ? sitio + '\n' + d : '';
        if (clave === dirElegidaRef.current) return;
        dirElegidaRef.current = clave;
        setDirElegida(clave);
      });
    return () => {
      vivo = false;
    };
  }, [sitio]);
  const prefElegida = sitio + '\n';
  const elegidaDelSitio = dirElegida.startsWith(prefElegida) ? dirElegida.slice(prefElegida.length) : null;

  /**
   * Pórticos de Vía Verde: orientación única por sitio — la "cara afectada"
   * se prellena y queda fija, igual que en el alta (NuevaInc). Sigue al
   * sitio: si aquí lo cambian a/desde un pórtico, el lado se ajusta solo.
   */
  const ladoFijo = ladoFijoDePortico(inc.unidad_negocio, sitio);
  useEffect(() => {
    if (ladoFijo) {
      setLado(ladoFijo);
    } else {
      // Fuera de un pórtico, "Norte a Sur"/"Sur a Norte" no es opción del
      // selector: se limpia para que no viaje escondido al guardar.
      setLado((l) => ((LADOS as readonly string[]).includes(l) || l === elementoInc ? l : ''));
    }
  }, [ladoFijo]);

  // --- Caras del sitio ---
  const [caras, setCaras] = useState<InventarioItem[]>([]);
  const [cara, setCara] = useState<string>(inc.clave_medio || '');
  const [cargandoCaras, setCargandoCaras] = useState(false);
  /** Nombres de pantalla por cara (nombres_pantallas), como en el alta. */
  const [nombresPantalla, setNombresPantalla] = useState<
    Record<string, string>
  >({});

  const [busy, setBusy] = useState(false);

  // ── Sin señal (modo sin señal, 24-sep-2026) ──
  /** Qué lecturas salieron de la copia del teléfono (para el aviso 📴). */
  const [deCopia, setDeCopia] = useState<Record<string, boolean>>({});
  const marcarOrigen = (que: string, origen: 'red' | 'local') =>
    setDeCopia((p) =>
      !!p[que] === (origen === 'local') ? p : { ...p, [que]: origen === 'local' }
    );
  const usandoCopia = Object.values(deCopia).some(Boolean);
  /** Fecha de la copia del inventario: undefined = aún no se lee, null = no hay. */
  const [fechaInv, setFechaInv] = useState<string | null | undefined>(undefined);
  const fechaInvRef = useRef(fechaInv);
  fechaInvRef.current = fechaInv;
  useEffect(() => {
    if (!usandoCopia) return;
    let vivo = true;
    fechaCopia('inventario')
      .catch(() => null)
      .then((f) => {
        // Misma fecha = sin setState (app pasmada sin señal, 24-sep-2026):
        // con la copia en memoria esto se cumple en microtareas, y un
        // setState del mismo valor también agenda render si el componente
        // tiene updates pendientes. Igual que en NuevaInc.
        if (vivo && f !== fechaInvRef.current) setFechaInv(f);
      });
    return () => {
      vivo = false;
    };
  }, [usandoCopia]);
  /** La búsqueda de clave terminó sin nada: '' = no aplica. */
  const [sinResultados, setSinResultados] = useState<'' | 'vacio' | 'sinCopia'>('');
  /** Sube con "Reintentar" del buscador de clave (revisión sin señal, 24-sep-2026). */
  const [reintentoSitios, setReintentoSitios] = useState(0);
  /** Consecutivo de cargarCaras: la respuesta de un sitio viejo no pisa la del vigente. */
  const carasSeqRef = useRef(0);

  /** Carga las caras del sitio elegido. */
  const cargarCaras = async (siteId: string, conservarCara: boolean) => {
    const seq = ++carasSeqRef.current;
    if (!siteId) {
      setCaras([]);
      setCargandoCaras(false);
      return;
    }
    setCargandoCaras(true);
    // Red con tope o copia del teléfono (modo sin señal, 24-sep-2026). Se
    // piden las 13 columnas de InventarioItem, las mismas que da la copia.
    const r = await redOLocal<InventarioItem[]>(
      (senal) =>
        sb
          .from('inventario')
          .select(
            'vendor_face_id,site_id,site_legacy_id,cara,categoria,unidad_negocio,tipo_medio,tipo_mueble,latitud,longitud,direccion,municipio,estado'
          )
          .eq('site_id', siteId)
          .retry(false)
          .abortSignal(senal),
      () => carasDeSitioLocal(siteId)
    ).catch(() => ({ datos: [] as InventarioItem[], origen: 'local' as const }));
    if (seq !== carasSeqRef.current) return; // ya se eligió otro sitio
    const filas = r.datos;
    marcarOrigen('caras', r.origen);
    setCaras(filas);
    setCargandoCaras(false);
    if (!conservarCara) {
      // Sitio nuevo: si trae una sola cara no hay nada que elegir.
      setCara(filas.length === 1 ? filas[0].vendor_face_id : '');
      setDireccion(filas[0]?.direccion ?? null);
    }

    // Nombres de pantalla de estas caras (vacío si el sitio no tiene):
    // al guardar, la cara nueva recopia el suyo igual que en el alta.
    setNombresPantalla({});
    if (filas.length) {
      const ids = filas.map((c) => c.vendor_face_id);
      type Nombre = { vendor_face_id: string; nombre: string };
      const rn = await redOLocal<Nombre[]>(
        (senal) =>
          sb
            .from('nombres_pantallas')
            .select('vendor_face_id,nombre')
            .in('vendor_face_id', ids)
            .retry(false)
            .abortSignal(senal),
        async () =>
          Object.entries(await nombresPantallaLocal(ids)).map(([vendor_face_id, nombre]) => ({
            vendor_face_id,
            nombre,
          }))
      ).catch(() => ({ datos: [] as Nombre[], origen: 'local' as const }));
      if (seq !== carasSeqRef.current) return;
      const m: Record<string, string> = {};
      rn.datos.forEach((n) => {
        m[n.vendor_face_id] = n.nombre;
      });
      setNombresPantalla(m);
    }
  };

  // Caras del sitio actual, al abrir.
  useEffect(() => {
    cargarCaras(inc.clave_sitio || '', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Buscador de clave, con la misma espera de 250 ms que el alta: sin ella
  // cada tecla dispara una consulta y las respuestas se pisan entre sí.
  //
  // Modo sin señal (24-sep-2026), igual que en el alta: la copia del
  // teléfono al instante y, si hay señal, la red con tope; se unen sin
  // repetidos. "Buscando…" ya no se queda pegado al elegir un sitio (la
  // limpieza cancelaba la búsqueda antes de apagarlo).
  //
  // Lo que ya está a la vista NO se mueve (revisión sin señal, 24-sep-2026):
  // antes lo de la red iba primero y reordenaba la lista bajo el dedo. Lo
  // local se queda en su lugar y lo nuevo de la red se agrega al final.
  useEffect(() => {
    const t = siteQuery.trim();
    setSinResultados('');
    // Desde 1 carácter: la búsqueda es por subcadena y la consulta ya viene
    // acotada por unidad de negocio, así que un solo carácter alcanza para
    // empezar a acotar (pedían escribir 2 y estorbaba más de lo que cuidaba).
    if (t.length < 1) {
      setSiteOpts([]);
      setBuscando(false);
      return;
    }
    let vivo = true;
    setBuscando(true);
    const unidad = inc.unidad_negocio || '';
    const timer = setTimeout(async () => {
      try {
        const locales = await buscarSitiosLocal(unidad, t, 12).catch(() => [] as SitioLocal[]);
        if (!vivo) return;
        // Aunque venga vacío: la lista de la búsqueda ANTERIOR no debe
        // quedarse tocable mientras contesta la red, y así se ve "Buscando…"
        // (revisión sin señal, 24-sep-2026).
        setSiteOpts(locales);
        // Con copia del inventario, que la clave no esté en ella es creíble:
        // tope corto. Sin copia, redOLocal espera más a la red.
        const hayCopiaInv = !!(await fechaCopia('inventario').catch(() => null));
        if (!vivo) return;
        // Por clave y por nombre de la máquina o la pantalla (Erik,
        // 27-sep-2026). Los espacios se vuelven comodín: la clave real trae
        // guiones bajos (MX_EM_EV_EVA_03_0009) y nadie los escribe — así
        // "eva 03" y hasta "eva 0009" la encuentran. Ver buscarSitiosEnRed.
        const r = await redOLocal<SitioLocal[]>(
          (senal) =>
            buscarSitiosEnRed(unidad, t, senal, { topeNombresMs: hayCopiaInv ? 3000 : 15000 }),
          async () => locales,
          hayCopiaInv ? { topeSinCopiaMs: 0 } : undefined
        );
        if (!vivo) return;
        const opts: Sitio[] = [];
        const agregar = (x: SitioLocal) => {
          const ya = opts.find((o) => o.site_id === x.site_id);
          if (!ya) opts.push({ site_id: x.site_id, direccion: x.direccion, nombre: x.nombre });
          else if (!ya.nombre && x.nombre) ya.nombre = x.nombre;
        };
        // Primero lo que ya se ve, en el mismo orden; lo de la red, al final.
        locales.forEach(agregar);
        if (r.origen === 'red') (r.datos || []).forEach(agregar);
        const sinCopia =
          r.origen === 'local' &&
          opts.length === 0 &&
          !(await fechaCopia('inventario').catch(() => null));
        if (!vivo) return;
        setSiteOpts(opts.slice(0, 12));
        marcarOrigen('sitios', r.origen);
        if (opts.length === 0) setSinResultados(sinCopia ? 'sinCopia' : 'vacio');
      } finally {
        if (vivo) setBuscando(false);
      }
    }, 250);
    return () => {
      vivo = false;
      clearTimeout(timer);
    };
  }, [siteQuery, inc.unidad_negocio, reintentoSitios]);

  const elegirSitio = async (o: Sitio) => {
    setSitio(o.site_id);
    setDireccion(o.direccion);
    setSiteQuery('');
    setSiteOpts([]);
    await cargarCaras(o.site_id, false);
  };

  const cambioSitio = sitio !== (inc.clave_sitio || '');
  const cambioCara = cara !== (inc.clave_medio || '');

  // --- Falla (13-oct-2026) ---
  /** La entrada del catálogo elegida (SelectorFalla); null = sin elegir. */
  const [falla, setFalla] = useState<CatalogoIncidencia | null>(null);
  /** El catálogo sigue al mueble de la cara elegida (si cambió de cara). */
  const muebleFalla =
    caras.find((c) => c.vendor_face_id === cara)?.tipo_mueble || inc.tipo_mueble;
  const areaFalla = (falla?.area || '').trim();
  const cambioFalla =
    !!falla &&
    (falla.detalle !== (inc.nombre_incidencia || '') ||
      areaFalla !== (inc.area_responsable || ''));
  /**
   * Si la falla nueva entra o sale del Adicional o la Puerta, su cara
   * afectada la sigue (como en la corrección del validador). Desde aquí,
   * todo lo que antes miraba `elementoInc` mira `elemento`.
   */
  const ladoNuevo = cambioFalla && falla ? ladoAlReclasificar(inc.lado, falla.detalle) : undefined;
  const elemento: string | null = ladoNuevo !== undefined ? ladoNuevo : elementoInc;
  const cambioElemento = (elemento || null) !== (elementoInc || null);

  /**
   * Los campos de ubicación que se copian de `inventario`, exactamente los
   * mismos que NuevaInc escribe al capturar.
   *
   * `medio`, `tipo_mueble` y `nombre_biobox` son de la CARA; `direccion`,
   * `municipio` y `plaza` son del SITIO, así que si no hay cara elegida se
   * toman del primer renglón —cualquiera sirve, en un sitio son iguales—.
   *
   * `latitud` y `longitud` NO se tocan: hoy nada las escribe en `incidencias`
   * y nada las lee (la navegación sale de `inventario`). Ponerlas aquí sería
   * inventar un dato que después alguien creería.
   */
  const derivarUbicacion = (): Partial<Incidencia> => {
    const delSitio = caras[0];
    const laCara = caras.find((c) => c.vendor_face_id === cara) || delSitio;
    const esBiobox = UNIDADES_BIOBOX.includes(inc.unidad_negocio || '');
    // Adicional o Puerta en un sitio de varias caras: sin cara de la cual
    // copiar medio y mueble, se sacan como en el alta (ubicacionSinCara).
    const sinCara =
      elemento && caras.length > 1
        ? ubicacionSinCara(
            inc.tipo_mueble,
            caras,
            // El área decide en el sitio mixto (30-nov-2026, EVD00057).
            !esValidador && cambioFalla && falla ? areaFalla : inc.area_responsable
          )
        : null;
    return {
      // La ELEGIDA en la ruta del sitio, si la hay (rutas, 5-oct-2026).
      direccion: elegidaDelSitio ?? laCara?.direccion ?? delSitio?.direccion ?? direccion,
      municipio: delSitio?.municipio ?? null,
      // En `inventario` la plaza se llama `estado`. Así lo mapea el alta.
      plaza: delSitio?.estado ?? null,
      medio: sinCara ? sinCara.medio : laCara?.tipo_medio ?? null,
      tipo_mueble: sinCara ? sinCara.tipo_mueble : laCara?.tipo_mueble ?? null,
      // "Nombre amigable del medio": máquina en Biobox (site_legacy_id),
      // pantalla en Ecovallas (nombres_pantallas). Igual que en el alta.
      nombre_biobox: esBiobox
        ? laCara?.site_legacy_id || null
        : (!sinCara && laCara && nombresPantalla[laCara.vendor_face_id]) || null,
    };
  };

  const guardar = async () => {
    if (!sitio) {
      alert('La incidencia tiene que quedar con una clave de sitio.');
      return;
    }
    // Mientras llegan las caras del sitio elegido, `caras` y `cara` siguen
    // siendo las del sitio ANTERIOR: se guardaría la clave nueva con la cara
    // y la ubicación viejas. Sin copia, esa espera ahora puede durar hasta
    // ~20 s con red lenta (revisión sin señal, 24-sep-2026).
    if (cargandoCaras && (cambioSitio || cambioCara)) {
      alert('Espera a que carguen las caras del sitio.');
      return;
    }
    if (caras.length > 1 && !cara && !elemento) {
      alert('Este sitio tiene varias caras: elige a cuál corresponde.');
      return;
    }
    const faltaObs = esValidador ? null : faltaObsElemento(elemento, observaciones);
    if (faltaObs) {
      alert(faltaObs);
      return;
    }
    // Un sitio nuevo cuyas caras no cargaron (sin red y sin copia) dejaría
    // la fila con la clave nueva y la ubicación vacía (modo sin señal,
    // 24-sep-2026).
    if (cambioSitio && caras.length === 0 && deCopia.caras) {
      alert('No se pudieron cargar las caras del sitio nuevo. Con señal, vuelve a elegirlo.');
      return;
    }
    // Esta corrección no se encola (modo sin señal, 24-sep-2026): sin señal
    // se dice claro, y lo capturado sigue en el modal para intentarlo luego.
    if (!haySenal()) {
      alert(SIN_SENAL_GUARDAR);
      return;
    }
    setBusy(true);
    // Sin sesión real el UPDATE saldría como anónimo y daría 0 filas: el
    // aviso de abajo culparía al validador sin razón.
    if (!(await haySesionReal())) {
      setBusy(false);
      alert(SIN_SENAL_GUARDAR);
      return;
    }

    const patch: Partial<Incidencia> = {
      // El validador solo mueve la ubicación: lo demás es del reportante.
      ...(esValidador
        ? {}
        : {
            observaciones: observaciones.trim() || null,
            campania: campania.trim() || null,
            // Vuelve a la cola del validador. Si ya estaba ahí, no cambia nada.
            estatus: 'por_validar' as const,
          }),
      clave_sitio: sitio,
      // Del Adicional o de la Puerta: con varias caras va sin ninguna; con
      // una sola conserva la suya, igual que en el alta.
      clave_medio: elemento && caras.length > 1 ? null : cara || null,
      // Se manda solo donde aplica. En las demás unidades siempre null: si se
      // mandara la cadena vacía, el CHECK de la base la rechazaría. Si la
      // falla dejó de ser del Adicional o la Puerta, ese valor ya no aplica.
      lado: elemento
        ? elemento
        : pideLado && !(ELEMENTOS_SIN_CARA as readonly string[]).includes(lado)
          ? lado || null
          : null,
    };
    // Si se movió el sitio o la cara, se rederiva la ubicación completa. Ver
    // la nota de la cabecera: aquí no hay trigger que lo haga por nosotros.
    if (cambioSitio || cambioCara || cambioElemento) Object.assign(patch, derivarUbicacion());
    // Otra falla: solo se manda la entrada del catálogo y lo que ella deriva,
    // igual que la corrección del validador. `assigned_area` no se toca.
    if (!esValidador && cambioFalla && falla) {
      Object.assign(patch, {
        nombre_incidencia: falla.detalle,
        nivel: (falla.impacto || '').trim() || null,
        origen: (falla.origen || '').trim() || null,
        tipo: (falla.tipo || '').trim() || null,
        area_responsable: areaFalla || null,
      });
    }

    // Regla de duplicados (25-nov-2026): con la cara, el sitio o la falla
    // nuevos, ¿ya hay otra igual EN PROCESO? Misma regla que al capturar y que
    // la Corrección. Si la consulta falla por red se pide señal; por otra
    // cosa no frena (mejor esfuerzo, igual que al capturar).
    /** Validador: con qué folios chocó y aceptó descartarla como duplicada. */
    let duplicadaDe: string[] = [];
    if (cambioSitio || cambioCara || cambioElemento || (!esValidador && cambioFalla)) {
      const nueva = { ...inc, ...patch };
      try {
        const choques = (
          await duplicadasEnProceso(
            [
              {
                clave_medio: nueva.clave_medio,
                clave_sitio: nueva.clave_sitio,
                lado: nueva.lado,
                nombre_incidencia: nueva.nombre_incidencia,
                unidad_negocio: nueva.unidad_negocio,
                medio: nueva.medio,
              },
            ],
            { lanzarSiFalla: true, excluirFolio: inc.folio }
          )
        ).filter((c) => c.folio !== inc.folio);
        if (choques.length) {
          const lista = [...new Set(choques.map((c) => c.folio).filter((f): f is string => !!f))];
          const folios = lista.join(', ');
          const titulo = `Ya hay una «${nueva.nombre_incidencia || ''}» en proceso ahí: ${folios || '—'}.`;
          if (!esValidador) {
            setBusy(false);
            alert(titulo + ' No se guardó. Si es el mismo trabajo, avísale al validador.');
            return;
          }
          // El validador decide si es el mismo trabajo (2-dic-2026).
          if (
            !lista.length ||
            !confirm(
              titulo +
                `\n\n¿Es el mismo trabajo? Aceptar: se guarda la cara nueva y ${inc.folio || 'esta'} queda como ` +
                `duplicada${lista.length === 1 ? ` de ${lista[0]}` : ''}.\nCancelar: no se guarda nada.`
            )
          ) {
            setBusy(false);
            return;
          }
          duplicadaDe = lista;
        }
      } catch (err) {
        const st = err instanceof ErrorConsultaDuplicados ? err.status : 0;
        if (!haySenal() || !st || st === 401 || st >= 500) {
          setBusy(false);
          alert(SIN_SENAL_GUARDAR);
          return;
        }
      }
    }

    const { data, error, status } = await sb
      .from('incidencias')
      .update(patch)
      .eq('record_id', inc.record_id)
      .select();
    setBusy(false);

    if (error) {
      // status 0 = no hubo respuesta (sin red); 401/5xx = sesión o servidor
      // de paso. Nada de "TypeError: Load failed" (modo sin señal, 24-sep-2026).
      const deRed = !haySenal() || !status || status === 401 || status >= 500;
      alert(deRed ? SIN_SENAL_GUARDAR : 'No se pudo guardar: ' + error.message);
      return;
    }
    // Sin `error` pero sin filas = la RLS dejó pasar la llamada y no la fila.
    // Pasa si la incidencia ya salió de `por_validar`/`rechazada` mientras
    // este modal estaba abierto: el validador la aprobó en ese rato.
    if (!((data as Incidencia[] | null) || []).length) {
      alert(
        esValidador
          ? 'No se guardó el cambio: tu rol o la zona no permiten cambiar esta incidencia, ' +
              'o ya cambió de estatus. Refresca con ↻ (Recargar) y revisa cómo quedó.'
          : 'No se guardó ningún cambio. Lo más probable es que el validador ya ' +
              'haya movido esta incidencia mientras la editabas. Refresca con ↻ (Recargar) y ' +
              'revisa cómo quedó antes de volver a capturar.'
      );
      return;
    }
    // Ya en la misma cara que la original: ahora sí se descarta (la base
    // revisa de nuevo cara, medio y falla en inc_descartar_duplicada).
    if (duplicadaDe.length === 1) {
      setBusy(true);
      try {
        const dup = await descartarDuplicada(inc.record_id, duplicadaDe[0], null, tope(30000));
        setBusy(false);
        onDone(inc.record_id, { ...patch, ...dup });
        return;
      } catch (e) {
        setBusy(false);
        alert(
          'Se guardó la cara nueva, pero no se pudo descartar como duplicada: ' +
            ((e as { message?: string })?.message || String(e)) +
            '\n\nRevísala con ↻ (Recargar) y usa «Duplicada…» en la tarjeta.'
        );
      }
    } else if (duplicadaDe.length > 1) {
      alert(
        `Se guardó la cara nueva. Ahí hay varias en proceso (${duplicadaDe.join(', ')}): ` +
          'usa «Duplicada…» en la tarjeta para elegir de cuál es duplicada.'
      );
    }
    onDone(inc.record_id, patch);
  };

  /** ¿Hay cambios sin guardar respecto a lo que trae la incidencia? */
  const hayCambios =
    (!esValidador && observaciones !== (inc.observaciones || '')) ||
    (!esValidador && campania !== (inc.campania || '')) ||
    lado !== (inc.lado || '') ||
    sitio !== (inc.clave_sitio || '') ||
    cara !== (inc.clave_medio || '') ||
    (!esValidador && cambioFalla);

  /**
   * En celular quedan franjas de overlay a los lados del modal: un roce ahí
   * tiraba la corrección a medias sin preguntar. Y mientras guarda, el fondo
   * no cierra.
   *
   * Cancelar sí, con confirmación (app pasmada sin señal, 24-sep-2026): el
   * UPDATE no tiene tope propio y, con la renovación de la sesión colgada,
   * "Guardando…" podía no acabar nunca y dejar el modal sin salida. El
   * guardado sigue por su cuenta.
   */
  const cerrarSeguro = (desdeFondo = false) => {
    if (busy) {
      if (desdeFondo) return;
      if (
        confirm(
          'Se están guardando los cambios. Si cierras, el guardado sigue por su cuenta: ' +
            'revisa la tarjeta con ↻ (Recargar) antes de volver a corregir.\n\n¿Cerrar de todas formas?'
        )
      )
        onClose();
      return;
    }
    if (hayCambios && !confirm('Tienes cambios sin guardar. ¿Descartarlos?'))
      return;
    onClose();
  };

  // Atrás con la ventana abierta la cierra con este mismo cierre seguro, en vez
  // de cambiar de pestaña y perder lo capturado (lib/atrasVentana.ts, 12-nov-2026).
  useAtrasCierra(() => cerrarSeguro());
  return (
    <div
      className="overlay"
      onClick={(e) => {
        if ((e.target as HTMLElement).className === 'overlay') cerrarSeguro(true);
      }}
    >
      <div className="modal">
        <CerrarModal onClick={() => cerrarSeguro()} />
        <h2 style={{ margin: '0 0 3px' }}>{esValidador ? 'Cambiar sitio o cara' : 'Corregir mi reporte'}</h2>
        <p className="phint">
          {inc.folio} · {inc.nombre_incidencia}
        </p>

        {/* Aviso discreto de que algo salió de la copia del teléfono (modo
            sin señal, 24-sep-2026). */}
        {usandoCopia && (
          <div
            style={{ fontSize: 12, color: 'var(--muted)', margin: '-4px 0 10px' }}
            role="status"
          >
            <Ic i={WifiOff} />
            {fechaInv === null
              ? `${motivoSinRed()}, y este teléfono todavía no tiene copia del inventario.`
              : fechaInv
                ? `Usando la copia del teléfono (inventario del ${fechaCorta(fechaInv)}). Para guardar necesitas señal.`
                : 'Usando la copia del teléfono. Para guardar necesitas señal.'}
          </div>
        )}

        {esValidador ? (
          <div className="banner" style={{ marginBottom: 14 }}>
            Solo cambia la ubicación. La incidencia sigue{' '}
            <b>{inc.estatus === 'en_proceso' ? 'en proceso' : 'por validar'}</b> y con la
            misma falla (la falla se cambia en «Corrección»).
          </div>
        ) : (
        <div className="banner" style={{ marginBottom: 14 }}>
          Al guardar, la incidencia vuelve a la cola del validador.
          {inc.estatus === 'rechazada' && (
            <>
              <br />
              Está <b>devuelta</b>: con esto se corrige y se manda de nuevo.
            </>
          )}
        </div>
        )}

        {!esValidador && inc.estatus === 'rechazada' && inc.motivo_rechazo_reparacion && (
          // Los colores de la caja .err, con su pareja del tema claro
          // (tema claro/oscuro, 24-sep-2026).
          <div
            className="obs"
            style={{
              background: 'var(--err-fondo)',
              border: '1px solid var(--err-borde)',
              borderRadius: 9,
              padding: '9px 11px',
              marginBottom: 12,
              // 13 px como las demás cajas de aviso: con la clase .obs fuera
              // de una tarjeta salía en 16 (13-oct-2026).
              fontSize: 13,
              color: 'var(--err-txt)',
            }}
          >
            Motivo de la devolución: “{inc.motivo_rechazo_reparacion}”
          </div>
        )}

        {/* --- Sitio --- */}
        <div className="field">
          <label>Clave de sitio</label>
          <div
            style={{
              background: 'var(--panel2)',
              border: '1px solid var(--line)',
              borderRadius: 10,
              padding: '10px 12px',
              marginBottom: 8,
              fontSize: 14,
            }}
          >
            <b style={{ color: cambioSitio ? 'var(--warn)' : 'var(--txt)' }}>
              {sitio || '—'}
            </b>
            {cambioSitio && (
              <span style={{ color: 'var(--muted)', fontSize: 12 }}>
                {' '}
                (antes {inc.clave_sitio || '—'})
              </span>
            )}
            <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 3 }}>
              {/* Con sitio nuevo, la que se va a copiar: la elegida en su
                  ruta si la hay (rutas, 5-oct-2026). Sin cambio, la que la
                  incidencia ya guarda. */}
              {(cambioSitio ? elegidaDelSitio ?? direccion : direccion) || 'sin dirección'}
            </div>
          </div>
          <input
            placeholder="Buscar otra clave… (ej. eva 03)"
            value={siteQuery}
            onChange={(e) => setSiteQuery(e.target.value)}
          />
          {/* Con resultados de la copia ya a la vista no se dice "Buscando…"
              aunque la red siga en camino (tope de unos segundos). */}
          {buscando && siteOpts.length === 0 && (
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
              Buscando…
            </div>
          )}
          {!buscando && !!sinResultados && !!siteQuery.trim() && (
            <div
              style={{
                fontSize: 12,
                color: sinResultados === 'sinCopia' ? 'var(--warn)' : 'var(--muted)',
                marginTop: 6,
              }}
            >
              {sinResultados === 'sinCopia' ? (
                // Por qué no llegó la red, y cómo volver a pedirla (revisión
                // sin señal, 24-sep-2026).
                <>
                  {motivoSinRed() === 'Sin señal'
                    ? 'Sin señal, y este teléfono todavía no tiene copia del inventario. Abre la app una vez con señal.'
                    : 'La red tardó demasiado, y este teléfono todavía no tiene copia del inventario.'}{' '}
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setReintentoSitios((n) => n + 1)}
                  >
                    Reintentar
                  </button>
                </>
              ) : (
                'Sin resultados'
              )}
            </div>
          )}
          {siteOpts.length > 0 && (
            <div
              className="lista-scroll"
              style={{
                border: '1px solid var(--line)',
                borderRadius: 10,
                marginTop: 6,
                /* 280 y no 190: cada resultado mide ~62px y con 190 solo se
                   veían 2.5 dentro de un scroll anidado en el del modal. */
                maxHeight: 280,
                overflowY: 'auto',
              }}
            >
              {siteOpts.map((o) => (
                <button
                  key={o.site_id}
                  className="btn ghost"
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    borderRadius: 0,
                    border: 'none',
                  }}
                  onClick={() => elegirSitio(o)}
                >
                  <b>{o.site_id}</b>
                  {o.nombre && (
                    <span style={{ color: 'var(--muted)' }}> · {o.nombre}</span>
                  )}
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {o.direccion || 'sin dirección'}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* --- Cara física del inventario ---
            En las unidades con lado y sitio de una sola cara se esconde:
            la cara física es la columna ("COL"), se asigna sola, y la cara
            que el usuario entiende es Norte/Sur/Ambas (el campo de abajo). */}
        {/* Si las caras no cargaron (sin red y sin copia) sí se enseña: si
            no, el aviso y su Reintentar quedaban escondidos (revisión sin
            señal, 24-sep-2026). */}
        {elemento && (
          <div className="field">
            <label>Cara afectada</label>
            <div className="tag" style={{ display: 'inline-block', padding: '6px 10px' }}>
              {elemento}
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
              Incidencia {elemento === 'Puerta' ? 'de la puerta' : 'del adicional'}: no lleva cara.
            </div>
          </div>
        )}
        {/* Del Adicional o la Puerta solo se enseña si las caras no cargaron:
            es donde vive el Reintentar. */}
        {((!elemento && !(pideLado && caras.length <= 1)) ||
          (caras.length === 0 && !!deCopia.caras)) && (
        <div className="field">
          <label>Cara</label>
          {cargandoCaras ? (
            <div className="loading">Cargando caras…</div>
          ) : caras.length === 0 ? (
            <div style={{ fontSize: 13, color: deCopia.caras ? 'var(--warn)' : 'var(--muted)' }}>
              {deCopia.caras ? (
                // Sin red y sin el sitio en la copia: no es que no tenga
                // caras. Se dice por qué y se deja reintentar (revisión sin
                // señal, 24-sep-2026); el sitio original conserva su cara.
                <>
                  {motivoSinRed()}: no se pudieron cargar las caras de este sitio.{' '}
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => cargarCaras(sitio, !cambioSitio)}
                  >
                    Reintentar
                  </button>
                </>
              ) : (
                'Este sitio no tiene caras en inventario. Se guarda sin cara.'
              )}
            </div>
          ) : (
            <select value={cara} onChange={(e) => setCara(e.target.value)}>
              <option value="">— Sin cara —</option>
              {caras.map((c) => (
                <option key={c.vendor_face_id} value={c.vendor_face_id}>
                  {caraLabel(c.vendor_face_id)}
                  {c.tipo_medio ? ` · ${c.tipo_medio}` : ''}
                  {nombresPantalla[c.vendor_face_id]
                    ? ` · ${nombresPantalla[c.vendor_face_id]}`
                    : ''}
                </option>
              ))}
            </select>
          )}
          {cambioCara && (
            <div style={{ fontSize: 12, color: 'var(--warn)', marginTop: 6 }}>
              Antes: {caraLabel(inc.clave_medio) || '—'}
            </div>
          )}
        </div>
        )}

        {(cambioSitio || cambioCara) && (
          // Caja de aviso ámbar con pareja en el tema claro (tema
          // claro/oscuro, 24-sep-2026).
          <div
            style={{
              background: 'var(--aviso-fondo)',
              border: '1px solid var(--aviso-borde)',
              borderRadius: 10,
              padding: '10px 12px',
              marginBottom: 12,
              fontSize: 13,
              color: 'var(--aviso-txt)',
            }}
          >
            ⚠️ Al guardar se actualizan también la dirección, el municipio, la
            plaza y el tipo de medio, para que empaten con la clave nueva.
          </div>
        )}

        {pideLado && !elemento && (
          <div className="field">
            {/* "Cara afectada" y no "Lado": es como lo nombra quien captura,
                y es el mismo texto que usa el alta (NuevaInc). */}
            <label>Cara afectada</label>
            {ladoFijo ? (
              <>
                <div
                  className="tag"
                  style={{ display: 'inline-block', padding: '6px 10px' }}
                >
                  {ladoFijo}
                </div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
                  Pórtico con orientación fija: no se elige.
                </div>
              </>
            ) : (
              <select value={lado} onChange={(e) => setLado(e.target.value)}>
                <option value="">— Sin especificar —</option>
                {LADOS.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            )}
          </div>
        )}

        {!esValidador && (
          <>
        {/* --- Falla (13-oct-2026): la misma elección que el validador --- */}
        <SelectorFalla
          unidad={inc.unidad_negocio}
          mueble={muebleFalla}
          actual={inc.nombre_incidencia}
          onElegir={setFalla}
          etiqueta="Falla"
        />
        {cambioFalla && (
          <>
            <div className="row2">
              <Derivado label="Nivel" valor={(falla?.impacto || '').trim()} />
              <Derivado label="Área responsable" valor={areaFalla} />
            </div>
            {areaFalla !== (inc.area_responsable || '') && (
              <div style={{ fontSize: 12, color: 'var(--muted)', margin: '-4px 0 12px' }}>
                Antes iba a <b>{inc.area_responsable || '—'}</b>. El área la pone
                el catálogo según la falla.
              </div>
            )}
          </>
        )}

        {/* --- Campaña (24-nov-2026) --- */}
        <CampoCampania
          valor={campania}
          onCambio={setCampania}
          unidad={inc.unidad_negocio}
          cara={cara}
          fechaReporte={inc.fecha_reporte}
        />

        {/* --- Observaciones --- */}
        <div className="field">
          <label>
            Observaciones
            {/* Como en Nueva incidencia (19-oct-2026): sin cara, son lo
                único que dice qué tiene. */}
            {elemento && (
              <>
                {' '}—{' '}
                <span style={{ color: colorTono('acento') }}>obligatorias</span>
              </>
            )}
          </label>
          <textarea
            rows={3}
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            placeholder={
              elemento
                ? `Qué tiene ${elemento === 'Puerta' ? 'la puerta' : 'el adicional'}…`
                : 'Lo que viste en campo…'
            }
          />
        </div>

        {/* --- Evidencia: se edita en su propia pantalla --- */}
        <div className="field">
          <label>Evidencia</label>
          {/* NO llama a onClose(). Antes sí lo hacía, y por eso al cerrar la
              ventana de archivos se perdía toda la edición: lo que se cerraba
              no era la galería, era este modal, que se había cerrado desde
              antes. La galería se abre ENCIMA y al cerrarla esto sigue aquí,
              con lo que se llevaba escrito. IncidenciasView monta la
              evidencia después que esta edición justamente para que quede
              arriba. */}
          <button
            className="btn ghost"
            style={{ width: '100%' }}
            onClick={() => onAbrirEvidencia(inc)}
          >
            <Ic i={Paperclip} />Abrir evidencia — agregar o quitar fotos
          </button>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
            Puedes quitar solo las que tú subiste, y mientras la incidencia no
            esté aprobada.
          </div>
        </div>

          </>
        )}

        <div className="modal-actions pie-fijo">
          <button className="btn ghost" onClick={() => cerrarSeguro()}>
            Cancelar
          </button>
          <button className="btn" onClick={guardar} disabled={busy}>
            {busy ? 'Guardando…' : esValidador ? 'Guardar ubicación' : 'Guardar y enviar a validar'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default EditModal;
