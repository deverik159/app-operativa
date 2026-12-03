// ============================================================
// src/modules/incidencias/ChatModal.tsx
// Chat por incidencia sobre la tabla `mensajes`, con Realtime de Supabase.
// Al recibir un mensaje ajeno marca leídas sus notificaciones, para que el
// globito del botón 💬 se apague solo mientras el chat está abierto.
//
// Estilo WhatsApp (25-sep-2026): abre en el ÚLTIMO mensaje y lo sigue
// mientras se esté al final; si se sube a leer, lo nuevo no jala la vista
// y se avisa con el botón ⬇. Cada mensaje se puede responder (↩︎) con su
// cita, lo propio se corrige dentro de su burbuja (✏️), ✓/✓✓ dicen si
// alguien más ya lo vio (chat_lecturas) y un hilo largo abre compacto:
// solo lo reciente a la vista.
// ============================================================
import {
  Camera,
  ClipboardPaste,
  Film,
  Lock,
  Paperclip,
  Pencil,
  PenLine,
  SendHorizontal,
  WifiOff,
} from 'lucide-react';
import MarcarFoto from '../../components/MarcarFoto';
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { sb } from '../../lib/supabase';
import { caraIncidencia, sinAcentos } from '../../lib/helpers';
import {
  validarAdjunto,
  subirAdjunto,
  MAX_VIDEO_SEG,
  MAX_VIDEO_BYTES,
} from '../../lib/adjuntosChat';
import { comprimirImagen, textoRestante } from '../../lib/comprimirImagen';
import { imagenDePegado, leerImagenDelPortapapeles, puedePegarConBoton } from '../../lib/portapapeles';
import { enviaConTecla, esComputadora, teclaDe } from '../../lib/teclaEnviar';
import {
  COMPRIMIR_VIDEO_DESDE,
  compresionInterrumpida,
  comprimirVideo,
  puedeComprimirVideo,
} from '../../lib/comprimirVideo';
import { enLineaAhora, pareceSinRed, useEnLinea } from '../../lib/enLinea';
import { haySesionReal, motivoSinRed, redOLocal } from '../../lib/datosLocales';
import { guardarChatLocal, leerChatLocal, type ChatLocal } from '../../lib/chatLocal';
import {
  aElegida,
  esParaMi,
  filtrarMencionables,
  insertarMencion,
  leerMenciones,
  mencionesVigentes,
  partesTexto,
  tokenMencion,
  type MencionElegida,
  type Mencionable,
  type TokenMencion,
} from '../../lib/menciones';
import type {
  Incidencia,
  Mensaje,
  ChatAdjunto,
  ChatLectura,
} from '../../types/db';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { vigilarRender } from '../../lib/vigia';
import PreviaVideo from '../../components/PreviaVideo';
import CerrarModal from '../../components/CerrarModal';
import Ic from '../../components/Ic';
import EnlaceFoto from '../../components/EnlaceFoto';
import { urlSegura } from '../../lib/urlSegura';
import { ROLE_LABEL } from '../../lib/constants';
import { SUBAREA_LABEL, esSubarea } from '../../lib/subarea';
import { useAtrasCierra } from '../../lib/atrasVentana';

type Props = {
  inc: Incidencia;
  email: string;
  nombre: string;
  onClose: () => void;
};

/**
 * Un hilo de más de LARGO mensajes abre COMPACTO: solo los VENTANA más
 * recientes a la vista, y "Ver anteriores" trae los de antes de VENTANA en
 * VENTANA. En celular pintar cientos de burbujas con fotos al abrir es lo
 * que más cuesta, y lo que se consulta casi siempre es lo último.
 */
const LARGO = 30;
const VENTANA = 20;
/** A menos de esta distancia del fondo (px) se considera "al final". */
const PEGADO_PX = 80;

/** El aviso de envío sin red: dice qué pasó y qué hacer, sin jerga. */
const SIN_SENAL_ENVIO =
  'Sin señal: el mensaje no se envió. Quedó escrito abajo — mándalo cuando regrese la señal.';

type TrasVentana =
  | { tipo: 'ancla'; alto: number; top: number }
  | { tipo: 'final' };

/**
 * Caja de una foto o video del hilo, con su tamaño decidido ANTES de que
 * cargue — si no, el hilo brinca al llegar cada archivo:
 *  · ancho fijo (lo acota la burbuja con maxWidth): con '100%' la burbuja
 *    se ajustaba al texto mientras cargaba y se ensanchaba al llegar;
 *  · la proporción REAL del archivo (chat_adjuntos.ancho/alto; 4:3 en los
 *    adjuntos sin medidas);
 *  · contain y no cover: el tope de 240px no recorta — en una foto de
 *    evidencia el daño puede estar justo en la orilla.
 */
const cajaMedio = (a: ChatAdjunto): React.CSSProperties => ({
  marginTop: 6,
  display: 'block',
  width: 320,
  maxWidth: '100%',
  aspectRatio: a.ancho && a.alto ? `${a.ancho} / ${a.alto}` : '4 / 3',
  maxHeight: 240,
  objectFit: 'contain',
  borderRadius: 8,
});

const nombreLector = (l: ChatLectura) => l.usuario_nombre || l.usuario_email;

/**
 * Hora de la burbuja, como WhatsApp: "10:32" hoy, "24/9 10:32" otro día
 * (con año si no es el actual). La fecha completa con segundos no cabía
 * junto a ✓ ↩︎ ✏️ en una burbuja corta.
 */
function horaMensaje(iso: string): string {
  const d = new Date(iso);
  const hora = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const hoy = new Date();
  if (d.toDateString() === hoy.toDateString()) return hora;
  const fecha =
    d.getFullYear() === hoy.getFullYear()
      ? `${d.getDate()}/${d.getMonth() + 1}`
      : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  return `${fecha} ${hora}`;
}

/** "hace 5 min", "hoy 10:32", "ayer 18:02", "24/9 18:02". */
function cuando(iso: string): string {
  const d = new Date(iso);
  const seg = (Date.now() - d.getTime()) / 1000;
  if (seg < 60) return 'hace un momento';
  if (seg < 3600) return `hace ${Math.floor(seg / 60)} min`;
  const hora = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const hoy = new Date();
  const ayer = new Date();
  ayer.setDate(hoy.getDate() - 1);
  if (d.toDateString() === hoy.toDateString()) return `hoy ${hora}`;
  if (d.toDateString() === ayer.toDateString()) return `ayer ${hora}`;
  return `${d.getDate()}/${d.getMonth() + 1} ${hora}`;
}

function ChatModal({ inc, email, nombre, onClose }: Props) {
  vigilarRender('ChatModal');
  const [msgs, setMsgs] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState('');
  const [loading, setLoading] = useState(true);
  /**
   * ¿La base te deja escribir aquí? (17-nov-2026). La regla vive en
   * puede_escribir_chat, la misma que usa la política msg_ins: así quien
   * solo puede leer (p. ej. con rol de consulta) lo sabe ANTES de escribir.
   * null = aún no se sabe o no hubo señal: se deja escribir y la base decide.
   */
  const [puedeEscribir, setPuedeEscribir] = useState<boolean | null>(null);
  /** Cerrada o duplicada (23-nov-2026): la base ya no acepta mensajes. */
  const chatCerrado = inc.estatus === 'cerrada' || inc.estatus === 'duplicada';
  const nMsgs = msgs.length;
  useEffect(() => {
    // Ya puede: no se vuelve a preguntar. Si no podía, se pregunta otra vez
    // cuando llega un mensaje (pudieron mencionarlo).
    if (puedeEscribir === true || chatCerrado) return;
    let vivo = true;
    void sb
      .rpc('puede_escribir_chat', { p_record_id: inc.record_id })
      .then(({ data, error }) => {
        if (vivo && !error && typeof data === 'boolean') setPuedeEscribir(data);
      });
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inc.record_id, inc.estatus, nMsgs]);
  const boxRef = useRef<HTMLDivElement>(null);
  /** El contenido de la caja: su alto cambia cuando llegan fotos o mensajes. */
  const contRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const esMio = (m: Mensaje) =>
    (m.autor_email || '').toLowerCase() === email.toLowerCase();
  const autorDe = (m: Mensaje) =>
    esMio(m) ? 'Tú' : m.autor_nombre || m.autor_email || 'Alguien';

  /** Mensaje propio que se corrige dentro de su burbuja. null = ninguno. */
  const [editando, setEditando] = useState<Mensaje | null>(null);
  const [textoEd, setTextoEd] = useState('');
  const [errEd, setErrEd] = useState('');
  const [guardandoEd, setGuardandoEd] = useState(false);
  /** Mensaje al que se está respondiendo. null = mensaje suelto. */
  const [respondiendo, setRespondiendo] = useState<Mensaje | null>(null);
  /** Espejos para el catch de enviar, que corre con el estado del envío. */
  const textoRef = useRef('');
  textoRef.current = texto;
  const respondiendoRef = useRef<Mensaje | null>(null);
  respondiendoRef.current = respondiendo;

  // Menciones con @ (4-nov-2026). La lista se pide a la base la primera vez
  // que se escribe un @ (chat_mencionables: personas y áreas de la unidad).
  const [mencionables, setMencionables] = useState<Mencionable[] | null>(null);
  const pidiendoMencionables = useRef(false);
  /** El @ a medio escribir; null = la lista está cerrada. */
  const [tokenAt, setTokenAt] = useState<TokenMencion | null>(null);
  /** Lo elegido en la lista para el mensaje que se está escribiendo. */
  const [elegidas, setElegidas] = useState<MencionElegida[]>([]);
  const elegidasRef = useRef<MencionElegida[]>([]);
  elegidasRef.current = elegidas;
  const sugerencias =
    tokenAt && mencionables
      ? filtrarMencionables(mencionables, tokenAt.consulta, email)
      : [];

  const pedirMencionables = async () => {
    if (mencionables || pidiendoMencionables.current) return;
    pidiendoMencionables.current = true;
    const { data, error } = await sb.rpc('chat_mencionables', {
      p_record_id: inc.record_id,
    });
    pidiendoMencionables.current = false;
    // Sin la función (app antes que la migración) o sin señal: no hay lista,
    // y el @ se queda como texto normal.
    if (error) {
      console.warn('[chat] no se pudo leer a quién mencionar:', error.message);
      return;
    }
    setMencionables((data || []) as Mencionable[]);
  };

  /** Al escribir: abre, filtra o cierra la lista del @. */
  const cambiarTexto = (valor: string, cursor: number | null) => {
    setTexto(valor);
    const t = tokenMencion(valor, cursor ?? valor.length);
    setTokenAt(t);
    if (t) void pedirMencionables();
  };

  /**
   * Dónde empezó el dedo sobre una opción del @ (4-nov-2026). Con el dedo la
   * opción se elige al LEVANTARLO y solo si casi no se movió: antes se elegía
   * al apoyarlo, y en iPhone y Android desplazar la lista elegía la primera
   * opción que se tocaba. Si el navegador toma el gesto como desplazamiento
   * manda pointercancel y no se elige nada. Con mouse sigue siendo al
   * presionar.
   */
  const toqueMencion = useRef<{ id: number; x: number; y: number } | null>(null);

  // El campo crece con el texto, como WhatsApp, hasta ~5 renglones; de ahí
  // en adelante se desplaza por dentro.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    // Vacío, un renglón: si no, el texto de ayuda partido en dos lo
    // haría crecer sin que nadie haya escrito.
    if (!texto) return;
    el.style.height = Math.min(el.scrollHeight + 2, 124) + 'px';
  }, [texto]);

  const elegirMencion = (m: Mencionable) => {
    if (!tokenAt) return;
    const cursor = inputRef.current?.selectionStart ?? texto.length;
    const r = insertarMencion(texto, tokenAt, cursor, m.nombre);
    setTexto(r.texto);
    setElegidas((prev) => [...prev, aElegida(m)]);
    setTokenAt(null);
    // Sincrónico, dentro del toque: iOS solo deja el teclado si el foco
    // vuelve en el mismo gesto.
    const el = inputRef.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(r.cursor, r.cursor));
    }
  };

  /** Quién vio este chat, hasta qué mensaje y cuándo (sin la fila propia). */
  const [lecturas, setLecturas] = useState<ChatLectura[]>([]);
  /** false = la base aún no tiene chat_lecturas: no se pintan ✓ ni ✓✓. */
  const [conLecturas, setConLecturas] = useState(false);
  /** Burbuja propia con el detalle "Visto por…" abierto. */
  const [verVistos, setVerVistos] = useState<number | null>(null);
  // "hace 5 min" se recalcula al pintar: un repintado por minuto lo
  // mantiene al día mientras el chat sigue abierto sin actividad.
  const [, setReloj] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setReloj((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);
  // Para quien NO tiene fila en chat_lecturas (hilos de antes de esta
  // función, incidencias que nadie vuelve a abrir, la app vieja en caché):
  // haber escrito el mensaje N es haber visto lo anterior. Sin esto, un
  // mensaje ya contestado justo debajo decía "Nadie lo ha visto todavía",
  // y el chat se usa en disputas. Con margen de 10 s: dos mensajes que se
  // cruzan (cada quien escribió sin haber recibido el del otro) no cuentan.
  // Quien SÍ tiene fila se juzga solo por ella — la escribe su propia app
  // cuando de verdad tuvo lo último a la vista.
  const otrasLecturas = useMemo(() => {
    const yo = email.toLowerCase();
    const t = (s: string) => Date.parse(s) || 0;
    const porEmail = new Map<string, ChatLectura>();
    lecturas.forEach((l) => {
      const k = l.usuario_email.toLowerCase();
      if (k !== yo) porEmail.set(k, l);
    });
    const ultimoDe = new Map<string, Mensaje>();
    msgs.forEach((m) => {
      const k = (m.autor_email || '').toLowerCase();
      if (!k || k === yo || porEmail.has(k)) return;
      const u = ultimoDe.get(k);
      if (!u || m.id > u.id) ultimoDe.set(k, m);
    });
    ultimoDe.forEach((n, k) => {
      const limite = t(n.creado_en) - 10_000;
      let hasta = 0;
      msgs.forEach((m) => {
        if (t(m.creado_en) <= limite && m.id > hasta) hasta = m.id;
      });
      if (!hasta) return;
      porEmail.set(k, {
        record_id: n.record_id,
        usuario_email: k,
        usuario_nombre: n.autor_nombre,
        ultimo_id: hasta,
        visto_en: n.creado_en,
      });
    });
    return [...porEmail.values()].sort((a, b) => t(b.visto_en) - t(a.visto_en));
  }, [lecturas, msgs, email]);

  /** Búsqueda en el hilo: filtra por texto y autor, sin acentos. */
  const [buscar, setBuscar] = useState('');
  const busca = buscar.trim();
  // Espejos para lo que corre fuera del render actual (temporizadores,
  // listeners registrados una sola vez, el regreso de un await).
  const buscaRef = useRef('');
  buscaRef.current = busca;
  const editandoIdRef = useRef<number | null>(null);
  editandoIdRef.current = editando?.id ?? null;

  /** Hilo compacto: id del primer mensaje a la vista. null = completo. */
  const [desdeId, setDesdeId] = useState<number | null>(null);
  const idxDesde =
    desdeId == null ? 0 : Math.max(0, msgs.findIndex((m) => m.id === desdeId));
  // La búsqueda recorre el hilo COMPLETO: lo compacto es solo la vista.
  const ocultos = busca ? 0 : idxDesde;
  const coincide = (m: Mensaje) =>
    sinAcentos(
      `${m.texto} ${m.autor_nombre || ''} ${m.autor_email || ''}`
    ).includes(sinAcentos(busca));
  const msgsVisibles = busca
    ? msgs.filter(coincide)
    : idxDesde > 0
      ? msgs.slice(idxDesde)
      : msgs;
  const puedeCompactar =
    !busca && msgs.length > LARGO && msgs.length - ocultos > VENTANA;

  /** Para armar las citas: el original se busca por id en el hilo. */
  const porId = useMemo(() => new Map(msgs.map((m) => [m.id, m])), [msgs]);
  // La barra "Respondiendo a…" pinta el original VIVO: si su autor lo
  // corrige mientras se escribe la respuesta, la barra lo refleja.
  const respondiendoVivo =
    respondiendo && (porId.get(respondiendo.id) ?? respondiendo);

  /** Adjuntos del hilo, agrupados por mensaje. */
  const [adjuntos, setAdjuntos] = useState<Record<number, ChatAdjunto[]>>({});
  /** Archivo elegido y aún no enviado. */
  const [pendiente, setPendiente] = useState<File | null>(null);
  /** La foto por enviar está abierta para marcar la falla (17-nov-2026). */
  const [marcandoAdj, setMarcandoAdj] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  // Si el teléfono recargó la página a media compresión, se dice al abrir.
  const [errAdj, setErrAdj] = useState(() => compresionInterrumpida() || '');
  /** Avance de un video que se está recomprimiendo (3-nov-2026). */
  const [prepAdj, setPrepAdj] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // ── Sin señal ───────────────────────────────────────────────────────
  // El historial sale de la copia del teléfono (lib/chatLocal.ts) cuando la
  // red no contesta. copiaDe: null = datos de la red; ISO = se muestra la
  // copia guardada a esa hora; '' = sin red y este chat nunca se abrió aquí.
  const enLinea = useEnLinea();
  const [copiaDe, setCopiaDe] = useState<string | null>(null);
  const copiaDeRef = useRef<string | null>(null);
  copiaDeRef.current = copiaDe;
  /** Se habló con el servidor en esta apertura: ya hay algo que guardar. */
  const sincronizadoRef = useRef(false);
  /** Fotos del hilo que no cargaron (sin señal y fuera de la caché). */
  const [fallidas, setFallidas] = useState<Set<number>>(() => new Set());
  // Espejos para guardar la copia al cerrar o al pasar a segundo plano
  // (lo que corre en un cleanup ve el estado del primer render).
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  const adjuntosRef = useRef(adjuntos);
  adjuntosRef.current = adjuntos;
  const lecturasRef = useRef(lecturas);
  lecturasRef.current = lecturas;
  const conLecturasRef = useRef(conLecturas);
  conLecturasRef.current = conLecturas;
  /** Guarda en el teléfono lo que hay en pantalla, si vino del servidor. */
  /**
   * De dónde salió lo que hay en pantalla de adjuntos y lecturas: null =
   * todavía de ningún lado confiable (la consulta falló). Así, guardar la
   * copia no la deja sin fotos ni ✓✓ porque una consulta falló justo al
   * abrir: en null se conserva lo que ya tenía (chatLocal.ts).
   */
  const adjFuenteRef = useRef<'red' | 'copia' | null>(null);
  const lecFuenteRef = useRef<'red' | 'copia' | null>(null);
  const guardarCopia = () => {
    if (!sincronizadoRef.current) return;
    void guardarChatLocal(email, inc.record_id, {
      mensajes: msgsRef.current,
      adjuntos: adjFuenteRef.current
        ? Object.values(adjuntosRef.current).flat()
        : null,
      lecturas: lecFuenteRef.current ? lecturasRef.current : null,
      conLecturas: lecFuenteRef.current ? conLecturasRef.current : null,
    });
  };

  // ── Scroll ──────────────────────────────────────────────────────────
  // `pegadoRef` = la vista está al final y debe seguir lo que llegue. Vive
  // en un ref porque se consulta DESPUÉS de que el contenido creció (una
  // foto que carga, un mensaje nuevo): medir la distancia en ese momento
  // ya no dice dónde estaba el usuario. El estado solo pinta el botón ⬇.
  const pegadoRef = useRef(true);
  const [pegado, setPegado] = useState(true);
  /** Mensajes ajenos que llegaron mientras se leía más arriba. */
  const [nuevos, setNuevos] = useState(0);

  const marcarPegado = (p: boolean) => {
    pegadoRef.current = p;
    setPegado(p);
    // Con búsqueda, estar al final de los RESULTADOS no es haber visto lo
    // que llegó sin coincidir: esos siguen contados hasta limpiarla.
    if (p && !busca) {
      setNuevos(0);
      // Llegar al final (scroll, ⬇, mensaje propio) es ver lo último.
      marcarLeido();
    }
  };

  const irAlFinal = () => {
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
    marcarPegado(true);
  };

  const alDesplazar = () => {
    const box = boxRef.current;
    if (!box) return;
    const p = box.scrollHeight - box.scrollTop - box.clientHeight < PEGADO_PX;
    if (p !== pegadoRef.current) marcarPegado(p);
  };

  /** Si se estaba al final, se queda al final aunque el contenido crezca. */
  const pegarAbajo = () => {
    const box = boxRef.current;
    if (box && pegadoRef.current) box.scrollTop = box.scrollHeight;
  };

  // Todo lo que cambia de alto —fotos que cargan, adjuntos que llegan
  // ~600 ms después de su mensaje, el teclado de Android que encoge el
  // modal, la barra de "Respondiendo a…"— pasa por aquí.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(pegarAbajo);
    ro.observe(box);
    if (contRef.current) ro.observe(contRef.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(pegarAbajo, [adjuntos]);

  // Girar a horizontal (pantalla baja: el overlay pasa a desplazarse)
  // dejaba el overlay arriba, con el último mensaje y el campo fuera de
  // pantalla. Si se seguía el final, se baja como al abrir — salvo que se
  // esté escribiendo en el buscador, que vive arriba.
  const buscadorRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-height: 519px)');
    const alCambiar = (e: MediaQueryListEvent) => {
      if (!e.matches || !pegadoRef.current) return;
      if (document.activeElement === buscadorRef.current) return;
      requestAnimationFrame(() => {
        const ov = boxRef.current?.closest<HTMLElement>('.overlay');
        if (ov) ov.scrollTop = ov.scrollHeight;
      });
    };
    // addListener: Safari anterior a 14 no tiene addEventListener aquí.
    if (mq.addEventListener) mq.addEventListener('change', alCambiar);
    else mq.addListener(alCambiar);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', alCambiar);
      else mq.removeListener(alCambiar);
    };
  }, []);

  // Al abrir: al último mensaje. Después, cada mensaje nuevo: si es mío o
  // se estaba al final, se sigue; si se estaba leyendo arriba, se cuenta
  // en el botón ⬇ en vez de jalar la vista. Las ediciones no mueven nada.
  // Lo nuevo se reconoce por id y no por "el último de la lista": un
  // mensaje recuperado al reconectar entra EN MEDIO (van en orden de id), y
  // Realtime entrega en ráfaga al volver de segundo plano (React junta los
  // INSERT en un solo render).
  const conocidosRef = useRef<Set<number> | null>(null);
  useLayoutEffect(() => {
    if (loading) return;
    if (!conocidosRef.current) {
      conocidosRef.current = new Set(msgs.map((m) => m.id));
      irAlFinal();
      // En pantalla baja (horizontal) el modal no lleva tope y lo que se
      // desplaza es el overlay: también se baja, solo esta vez al abrir.
      const ov = boxRef.current?.closest<HTMLElement>('.overlay');
      if (ov && ov.scrollHeight > ov.clientHeight) ov.scrollTop = ov.scrollHeight;
      return;
    }
    const conocidos = conocidosRef.current;
    const llegados = msgs.filter((m) => !conocidos.has(m.id));
    if (!llegados.length) return;
    llegados.forEach((m) => conocidos.add(m.id));
    const ajenos = llegados.filter((m) => !esMio(m));
    // Escribiendo en una edición se trata como leer más arriba: seguir el
    // final sacaría de la vista el campo con el foco (y el teclado abierto)
    // al llegar una foto. Una edición abierta SIN foco no cuenta: se puede
    // estar escribiendo abajo, al final, y ahí sí se sigue.
    const enCampoEdicion =
      !!editando && document.activeElement === edRef.current;
    const siguiendo = pegadoRef.current && !enCampoEdicion;
    if (llegados.some(esMio) || siguiendo) {
      irAlFinal();
      // Con búsqueda activa, lo que no coincide no se pinta: se cuenta en
      // el ⬇ (que al tocarlo limpia la búsqueda) para no perderlo.
      const sinPintar = busca ? ajenos.filter((m) => !coincide(m)).length : 0;
      if (sinPintar) setNuevos((n) => n + sinPintar);
    } else {
      // También frena al ResizeObserver, que lee pegadoRef.
      if (pegadoRef.current) marcarPegado(false);
      setNuevos((n) => n + ajenos.length);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, msgs.length]);

  // ── Visto ───────────────────────────────────────────────────────────
  // Se marca SOLO con lo último de verdad a la vista: pestaña visible, al
  // final del hilo y sin búsqueda (un ✓✓ falso es el peor error de un
  // recibo de lectura). Momentos: al abrir, al llegar al final (marcarPegado),
  // con cada mensaje nuevo estando al final, al volver a la app, y cada
  // minuto mientras se sigue ahí — así "visto hace…" no envejece con el
  // chat abierto enfrente. El mismo mensaje se re-marca a lo más cada minuto.
  //
  // Hasta dónde se tiene el hilo SEGÚN EL SERVIDOR (`sincroRef`): avanza
  // solo con lo que llegó de la base —carga inicial, Realtime (incluido el
  // eco de lo propio) y recargarNuevos—, nunca con la respuesta HTTP de un
  // envío propio. Con el socket caído y HTTP vivo (pasar de wifi a 4G), lo
  // propio tapaba lo ajeno que se perdió: ni se recuperaba al reconectar ni
  // debe marcarse como visto. Es el MAYOR id recibido, no el último en
  // llegar: Realtime entrega en orden de commit.
  const sincroRef = useRef(0);
  const avanzarSincro = (ms: Mensaje[]) => {
    ms.forEach((m) => {
      if (m.id > sincroRef.current) sincroRef.current = m.id;
    });
  };
  const marcadoRef = useRef<{ id: number; t: number } | null>(null);
  const reintentoRef = useRef<number | undefined>(undefined);
  const intentosRef = useRef(0);
  const cargandoRef = useRef(true);
  cargandoRef.current = loading;
  /** Para no seguir reintentando ni escribir estado con el chat cerrado. */
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      window.clearTimeout(reintentoRef.current);
    };
  }, []);
  const marcarLeido = () => {
    const id = sincroRef.current;
    if (!id || cargandoRef.current || !montadoRef.current) return;
    if (document.visibilityState === 'hidden') return;
    if (!pegadoRef.current || buscaRef.current) return;
    const prev = marcadoRef.current;
    if (prev && prev.id === id && Date.now() - prev.t < 60_000) return;
    marcadoRef.current = { id, t: Date.now() };
    sb.rpc('marcar_chat_leido', {
      p_record_id: inc.record_id,
      p_ultimo_id: id,
      p_nombre: nombre,
    }).then(({ error }) => {
      if (!error) {
        intentosRef.current = 0;
        return;
      }
      if (!montadoRef.current) return;
      // Con 4G débil lo normal es abrir, leer y cerrar sin que llegue nada
      // más: sin reintento, esa lectura nunca quedaría. 5 s, 10 s, 20 s y
      // luego cada minuto mientras el chat siga abierto.
      marcadoRef.current = null;
      const n = intentosRef.current++;
      window.clearTimeout(reintentoRef.current);
      reintentoRef.current = window.setTimeout(
        () => marcarLeido(),
        n < 3 ? 5000 * 2 ** n : 60_000
      );
    });
  };

  /**
   * Lecturas y mensajes perdidos. Realtime no reenvía lo que pasó con el
   * socket caído (iOS lo suspende con la PWA en segundo plano): al volver o
   * al reconectar se vuelve a leer, o el ✓ se quedaba sencillo y faltaban
   * mensajes hasta que llegara otro.
   */
  const recargarLecturas = () => {
    sb.from('chat_lecturas')
      .select('*')
      .eq('record_id', inc.record_id)
      .then(({ data, error }) => {
        if (error || !montadoRef.current) return;
        lecFuenteRef.current = 'red';
        setLecturas((data as ChatLectura[]) || []);
        setConLecturas(true);
      });
  };
  /**
   * Fusión del hilo que llegó completo con lo que hay en pantalla: el
   * servidor gana (trae las ediciones que la copia no conocía), salvo una
   * edición MÁS RECIENTE que haya llegado mientras la consulta viajaba
   * (Realtime o la propia); y se conservan los que solo estén aquí (un
   * envío propio aún sin eco). En orden de id.
   */
  const fusionarHilo = (prev: Mensaje[], lista: Mensaje[]): Mensaje[] => {
    const previos = new Map(prev.map((m) => [m.id, m]));
    const srv = new Set(lista.map((m) => m.id));
    const t = (x?: string | null) => (x ? Date.parse(x) : NaN);
    const fusion = lista.map((s) => {
      const p = previos.get(s.id);
      if (!p?.editado_en) return s;
      if (!s.editado_en || t(p.editado_en) > t(s.editado_en)) return { ...s, ...p };
      return s;
    });
    return [...fusion, ...prev.filter((m) => !srv.has(m.id))].sort((a, b) => a.id - b.id);
  };

  const recargandoRef = useRef(false);
  /** Llegó otro aviso (online, SUBSCRIBED, INSERT…) mientras había una en vuelo. */
  const pendienteRef = useRef(false);
  const recargarNuevos = async () => {
    // Durante la carga inicial ya se está trayendo todo.
    if (cargandoRef.current) return;
    // Una a la vez, pero sin tirar las que lleguen en medio: online,
    // SUBSCRIBED y volver a la app llegan casi juntos, y si la primera
    // falla (sesión aún sin renovar, señal fantasma) alguien tiene que
    // repetirla. Se corre una más al terminar.
    if (recargandoRef.current) {
      pendienteRef.current = true;
      return;
    }
    const enCopia = copiaDeRef.current !== null;
    const sinCopia = copiaDeRef.current === '';
    recargandoRef.current = true;
    // Tope propio: sin él, una petición colgada (señal fantasma) bloqueaba
    // todas las puestas al día siguientes.
    const ctrl = new AbortController();
    const reloj = window.setTimeout(() => ctrl.abort(), 12_000);
    try {
      // Salir de la copia exige sesión REAL: al volver la red auth-js puede
      // tardar en renovar el token, y como anónimo la RLS contesta [] sin
      // error — eso no es "no hay nada" (regla de datosLocales).
      if (enCopia && !(await haySesionReal(email))) return;
      let q = sb.from('mensajes').select('*').eq('record_id', inc.record_id);
      // Desde la copia se trae el hilo COMPLETO: la copia guarda solo los
      // últimos 150 y no sabe de ediciones hechas después de guardarse. Ya
      // al día, solo lo posterior al último que llegó del servidor (con el
      // hilo vacío, sincroRef es 0 y trae desde el principio).
      if (!enCopia) q = q.gt('id', sincroRef.current);
      const { data, error } = await q.order('id').retry(false).abortSignal(ctrl.signal);
      if (error || !montadoRef.current) return;
      const lista = (data as Mensaje[]) || [];
      sincronizadoRef.current = true;
      // La red contestó: las fotos que no cargaron se vuelven a intentar, y
      // los adjuntos, si al abrir no se pudieron leer (salían de la copia).
      setFallidas(new Set());
      if (adjFuenteRef.current !== 'red') void cargarAdjuntos();
      if (enCopia) {
        const previo = sincroRef.current;
        // Lo que ya estaba en la copia (o es más viejo que ella) no es
        // "nuevo": no cuenta en el ⬇ ni jala la vista.
        const conocidos = conocidosRef.current;
        if (conocidos) lista.forEach((m) => m.id <= previo && conocidos.add(m.id));
        const fusion = fusionarHilo(msgsRef.current, lista);
        setMsgs((prev) => fusionarHilo(prev, lista));
        // Abierto sin señal y sin copia: el hilo llega entero ahora y abre
        // compacto, como si se hubiera abierto con red. Se decide por cómo
        // se abrió, no por lo que hay en pantalla (un mensaje que llegó en
        // medio ya no la deja vacía).
        if (sinCopia && fusion.length > LARGO)
          setDesdeId(fusion[fusion.length - VENTANA].id);
        avanzarSincro(lista);
        copiaDeRef.current = null;
        setCopiaDe(null);
        cargarAdjuntos();
        recargarLecturas();
        if (lista.some((m) => m.id > previo && !esMio(m))) marcarNotifsChat();
        marcarLeido();
        return;
      }
      if (!lista.length) return;
      avanzarSincro(lista);
      lista.forEach(add);
      cargarAdjuntos();
      // Igual que al llegar por Realtime: si se están viendo, sus avisos
      // de la campana ya no están pendientes.
      if (lista.some((m) => !esMio(m))) marcarNotifsChat();
      // Lo recuperado se marca visto solo si se quedó a la vista (al final).
      marcarLeido();
    } catch {
      /* red caída o tope: la siguiente señal (online, volver, SUBSCRIBED) repite */
    } finally {
      window.clearTimeout(reloj);
      recargandoRef.current = false;
      if (pendienteRef.current && montadoRef.current) {
        pendienteRef.current = false;
        void recargarNuevos();
      }
    }
  };

  useEffect(() => {
    if (!loading) marcarLeido();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, msgs.length]);
  useEffect(() => {
    const alVolver = () => {
      // Al irse a segundo plano iOS puede matar la PWA: la copia, ya.
      if (document.visibilityState !== 'visible') {
        guardarCopia();
        return;
      }
      setFallidas(new Set());
      recargarNuevos();
      recargarLecturas();
      marcarLeido();
    };
    const alReconectar = () => {
      // Las fotos que no cargaron sin señal se vuelven a intentar.
      setFallidas(new Set());
      recargarNuevos();
      recargarLecturas();
      marcarLeido();
    };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('online', alReconectar);
    const cadaMinuto = window.setInterval(() => marcarLeido(), 60_000);
    return () => {
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('online', alReconectar);
      window.clearInterval(cadaMinuto);
      // Al cerrar el chat: lo último que se vio queda para leerlo sin señal.
      guardarCopia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Al cambiar la ventana compacta: "ver anteriores" conserva lo que se
  // estaba leyendo en su lugar (lo de arriba crece, la vista no brinca);
  // "compactar" vuelve al final, que es lo que queda a la vista.
  const trasVentana = useRef<TrasVentana | null>(null);
  useLayoutEffect(() => {
    const t = trasVentana.current;
    const box = boxRef.current;
    trasVentana.current = null;
    // Se limpió la búsqueda estando al final: lo contado ya está a la vista.
    if (!busca && pegadoRef.current && !t) {
      setNuevos(0);
      marcarLeido();
    }
    if (!t || !box) return;
    if (t.tipo === 'final') {
      irAlFinal();
      return;
    }
    box.scrollTop = t.top + (box.scrollHeight - t.alto);
    // Se mide YA: si el hilo era tan corto que no tenía scroll, pegadoRef
    // seguía en true y el ResizeObserver mandaría la vista al fondo.
    alDesplazar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desdeId, busca]);

  /**
   * El ⬇. Con la búsqueda activa y mensajes nuevos, esos mensajes casi
   * nunca coinciden con el filtro: se limpia la búsqueda y se baja cuando
   * el hilo completo ya está pintado, o el aviso se apagaría sin verlos.
   */
  const tocarAbajo = () => {
    if (busca && nuevos > 0) {
      trasVentana.current = { tipo: 'final' };
      setBuscar('');
      return;
    }
    irAlFinal();
  };

  const compactar = () => {
    if (msgs.length <= VENTANA) return;
    trasVentana.current = { tipo: 'final' };
    setDesdeId(msgs[msgs.length - VENTANA].id);
  };

  const verAnteriores = (todos: boolean) => {
    const box = boxRef.current;
    if (box)
      trasVentana.current = {
        tipo: 'ancla',
        alto: box.scrollHeight,
        top: box.scrollTop,
      };
    const j = todos ? 0 : Math.max(0, idxDesde - VENTANA);
    setDesdeId(j === 0 ? null : msgs[j].id);
  };

  // Tocar una cita lleva al mensaje original y lo resalta un momento. Si la
  // búsqueda o la compactación lo esconden, primero se abre lo necesario.
  const [resaltado, setResaltado] = useState<number | null>(null);
  const resaltadoTimer = useRef<number | undefined>(undefined);
  const saltoRef = useRef<number | null>(null);
  /** Cambia en cada salto para que el efecto corra aunque se repita el id. */
  const [pulsoSalto, setPulsoSalto] = useState(0);
  useEffect(() => () => window.clearTimeout(resaltadoTimer.current), []);

  const irAMensaje = (id: number) => {
    const i = msgs.findIndex((m) => m.id === id);
    if (i < 0) return;
    if (busca) setBuscar('');
    if (i < idxDesde) setDesdeId(i === 0 ? null : msgs[i].id);
    // Se deja de seguir el final ANTES de que el hilo crezca: si no, el
    // ResizeObserver jalaría la vista al fondo a mitad del salto.
    marcarPegado(false);
    saltoRef.current = id;
    setPulsoSalto((n) => n + 1);
    setResaltado(id);
    window.clearTimeout(resaltadoTimer.current);
    resaltadoTimer.current = window.setTimeout(() => setResaltado(null), 1800);
  };

  useLayoutEffect(() => {
    const id = saltoRef.current;
    const box = boxRef.current;
    if (id == null || !box) return;
    const el = box.querySelector<HTMLElement>(`[data-mid="${id}"]`);
    if (!el) return;
    saltoRef.current = null;
    // En pantalla baja el overlay también se desplaza (abre bajado, hasta el
    // campo de escribir): si la caja no se ve completa, centrar dentro de
    // ella dejaría el original fuera de pantalla. Primero se descubre la
    // caja — cabe, su tope es la pantalla menos 40px.
    const ov = box.closest<HTMLElement>('.overlay');
    if (ov && ov.scrollHeight > ov.clientHeight) {
      const rb = box.getBoundingClientRect();
      const ro = ov.getBoundingClientRect();
      if (rb.top < ro.top || rb.bottom > ro.bottom) ov.scrollTop += rb.top - ro.top - 8;
    }
    // A mano y no con scrollIntoView: ese también desplaza el overlay y la
    // página detrás del modal.
    const top = Math.min(
      box.scrollHeight - box.clientHeight,
      Math.max(
        0,
        box.scrollTop +
          el.getBoundingClientRect().top -
          box.getBoundingClientRect().top -
          Math.max(0, (box.clientHeight - el.offsetHeight) / 2)
      )
    );
    // Sin movimiento (el original ya estaba a la vista, o el hilo no tiene
    // scroll) no llega ningún evento scroll que re-mida: se mide aquí, o
    // el ⬇ se quedaría prendido estando al final.
    if (Math.abs(top - box.scrollTop) < 1) {
      alDesplazar();
      return;
    }
    // Suave solo de cerca: en un hilo largo la animación tardaba más de un
    // segundo en cruzar miles de px. Lejos se brinca directo, como WhatsApp.
    const lejos = Math.abs(top - box.scrollTop) > box.clientHeight * 1.5;
    box.scrollTo({ top, behavior: lejos ? 'auto' : 'smooth' });
  }, [pulsoSalto]);

  /** Adjuntos agrupados por mensaje, como los pinta el hilo. */
  // `chat_adjuntos.url` la escribe el cliente: solo se pintan las http(s)
  // (3-dic-2026, lib/urlSegura). Las purgadas se quedan: solo dicen
  // «eliminado» y su URL no se usa.
  const agruparAdjuntos = (lista: ChatAdjunto[]) => {
    const m: Record<number, ChatAdjunto[]> = {};
    lista.forEach((a) => {
      if (!a.purgado_en && !urlSegura(a.url)) return;
      (m[a.mensaje_id] ||= []).push(a);
    });
    return m;
  };

  /**
   * Relee los adjuntos del hilo. Si falla (sin señal) NO toca lo que hay:
   * antes dejaba el hilo sin fotos, también las de la copia del teléfono.
   * Devuelve la lista, o null si no se pudo.
   */
  const cargarAdjuntos = async (): Promise<ChatAdjunto[] | null> => {
    try {
      const { data, error } = await sb
        .from('chat_adjuntos')
        .select('*')
        .eq('record_id', inc.record_id)
        .order('creado_en');
      if (error || !data) return null;
      const lista = data as ChatAdjunto[];
      if (montadoRef.current) {
        adjFuenteRef.current = 'red';
        setAdjuntos(agruparAdjuntos(lista));
      }
      return lista;
    } catch {
      return null;
    }
  };

  // Realtime y el INSERT propio pueden entregar el mismo mensaje: se
  // deduplica por id para no pintarlo dos veces. Y se acomoda en orden de
  // id: lo recuperado al reconectar puede ser anterior a lo que ya llegó
  // en vivo, y al final quedaba debajo de su respuesta.
  const add = (m: Mensaje) =>
    setMsgs((prev) => {
      if (prev.some((x) => x.id === m.id)) return prev;
      const i = prev.findIndex((x) => x.id > m.id);
      return i < 0 ? [...prev, m] : [...prev.slice(0, i), m, ...prev.slice(i)];
    });

  /** Con el chat abierto, los avisos 💬 de este hilo ya no están pendientes. */
  const marcarNotifsChat = () => {
    sb.from('notificaciones')
      .update({ leida: true })
      .eq('evento', 'chat')
      .eq('record_id', inc.record_id)
      .eq('leida', false)
      .then(() => {});
  };

  useEffect(() => {
    let ch: RealtimeChannel | undefined;
    let chLect: RealtimeChannel | undefined;
    // Cerrar el chat antes de que termine de cargar dejaba los canales
    // creados después del cleanup, vivos para siempre.
    let vivo = true;
    (async () => {
      // De la red con tope y, si no contesta (sin señal, red que no
      // responde, sesión que aún no se renueva), de la copia del teléfono.
      // redOLocal (lib/datosLocales.ts) decide: sin señal va directo a la
      // copia; con copia espera ~4 s a la red; sin copia, hasta ~20 s.
      const caja: { copia: ChatLocal | null } = { copia: null };
      const r = await redOLocal<Mensaje[]>(
        (senal) =>
          sb
            .from('mensajes')
            .select('*')
            .eq('record_id', inc.record_id)
            .order('creado_en')
            .retry(false)
            .abortSignal(senal),
        async () => {
          caja.copia = await leerChatLocal(email, inc.record_id);
          return caja.copia?.mensajes ?? [];
        }
      );
      if (!vivo) return;
      const lista = r.datos || [];
      // Lo de la copia también vino del servidor (antes): cuenta para la
      // marca de sincronía, y al volver la red se pide solo lo posterior.
      avanzarSincro(lista);
      setMsgs(lista);
      if (lista.length > LARGO) setDesdeId(lista[lista.length - VENTANA].id);
      if (r.origen === 'local') {
        const c = caja.copia;
        if (c) {
          adjFuenteRef.current = 'copia';
          lecFuenteRef.current = 'copia';
          setAdjuntos(agruparAdjuntos(c.adjuntos));
          setLecturas(c.lecturas);
          setConLecturas(c.conLecturas);
          setCopiaDe(c.guardado);
        } else setCopiaDe('');
      } else {
        sincronizadoRef.current = true;
        // Adjuntos y lecturas en segundo plano: los mensajes ya se pueden
        // leer, y esperarlos sin tope dejaba "Cargando…" hasta un minuto si
        // la señal se iba justo ahí. Llegan después, como los adjuntos que
        // llegan por Realtime (pegarAbajo mantiene la vista al final).
        void (async () => {
          const [adj, lec] = await Promise.all([
            cargarAdjuntos(),
            sb.from('chat_lecturas').select('*').eq('record_id', inc.record_id),
          ]);
          if (!vivo) return;
          // Sin la tabla (migración pendiente) no hay ✓✓: mejor nada que
          // un ✓ que diga "nadie lo ha visto" sin saberlo. Pero si lo que
          // falló fue la RED, eso no dice nada de la tabla: se queda lo de
          // la copia.
          const lecPorRed = !!lec.error && pareceSinRed(lec.error, lec.status);
          if (!lec.error) {
            lecFuenteRef.current = 'red';
            setLecturas((lec.data as ChatLectura[]) || []);
            setConLecturas(true);
          } else if (!lecPorRed) {
            lecFuenteRef.current = 'red';
          }
          if (!adj || lecPorRed) {
            const c = await leerChatLocal(email, inc.record_id);
            if (c && vivo) {
              if (!adj && !adjFuenteRef.current) {
                adjFuenteRef.current = 'copia';
                setAdjuntos(agruparAdjuntos(c.adjuntos));
              }
              if (lecPorRed && !lecFuenteRef.current) {
                lecFuenteRef.current = 'copia';
                setLecturas(c.lecturas);
                setConLecturas(c.conLecturas);
              }
            }
          }
          // La copia para cuando no haya señal: justo lo que se acaba de
          // ver. Lo que no se pudo leer va en null y conserva lo guardado.
          void guardarChatLocal(email, inc.record_id, {
            mensajes: lista,
            adjuntos: adj,
            lecturas: lec.error ? null : ((lec.data as ChatLectura[]) || []),
            conLecturas: lec.error ? (lecPorRed ? null : false) : true,
          });
        })();
      }
      setLoading(false);

      // Canal APARTE: si la tabla aún no está en Realtime, su suscripción
      // falla sola y no se lleva el chat en vivo de los mensajes.
      chLect = sb
        .channel('chat-lect-' + inc.record_id)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'chat_lecturas',
            filter: 'record_id=eq.' + inc.record_id,
          },
          (p) => {
            const l = p.new as ChatLectura;
            if (!l || !l.usuario_email) return;
            setLecturas((prev) => [
              ...prev.filter((x) => x.usuario_email !== l.usuario_email),
              l,
            ]);
          }
        )
        // Al suscribirse (y al reconectar) se vuelve a leer: cubre lo que
        // pasó entre la consulta inicial y la suscripción, o con el socket caído.
        .subscribe((estado) => {
          if (estado === 'SUBSCRIBED') recargarLecturas();
        });

      ch = sb
        .channel('chat-' + inc.record_id)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'mensajes',
            filter: 'record_id=eq.' + inc.record_id,
          },
          (p) => {
            const m = p.new as Mensaje;
            add(m);
            // Aún viendo la copia, sin haberse puesto al día: avanzar la
            // marca con este mensaje saltaría los que llegaron mientras no
            // había señal (nunca se traerían y quedarían como vistos). Se
            // pide la puesta al día, que trae el hueco y avanza la marca.
            if (copiaDeRef.current !== null) recargarNuevos();
            else avanzarSincro([m]);
            // Realtime solo trae el mensaje. Sus adjuntos se insertan justo
            // después, en otra tabla, así que se vuelven a leer con un
            // respiro para no llegar antes que el INSERT del otro lado.
            setTimeout(cargarAdjuntos, 600);
            // Si el mensaje es de alguien más y yo tengo el chat abierto,
            // ya lo estoy viendo: se marca leído.
            if (!esMio(m)) marcarNotifsChat();
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'mensajes',
            filter: 'record_id=eq.' + inc.record_id,
          },
          // Una edición del otro lado se refleja en vivo, igual que un
          // mensaje nuevo.
          (p) => {
            const m = p.new as Mensaje;
            setMsgs((prev) =>
              prev.map((x) => (x.id === m.id ? { ...x, ...m } : x))
            );
          }
        )
        // Igual que las lecturas: al suscribirse y al reconectar se traen
        // los mensajes posteriores al último que se tiene.
        .subscribe((estado) => {
          if (estado === 'SUBSCRIBED') recargarNuevos();
        });
    })();

    return () => {
      vivo = false;
      if (ch) sb.removeChannel(ch);
      if (chLect) sb.removeChannel(chLect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Valida el archivo elegido ANTES de dejar enviarlo. */
  const elegirArchivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const original = e.target.files?.[0];
    e.target.value = '';
    if (!original) return;
    await tomarArchivo(original);
  };

  /**
   * Pegar una imagen (Erik, 18-nov-2026): un recorte de Win + Shift + S entra
   * como si se hubiera elegido con 📎 (comprimir, validar, «Marcar»). Ctrl+V
   * en la caja del mensaje; el texto copiado se pega normal.
   */
  const alPegar = (e: React.ClipboardEvent) => {
    if (subiendo) return;
    const img = imagenDePegado(e.clipboardData);
    if (!img) return;
    e.preventDefault();
    void tomarArchivo(img);
  };
  // Botón «Pegar imagen»: solo en computadora (ver portapapeles.ts).
  const conBotonPegar = puedePegarConBoton();
  // Intro envía solo en computadora (25-nov-2026; ver lib/teclaEnviar.ts).
  const enComputadora = esComputadora();
  const pegarConBoton = async () => {
    setErrAdj('');
    const r = await leerImagenDelPortapapeles();
    if ('aviso' in r) {
      setErrAdj(r.aviso);
      return;
    }
    await tomarArchivo(r.file);
  };

  const tomarArchivo = async (original: File) => {
    setErrAdj('');
    // Comprimir ANTES de validar: las fotos de un iPhone reciente pasan de
    // 5 MB con frecuencia y el límite las rechazaba sin ofrecer salida.
    // Comprimida (~1600px JPEG) una foto normal queda muy por debajo del
    // tope, que ahora solo frena lo genuinamente incomprimible.
    let f = original.type.startsWith('image/')
      ? await comprimirImagen(original)
      : original;
    // Un video pesado se recomprime en el teléfono (3-nov-2026, ver
    // comprimirVideo.ts); si no se puede, sigue el original y valida el tope.
    if (f.type.startsWith('video/') && f.size > COMPRIMIR_VIDEO_DESDE && puedeComprimirVideo()) {
      setPrepAdj('Comprimiendo video…');
      try {
        const r = await comprimirVideo(f, {
          originalCabe: f.size <= MAX_VIDEO_BYTES,
          onProgreso: (p, restante) =>
            setPrepAdj(`Comprimiendo video… ${Math.round(p * 100)} %${textoRestante(restante)}`),
        });
        f = r.file;
      } finally {
        setPrepAdj('');
      }
    }
    const problema = await validarAdjunto(f);
    if (problema) {
      setErrAdj(problema);
      return;
    }
    setPendiente(f);
  };

  /**
   * Ventana de edición: el AUTOR, 15 minutos (como WhatsApp) y con la
   * incidencia abierta. Espeja la política msg_upd_autor para no ofrecer
   * un ✏️ que la base rechazaría; la base es la que manda.
   */
  const puedeEditar = (m: Mensaje) =>
    !chatCerrado &&
    esMio(m) &&
    Date.now() - new Date(m.creado_en).getTime() < 15 * 60 * 1000;

  // Al abrir la edición: foco y cursor al final, listo para seguir
  // escribiendo. En un layout effect del mismo toque: iOS solo abre el
  // teclado si el foco llega dentro del gesto del usuario.
  const edRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const ta = edRef.current;
    const box = boxRef.current;
    if (!editando || !ta) return;
    // Sin el scroll automático del foco: ese mostraba solo el campo y
    // dejaba Guardar/Cancelar fuera de vista. Se muestra la burbuja entera
    // (o su parte de arriba, si no cabe).
    ta.focus({ preventScroll: true });
    const n = ta.value.length;
    ta.setSelectionRange(n, n);
    const burbuja = ta.closest<HTMLElement>('[data-mid]');
    if (box && burbuja) {
      const rb = box.getBoundingClientRect();
      const r = burbuja.getBoundingClientRect();
      if (r.bottom > rb.bottom) box.scrollTop += r.bottom - rb.bottom + 8;
      const r2 = burbuja.getBoundingClientRect();
      if (r2.top < rb.top) box.scrollTop -= rb.top - r2.top + 8;
      alDesplazar();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editando?.id]);

  // Edición DENTRO de la burbuja, como WhatsApp (25-sep-2026): tiene su
  // propio texto, así que lo que se estaba escribiendo abajo —y la
  // respuesta o el archivo en curso— no se pierde al corregir un mensaje.
  const empezarEdicion = (m: Mensaje) => {
    setEditando(m);
    setTextoEd(m.texto);
    setErrEd('');
  };

  const cancelarEdicion = () => {
    setEditando(null);
    setTextoEd('');
    setErrEd('');
  };

  /**
   * Se actualiza el texto y nada más: `editado_en` y `texto_original` los
   * pone el trigger en la base, no este cliente.
   */
  const guardarEdicion = async () => {
    const original = editando;
    const t = textoEd.trim();
    if (!original || guardandoEd || !t) return;
    if (t === original.texto) {
      cancelarEdicion();
      return;
    }
    setGuardandoEd(true);
    setErrEd('');
    const { data, error } = await sb
      .from('mensajes')
      .update({ texto: t })
      .eq('id', original.id)
      .select();
    setGuardandoEd(false);
    // Lo de abajo solo toca la edición si sigue siendo ESTA (red de
    // seguridad: mientras hay una edición abierta no se ofrece otro ✏️).
    const sigue = editandoIdRef.current === original.id;
    // 0 filas = la RLS lo negó en silencio (pasaron los 15 minutos, o la
    // incidencia se cerró mientras escribía). La burbuja sigue en edición
    // con el texto, para no perderlo.
    if (error || !data || data.length === 0) {
      if (sigue)
        setErrEd(
          error
            ? pareceSinRed(error)
              ? 'Sin señal: la corrección no se guardó. Vuelve a intentarlo con señal.'
              : 'No se pudo editar: ' + error.message
            : 'Ya no se puede editar: la ventana es de 15 minutos.'
        );
      return;
    }
    const actualizado = data[0] as Mensaje;
    setMsgs((prev) =>
      prev.map((x) => (x.id === actualizado.id ? { ...x, ...actualizado } : x))
    );
    if (sigue) cancelarEdicion();
  };

  const empezarRespuesta = (m: Mensaje) => {
    setRespondiendo(m);
    // Sincrónico, dentro del toque: iOS solo abre el teclado si el foco
    // llega en el mismo gesto del usuario.
    inputRef.current?.focus();
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = texto.trim();

    // Se puede mandar solo un archivo, sin texto.
    if (!t && !pendiente) return;
    // El teléfono sabe que no tiene red: ni se intenta. El texto y el
    // archivo se quedan tal cual, listos para mandarlos con señal.
    if (!enLineaAhora()) {
      setErrAdj(SIN_SENAL_ENVIO);
      return;
    }

    const archivo = pendiente;
    const resp = respondiendo;
    const elegidasEnvio = elegidas;
    // Solo las que siguen escritas: si se borró "@Juan", ya no se menciona.
    const menciones = mencionesVigentes(t, elegidasEnvio);
    // Se limpia de inmediato para que se sienta ágil; si falla, se restaura.
    setTexto('');
    setElegidas([]);
    setTokenAt(null);
    setPendiente(null);
    setRespondiendo(null);
    setErrAdj('');
    // Con un filtro puesto, el mensaje propio casi nunca coincide y no se
    // vería salir: se quita la búsqueda, como al mandar en WhatsApp.
    if (busca) setBuscar('');
    if (archivo) setSubiendo(true);

    try {
      // ORDEN IMPORTANTE: primero sube el archivo, luego crea el mensaje.
      // Al revés, un fallo de subida dejaría un mensaje vacío colgado en el
      // hilo sin forma de saber que le faltaba algo.
      const subido = archivo
        ? await subirAdjunto(archivo, inc.record_id)
        : null;

      const { data, error } = await sb
        .from('mensajes')
        .insert({
          record_id: inc.record_id,
          autor_email: email,
          autor_nombre: nombre,
          texto: t || (subido?.tipo === 'video' ? '🎬 Video' : '📷 Foto'),
          // Solo viaja cuando se responde: un mensaje suelto no depende de
          // la columna (migración chat_respuestas_lecturas).
          ...(resp ? { responde_a: resp.id } : {}),
          // Igual: solo viaja si hay menciones (migración chat_menciones).
          ...(menciones.length ? { menciones } : {}),
        })
        .select()
        .single();

      if (error) throw new Error(error.message);
      const msg = data as Mensaje;
      add(msg);

      if (subido) {
        const fila: Record<string, unknown> = {
          record_id: inc.record_id,
          mensaje_id: msg.id,
          tipo: subido.tipo,
          url: subido.url,
          path: subido.path,
          nombre: subido.nombre,
          bytes: subido.bytes,
          subido_por: email,
        };
        let { error: eAdj } = await sb.from('chat_adjuntos').insert(
          subido.ancho && subido.alto
            ? { ...fila, ancho: subido.ancho, alto: subido.alto }
            : fila
        );
        // Si la app llegó antes que la migración (columnas ancho/alto aún
        // no existen), se liga sin medidas: la foto no se pierde por eso.
        if (eAdj && /\b(ancho|alto)\b/.test(eAdj.message))
          ({ error: eAdj } = await sb.from('chat_adjuntos').insert(fila));
        // El mensaje ya existe: no se aborta, pero se avisa. Callarlo dejaría
        // al usuario creyendo que mandó una foto que nadie va a ver.
        if (eAdj)
          setErrAdj(
            pareceSinRed(eAdj)
              ? 'El mensaje se envió, pero se fue la señal antes de ligar el archivo: vuelve a adjuntarlo con señal.'
              : 'El mensaje se envió, pero el archivo no quedó ligado: ' + eAdj.message
          );
        else await cargarAdjuntos();
      }
    } catch (ex) {
      // "TypeError: Failed to fetch" no le dice nada a nadie en campo.
      const sinRed = pareceSinRed(ex);
      const crudo = ex instanceof Error ? ex.message : String(ex);
      // La regla de quién escribe vive en la base (msg_ins y las políticas
      // del almacenamiento); cuando niega, Postgres contesta en inglés
      // ("new row violates row-level security policy…"). En palabras de
      // campo, y con la salida (11-nov-2026).
      const m = sinRed
        ? 'sin señal'
        : /row-level security|permission denied|42501/i.test(crudo)
          ? 'tu rol no permite escribir en el chat de esta incidencia (o ya se cerró). Si necesitas participar, pide que te mencionen con @ o el rol que te falta'
          : crudo;
      setErrAdj(sinRed ? SIN_SENAL_ENVIO : 'No se pudo enviar: ' + m);
      // Un envío de solo texto no bloquea el campo, y ↩︎ sigue activo aun
      // subiendo un video: si mientras viajaba se escribió otra cosa o se
      // eligió responder a OTRO mensaje, no se restaura — texto y archivo
      // saldrían como respuesta a quien no era. Lo que falló se nombra en
      // el aviso para no perderlo.
      const otroDestino =
        respondiendoRef.current != null &&
        respondiendoRef.current.id !== resp?.id;
      if (textoRef.current.trim() || otroDestino) {
        const que = [t && `«${t}»`, !otroDestino ? '' : archivo?.name]
          .filter(Boolean)
          .join(' y ');
        if (que)
          setErrAdj(`${sinRed ? '' : ''}No se pudo enviar ${que}: ${m.replace(/\.$/, '')}.`);
        if (archivo && !otroDestino) setPendiente(archivo);
      } else {
        setTexto(t);
        if (!elegidasRef.current.length) setElegidas(elegidasEnvio);
        // null o el mismo mensaje: no hay otro destino que respetar.
        setRespondiendo(resp);
        if (archivo) setPendiente(archivo);
      }
    } finally {
      setSubiendo(false);
    }
  };

  /** La cita dentro de una burbuja que responde: toca y lleva al original. */
  const cita = (m: Mensaje, mio: boolean) => {
    if (m.responde_a == null) return null;
    const o = porId.get(m.responde_a);
    // La miniatura de la cita: la foto, o el recuadro con ▶ si era video
    // (antes un video no dejaba nada y la cita parecía de un texto).
    const medio =
      o && (adjuntos[o.id] || []).find((a) => !a.purgado_en);
    return (
      <button
        type="button"
        onClick={() => o && irAMensaje(o.id)}
        aria-label={
          !o
            ? 'Mensaje no disponible'
            : esMio(o)
              ? 'Ir a tu mensaje'
              : `Ir al mensaje de ${autorDe(o)}`
        }
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          textAlign: 'left',
          margin: '0 0 5px',
          padding: '5px 8px',
          border: 'none',
          // En la burbuja propia (naranja) el azul de acento no se lee: borde
          // oscuro y fondo ACLARADO — oscurecerlo le restaba contraste a la
          // letra oscura (3.99:1; así da ~6:1, igual en los dos temas).
          borderLeft: `3px solid ${mio ? 'rgba(0,0,0,.45)' : 'var(--accent2)'}`,
          borderRadius: 7,
          background: mio ? 'rgba(255,255,255,.25)' : 'var(--panel2)',
          color: 'inherit',
          font: 'inherit',
          cursor: o ? 'pointer' : 'default',
        }}
      >
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 11, fontWeight: 700 }}>
            {o ? autorDe(o) : 'Mensaje'}
          </span>
          <span
            style={{
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              fontSize: 12,
              opacity: 0.85,
              overflowWrap: 'anywhere',
            }}
          >
            {/* Espacios y saltos juntados: con pre-wrap, un "Hola,\n\n…"
                gastaba los 2 renglones de la cita en blanco. */}
            {o ? o.texto.replace(/\s+/g, ' ').trim() : 'Mensaje no disponible'}
          </span>
        </span>
        {medio &&
          (medio.tipo === 'video' ? (
            <PreviaVideo
              url={medio.url}
              alt="Video"
              compacta
              style={{ width: 36, height: 36, borderRadius: 5, flexShrink: 0 }}
            />
          ) : (
            <img
              src={medio.url}
              alt=""
              style={{
                width: 36,
                height: 36,
                objectFit: 'cover',
                borderRadius: 5,
                flexShrink: 0,
              }}
            />
          ))}
      </button>
    );
  };

  /** Barra sobre el campo de escribir: edición o respuesta en curso. */
  const barraModo = (
    contenido: React.ReactNode,
    onCancelar: () => void,
    etiqueta: string,
    ariaCancelar?: string
  ) => (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        marginBottom: 8,
        padding: '7px 10px',
        background: 'var(--panel2)',
        border: '1px solid var(--line)',
        borderRadius: 10,
        fontSize: 12,
      }}
    >
      <span style={{ flex: 1, minWidth: 0 }}>{contenido}</span>
      <button
        type="button"
        className="btn ghost sm"
        onClick={onCancelar}
        aria-label={ariaCancelar}
      >
        {etiqueta}
      </button>
    </div>
  );

  // Atrás con la ventana abierta la cierra con este mismo cierre seguro, en vez
  // de cambiar de pestaña y perder lo capturado (lib/atrasVentana.ts, 12-nov-2026).
  useAtrasCierra(() => {
    if (textoRef.current.trim() && !confirm('Tienes un mensaje sin enviar. ¿Cerrar el chat?')) return;
    onClose();
  });
  return (
    <div
      className="overlay"
      onClick={(e) => {
        if ((e.target as HTMLElement).className === 'overlay') onClose();
      }}
    >
      {/* La altura vive en .modal-chat (index.css): necesita el fallback
          vh→dvh por declaración doble, que un style inline no puede dar. */}
      <div
        className="modal modal-chat"
        style={{ display: 'flex', flexDirection: 'column' }}
      >
        {/* Absoluto: no entra en la columna flex del chat. */}
        <CerrarModal onClick={onClose} />
        <h2 style={{ margin: '0 0 3px' }}>Chat de la incidencia</h2>
        <p
          className="phint"
          style={{ marginBottom: conLecturas && otrasLecturas.length ? 3 : 10 }}
        >
          {inc.folio} · {inc.nombre_incidencia}
          {inc.lado || inc.clave_medio ? ` · cara ${caraIncidencia(inc)}` : ''}
        </p>
        {/* La última vez que cada quien leyó este chat. */}
        {conLecturas && otrasLecturas.length > 0 && (
          <p
            className="phint"
            style={{
              marginBottom: 10,
              fontSize: 12,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              // Con overflow:hidden un hijo de la columna flex puede
              // encogerse hasta desaparecer (medía 3px) cuando la caja de
              // mensajes pide todo el alto.
              flexShrink: 0,
            }}
          >
            👁 Visto:{' '}
            {otrasLecturas
              .slice(0, 3)
              .map((l) => `${nombreLector(l)} ${cuando(l.visto_en)}`)
              .join(' · ')}
            {otrasLecturas.length > 3 ? ` · +${otrasLecturas.length - 3}` : ''}
          </p>
        )}

        {/* Sin red: se lee la copia del teléfono (y se dice de cuándo es),
            o se avisa que para enviar hace falta señal. */}
        {copiaDe ? (
          <div className="banner" style={{ marginBottom: 8, flexShrink: 0 }}>
            <Ic i={WifiOff} />{enLinea ? motivoSinRed() : 'Sin señal'}: ves la copia guardada
            en este teléfono ({cuando(copiaDe)}). Lo nuevo llega cuando
            vuelva la red.
          </div>
        ) : (
          !enLinea &&
          copiaDe === null && (
            <div className="banner" style={{ marginBottom: 8, flexShrink: 0 }}>
              <Ic i={WifiOff} />Sin señal: puedes leer el chat; para enviar hace falta señal.
            </div>
          )
        )}

        {/* Buscador del hilo: en incidencias largas el dato que importa
            (un folio, una medida, quién dijo qué) queda arriba del pliegue. */}
        {msgs.length > 0 && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <input
              ref={buscadorRef}
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              placeholder="Buscar en el chat…"
              style={{ flex: '1 1 auto', minWidth: 0, width: 'auto' }}
            />
            {puedeCompactar && (
              <button
                type="button"
                className="btn ghost sm"
                onClick={compactar}
                style={{ flexShrink: 0 }}
              >
                🗜 Compactar
              </button>
            )}
          </div>
        )}

        <div
          ref={boxRef}
          className="chat-caja"
          onScroll={alDesplazar}
          style={{
            flex: 1,
            overflowY: 'auto',
            background: 'var(--panel2)',
            border: '1px solid var(--line)',
            borderRadius: 10,
            padding: 12,
            /* 100 y no 220: el modal tiene max-height (80dvh) y este mínimo
               es lo único que puede ceder. Con 220, en horizontal o con el
               teclado abierto la suma de hijos superaba el tope y el campo
               de escribir quedaba fuera de pantalla, sin scroll que llegara
               a él. El flex:1 lo hace crecer cuando sí hay espacio.
               Con la lista del @ abierta cede hasta 48: en el celular la
               lista era lo único que se encogía y quedaba de 1-2 opciones
               (11-nov-2026). */
            minHeight: tokenAt ? 48 : 100,
            marginBottom: 10,
            // El anclaje de scroll de Chrome/Android corregía la vista por
            // su cuenta al abrir mensajes anteriores; Safari no lo tiene.
            // Apagado, el ajuste lo hace SOLO este componente (trasVentana)
            // y el hilo se comporta igual en iPhone que en Android.
            overflowAnchor: 'none',
          }}
        >
          <div ref={contRef}>
            {loading ? (
              <div className="loading">Cargando…</div>
            ) : msgs.length === 0 ? (
              <div
                style={{
                  color: 'var(--muted)',
                  fontSize: 13,
                  textAlign: 'center',
                  padding: 20,
                }}
              >
                {copiaDe === ''
                  ? // Sin red y sin copia: "Sin mensajes" mentía si el hilo
                    // tenía conversación.
                    `${enLinea ? motivoSinRed() : 'Sin señal'}: este chat todavía no se ha abierto en este teléfono. Se verá cuando la red conteste.`
                  : 'Sin mensajes. Escribe el primero.'}
              </div>
            ) : msgsVisibles.length === 0 ? (
              <div
                style={{
                  color: 'var(--muted)',
                  fontSize: 13,
                  textAlign: 'center',
                  padding: 20,
                }}
              >
                Nada coincide con “{busca}”.
              </div>
            ) : (
              <>
                {ocultos > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 10,
                      fontSize: 12,
                      color: 'var(--muted)',
                    }}
                  >
                    <span>
                      ⋯ {ocultos}{' '}
                      {ocultos === 1 ? 'mensaje anterior' : 'mensajes anteriores'}
                    </span>
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => verAnteriores(false)}
                    >
                      ⬆ Ver {Math.min(VENTANA, ocultos)} más
                    </button>
                    {ocultos > VENTANA && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => verAnteriores(true)}
                      >
                        Ver todos
                      </button>
                    )}
                  </div>
                )}
                {msgsVisibles.map((m) => {
                  const mio = esMio(m);
                  const enEdicion = editando?.id === m.id;
                  // Visto = alguien más tuvo a la vista este mensaje o uno
                  // posterior (los ids crecen en orden).
                  const vistos = mio
                    ? otrasLecturas.filter((l) => l.ultimo_id >= m.id)
                    : [];
                  return (
                    <div
                      key={m.id}
                      data-mid={m.id}
                      style={{
                        display: 'flex',
                        justifyContent: mio ? 'flex-end' : 'flex-start',
                        marginBottom: 8,
                      }}
                    >
                      <div
                        style={{
                          maxWidth: '78%',
                          // Editando se abre a todo lo ancho: un "ok" dejaba
                          // un campo de dos letras.
                          width: enEdicion ? '78%' : undefined,
                          background: mio ? 'var(--accent)' : 'var(--panel)',
                          color: mio ? 'var(--sobre-acento)' : 'var(--txt)',
                          border: '1px solid var(--line)',
                          borderRadius: 12,
                          padding: '7px 11px',
                          // Resalte al llegar desde una cita.
                          boxShadow:
                            resaltado === m.id
                              ? '0 0 0 3px var(--accent2)'
                              : undefined,
                          transition: 'box-shadow .3s',
                        }}
                      >
                        {!mio && (
                          <div
                            style={{ fontSize: 11, fontWeight: 700, marginBottom: 2 }}
                          >
                            {m.autor_nombre || m.autor_email}
                          </div>
                        )}
                        {cita(m, mio)}
                        {enEdicion ? (
                          // Se corrige AQUÍ, dentro de la burbuja, como
                          // WhatsApp. Solo los propios son editables, así
                          // que el fondo siempre es el naranja: los colores
                          // van fijos, no por tema.
                          <div>
                            <textarea
                              ref={edRef}
                              value={textoEd}
                              onChange={(e) => setTextoEd(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelarEdicion();
                                } else if (
                                  enviaConTecla(
                                    teclaDe(e),
                                    enComputadora
                                  )
                                ) {
                                  // Igual que el campo de abajo: en
                                  // computadora Intro guarda y Shift+Intro
                                  // salta de renglón; en el teléfono, Intro
                                  // salta de renglón (lib/teclaEnviar.ts).
                                  e.preventDefault();
                                  guardarEdicion();
                                }
                              }}
                              rows={Math.min(6, Math.max(2, Math.ceil(textoEd.length / 30)))}
                              disabled={guardandoEd}
                              aria-label="Corrige tu mensaje"
                              style={{
                                display: 'block',
                                width: '100%',
                                resize: 'none',
                                background: 'rgba(255,255,255,.45)',
                                color: '#151515',
                                border: '1px solid rgba(0,0,0,.3)',
                                borderRadius: 8,
                                padding: '6px 8px',
                              }}
                            />
                            {errEd && (
                              <div
                                role="alert"
                                style={{ fontSize: 12, fontWeight: 700, marginTop: 4 }}
                              >
                                {errEd}
                              </div>
                            )}
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'flex-end',
                                gap: 6,
                                marginTop: 6,
                              }}
                            >
                              <button
                                type="button"
                                className="btn sm"
                                onClick={cancelarEdicion}
                                disabled={guardandoEd}
                                // Deshabilitado a mano: la regla del tema
                                // claro para .btn:disabled quita la opacidad
                                // y el color en línea le gana a su gris, así
                                // que se veía igual que activo.
                                style={{
                                  background: 'transparent',
                                  color: 'var(--sobre-acento)',
                                  border: '1px solid rgba(255,255,255,.55)',
                                  boxShadow: 'none',
                                  opacity: guardandoEd ? 0.45 : 1,
                                }}
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                className="btn sm"
                                onClick={guardarEdicion}
                                disabled={guardandoEd || !textoEd.trim()}
                                style={{
                                  background: '#151515',
                                  color: '#fff',
                                  boxShadow: 'none',
                                  opacity: guardandoEd || !textoEd.trim() ? 0.45 : 1,
                                }}
                              >
                                {guardandoEd ? 'Guardando…' : 'Guardar'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            className={mio ? 'sobre-acento-txt' : undefined}
                            style={{
                              fontSize: 14,
                              lineHeight: 1.4,
                              whiteSpace: 'pre-wrap',
                            }}
                          >
                            {partesTexto(m.texto, leerMenciones(m.menciones)).map((p, i) =>
                              p.mencion ? (
                                <span
                                  key={i}
                                  className={
                                    esParaMi(p.mencion, email)
                                      ? 'mencion mencion-mia'
                                      : 'mencion'
                                  }
                                >
                                  {p.texto}
                                </span>
                              ) : (
                                p.texto
                              )
                            )}
                          </div>
                        )}

                        {(adjuntos[m.id] || []).map((a) =>
                          a.purgado_en ? (
                            // El archivo ya se borró. Se dice explícitamente en
                            // vez de dejar un hueco: quien lee el hilo meses
                            // después debe entender que ahí HUBO algo, y por qué
                            // ya no está.
                            <div
                              key={a.id}
                              style={{
                                marginTop: 6,
                                fontSize: 11,
                                opacity: 0.65,
                                fontStyle: 'italic',
                              }}
                            >
                              <Ic i={Paperclip} />{a.tipo === 'video' ? 'Video' : 'Foto'} eliminado
                              al cerrar la incidencia
                            </div>
                          ) : a.tipo === 'video' ? (
                            <video
                              key={a.id}
                              // #t=0.1: sin reproducir, Safari dejaba el
                              // recuadro negro, como si no hubiera nada. Así
                              // pinta ese cuadro (baja solo lo necesario, no
                              // el video completo).
                              src={a.url + '#t=0.1'}
                              controls
                              playsInline
                              preload="metadata"
                              onLoadedMetadata={pegarAbajo}
                              style={{
                                ...cajaMedio(a),
                                // Franjas del video: negras en los dos temas.
                                background: '#000',
                              }}
                            />
                          ) : fallidas.has(a.id) ? (
                            // Sin señal y fuera de la caché del navegador: se
                            // dice en vez de un ícono roto. Se reintenta sola
                            // al volver la red o la app, y el enlace se queda:
                            // tocarla la abre (con "señal fantasma" el evento
                            // online nunca llega).
                            <EnlaceFoto
                              key={a.id}
                              href={a.url}
                              style={{
                                ...cajaMedio(a),
                                background: 'var(--panel2)',
                                border: '1px dashed var(--line)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                textAlign: 'center',
                                padding: 10,
                                fontSize: 12,
                                color: 'var(--muted)',
                                textDecoration: 'none',
                                boxSizing: 'border-box',
                              }}
                            >
                              {enLinea
                                ? 'No se pudo cargar la foto: tócala para abrirla'
                                : 'La foto se verá cuando vuelva la señal'}
                            </EnlaceFoto>
                          ) : (
                            <EnlaceFoto key={a.id} href={a.url}>
                              <img
                                src={a.url}
                                alt={a.nombre || 'foto'}
                                loading="lazy"
                                onLoad={pegarAbajo}
                                onError={() =>
                                  setFallidas((prev) => new Set(prev).add(a.id))
                                }
                                style={{
                                  ...cajaMedio(a),
                                  background: 'var(--panel2)',
                                }}
                              />
                            </EnlaceFoto>
                          )
                        )}

                        <div
                          style={{
                            fontSize: 10,
                            // .85 y no .7: en la burbuja propia (naranja) la hora
                            // daba 3.8:1 en los dos temas; así da 4.9 (tema
                            // claro/oscuro, 24-sep-2026).
                            opacity: 0.85,
                            marginTop: 3,
                            textAlign: 'right',
                            display: 'flex',
                            // La hora entera en un renglón; si con ✓ ↩︎ ✏️ no
                            // cabe, bajan los botones y no la hora partida.
                            flexWrap: 'wrap',
                            justifyContent: 'flex-end',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <span style={{ whiteSpace: 'nowrap' }}>
                            {m.editado_en ? '(editado) · ' : ''}
                            {horaMensaje(m.creado_en)}
                          </span>
                          {/* ✓ enviado · ✓✓ ya lo vio alguien más. Tocar
                              abre quién y cuándo (nada solo en title). */}
                          {mio && conLecturas && (
                            <button
                              type="button"
                              className="btn-icono sobre-acento"
                              style={{
                                minWidth: 30,
                                minHeight: 32,
                                fontSize: 12,
                                letterSpacing: -3,
                                paddingRight: 3,
                                fontWeight: vistos.length ? 800 : 400,
                                opacity: vistos.length ? 1 : 0.7,
                              }}
                              onClick={() =>
                                setVerVistos((v) => (v === m.id ? null : m.id))
                              }
                              aria-expanded={verVistos === m.id}
                              aria-label={
                                vistos.length
                                  ? `Visto por ${vistos.map(nombreLector).join(', ')}`
                                  : 'Enviado, nadie lo ha visto todavía'
                              }
                            >
                              {vistos.length ? '✓✓' : '✓'}
                            </button>
                          )}
                          {!chatCerrado && !enEdicion && (
                            <button
                              type="button"
                              className={mio ? 'btn-icono sobre-acento' : 'btn-icono'}
                              style={{ minWidth: 32, minHeight: 32 }}
                              onClick={() => empezarRespuesta(m)}
                              aria-label="Responder a este mensaje"
                            >
                              ↩︎
                            </button>
                          )}
                          {/* Una edición a la vez, como WhatsApp: con otra
                              abierta (o guardándose) no se ofrece ✏️. */}
                          {mio && puedeEditar(m) && !editando && (
                            <button
                              type="button"
                              className="btn-icono sobre-acento"
                              style={{ minWidth: 32, minHeight: 32 }}
                              onClick={() => empezarEdicion(m)}
                              aria-label="Editar mensaje"
                              title="Editar (15 min)"
                            >
                              <Ic i={Pencil} className="solo" />
                            </button>
                          )}
                        </div>
                        {mio && verVistos === m.id && (
                          <div
                            style={{
                              fontSize: 11,
                              marginTop: 2,
                              textAlign: 'right',
                              opacity: 0.9,
                            }}
                          >
                            {vistos.length
                              ? 'Visto por ' +
                                vistos
                                  // visto_en es la ÚLTIMA vez que abrió el
                                  // chat, no la hora en que vio este mensaje.
                                  .map(
                                    (l) =>
                                      `${nombreLector(l)} (última vez ${cuando(l.visto_en)})`
                                  )
                                  .join(', ')
                              : 'Nadie lo ha visto todavía'}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* Alto 0: el botón flota sobre el borde de abajo de la caja sin
            cambiar el acomodo del modal. */}
        <div style={{ height: 0, position: 'relative' }}>
          {(!pegado || nuevos > 0) && !loading && (
            <button
              type="button"
              className="btn-icono"
              onClick={tocarAbajo}
              aria-label={
                nuevos > 0
                  ? `Ir al final: ${nuevos} mensajes nuevos`
                  : 'Ir al último mensaje'
              }
              style={{
                position: 'absolute',
                right: 12,
                bottom: 22,
                zIndex: 1,
                gap: 4,
                padding: '0 10px',
                borderRadius: 20,
                background: 'var(--panel)',
                border: '1px solid var(--line)',
                boxShadow: '0 2px 8px var(--sombra)',
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              ⬇{nuevos > 0 ? ` ${nuevos}` : ''}
            </button>
          )}
        </div>

        {chatCerrado ? (
          <div className="banner">
            <Ic i={Lock} />
            {inc.estatus === 'duplicada'
              ? `Duplicada de ${inc.duplicada_folio || 'otra incidencia'} — el chat es de solo lectura.`
              : 'Incidencia cerrada — el chat es de solo lectura.'}
          </div>
        ) : puedeEscribir === false ? (
          // Antes de escribir, no al enviar (17-nov-2026).
          <div className="banner" role="status">
            <Ic i={Lock} />Solo lectura: puedes leer este chat, pero tu rol no permite
            escribir en esta incidencia. Para participar, pide al área que la repara que te
            mencione con @.
          </div>
        ) : (
          <>
            {prepAdj && (
              <div role="status" style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>
                <span className="spinner" /> {prepAdj} No cierres el chat.
              </div>
            )}
            {errAdj && (
              <div
                className="err"
                style={{ marginBottom: 8 }}
                onClick={() => setErrAdj('')}
              >
                {errAdj}
              </div>
            )}

            {pendiente && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 8,
                  padding: '7px 10px',
                  background: 'var(--panel2)',
                  border: '1px solid var(--line)',
                  borderRadius: 10,
                  fontSize: 12,
                }}
              >
                <span>
                  {pendiente.type.startsWith('video') ? <Ic i={Film} /> : <Ic i={Camera} />}
                </span>
                <span
                  style={{
                    flex: 1,
                    /* Sin minWidth:0 el flex no encoge por debajo del nombre
                       completo del archivo (nowrap): un IMG_2026...HDR.jpg
                       empujaba el MB y la ✕ de Quitar fuera del modal. */
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {pendiente.name}
                </span>
                <span style={{ color: 'var(--muted)' }}>
                  {(pendiente.size / 1024 / 1024).toFixed(1)} MB
                </span>
                {/* Encerrar la falla en la foto antes de mandarla (17-nov-2026). */}
                {pendiente.type.startsWith('image/') && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setMarcandoAdj(true)}
                    disabled={subiendo}
                  >
                    <Ic i={PenLine} /> Marcar
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setPendiente(null)}
                  title="Quitar"
                >
                  ✕
                </button>
              </div>
            )}
            {marcandoAdj && pendiente && (
              <MarcarFoto
                file={pendiente}
                onCancelar={() => setMarcandoAdj(false)}
                onListo={(marcada) => {
                  setPendiente(marcada);
                  setMarcandoAdj(false);
                }}
              />
            )}

            {respondiendoVivo &&
              barraModo(
                <>
                  <span style={{ display: 'block', fontWeight: 700 }}>
                    ↩︎ Respondiendo{' '}
                    {esMio(respondiendoVivo)
                      ? 'a tu mensaje'
                      : `a ${autorDe(respondiendoVivo)}`}
                  </span>
                  <span
                    style={{
                      display: 'block',
                      color: 'var(--muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {respondiendoVivo.texto}
                  </span>
                </>,
                () => setRespondiendo(null),
                '✕',
                'Cancelar respuesta'
              )}

            {/* flexWrap + flex-basis chico en el input: sin eso, el
                min-content del campo (~200px) + 📎 + "Enviar" sumaban más
                que el ancho del modal en 360px y el botón de enviar quedaba
                cortado fuera de pantalla, peor aún durante "Subiendo…". */}
            {tokenAt && (
              <div className="mencion-lista" role="listbox" aria-label="Mencionar a">
                {!mencionables ? (
                  <div className="mencion-vacia">
                    <span className="spinner" /> Cargando…
                  </div>
                ) : sugerencias.length === 0 ? (
                  <div className="mencion-vacia">Nadie con ese nombre en esta unidad.</div>
                ) : (
                  sugerencias.map((s) => (
                    <button
                      key={`${s.tipo}:${s.clave}:${s.subarea || ''}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="mencion-opcion"
                      // Eventos de puntero y no click: en el celular, el click
                      // llega después de que el campo pierde el foco y se
                      // cierra el teclado. El preventDefault del pointerdown
                      // conserva el foco (y el teclado) sin impedir el
                      // desplazamiento. Mouse: elige al presionar. Dedo: al
                      // levantar, si no se desplazó (ver toqueMencion).
                      onPointerDown={(e) => {
                        e.preventDefault();
                        if (e.pointerType === 'mouse') {
                          elegirMencion(s);
                          return;
                        }
                        toqueMencion.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
                      }}
                      onPointerUp={(e) => {
                        const t = toqueMencion.current;
                        toqueMencion.current = null;
                        if (!t || t.id !== e.pointerId) return;
                        if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10) return;
                        e.preventDefault();
                        elegirMencion(s);
                      }}
                      onPointerCancel={() => {
                        toqueMencion.current = null;
                      }}
                      onClick={(e) => e.preventDefault()}
                    >
                      <b>@{s.nombre}</b>
                      <span>
                        {s.tipo === 'area'
                          ? `${
                              s.subarea && esSubarea(s.subarea)
                                ? SUBAREA_LABEL[s.subarea]
                                : 'Área'
                            } · ${s.detalle} técnico${s.detalle === '1' ? '' : 's'}`
                          : (s.detalle || '')
                              .split(', ')
                              .map((d) => ROLE_LABEL[d] || d)
                              .join(', ')}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            {/* Como WhatsApp (13-nov-2026, pedido de Erik): en el teléfono
                Intro (o «Ir» en Android) salta de renglón y solo el botón
                redondo envía. En computadora, como WhatsApp Web (25-nov-2026):
                Intro envía y Shift+Intro salta de renglón. Ctrl/⌘+Intro envía
                en los dos (lib/teclaEnviar.ts). */}
            <form
              ref={formRef}
              onSubmit={enviar}
              style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}
            >
              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/*"
                onChange={elegirArchivo}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                className="btn ghost"
                onClick={() => fileRef.current?.click()}
                disabled={subiendo}
                style={{ flexShrink: 0 }}
                title={`Foto o video de máximo ${MAX_VIDEO_SEG} s`}
              >
                <Ic i={Paperclip} className="solo" />
              </button>
              {conBotonPegar && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void pegarConBoton()}
                  disabled={subiendo}
                  style={{ flexShrink: 0 }}
                  title="Pegar imagen (un recorte de Win + Shift + S). También con Ctrl+V en el mensaje."
                  aria-label="Pegar imagen"
                >
                  <Ic i={ClipboardPaste} className="solo" />
                </button>
              )}
              <textarea
                ref={inputRef}
                className="chat-campo"
                value={texto}
                rows={1}
                enterKeyHint="enter"
                onPaste={alPegar}
                onChange={(e) => cambiarTexto(e.target.value, e.target.selectionStart)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && tokenAt) {
                    e.stopPropagation();
                    setTokenAt(null);
                  } else if (
                    enviaConTecla(teclaDe(e), enComputadora)
                  ) {
                    e.preventDefault();
                    // Con la lista del @ abierta, Intro elige a la primera
                    // persona en vez de mandar el mensaje a medias.
                    if (tokenAt && sugerencias.length > 0 && !e.ctrlKey && !e.metaKey) {
                      elegirMencion(sugerencias[0]);
                      return;
                    }
                    formRef.current?.requestSubmit();
                  }
                }}
                placeholder={
                  pendiente
                    ? 'Comentario (opcional)…'
                    : respondiendo
                      ? 'Escribe tu respuesta…'
                      : 'Mensaje (@ mencionar)'
                }
                disabled={subiendo}
                // 100 y no 140: en 320px (iPhone SE de 1a) con 140 el campo
                // bajaba a otro renglón, y con la barra de "Respondiendo a…"
                // el modal ya no cabía. Crece igual donde sobra espacio.
                style={{
                  flex: '1 1 100px',
                  minWidth: 0,
                  width: 'auto',
                  resize: 'none',
                  overflowY: 'auto',
                  borderRadius: 20,
                  padding: '9px 14px',
                }}
              />
              <button
                className="btn chat-enviar"
                type="submit"
                disabled={subiendo}
                aria-label={subiendo ? 'Subiendo…' : 'Enviar'}
                title={subiendo ? 'Subiendo…' : 'Enviar'}
              >
                {subiendo ? <span className="spinner" /> : <SendHorizontal size={20} />}
              </button>
            </form>

            {/* Se oculta con la lista del @ abierta: en el celular ese
                espacio le hace falta a la lista (11-nov-2026). */}
            {!tokenAt && (
              <p className="phint" style={{ marginTop: 6, fontSize: 11 }}>
                {/* La regla vive en la base (purga del chat, 31-oct-2026):
                    30 días desde el cierre (o No reparado); 60 desde la
                    subida mientras siga abierta. */}
                Los archivos del chat se borran 30 días después de cerrar la
                incidencia (o a los 60 días de subidos, si sigue abierta). Para
                evidencia que deba conservarse, usa <Ic i={Paperclip} />Evidencia.
              </p>
            )}
          </>
        )}

        <div className="modal-actions" style={{ marginTop: 10 }}>
          <button className="btn ghost" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

export default ChatModal;
