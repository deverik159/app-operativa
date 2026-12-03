// ============================================================
// src/modules/incidencias/EvidenciaModal.tsx
// Galería de evidencias (fotos y videos) de una incidencia, con subida y
// borrado según la etapa del flujo.
//
// Etapa según el estatus:
//   por_validar / rechazada → 'reporte'
//   en_proceso              → 'reparacion'
//   cerrada / no_reparado / duplicada → ninguna (solo lectura, salvo validador)
// Estas reglas espejean la RLS ev_del, para no ofrecer un 🗑 que la base
// va a rechazar.
//
// SIN SEÑAL (modo sin señal, 24-sep-2026): la evidencia no tiene copia en
// el teléfono. Si la consulta falla por red se dice eso —antes salía el
// falso "Sin evidencia todavía."— y se vuelve a pedir sola al regresar la
// señal. Subir y borrar necesitan señal.
//
// EL VALIDADOR MARCA UNA FOTO YA SUBIDA (Erik, 2-dic-2026): cuando el
// reportante no encerró la falla, el validador toca «Marcar» en la foto, la
// marca con la misma herramienta (components/MarcarFoto) y se sube como
// evidencia NUEVA de la misma etapa, con la referencia «Marcada por el
// validador». La original se conserva: es la prueba de lo que se reportó.
//
// TODAS LAS FOTOS DEL FOLIO (Erik, 3-dic-2026): aquí salían solo las de
// `evidencias` (reporte y reparación). Ahora también, en solo lectura y con
// su origen, la foto de cada solicitud de reasignación
// (`reasignaciones.evidencia`) y las fotos y videos del chat
// (`chat_adjuntos`; las purgadas ya no existen en Storage y no se piden).
// Son lecturas aparte y de mejor esfuerzo: si fallan, la evidencia se ve igual.
// ============================================================
import { Lock, PenLine, Trash, WifiOff } from 'lucide-react';
import { useState, useEffect } from 'react';
import { sb } from '../../lib/supabase';
import { tope } from '../../lib/envios';
import { haySenal, redOLocal } from '../../lib/datosLocales';
import { codigoCara } from '../../lib/helpers';
import { ETAPA_LABEL } from '../../lib/constants';
import {
  BUCKET_EVIDENCIAS,
  CACHE_INMUTABLE,
  rutaMiniatura,
  subirMiniatura,
  urlMiniatura,
} from '../../lib/storage';
import { reportarError } from '../../lib/reportarError';
import { vigilarRender } from '../../lib/vigia';
import SubirArchivos from '../../components/SubirArchivos';
import MarcarFoto from '../../components/MarcarFoto';
import { referenciaMarcada } from '../../lib/marcarFoto';
import CerrarModal from '../../components/CerrarModal';
import Ic from '../../components/Ic';
import EnlaceFoto from '../../components/EnlaceFoto';
import { urlSegura } from '../../lib/urlSegura';
import type {
  ChatAdjunto,
  Evidencia,
  EtapaEvidencia,
  Incidencia,
  Reasignacion,
  TipoEvidencia,
} from '../../types/db';
import { useAtrasCierra } from '../../lib/atrasVentana';

type Props = {
  inc: Incidencia;
  email: string;
  onClose: () => void;
  esValidador?: boolean;
  esSoloViewer?: boolean;
};

const SIN_SENAL = 'Necesitas señal para esto.';

/**
 * ¿Hay sesión real? (modo sin señal, 24-sep-2026). En la ventana en que
 * auth-js aún no renueva el token las peticiones salen como anónimas: la
 * lectura da 0 filas (parecería que no hay evidencia) y la subida a Storage,
 * 400/403. Tope de 3 s: sin red y con el token vencido, getSession espera
 * la renovación.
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

/** ¿El error de storage-js es de red? Sin red llega StorageUnknownError sin status. */
function esRedStorage(err: unknown): boolean {
  const e = (err || {}) as { name?: string; status?: number };
  return !haySenal() || e.name === 'StorageUnknownError' || !e.status || e.status >= 500;
}

/**
 * Storage no acepta abortSignal: el tope es una carrera (12-nov-2026). Si
 * gana el reloj se responde como falla de red (StorageUnknownError, que
 * esRedStorage reconoce); la llamada puede terminar sola después. Sin esto,
 * con la red colgada «Subiendo…» o el borrado se quedaban para siempre.
 */
function storageConTope<T extends { error: unknown }>(p: Promise<T>, ms: number): Promise<T | { error: { name: string; message: string } }> {
  let t: number | undefined;
  return Promise.race([
    p,
    new Promise<{ error: { name: string; message: string } }>((res) => {
      t = window.setTimeout(() => res({ error: { name: 'StorageUnknownError', message: 'La red no respondió.' } }), ms);
    }),
  ]).finally(() => window.clearTimeout(t));
}
/** Un minuto más lo que tarda el archivo a 40 KB/s (señal mala de verdad). */
const topeSubida = (bytes: number) => 60000 + Math.ceil(bytes / 40);
const TOPE_FILA_MS = 30000;

/** ¿El error de postgrest-js es de red? status 0 = sin respuesta; 401/5xx = de paso. */
function esRedPg(status: number | undefined): boolean {
  return !haySenal() || !status || status === 401 || status >= 500;
}

/**
 * Pie de una evidencia: etapa siempre, referencia y autor solo si existen.
 * Se construye por partes y se une con separadores, en vez de concatenar
 * con "·" fijos — así nunca queda un separador suelto cuando el usuario no
 * escribió referencia.
 */
function PieEvidencia({
  ev,
  conAutor = false,
  onBorrar,
  onMarcar,
  marcando = false,
  marcarOcupado = false,
}: {
  ev: Evidencia;
  conAutor?: boolean;
  onBorrar?: () => void;
  /** Validador: abrir la foto para marcar la falla (2-dic-2026). */
  onMarcar?: () => void;
  /** Se está descargando esta foto para marcarla. */
  marcando?: boolean;
  /** Subiendo, o bajando otra foto: el botón espera. */
  marcarOcupado?: boolean;
}) {
  const partes: string[] = [];
  if (ev.referencia) partes.push(ev.referencia);
  // Solo el usuario del correo: el dominio es siempre el mismo y estorba.
  if (conAutor && ev.subido_por) partes.push(ev.subido_por.split('@')[0]);

  return (
    <div
      style={{
        fontSize: 10,
        color: 'var(--muted)',
        marginTop: 4,
        lineHeight: 1.35,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        // Con lápiz y bote, el texto va arriba a todo lo ancho y los botones
        // abajo (en 96 px el texto quedaba en una columna de una sílaba).
        flexWrap: onMarcar ? 'wrap' : undefined,
        gap: onMarcar ? 2 : 6,
      }}
    >
      <span
        style={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          flex: onMarcar ? '1 1 100%' : undefined,
        }}
      >
        <span
          style={{
            background: 'var(--panel2)',
            borderRadius: 5,
            padding: '1px 5px',
            fontWeight: 600,
          }}
        >
          {ETAPA_LABEL[ev.etapa] || ev.etapa}
        </span>
        {partes.length > 0 && <> {partes.join(' · ')}</>}
      </span>
      {(onMarcar || onBorrar) && (
        <span style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
          {onMarcar && (
            <button
              type="button"
              className="btn-icono"
              onClick={onMarcar}
              disabled={marcando || marcarOcupado}
              aria-label="Marcar la falla en esta foto"
              title="Marcar la falla (se guarda como foto nueva)"
            >
              {marcando ? <span className="spinner" /> : <Ic i={PenLine} className="solo" />}
            </button>
          )}
          {onBorrar && (
            <button
              type="button"
              className="btn-icono"
              onClick={onBorrar}
              aria-label="Eliminar evidencia"
              title="Eliminar"
            >
              <Ic i={Trash} className="solo" />
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/**
 * Foto o video del folio que no está en `evidencias` (3-dic-2026): la de una
 * reasignación o un adjunto del chat. Solo se muestra: ni se borra ni se marca.
 */
type OtraFoto = {
  clave: string;
  origen: 'Reasignación' | 'Chat';
  tipo: TipoEvidencia;
  url: string;
  /** Detalle corto: áreas y estado de la reasignación. */
  nota: string | null;
  autor: string | null;
  fecha: string | null;
};

const EXT_VIDEO = /\.(mp4|mov|m4v|webm|3gp)$/i;

// Esas URL las escribe el cliente: solo se pintan las http(s) (urlSegura),
// para que un `javascript:` guardado a mano no se vuelva un enlace que
// ejecuta código. Igual con las de `evidencias`, más abajo.

function deReasignaciones(filas: Reasignacion[]): OtraFoto[] {
  return filas
    .filter((r) => urlSegura(r.evidencia))
    .map((r) => {
      const areas = [r.area_origen, r.area_destino].filter(Boolean).join(' → ');
      return {
        clave: 'r-' + r.reassign_id,
        origen: 'Reasignación' as const,
        tipo: EXT_VIDEO.test((r.evidencia || '').split('?')[0]) ? ('video' as const) : ('foto' as const),
        url: r.evidencia as string,
        nota: [areas, r.estado].filter(Boolean).join(' · ') || null,
        autor: r.solicitado_por,
        fecha: r.fecha_solicitud,
      };
    });
}

function deChat(filas: ChatAdjunto[]): OtraFoto[] {
  return filas
    .filter((a) => !a.purgado_en && urlSegura(a.url))
    .map((a) => ({
      clave: 'c-' + a.id,
      origen: 'Chat' as const,
      tipo: a.tipo === 'video' ? ('video' as const) : ('foto' as const),
      url: a.url,
      nota: null,
      autor: a.subido_por,
      fecha: a.creado_en,
    }));
}

/** Pie de una foto de reasignación o del chat: origen, detalle y autor. */
function PieOtra({ o }: { o: OtraFoto }) {
  const partes: string[] = [];
  if (o.nota) partes.push(o.nota);
  if (o.autor) partes.push(o.autor.split('@')[0]);
  return (
    <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4, lineHeight: 1.35 }}>
      <span
        style={{
          background: 'var(--panel2)',
          borderRadius: 5,
          padding: '1px 5px',
          fontWeight: 600,
        }}
      >
        {o.origen}
      </span>
      {partes.length > 0 && <> {partes.join(' · ')}</>}
    </div>
  );
}

function EvidenciaModal({
  inc,
  email,
  onClose,
  esValidador = false,
  esSoloViewer = false,
}: Props) {
  // Ciclo de renders que no suelta el hilo → error del módulo (app pasmada
  // sin señal, 24-sep-2026; ver lib/vigia.ts).
  vigilarRender('EvidenciaModal');
  // Etapa que corresponde al estatus actual. null = fuera de ventana.
  const etapaAuto: EtapaEvidencia | null = ['por_validar', 'rechazada'].includes(
    inc.estatus
  )
    ? 'reporte'
    : inc.estatus === 'en_proceso'
      ? 'reparacion'
      : null;

  // El validador puede subir siempre (control); los demás solo en su ventana.
  const puedeSubir = !esSoloViewer && (esValidador || etapaAuto !== null);

  const [items, setItems] = useState<Evidencia[]>([]);
  const [loading, setLoading] = useState(true);
  /** La última consulta falló por falta de señal (modo sin señal, 24-sep-2026). */
  const [sinRed, setSinRed] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [etapa, setEtapa] = useState<EtapaEvidencia>(etapaAuto || 'reporte');
  const [ref, setRef] = useState('');
  /**
   * Elegidas y aún sin subir (17-nov-2026): antes se subían al elegirlas;
   * ahora se ven en miniatura para revisarlas o marcar la falla y se suben
   * con «Subir».
   */
  const [porSubir, setPorSubir] = useState<File[]>([]);

  /** Cerrar sin perder a ciegas lo que se eligió y no se subió. */
  const cerrar = () => {
    if (subiendo) return;
    if (
      porSubir.length &&
      !confirm(
        `Tienes ${porSubir.length} archivo${porSubir.length > 1 ? 's' : ''} sin subir. ¿Cerrar sin subir${porSubir.length > 1 ? 'los' : 'lo'}?`
      )
    )
      return;
    onClose();
  };

  // El validador elige etapa a mano; el resto la tiene fijada por el estatus.
  const etapaUsar: EtapaEvidencia = esValidador ? etapa : etapaAuto || 'reporte';

  /** Espeja la política ev_del: validador/manager, o el dueño en su ventana. */
  const puedeBorrar = (f: Evidencia) =>
    esValidador ||
    (inc.estatus !== 'cerrada' && inc.estatus !== 'duplicada' &&
      (f.subido_por || '').toLowerCase() === (email || '').toLowerCase() &&
      ((f.etapa === 'reporte' &&
        ['por_validar', 'rechazada'].includes(inc.estatus)) ||
        (f.etapa === 'reparacion' &&
          ['en_proceso', 'reparado'].includes(inc.estatus))));

  /** Fotos de reasignaciones y del chat (3-dic-2026). */
  const [otras, setOtras] = useState<OtraFoto[]>([]);

  /**
   * Mejor esfuerzo: si una falla se queda lo que ya se veía de ella, sin
   * aviso propio (el de «sin señal» lo da la evidencia).
   */
  const cargarOtras = async () => {
    if (!haySenal()) return;
    const [re, ch] = await Promise.all([
      sb
        .from('reasignaciones')
        .select('*')
        .eq('record_id', inc.record_id)
        .not('evidencia', 'is', null)
        .abortSignal(tope(12000))
        .then(
          (r) => (r.error ? null : ((r.data || []) as Reasignacion[])),
          () => null
        ),
      sb
        .from('chat_adjuntos')
        .select('*')
        .eq('record_id', inc.record_id)
        .is('purgado_en', null)
        .abortSignal(tope(12000))
        .then(
          (r) => (r.error ? null : ((r.data || []) as ChatAdjunto[])),
          () => null
        ),
    ]);
    setOtras((prev) => {
      const r = re ? deReasignaciones(re) : prev.filter((o) => o.origen === 'Reasignación');
      const c = ch ? deChat(ch) : prev.filter((o) => o.origen === 'Chat');
      // Lo más reciente primero, como la evidencia.
      return [...r, ...c].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    });
  };

  const cargar = async () => {
    setLoading(true);
    void cargarOtras();
    // Sin copia en el teléfono: si no hay señal o la red falla, el respaldo
    // devuelve null y se avisa, conservando lo que ya se veía (modo sin
    // señal, 24-sep-2026). Con los reintentos de postgrest-js, pero con tope.
    const r = await redOLocal<Evidencia[] | null>(
      (senal) =>
        sb
          .from('evidencias')
          .select('*')
          .eq('record_id', inc.record_id)
          .order('creado_en', { ascending: false })
          .abortSignal(senal),
      async () => null,
      { topeMs: 12000 }
    ).catch(() => ({ datos: null, origen: 'local' as const }));
    // redOLocal solo da 'red' con sesión real: un [] pedido como anónimo
    // (la RLS da 0 filas) cae al respaldo y cuenta como "sin señal", no
    // como "sin evidencia".
    const filas = r.origen === 'red' ? r.datos : null;
    if (!filas) {
      setSinRed(true);
    } else {
      setSinRed(false);
      setItems(filas);
    }
    setLoading(false);
  };

  useEffect(() => {
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Al volver la señal se vuelve a pedir sola (modo sin señal, 24-sep-2026).
  useEffect(() => {
    if (!sinRed) return;
    const alVolver = () => cargar();
    window.addEventListener('online', alVolver);
    return () => window.removeEventListener('online', alVolver);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sinRed]);

  /**
   * `como` fija etapa y referencia (la foto que marca el validador va con
   * la etapa de su original); sin él, las del formulario.
   */
  const subir = async (
    files: File[],
    como?: { etapa: EtapaEvidencia; referencia: string }
  ) => {
    if (files.length === 0) return;
    const etapaSubida = como?.etapa ?? etapaUsar;
    const refSubida = como ? como.referencia : ref || null;
    // Subir no se encola (modo sin señal, 24-sep-2026): sin señal se dice
    // claro. Sin sesión real la subida saldría como anónima y Storage la
    // rechazaría como si fuera un error de permisos.
    if (!haySenal()) {
      alert(SIN_SENAL);
      return;
    }
    setSubiendo(true);
    if (!(await haySesionReal())) {
      setSubiendo(false);
      alert(SIN_SENAL);
      return;
    }

    /** Los que ya llegaron a Storage: salen de «por subir» (resubirlos los duplicaría). */
    const subidos: File[] = [];
    for (const f of files) {
      const tipo: TipoEvidencia = f.type.startsWith('video') ? 'video' : 'foto';
      // Renombrado automático: folio + cara + fecha + etapa. Así el archivo
      // es legible en Storage y su URL dice de qué incidencia es sin abrir
      // la app.
      const folio = (inc.folio || '').trim();
      const cara = codigoCara(inc.clave_medio) || inc.clave_sitio || 'sitio';
      const baseFecha =
        (etapaSubida === 'reparacion'
          ? inc.repaired_at || inc.fecha_reparacion
          : inc.fecha_reporte) || new Date().toISOString();
      const fechaStr = String(baseFecha).slice(0, 10);
      const ext = (
        f.name.split('.').pop() || (tipo === 'video' ? 'mp4' : 'jpg')
      ).toLowerCase();
      const nombre =
        `${folio ? folio + '_' : ''}${cara}_${fechaStr}_${etapaSubida}${como ? '_marcada' : ''}_${Date.now()}.${ext}`.replace(
          /[^\w.\-]/g,
          '_'
        );
      const path = `${inc.record_id}/${nombre}`;

      const { error: upErr } = await storageConTope(
        sb.storage.from(BUCKET_EVIDENCIAS).upload(path, f, { upsert: false, cacheControl: CACHE_INMUTABLE }),
        topeSubida(f.size)
      );
      if (upErr) {
        // Sin red no tiene caso seguir con los demás ni reportarlo como
        // error de la app (modo sin señal, 24-sep-2026).
        if (esRedStorage(upErr)) {
          alert(SIN_SENAL);
          break;
        }
        reportarError('EvidenciaModal.subida', upErr, { path, tipo, bytes: f.size }, path);
        alert('Error al subir ' + f.name + ': ' + (upErr as { message?: string }).message);
        continue;
      }
      subidos.push(f);
      // Foto o video (de un video, un cuadro suyo para la tarjeta).
      await subirMiniatura(path, f);
      const { data: pub } = sb.storage
        .from(BUCKET_EVIDENCIAS)
        .getPublicUrl(path);
      // El error del insert se avisa: si la fila no se crea, el archivo
      // queda en Storage pero la galería sale vacía y el usuario resube.
      const { error: insErr, status: insStatus } = await sb.from('evidencias').insert({
        record_id: inc.record_id,
        etapa: etapaSubida,
        tipo,
        url: pub.publicUrl,
        path,
        subido_por: email,
        referencia: refSubida,
      }).abortSignal(tope(TOPE_FILA_MS));
      if (insErr) {
        if (esRedPg(insStatus)) {
          // Pudo haber llegado y perderse la respuesta: antes de resubir, que
          // revise la galería (resubir a ciegas la duplicaría).
          alert(
            f.name + ' se subió, pero se cortó la señal al registrarla. Cuando ' +
              'vuelva la señal revisa aquí si aparece antes de adjuntarla otra vez.'
          );
          break;
        }
        alert(
          f.name + ' se subió pero no se pudo registrar: ' + insErr.message
        );
      }
    }

    // Lo que no llegó (sin señal, error) se queda para reintentar con «Subir».
    setPorSubir((prev) => prev.filter((f) => !subidos.includes(f)));
    setSubiendo(false);
    cargar();
  };

  /** Validador (2-dic-2026): la foto ya subida que se está marcando. */
  const [marcandoEv, setMarcandoEv] = useState<{ ev: Evidencia; file: File } | null>(null);
  /** id de la foto que se está descargando para marcarla. */
  const [bajando, setBajando] = useState<number | null>(null);
  const puedeMarcar = esValidador && !esSoloViewer;

  /** Baja la foto (con sesión, por Storage) y abre el editor. */
  const abrirMarcar = async (ev: Evidencia) => {
    if (!haySenal()) {
      alert(SIN_SENAL);
      return;
    }
    setBajando(ev.id);
    try {
      let blob: Blob | null = null;
      if (ev.path) {
        const r = await storageConTope(sb.storage.from(BUCKET_EVIDENCIAS).download(ev.path), TOPE_FILA_MS);
        if (!r.error && 'data' in r && r.data) blob = r.data as Blob;
      }
      // Las viejas sin path (o si Storage falla): la URL pública, sin caché
      // del <img> (esa copia no trae los encabezados para leerla).
      if (!blob) {
        const resp = await fetch(ev.url, { cache: 'no-store', signal: tope(TOPE_FILA_MS) });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        blob = await resp.blob();
      }
      const nombre = (ev.path || ev.url).split('/').pop()?.split('?')[0] || 'foto.jpg';
      setMarcandoEv({
        ev,
        file: new File([blob], nombre, { type: blob.type || 'image/jpeg', lastModified: Date.now() }),
      });
    } catch (e) {
      if (!haySenal()) alert(SIN_SENAL);
      else {
        reportarError('EvidenciaModal.marcar', e, { id: ev.id, path: ev.path }, ev.path || ev.url);
        alert('No se pudo abrir la foto para marcarla. Intenta de nuevo.');
      }
    } finally {
      setBajando(null);
    }
  };

  /** La marcada se sube como evidencia nueva; la original no se toca. */
  const guardarMarcada = async (marcada: File) => {
    const ev = marcandoEv?.ev;
    setMarcandoEv(null);
    if (!ev) return;
    await subir([marcada], { etapa: ev.etapa, referencia: referenciaMarcada(ev.referencia) });
  };

  const borrar = async (item: Evidencia) => {
    // Borrar no se encola (modo sin señal, 24-sep-2026): se avisa ANTES de
    // preguntar, para no confirmar algo que no se puede hacer.
    if (!haySenal()) {
      alert(SIN_SENAL);
      return;
    }
    if (!confirm('¿Eliminar esta evidencia?')) return;
    if (!(await haySesionReal())) {
      alert(SIN_SENAL);
      return;
    }
    // Primero el archivo, luego la fila: si falla el archivo, la fila queda
    // y se puede reintentar. Al revés quedaría un archivo sin referencia.
    // La miniatura va en la misma llamada; si no existe, Storage la ignora.
    if (item.path) {
      const { error: rmErr } = await storageConTope(
        sb.storage.from(BUCKET_EVIDENCIAS).remove([item.path, rutaMiniatura(item.path)]),
        TOPE_FILA_MS
      );
      // Solo la falla de red detiene: otros errores siguen como antes (la
      // fila se borra igual).
      if (rmErr && esRedStorage(rmErr)) {
        alert(SIN_SENAL);
        return;
      }
    }
    const { error, status } = await sb.from('evidencias').delete().eq('id', item.id).abortSignal(tope(TOPE_FILA_MS));
    if (error) {
      alert(esRedPg(status) ? SIN_SENAL : 'No se pudo eliminar: ' + error.message);
      return;
    }
    cargar();
  };

  // `evidencias.url` también la escribe el cliente: solo http(s).
  const fotos = items.filter((x) => x.tipo === 'foto' && urlSegura(x.url));
  const videos = items.filter((x) => x.tipo === 'video' && urlSegura(x.url));
  const otrasFotos = otras.filter((o) => o.tipo === 'foto');
  const otrosVideos = otras.filter((o) => o.tipo === 'video');
  /**
   * Para pasar entre las fotos en el visor de la app instalada: las de
   * evidencia y, detrás, las de reasignación y chat.
   */
  const galeriaFotos = [
    ...fotos.map((f) => ({ url: f.url, titulo: f.referencia || undefined })),
    ...otrasFotos.map((o) => ({ url: o.url, titulo: o.origen + (o.nota ? ' · ' + o.nota : '') })),
  ];
  const hayAlgo = fotos.length + videos.length > 0 || otras.length > 0;

  // Atrás con la ventana abierta la cierra con este mismo cierre seguro, en vez
  // de cambiar de pestaña y perder lo capturado (lib/atrasVentana.ts, 12-nov-2026).
  // Mientras sube archivos no se cierra (igual que el fondo).
  // Con archivos sin subir pregunta antes (ver `cerrar`).
  useAtrasCierra(cerrar);
  return (
    <div
      className="overlay"
      onClick={(e) => {
        // Mientras sube archivos, un roce en el fondo no debe cerrar.
        if ((e.target as HTMLElement).className === 'overlay') cerrar();
      }}
    >
      <div className="modal">
        <CerrarModal onClick={cerrar} />
        <h2 style={{ margin: '0 0 3px' }}>Evidencia</h2>
        <p className="phint">
          {inc.folio} · {inc.nombre_incidencia}
          {inc.clave_medio ? ` · ${inc.clave_medio}` : ''}
        </p>

        {(inc.estatus === 'cerrada' || inc.estatus === 'duplicada') && !puedeSubir && (
          <div className="banner" style={{ marginBottom: 12 }}>
            <Ic i={Lock} />
            {inc.estatus === 'duplicada' ? 'Duplicada' : 'Incidencia cerrada'} — evidencia en solo lectura.
          </div>
        )}

        {puedeSubir && (
          <>
            <div className="row2">
              <div className="field">
                <label>Etapa</label>
                {esValidador ? (
                  <select
                    value={etapa}
                    onChange={(e) =>
                      setEtapa(e.target.value as EtapaEvidencia)
                    }
                  >
                    <option value="reporte">Reporte</option>
                    <option value="reparacion">Reparación</option>
                  </select>
                ) : (
                  <input
                    value={ETAPA_LABEL[etapaUsar]}
                    readOnly
                    style={{ opacity: 0.7, cursor: 'default' }}
                  />
                )}
              </div>
              <div className="field">
                <label>Referencia / ubicación</label>
                <input
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                  placeholder="Ej. esquina superior, cara norte, poste"
                />
              </div>
            </div>
            <div className="field">
              <label>
                Agregar fotos o video (se etiquetan con la referencia de arriba)
              </label>
              <SubirArchivos
                archivos={porSubir}
                onFiles={(fs) => setPorSubir((prev) => [...prev, ...fs])}
                onQuitar={(i) => setPorSubir((prev) => prev.filter((_, k) => k !== i))}
                // Encerrar la falla en la foto antes de subirla (17-nov-2026).
                onMarcar={(i, marcada) =>
                  setPorSubir((prev) => prev.map((f, k) => (k === i ? marcada : f)))
                }
                disabled={subiendo}
                ayuda={porSubir.length ? 'Toca una para revisarla, «Marcar» para encerrar la falla, y luego «Subir».' : undefined}
              />
              {porSubir.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  style={{ marginTop: 10, width: '100%' }}
                  disabled={subiendo}
                  onClick={() => void subir(porSubir)}
                >
                  {subiendo ? <span className="spinner" /> : null}
                  {subiendo
                    ? ' Subiendo…'
                    : `Subir ${porSubir.length} archivo${porSubir.length > 1 ? 's' : ''}`}
                </button>
              )}
            </div>
            {subiendo && (
              <div className="banner" style={{ marginBottom: 12 }}>
                <span className="spinner" />
                Subiendo…
              </div>
            )}
          </>
        )}

        {/* Sin señal (modo sin señal, 24-sep-2026): lo que ya se veía se
            conserva; si no había nada, se dice por qué. */}
        {!loading && sinRed && (
          <div
            className="banner"
            style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
            role="status"
          >
            <span style={{ flex: '1 1 180px' }}>
              <Ic i={WifiOff} />Sin señal: la evidencia se verá al volver la red.
            </span>
            <button type="button" className="btn ghost sm" onClick={cargar}>
              Reintentar
            </button>
          </div>
        )}

        {loading ? (
          <div className="loading">Cargando…</div>
        ) : !hayAlgo ? (
          sinRed ? null : <div className="empty">Sin evidencia todavía.</div>
        ) : (
          <>
            {fotos.length + otrasFotos.length > 0 && (
              <>
                <label>Fotos ({fotos.length + otrasFotos.length})</label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill,minmax(96px,1fr))',
                    gap: 8,
                    marginBottom: 14,
                  }}
                >
                  {fotos.map((f, idx) => (
                    <div key={f.id}>
                      {/* En la app instalada en computadora abre en el visor,
                          con flechas entre estas fotos (25-nov-2026). */}
                      <EnlaceFoto
                        href={f.url}
                        title={f.etapa}
                        galeria={galeriaFotos}
                        indice={idx}
                      >
                        <img
                          src={f.url}
                          alt={f.referencia || `Evidencia de ${f.etapa}`}
                          style={{
                            width: '100%',
                            height: 90,
                            objectFit: 'cover',
                            borderRadius: 9,
                            border: '1px solid var(--line)',
                          }}
                        />
                      </EnlaceFoto>
                      <PieEvidencia
                        ev={f}
                        onBorrar={puedeBorrar(f) ? () => borrar(f) : undefined}
                        onMarcar={puedeMarcar ? () => void abrirMarcar(f) : undefined}
                        marcando={bajando === f.id}
                        marcarOcupado={subiendo || bajando !== null}
                      />
                    </div>
                  ))}
                  {/* Reasignación y chat: solo lectura (3-dic-2026). */}
                  {otrasFotos.map((o, k) => (
                    <div key={o.clave}>
                      <EnlaceFoto
                        href={o.url}
                        title={o.origen}
                        galeria={galeriaFotos}
                        indice={fotos.length + k}
                      >
                        <img
                          src={o.url}
                          alt={`Foto de ${o.origen.toLowerCase()}`}
                          loading="lazy"
                          style={{
                            width: '100%',
                            height: 90,
                            objectFit: 'cover',
                            borderRadius: 9,
                            border: '1px solid var(--line)',
                          }}
                        />
                      </EnlaceFoto>
                      <PieOtra o={o} />
                    </div>
                  ))}
                </div>
              </>
            )}

            {videos.length + otrosVideos.length > 0 && (
              <>
                <label>Videos ({videos.length + otrosVideos.length})</label>
                <div style={{ display: 'grid', gap: 8 }}>
                  {videos.map((v) => (
                    <div key={v.id}>
                      <video
                        // #t=0.1 + poster: sin reproducir, Safari dejaba el
                        // recuadro negro. El poster es el cuadro que se
                        // guardó al subirlo (los videos viejos no lo tienen
                        // y caen al cuadro de 0.1 s).
                        src={v.url + '#t=0.1'}
                        poster={urlMiniatura(v.url)}
                        preload="metadata"
                        playsInline
                        controls
                        style={{ width: '100%', borderRadius: 9, maxHeight: 220, background: '#000' }}
                      />
                      <PieEvidencia
                        ev={v}
                        conAutor
                        onBorrar={puedeBorrar(v) ? () => borrar(v) : undefined}
                      />
                    </div>
                  ))}
                  {otrosVideos.map((o) => (
                    <div key={o.clave}>
                      <video
                        src={o.url + '#t=0.1'}
                        poster={urlMiniatura(o.url)}
                        preload="metadata"
                        playsInline
                        controls
                        style={{ width: '100%', borderRadius: 9, maxHeight: 220, background: '#000' }}
                      />
                      <PieOtra o={o} />
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        <div className="modal-actions pie-fijo">
          <button className="btn" onClick={cerrar} disabled={subiendo}>
            Cerrar
          </button>
        </div>
      </div>
      {marcandoEv && (
        <MarcarFoto
          file={marcandoEv.file}
          onCancelar={() => setMarcandoEv(null)}
          onListo={(marcada) => void guardarMarcada(marcada)}
        />
      )}
    </div>
  );
}

export default EvidenciaModal;
