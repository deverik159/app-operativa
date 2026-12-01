// ============================================================
// src/App.tsx
// Raíz de la app: sesión, recuperación de contraseña, carga de roles y
// navegación.
//
// A diferencia del HTML viejo —donde App() cargaba también las incidencias—
// aquí App SOLO hace sesión y navegación; cada módulo carga sus datos.
// Lo global es la campana de notificaciones, porque la comparten todos.
//
// IMPORTANTE: 'bandeja' y 'todas' renderizan el MISMO <IncidenciasView> en la
// misma posición del árbol, cambiando solo la prop `modo`. React lo reconcilia
// como el mismo componente, así que al alternar entre las dos pestañas NO se
// remonta: se conservan la lista, los filtros y la búsqueda, igual que en el
// HTML (donde todo vivía en App).
//
// Desde la auditoría del primer mes (24-sep-2026): cada pestaña tiene su
// ruta (/pendientes, /pauta…; ver RUTA_DE_TAB) y todos los módulos salvo
// Incidencias se descargan al abrirlos (lazyConReintento).
// ============================================================
import {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
  Fragment,
  Suspense,
  type ComponentType,
} from 'react';
import { Lock, RefreshCw, WifiOff } from 'lucide-react';
import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import { sb } from './lib/supabase';
import { unidadesAvisoNuc, pendientesNuc } from './lib/avisoNuc';
import { abreReportesAppBiobox, unidadesBandeja } from './lib/reportesAppBiobox';
import { abreMaquinasBiobox } from './lib/maquinasBiobox';
import { iniciarMarcaActividad } from './lib/marcarActividad';
import { ROLE_LABEL, ROLE_ICON, ROLE_PRIORITY, UNIDADES, URL_BIOGUARD } from './lib/constants';
import {
  abreComprobaciones,
  abreModuloEcovallasImpreso,
  departamentosDelUsuario,
  initials,
  ROLES_FIJACION_EXTERNA,
  ROLES_PAUTA,
  unidadesComprobaciones,
  veTomasPauta,
} from './lib/helpers';
import { useNotificaciones } from './lib/useNotificaciones';
import { vigilarNuevaVersion, traerVersionNueva, revisarVersionAhora } from './lib/versionApp';
import CampanaNotifs from './components/CampanaNotifs';
import BotonPush from './components/BotonPush';
import AvisoPush from './components/AvisoPush';
import { refrescarPush } from './lib/usePush';
import { bajaAlSalir } from './lib/push';
import MenuUsuario from './components/MenuUsuario';
import ErrorBoundary from './components/ErrorBoundary';
import EnviosPendientes from './components/EnviosPendientes';
import IconoNav, { tituloCorto } from './components/IconoNav';
import MenuMas from './components/MenuMas';
import {
  confirmarRecargaConEnvios,
  hayEnviosEnRiesgo,
  listarPendientes,
} from './lib/envios';
import { accionesPendientes } from './lib/acciones';
import { hayTomasPendientes } from './lib/tomasPauta';
import { hayTomasCompPendientes } from './lib/colaFotos/adaptadorComp';
import { borrarListaLocal, iniciarSincronizacion } from './lib/datosLocales';
import { borrarChatsLocal } from './lib/chatLocal';
import { useEnLinea, enLineaAhora, pareceSinRed } from './lib/enLinea';
import { errorAccesoEnEspanol, errorEnlaceCorreo, respondioElServidor } from './lib/erroresAcceso';
import { lazyConReintento, fijarModuloEnPantalla } from './lib/cargaDiferida';
import { atrasEnVentana } from './lib/atrasVentana';
// Incidencias se queda ESTÁTICO: es el núcleo (Mis pendientes y el alta
// NuevaInc que abre el botón Nueva). Un alta nunca debe esperar —ni
// fallar— por la descarga de un chunk.
import IncidenciasView from './modules/incidencias/IncidenciasView';
import type { UsuarioRol } from './types/db';
import Ic from './components/Ic';

/**
 * Los demás módulos se descargan al abrir su pestaña (auditoría primer mes,
 * 24-sep-2026). El bundle único pesaba ~1.3 MB y cada arranque bajaba xlsx
 * y leaflet aunque el usuario solo atendiera su bandeja. lazyConReintento
 * reintenta y, si el chunk ya no existe por un despliegue nuevo, recarga
 * la app una vez (ver src/lib/cargaDiferida.ts).
 */
const IndicadoresView = lazyConReintento(
  () => import('./modules/incidencias/IndicadoresView'),
  'IndicadoresView'
);
const FijacionExternaView = lazyConReintento(
  () => import('./modules/fijacion-externa/FijacionExternaView'),
  'FijacionExternaView'
);
const RutasView = lazyConReintento(() => import('./modules/rutas/RutasView'), 'RutasView');
const PautaView = lazyConReintento(() => import('./modules/pauta/PautaView'), 'PautaView');
// Comprobaciones, fase 2 (23-oct-2026): el Supervisor arma el periodo y
// reparte campañas; el analista marca lo comprobado de las suyas.
const ComprobacionesView = lazyConReintento(
  () => import('./modules/comprobaciones/ComprobacionesView'),
  'ComprobacionesView'
);
const BioboxView = lazyConReintento(() => import('./modules/biobox/BioboxView'), 'BioboxView');
const DisponibilidadView = lazyConReintento(
  () => import('./modules/inventario/DisponibilidadView'),
  'DisponibilidadView'
);
const BitacoraVVView = lazyConReintento(
  () => import('./modules/bitacora-vv/BitacoraVVView'),
  'BitacoraVVView'
);
const ActividadView = lazyConReintento(
  () => import('./modules/usuarios/ActividadView'),
  'ActividadView'
);
const UsuariosView = lazyConReintento(
  () => import('./modules/usuarios/UsuariosView'),
  'UsuariosView'
);
// Mis rutas del monitorista (rutas, 5-oct-2026): sus rutas asignadas fuera
// de Ecovallas Impreso, con "Marcar visita" sin señal.
const MisRutasView = lazyConReintento(
  () => import('./modules/mis-rutas/MisRutasView'),
  'MisRutasView'
);
// Equipos (15-oct-2026): historial de los equipos de Digital que se cambian.
const EquiposView = lazyConReintento(
  () => import('./modules/equipos/EquiposView'),
  'EquiposView'
);
// Aviso NUC (29-oct-2026): Digital avisa NUC fuera de línea a Op. Bio Box.
const AvisoNucView = lazyConReintento(
  () => import('./modules/aviso-nuc/AvisoNucView'),
  'AvisoNucView'
);
// Reportes App Biobox (9-nov-2026): lo que reportan los usuarios de la app de
// Biobox, para que la validadora lo clasifique y entre al flujo.
const ReportesAppBioboxView = lazyConReintento(
  () => import('./modules/reportes-app-biobox/ReportesAppBioboxView'),
  'ReportesAppBioboxView'
);

/**
 * Módulo diferido de cada pestaña. App le avisa a cargaDiferida cuál está
 * en pantalla: la recarga automática por un chunk fallido solo procede si
 * es la de ESE módulo (revisión primer mes, 24-sep-2026; ver
 * fijarModuloEnPantalla). Las pestañas de Incidencias no van: son estáticas.
 */
const DIFERIDO_DE_TAB: Record<string, ComponentType<any>> = {
  dashboard: IndicadoresView,
  disponibilidad: DisponibilidadView,
  bitacora_vv: BitacoraVVView,
  fijacion_externa: FijacionExternaView,
  rutas: RutasView,
  pauta: PautaView,
  comprobaciones: ComprobacionesView,
  biobox: BioboxView,
  usuarios: UsuariosView,
  actividad: ActividadView,
  mis_rutas: MisRutasView,
  equipos: EquiposView,
  aviso_nuc: AvisoNucView,
  reportes_app: ReportesAppBioboxView,
};

/** A los cuántos ms el "Cargando…" de un módulo diferido ofrece salidas. */
const AVISO_CARGA_LENTA_MS = 15 * 1000;

/**
 * "Cargando…" de los módulos diferidos, con salida si se atora (revisión
 * primer mes, 24-sep-2026).
 *
 * El import() de un chunk no tiene tope: con la señal colgada (conecta pero
 * no transmite) el navegador tarda minutos en darlo por fallido, y mientras
 * tanto no hay error que atrape el ErrorBoundary; ↻ no toca un lazy
 * pendiente y la PWA instalada no tiene jalar-para-recargar. A los ~15 s se
 * avisa y se ofrece recargar, SIN cortar la descarga: en 2G un chunk lento
 * pero vivo termina bien, y un tope que recargara solo la reiniciaría desde
 * cero cada vez. No se ofrece "Reintentar": Chrome une un import() nuevo a
 * la descarga colgada de la misma URL, así que no destrabaría nada.
 */
function CargandoModulo() {
  const [lento, setLento] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setLento(true), AVISO_CARGA_LENTA_MS);
    return () => window.clearTimeout(t);
  }, []);
  if (!lento) return <div className="loading">Cargando…</div>;
  return (
    <div className="loading" role="status" style={{ lineHeight: 1.5 }}>
      <b>Tarda más de lo normal.</b>
      <br />
      Puede ser la señal. Puedes esperar, cambiarte de módulo desde el menú
      o recargar la app.
      <div style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            if (confirmarRecargaConEnvios()) window.location.reload();
          }}
        >
          Recargar la app
        </button>
      </div>
    </div>
  );
}

/**
 * Marca de la entrada de historial que apila "Nueva" (ver su action). Lleva
 * un valor propio de ESTE documento: tras una recarga, el history.state de
 * esa entrada sigue diciendo "alta", pero la de abajo ya es de otro
 * documento y un history.back() recargaría la app (revisión primer mes,
 * 24-sep-2026).
 */
const MARCA_ALTA = `alta-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Pestaña ↔ ruta (auditoría primer mes, 24-sep-2026).
 *
 * Antes la app vivía siempre en "/": el botón Atrás de Android (PWA
 * instalada) CERRABA la app en vez de regresar a la pestaña anterior, un
 * enlace no podía abrir Pauta directo, y errores_cliente.ruta decía "/"
 * para todo. Ahora cada pestaña tiene su ruta con la History API (sin
 * dependencias). vercel.json ya reescribe todo lo que no sea /assets a
 * index.html y Vite dev hace lo mismo, así que recargar en /pauta funciona.
 */
const RUTA_DE_TAB: Record<string, string> = {
  bandeja: '/pendientes',
  todas: '/incidencias',
  dashboard: '/indicadores',
  disponibilidad: '/disponibilidad',
  bitacora_vv: '/bitacora-vv',
  fijacion_externa: '/fijacion-externa',
  rutas: '/rutas',
  pauta: '/pauta',
  comprobaciones: '/comprobaciones',
  biobox: '/biobox',
  usuarios: '/usuarios',
  actividad: '/actividad',
  mis_rutas: '/mis-rutas',
  equipos: '/equipos',
  aviso_nuc: '/aviso-nuc',
  reportes_app: '/reportes-app-biobox',
};
const TAB_DE_RUTA: Record<string, string> = Object.fromEntries(
  Object.entries(RUTA_DE_TAB).map(([tab, ruta]) => [ruta, tab])
);

/** Pestaña que corresponde a una ruta ('/pauta/' y '/Pauta' también valen). */
function tabDeRuta(pathname: string): string | null {
  const limpia = (pathname.replace(/\/+$/, '') || '/').toLowerCase();
  return TAB_DE_RUTA[limpia] ?? null;
}

// ---- Sesión y roles sin señal (modo sin señal, 24-sep-2026) --------------
//
// Antes, abrir la app sin red con el token vencido (casi todo arranque en
// frío tras ~1 h sin usarla) dejaba ~25 s en "Cargando…" y luego el Login:
// auth-js reintenta la renovación ~25 s y getSession devuelve null con un
// error REINTENTABLE, pero la sesión sigue guardada y se recupera sola al
// volver la red. Ahora App entra de inmediato con la sesión guardada
// ("sin verificar") y auth-js la confirma o la renueva cuando pueda. Si la
// sesión muere de verdad (refresh token revocado), auth-js borra la clave
// y emite SIGNED_OUT: ahí sí se va al Login.

/**
 * Clave de la sesión en localStorage. La misma que arma supabase-js
 * (SupabaseClient: `sb-<primer tramo del host>-auth-token`); si el cliente
 * expone la suya en tiempo de ejecución, manda esa. NO fijar
 * auth.storageKey en supabase.ts con otro valor: sacaría a todos de su
 * sesión.
 */
function claveSesion(): string {
  const propia = (sb.auth as unknown as { storageKey?: unknown }).storageKey;
  if (typeof propia === 'string' && propia) return propia;
  try {
    const host = new URL(String(import.meta.env.VITE_SUPABASE_URL || '').trim()).hostname;
    return `sb-${host.split('.')[0]}-auth-token`;
  } catch {
    return '';
  }
}

/**
 * La sesión guardada por auth-js, leída de forma síncrona. Solo si tiene la
 * forma que auth-js acepta (access/refresh token y expires_at) y trae el
 * correo: Main solo usa user.email y user_metadata.name. No se revisa
 * expires_at: sin red se espera que esté vencida.
 */
function leerSesionGuardada(): Session | null {
  try {
    const clave = claveSesion();
    if (!clave) return null;
    const crudo = window.localStorage.getItem(clave);
    if (!crudo) return null;
    const s = JSON.parse(crudo) as Partial<Session> | null;
    if (
      !s ||
      typeof s !== 'object' ||
      typeof s.access_token !== 'string' ||
      typeof s.refresh_token !== 'string' ||
      !s.refresh_token ||
      !('expires_at' in s) ||
      !s.user ||
      typeof s.user.email !== 'string' ||
      !s.user.email
    )
      return null;
    return s as Session;
  } catch {
    return null;
  }
}

function borrarSesionGuardada(): void {
  try {
    const clave = claveSesion();
    if (!clave) return;
    window.localStorage.removeItem(clave);
    // Copia del usuario que auth-js guarda aparte en algunas configuraciones
    // (su _removeSession también la quita; revisión sin señal, 24-sep-2026).
    window.localStorage.removeItem(`${clave}-user`);
  } catch {
    /* sin localStorage no hay nada guardado que borrar */
  }
}

/**
 * ¿Se está regresando de Google o del correo de restablecimiento? Ahí la
 * URL trae la sesión NUEVA (o un error) y la guardada puede ser de otra
 * cuenta: se espera a auth-js como antes, sin arranque optimista.
 */
function esRegresoDeAuth(): boolean {
  const { hash, search } = window.location;
  return (
    /(^#|&)(access_token|refresh_token|error|error_description)=/.test(hash) ||
    /[?&](code|error_description)=/.test(search)
  );
}

/**
 * true tras un "Salir" que auth-js no pudo completar (sin red). Si en ese
 * rato termina una renovación que ya iba en camino, auth-js vuelve a guardar
 * la sesión y emite TOKEN_REFRESHED: se ignora y se cierra otra vez. Se
 * apaga al intentar entrar desde el Login.
 */
let salidaForzada = false;

/** Tope para "Salir": si auth-js no contesta en este tiempo, sale a mano. */
const TOPE_SALIR_MS = 4000;
/** Tope de getSession antes de dar la sesión por "no confirmada todavía". */
const TOPE_SESION_MS = 5000;
/** Tope de la consulta de roles con copia en el teléfono (sin reintentos). */
const TOPE_ROLES_CON_COPIA_MS = 8000;
/** Tope de la consulta de roles sin copia (con los reintentos de siempre). */
const TOPE_ROLES_SIN_COPIA_MS = 20000;
/**
 * Hasta cuándo una ruta que la copia de roles no tenía se abre al llegar los
 * de la red (ver rutaPendiente en Main). Después, aunque no haya cambiado
 * de pestaña, el usuario ya está usando la suya: no se le mueve.
 */
const RUTA_PENDIENTE_MS = 30000;

/** AbortSignal con tope; AbortSignal.timeout no existe en Safari < 16. */
function tope(ms: number): AbortSignal {
  const AS = AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal };
  if (typeof AS.timeout === 'function') return AS.timeout(ms);
  const c = new AbortController();
  window.setTimeout(() => c.abort(), ms);
  return c.signal;
}

/** Resuelve `valor` si la promesa no termina a tiempo (nunca rechaza). */
function conTope<T>(p: PromiseLike<T>, ms: number, valor: T): Promise<T> {
  return new Promise<T>((res) => {
    const t = window.setTimeout(() => res(valor), ms);
    Promise.resolve(p).then(
      (v) => {
        window.clearTimeout(t);
        res(v);
      },
      () => {
        window.clearTimeout(t);
        res(valor);
      }
    );
  });
}

/**
 * Renueva la sesión YA al volver la señal (app pasmada sin señal,
 * 24-sep-2026). Sin red y con el token vencido, auth-js 2.112.3 guarda la
 * renovación fallida en `lastRefreshFailure` y durante 60 s
 * (REFRESH_FAILURE_COOLDOWN_MS) getSession devuelve null SIN intentar la
 * red: al volver la señal, ↻ y 'online' solo enseñaban la copia ("se
 * reintenta sola") hasta un minuto. refreshSession con el mismo token
 * devuelve la misma falla guardada, así que no sirve para saltarla.
 *
 * Solo se olvida una falla de TRANSPORTE (AuthRetryableFetchError con status
 * 0: el fetch ni llegó): la de un token rechazado se respeta, y una caída
 * 5xx de Auth también — ahí olvidarla multiplicaría la carga de 300
 * teléfonos contra un servidor que ya está mal (revisión del blindaje,
 * 24-sep-2026). Y a lo más una vez cada 20 s, aunque el usuario toque ↻ o
 * mueva la app al frente seguido. Es un campo
 * INTERNO: tests/authInterno.test.mjs truena si una actualización de
 * supabase-js lo quita, lo renombra o le cambia la forma. Si pasa, esto no
 * hace nada y se vuelve a esperar el minuto (no rompe nada).
 */
let ultimoOlvido = 0;
const OLVIDO_CADA_MS = 20_000;

function renovarSesionYa(): void {
  if (!enLineaAhora()) return;
  try {
    const auth = sb.auth as unknown as {
      lastRefreshFailure?: { result?: { error?: unknown } } | null;
    };
    const falla = 'lastRefreshFailure' in auth ? auth.lastRefreshFailure : null;
    const error = falla?.result?.error as { status?: number } | undefined;
    if (
      falla &&
      isAuthRetryableFetchError(error) &&
      !error?.status &&
      Date.now() - ultimoOlvido >= OLVIDO_CADA_MS
    ) {
      ultimoOlvido = Date.now();
      auth.lastRefreshFailure = null;
    }
    void sb.auth.getSession().catch(() => {});
  } catch {
    /* auth-js distinto: queda el enfriamiento de siempre */
  }
}

// Al volver la red o la app al frente con señal. A nivel de módulo y no en
// un efecto: así se registran ANTES que los de las vistas (IncidenciasView,
// la cola, los roles), y el getSession que ellos piden con el mismo
// 'online' ya encuentra la falla olvidada y se une a la renovación nueva.
if (typeof window !== 'undefined') {
  window.addEventListener('online', renovarSesionYa);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') renovarSesionYa();
  });
}

/**
 * Roles guardados en el teléfono, por correo: {filas, guardado}. Son 1–5
 * filas (<1 KB). Con ellos Main arranca sin los ~7 s de "Cargando tu
 * perfil…" y, sin red, con su menú completo (antes quedaba solo
 * Indicadores: no se podía capturar, validar ni reparar).
 */
const claveRoles = (email: string) => `gpovallas_roles:${email}`;

function leerRolesGuardados(email: string): UsuarioRol[] | null {
  try {
    const crudo = window.localStorage.getItem(claveRoles(email));
    if (!crudo) return null;
    const g = JSON.parse(crudo) as { filas?: unknown } | null;
    const filas = g?.filas;
    if (!Array.isArray(filas) || filas.length === 0) return null;
    if (!filas.every((f) => f && typeof f === 'object' && typeof (f as UsuarioRol).rol === 'string'))
      return null;
    return filas as UsuarioRol[];
  } catch {
    return null;
  }
}

function guardarRoles(email: string, filas: UsuarioRol[]): void {
  try {
    window.localStorage.setItem(
      claveRoles(email),
      JSON.stringify({ filas, guardado: new Date().toISOString() })
    );
  } catch {
    /* sin espacio o modo privado: se sigue con los de memoria */
  }
}

function borrarRolesGuardados(email: string): void {
  try {
    window.localStorage.removeItem(claveRoles(email));
  } catch {
    /* nada guardado */
  }
}

/** Mismas filas (orden incluido: la consulta no ordena, pero es estable). */
function mismosRoles(a: UsuarioRol[] | null, b: UsuarioRol[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every(
    (r, i) =>
      r.rol === b[i].rol &&
      (r.unidad_negocio ?? null) === (b[i].unidad_negocio ?? null) &&
      (r.departamento ?? null) === (b[i].departamento ?? null) &&
      (r.medio ?? null) === (b[i].medio ?? null) &&
      (r.zona ?? null) === (b[i].zona ?? null) &&
      (r.subarea ?? null) === (b[i].subarea ?? null)
  );
}

/**
 * El periodo de un aviso de Comprobaciones (record_id = periodo_id en
 * comp_revision y comp_sin_analista, fase 3, 26-oct-2026, y en
 * comp_toma_sin_monitorista, incremento 3, 29-oct-2026). null si no es un
 * número entero positivo: entonces se abre el periodo de siempre. OJO:
 * comp_toma trae el id de la TOMA, no un periodo (no pasa por aquí).
 */
function periodoDeAviso(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Pide UNA vez que el navegador no borre lo guardado (cola de envíos,
 * copias de datos, armazón) cuando le falte espacio. Safari 17+ y Chrome;
 * donde no existe o lo niega, no pasa nada.
 */
let persistenciaPedida = false;
function pedirAlmacenamientoPersistente(): void {
  if (persistenciaPedida) return;
  persistenciaPedida = true;
  try {
    void navigator.storage?.persist?.().catch(() => {});
  } catch {
    /* sin StorageManager */
  }
}

/** Texto para quien intenta entrar sin red. */
const NECESITAS_SENAL = 'Necesitas señal para iniciar sesión.';

/** Sin red de verdad; un 500 de Auth es respuesta del servidor (ver erroresAcceso). */
const sinSenalAlEntrar = (e: unknown) => pareceSinRed(e) && !respondioElServidor(e);

/** Ícono de la app: una valla / espectacular. */
function LogoValla() {
  return (
    <svg
      viewBox="0 0 24 24"
      style={{ width: '62%', height: '62%' }}
      fill="none"
      // currentColor: toma el color de .logo (blanco sobre el naranja del
      // rediseño, ver estilo/precision.css).
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3.5" width="18" height="11" rx="1.8" />
      <line x1="6.5" y1="7.4" x2="13" y2="7.4" />
      <line x1="6.5" y1="10.7" x2="17.5" y2="10.7" />
      <line x1="9" y1="14.5" x2="9" y2="20.5" />
      <line x1="15" y1="14.5" x2="15" y2="20.5" />
      <line x1="6.5" y1="20.5" x2="17.5" y2="20.5" />
    </svg>
  );
}

/** Logotipo de Google (SVG oficial de 4 colores). */
function LogoGoogle() {
  return (
    <svg viewBox="0 0 48 48" style={{ width: 18, height: 18, flexShrink: 0 }} aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

// --- Login ---
function Login() {
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  // Un enlace de correo vencido regresa con el error en el hash.
  const [err, setErr] = useState(() => errorEnlaceCorreo(window.location.hash) || '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // Sin red no hay forma de entrar: se dice claro en vez del "Load failed"
  // crudo de Safari (modo sin señal, 24-sep-2026).
  const enLinea = useEnLinea();

  useEffect(() => {
    // Ya se leyó: se quita para que no vuelva a salir al recargar.
    if (errorEnlaceCorreo(window.location.hash))
      history.replaceState(history.state, '', window.location.pathname + window.location.search);
  }, []);

  const entrar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setBusy(true);
    salidaForzada = false;
    // .trim(): un espacio pegado al correo produce "Invalid login
    // credentials" sin ninguna pista para el usuario.
    const { error } = await sb.auth.signInWithPassword({
      email: email.trim(),
      password: pass,
    });
    setBusy(false);
    if (error) setErr(sinSenalAlEntrar(error) ? NECESITAS_SENAL : errorAccesoEnEspanol(error));
  };

  const entrarConGoogle = async () => {
    setErr('');
    setMsg('');
    // Sin red, la redirección a Google acabaría en la página de error del
    // navegador, fuera de la app.
    if (!enLinea) {
      setErr(NECESITAS_SENAL);
      return;
    }
    salidaForzada = false;
    // OAuth redirige fuera de la app y vuelve; onAuthStateChange recoge la
    // sesión al regresar. redirectTo debe estar dado de alta en
    // Supabase → Authentication → URL Configuration.
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (error) setErr(sinSenalAlEntrar(error) ? NECESITAS_SENAL : errorAccesoEnEspanol(error));
  };

  const recuperar = async () => {
    if (!email.trim()) {
      setErr('Escribe tu correo primero.');
      return;
    }
    setErr('');
    const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.href,
    });
    if (error)
      setErr(sinSenalAlEntrar(error) ? 'Necesitas señal para pedir el correo de recuperación.' : errorAccesoEnEspanol(error));
    else setMsg('Te enviamos un correo para restablecer la contraseña.');
  };

  return (
    <div className="login">
      {/* <form>: así Enter envía desde cualquier campo. */}
      <form className="login-card" onSubmit={entrar}>
        <div className="logo">
          <LogoValla />
        </div>
        <h1>Central de Operaciones</h1>
        <div className="sub">
          GPO VALLAS · Incidencias · Comprobaciones · Monitoreo
          <br />
          Inicia sesión con tu correo corporativo
        </div>
        {!enLinea && !err && (
          <div className="banner" role="status">
            <Ic i={WifiOff} />Sin señal. {NECESITAS_SENAL}
          </div>
        )}
        {err && <div className="err">{err}</div>}
        {msg && <div className="ok-msg">{msg}</div>}
        <div className="field">
          <label>Correo</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nombre@gpovallas.com"
            autoComplete="username"
          />
        </div>
        <div className="field">
          <label>Contraseña</label>
          <input
            type="password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            autoComplete="current-password"
          />
        </div>
        <button className="btn" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>

        <div className="login-separador">O continúa con</div>

        <button type="button" className="btn ghost login-google" onClick={entrarConGoogle}>
          <LogoGoogle />
          Continuar con Google
        </button>

        <button type="button" className="btn ghost sm login-olvide" onClick={recuperar}>
          Olvidé mi contraseña
        </button>
      </form>
      <p className="login-legal">
        © {new Date().getFullYear()} GPO VALLAS. Todos los derechos reservados.
      </p>
    </div>
  );
}

// --- Restablecer contraseña (tras el clic en el correo) ---
function UpdatePassword({ onDone }: { onDone: () => void }) {
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    // 6 caracteres es el mínimo que exige Supabase Auth por defecto.
    if (p1.length < 6) {
      setErr('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (p1 !== p2) {
      setErr('Las contraseñas no coinciden.');
      return;
    }
    setBusy(true);
    const { error } = await sb.auth.updateUser({ password: p1 });
    setBusy(false);
    if (error) setErr(errorAccesoEnEspanol(error));
    else onDone();
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={guardar}>
        <div className="logo">🔑</div>
        <h1>Nueva contraseña</h1>
        <div className="sub">Escribe tu nueva contraseña para continuar.</div>
        {err && <div className="err">{err}</div>}
        <div className="field">
          <label>Nueva contraseña</label>
          <input
            type="password"
            value={p1}
            onChange={(e) => setP1(e.target.value)}
            autoComplete="new-password"
          />
        </div>
        <div className="field">
          <label>Confirmar contraseña</label>
          <input
            type="password"
            value={p2}
            onChange={(e) => setP2(e.target.value)}
            autoComplete="new-password"
          />
        </div>
        <button className="btn" style={{ width: '100%' }} disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar contraseña'}
        </button>
      </form>
    </div>
  );
}

/**
 * Cuenta autenticada pero sin rol en `usuario_roles`.
 *
 * Pasa sobre todo con Google: Supabase crea la cuenta al primer inicio de
 * sesión, pero eso NO da permisos — los permisos viven en usuario_roles y los
 * asigna un manager. Sin esta pantalla, la persona entraría a una app vacía
 * sin entender por qué.
 */
function SinAcceso({ email }: { email: string }) {
  return (
    <div className="login">
      <div className="login-card">
        <div className="logo"><Lock size={24} strokeWidth={2} aria-hidden="true" /></div>
        <h1>Falta darte acceso</h1>
        <div className="sub">
          Tu cuenta se creó correctamente, pero todavía no tiene permisos en la
          Central de Operaciones.
        </div>

        <div className="banner" style={{ marginBottom: 16 }}>
          Cuenta: <b>{email}</b>
        </div>

        <p style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
          Pídele a un administrador que te asigne un rol desde{' '}
          <b>Usuarios y roles</b>, indicándole tu correo tal como aparece
          arriba. En cuanto lo haga, vuelve a entrar.
        </p>

        <button
          className="btn"
          style={{ width: '100%', marginTop: 8 }}
          onClick={() => window.location.reload()}
        >
          Ya me dieron acceso — reintentar
        </button>
        <button
          className="btn ghost sm"
          style={{ width: '100%', marginTop: 10 }}
          onClick={() => sb.auth.signOut()}
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  );
}

/** Entrada del menú lateral. `action` la convierte en botón, no en pestaña. */
type NavItem = {
  k: string;
  ic: string;
  t: string;
  badge?: number;
  action?: () => void;
  /** Sección del menú lateral (Erik, 8-oct-2026). Ver TITULOS_GRUPO. */
  grupo?: GrupoNav;
};

/**
 * Secciones del menú lateral (Erik, 8-oct-2026; nace de los prototipos del
 * rediseño Precisión). `nav` ya va en este orden, así que agrupar no mueve
 * nada: en el celular los 4 botones de abajo siguen siendo los mismos.
 */
type GrupoNav = 'incidencias' | 'indicadores' | 'comercial' | 'campo' | 'admin';
const TITULOS_GRUPO: Record<GrupoNav, string> = {
  incidencias: 'Incidencias',
  indicadores: 'Indicadores',
  comercial: 'Comercial',
  campo: 'Campo',
  admin: 'Administración',
};

/**
 * ¿Se pintan los títulos de sección? Solo si la persona ve 2 o más
 * secciones Y un menú de 5 o más entradas: a un reportante (Nueva, Mi
 * bandeja, Indicadores) los títulos le estorbarían más de lo que ordenan.
 */
function conTitulosDeGrupo(nav: NavItem[]): boolean {
  const grupos = new Set(nav.map((n) => n.grupo).filter(Boolean));
  return grupos.size >= 2 && nav.length >= 5;
}

// --- App principal (con sesión activa) ---
function Main({
  session,
  verificada,
  onSalidaForzada,
}: {
  session: Session;
  /**
   * false = la sesión es la guardada en el teléfono y auth-js todavía no la
   * confirma (arranque sin red con el token vencido). Main funciona igual;
   * solo no confía en respuestas que dependan de la sesión (ver roles).
   */
  verificada: boolean;
  /** "Salir" no pudo cerrar la sesión con auth-js (sin red): App va al Login. */
  onSalidaForzada: () => void;
}) {
  const email = (session.user.email || '').toLowerCase();
  // Roles: la copia del teléfono si la hay (listo al instante) y se
  // refrescan en segundo plano (modo sin señal, 24-sep-2026).
  const [copiaRoles] = useState(() => leerRolesGuardados(email));
  const [roles, setRoles] = useState<UsuarioRol[] | null>(copiaRoles);
  const [errRoles, setErrRoles] = useState('');
  const [ready, setReady] = useState(copiaRoles !== null);
  const [tab, setTab] = useState('dashboard');
  /**
   * La pestaña de ESTE render, para los avisos que llegan fuera del ciclo de
   * render (?ir= al montar, postMessage): en qué pestaña se dejó a la
   * persona (ver avisoCompPendiente). Al arrancar con copia ya trae la de
   * siempre: la resolución de la ruta la pone en el mismo render.
   */
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const enLinea = useEnLinea();
  /**
   * La pestaña que pide la URL al arrancar (/pauta → 'pauta'). Todavía no
   * se sabe si el usuario la TIENE en su menú: eso se decide cuando cargan
   * los roles (ver "Resolución de la ruta de arranque", junto al menú).
   * Un aviso push (?record=, ?ir=) la anula: su destino manda.
   */
  const [rutaPedida, setRutaPedida] = useState<string | null>(() =>
    tabDeRuta(window.location.pathname)
  );
  const [rutaResuelta, setRutaResuelta] = useState(false);
  /**
   * Ruta pedida que el menú de la COPIA de roles no tenía (revisión sin
   * señal, 24-sep-2026). Con copia, la ruta se resuelve al instante con
   * esos roles; si a este teléfono todavía no le llegaba un rol recién
   * dado (le mandan /pauta al volverlo monitorista), el enlace caía en su
   * pestaña de siempre y ya no se volvía a resolver. Se guarda aquí y, con
   * la primera respuesta buena de usuario_roles (rolesDeRed), se abre si
   * ahora sí está en su menú y el usuario no se movió. `desde` = la pestaña
   * en que lo dejó la resolución; `hasta` = después ya no se le mueve.
   */
  const rutaPendiente = useRef<{ tab: string; desde: string; hasta: number } | null>(null);
  const [rolesDeRed, setRolesDeRed] = useState(false);
  /**
   * Cómo escribe la siguiente sincronía pestaña → URL. La PRIMERA tras
   * arrancar reemplaza (no apila una entrada extra de "/" o de la URL del
   * aviso push); las demás apilan, para que Atrás regrese de pestaña.
   */
  const modoHistorial = useRef<'reemplazar' | 'apilar'>('reemplazar');
  const [actualizacionDisponible, setActualizacionDisponible] = useState(false);
  /** En qué va "Actualizar ahora" (revisión sin señal, 24-sep-2026; ver traerVersionNueva). */
  const [actualizando, setActualizando] = useState<
    '' | 'revisando' | 'descargando' | 'abriendo' | 'sinSenal'
  >('');
  const [focoRecordId, setFocoRecordId] = useState('');
  /**
   * Identidad estable para el callback del foco.
   *
   * Iba como flecha en línea (`onFocoAplicado={() => setFocoRecordId('')}`),
   * y eso creaba una función NUEVA en cada render de App. Como el efecto que
   * la consume la lleva en su lista de dependencias, se re-disparaba en cada
   * render —y App re-renderiza cada 25 s por el sondeo de notificaciones—.
   * Con `useCallback` el efecto corre cuando debe: al cambiar el foco.
   */
  const limpiarFoco = useCallback(() => setFocoRecordId(''), []);

  // Al cambiar de módulo se arranca ARRIBA, de inmediato y sin animación.
  // Llegar con el scroll de la vista anterior a un módulo que apenas está
  // en "Cargando…" obligaba a iOS a recolocar el scroll a media carga, y
  // la barra inferior daba un brinco antes de asentarse (Erik, 22-sep-2026).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);

  // Qué módulo diferido está a la vista: una descarga que falle DESPUÉS de
  // salir de su pestaña ya no recarga la app a media captura en otra
  // (revisión primer mes, 24-sep-2026; ver src/lib/cargaDiferida.ts).
  useEffect(() => {
    fijarModuloEnPantalla(DIFERIDO_DE_TAB[tab] ?? null);
    return () => fijarModuloEnPantalla(null);
  }, [tab]);

  const [nuevaAbierta, setNuevaAbierta] = useState(false);
  /** Toques a "+ Nueva": entra en la llave del ErrorBoundary (ver la acción). */
  const [toquesNueva, setToquesNueva] = useState(0);
  // Contador que dispara la recarga de incidencias desde el botón ↻.
  const [recargarSignal, setRecargarSignal] = useState(0);
  /**
   * Solo el ↻ de la barra, para Indicadores (revisión primer mes,
   * 24-sep-2026). recargarSignal sube además con cada aviso nuevo (sondeo
   * de cada minuto) y con cada envío que sale de la cola: en Indicadores eso
   * volvería a bajar el periodo completo, de 1000 en 1000 filas, con cada
   * aviso, y es la pestaña de inicio de casi todos. Ahí basta el ↻ para
   * reintentar o refrescar.
   */
  const [recargaManual, setRecargaManual] = useState(0);
  // Lo reporta IncidenciasView: alimenta el badge de "Mi bandeja".
  const [bandejaCount, setBandejaCount] = useState(0);

  const notifs = useNotificaciones();

  // Una app instalada puede quedarse abierta durante días. Se avisa al volver
  // al frente, al enfocar la ventana, al volver la red, con ↻ o cada 10 min
  // (ver vigilarNuevaVersion), pero no se recarga sin gesto: podría haber una
  // incidencia a medio capturar.
  useEffect(
    () => vigilarNuevaVersion(() => setActualizacionDisponible(true)),
    []
  );
  /**
   * La campana y la lista de incidencias consultan tablas distintas. Si se
   * actualizaba solo la campana, el validador veía el aviso pero la orden no
   * aparecía hasta tocar ↻. Este registro detecta los avisos NUEVOS (no los
   * que ya estaban sin leer al abrir la app) y dispara la recarga de lista.
   */
  const notifsVistas = useRef<Set<number> | null>(null);

  useEffect(() => {
    const actuales = new Set(notifs.notifs.map((n) => n.id));
    if (notifsVistas.current === null) {
      notifsVistas.current = actuales;
      return;
    }

    const hayNuevaIncidencia = notifs.notifs.some(
      (n) =>
        !notifsVistas.current?.has(n.id) &&
        n.evento !== 'chat' &&
        !!n.record_id
    );
    notifsVistas.current = actuales;

    // Solo refresca los datos: conserva pestaña, búsqueda y filtros del
    // validador. En "Mis pendientes" la nueva fila queda al inicio por
    // fecha_reporte descendente.
    if (hayNuevaIncidencia) setRecargarSignal((n) => n + 1);
  }, [notifs.notifs]);

  /** Enfoca una incidencia llegada por push: pestaña "todas" + foco. */
  const enfocarDesdePush = useCallback(
    (recordId: string) => {
      setTab('todas');
      setFocoRecordId(recordId);
      notifs.recargar();
    },
    // notifs.recargar es estable (useCallback en useNotificaciones).
    [notifs.recargar]
  );

  /** Eventos cuyo destino es Pauta y Monitoreo, no Incidencias. */
  const esEventoPauta = (e?: string | null) =>
    e === 'pauta_toma' ||
    e === 'pauta_revision' ||
    e === 'ruta' ||
    e === 'pauta_analista' ||
    e === 'pauta_analista_revisado' ||
    e === 'pauta_campana_cerrada' ||
    e === 'pauta_tomas_comprobadas';

  /**
   * Avisos del analista: "Toma por revisar" (desde el 22-oct-2026 le llega
   * al analista) y "Campaña por revisar" (envío por campaña del 20-oct-2026,
   * ya no se genera pero los avisos viejos llevan al mismo lugar). Desde el
   * 23-oct-2026 su revisión vive en Comprobaciones, «Tomas de Pauta» (Erik).
   */
  const esAvisoDelAnalista = (e?: string | null) => e === 'pauta_revision' || e === 'pauta_analista';

  /**
   * Pestaña de Pauta a la que lleva un aviso: "Campaña cerrada"
   * (Coordinadores de Monitoreo, 22-oct-2026) va a Indicadores, donde se ve
   * y se descarga; "Campaña completa" (monitorista) se queda en la Lista.
   * Los del analista ya no llegan aquí si tiene Comprobaciones (irAPauta);
   * sin ella se quedan en la Lista.
   */
  const [vistaPauta, setVistaPauta] = useState<{ vista: 'indicadores'; n: number } | null>(null);
  const pedirVistaPauta = (e?: string | null) => {
    if (e === 'pauta_analista_revisado' || e === 'pauta_campana_cerrada')
      setVistaPauta((p) => ({ vista: 'indicadores', n: (p?.n ?? 0) + 1 }));
  };
  /**
   * Mis rutas tiene dos vistas (Rutas · Comprobaciones, fase 3) y recuerda la
   * última. Un aviso que lleva a Mis rutas habla de una RUTA: abre Rutas
   * aunque la última vez se eligiera Comprobaciones (revisión del
   * 26-oct-2026, monitorista-3). «Toma devuelta» (comp_toma, incremento 3,
   * 29-oct-2026) pide 'comp' con el chip «Devueltas» (`filtro`).
   */
  const [vistaMisRutas, setVistaMisRutas] = useState<{
    vista: 'rutas' | 'comp';
    n: number;
    filtro?: 'devueltas' | null;
  } | null>(null);
  const pedirVistaMisRutas = (vista: 'rutas' | 'comp') =>
    setVistaMisRutas((p) => ({ vista, n: (p?.n ?? 0) + 1 }));

  /**
   * «Te devolvieron N tomas» (comp_toma, comp_aviso_regreso, incremento 3,
   * 29-oct-2026; spec §6.3): a Mis rutas › Comprobaciones, Hoy, con el chip
   * «Devueltas». record_id es el id de la toma más reciente: no se usa (la
   * lista ya trae todas sus devueltas arriba) y, sobre todo, NO es una
   * incidencia: se reconoce antes que record_id. Sin Mis rutas en el menú,
   * el efecto de clavesConRuta la regresa a la de siempre.
   */
  const esAvisoTomaDevueltaComp = (e?: string | null) => e === 'comp_toma';
  const irADevueltasComp = useCallback(() => {
    setTab('mis_rutas');
    // n = Date.now() y no p.n + 1 (revisión adversarial, 29-oct-2026): al
    // cambiar de sesión sin recargar, el contador volvía a 1 y la lista ya
    // había aplicado ese número, así que no ponía el chip «Devueltas».
    setVistaMisRutas(() => ({ vista: 'comp', n: Date.now(), filtro: 'devueltas' }));
    setRecargarSignal((n) => n + 1);
    notifs.recargar();
  }, [notifs.recargar]);

  /**
   * Comprobaciones (integración fase 2, 23-oct-2026): «Se te asignaron N
   * campañas» (comp_asignada, de comp_asignar_analista) lleva a Comprobaciones
   * en «Mis campañas» y en la unidad del aviso. Sin la pestaña en el menú,
   * el efecto de clavesConRuta la regresa a la de siempre.
   */
  //
  // Fase 3, incremento 2 (26-oct-2026; especificación §6.3): «Tomas por
  // revisar» (comp_revision) lleva a «Mis campañas» con el chip «Con tomas
  // por revisar» en la unidad y el periodo del aviso; «Tomas sin analista»
  // (comp_sin_analista) a Campañas, donde se asigna la analista que falta
  // (revisión del 26-oct-2026: «Mis campañas» nunca lista una campaña sin
  // analista). OJO: los dos traen
  // record_id = periodo_id, así que se reconocen ANTES que una incidencia
  // (que también va por record_id).
  // Incremento 3 (29-oct-2026): «Toma devuelta sin monitorista»
  // (comp_toma_sin_monitorista, al Supervisor o a los managers) lleva a
  // Formato del periodo del aviso (record_id), donde se reasigna (V6).
  const esEventoComp = (e?: string | null) =>
    e === 'comp_asignada' || e === 'comp_revision' || e === 'comp_sin_analista' || e === 'comp_toma_sin_monitorista';
  const [vistaComp, setVistaComp] = useState<{
    vista: 'mis' | 'pauta' | 'campanas' | 'formato';
    n: number;
    unidad?: string | null;
    periodo?: number | null;
    bandeja?: 'por_revisar' | null;
    sinAnalista?: boolean;
  } | null>(null);
  const irAComprobaciones = useCallback((evento?: string | null, unidad?: string | null, periodo?: number | null) => {
    setTab('comprobaciones');
    if (evento === 'comp_asignada') setVistaComp((p) => ({ vista: 'mis', n: (p?.n ?? 0) + 1, unidad: unidad ?? null }));
    else if (evento === 'comp_revision')
      setVistaComp((p) => ({
        vista: 'mis',
        n: (p?.n ?? 0) + 1,
        unidad: unidad ?? null,
        periodo: periodo ?? null,
        bandeja: 'por_revisar',
      }));
    else if (evento === 'comp_sin_analista')
      setVistaComp((p) => ({
        vista: 'campanas',
        n: (p?.n ?? 0) + 1,
        unidad: unidad ?? null,
        periodo: periodo ?? null,
        sinAnalista: true,
      }));
    else if (evento === 'comp_toma_sin_monitorista')
      setVistaComp((p) => ({ vista: 'formato', n: (p?.n ?? 0) + 1, unidad: unidad ?? null, periodo: periodo ?? null }));
    // La revisión de tomas de Pauta vive en Comprobaciones (Erik, 23-oct-2026).
    else if (esAvisoDelAnalista(evento)) setVistaComp((p) => ({ vista: 'pauta', n: (p?.n ?? 0) + 1 }));
    setRecargarSignal((n) => n + 1);
    notifs.recargar();
  }, [notifs.recargar]);
  /**
   * Aviso de Comprobaciones tocado con la app cerrada ANTES de que lleguen
   * los roles de la red (revisión 2, regresiones-4): si la copia del
   * teléfono todavía no trae la fila de analista, el menú no tiene la
   * pestaña, el efecto de clavesConRuta la regresa a la de siempre y el
   * aviso se perdía. Se guarda y se atiende al llegar los roles.
   * `desde` = la pestaña en que se dejó a la persona: solo se aplica si
   * sigue ahí (como rutaPendiente; revisión 3, 23-oct-2026).
   */
  const avisoCompPendiente = useRef<{
    evento: string | null;
    unidad: string | null;
    /** Periodo del aviso (comp_revision, comp_sin_analista: record_id). */
    periodo: number | null;
    desde: string;
    hasta: number;
  } | null>(null);

  // Cada aviso se atiende UNA vez (revisión de pantallas, 23-oct-2026): los
  // módulos se desmontan al cambiar de pestaña y, al volver por el menú, su
  // efecto de vistaPedida corría otra vez con el aviso viejo. En
  // Comprobaciones eso cambiaba la unidad (y la guardaba) y forzaba «Mis
  // campañas» en cada regreso. Al salir de la pestaña, el aviso se suelta.
  // Solo al SALIR (23-oct-2026): soltarlo cada vez que la pestaña no era la
  // suya lo borraba al arrancar desde un push (?ir=…): en modo estricto el
  // efecto corre otra vez con la pestaña inicial, después de que el aviso
  // ya la había cambiado, y «Toma por revisar» o «Campaña cerrada» caían en
  // la pestaña de siempre.
  const tabAnterior = useRef(tab);
  useEffect(() => {
    const antes = tabAnterior.current;
    tabAnterior.current = tab;
    if (antes === tab) return;
    if (antes === 'comprobaciones') setVistaComp(null);
    if (antes === 'pauta') setVistaPauta(null);
  }, [tab]);

  /** Eventos cuyo destino es la Bitácora VV (versión por programar / programada). */
  const esEventoBitacora = (e?: string | null) =>
    e === 'vv_version' || e === 'vv_programada' || e === 'vv_campana';

  /** Eventos de Aviso NUC (fuera de línea, en línea). */
  const esEventoNuc = (e?: string | null) => !!e && e.startsWith('nuc_');

  /** Eventos que llevan a Máquinas Biobox (técnico de Op. Bio Box, 30-oct-2026). */
  const esEventoMaquina = (e?: string | null) => e === 'maquina_incidencia' || e === 'ruta_tecnico';

  /**
   * Pestañas con ruta del menú de ESTE usuario ('a|b|c'), al día en cada
   * render (se llena junto al menú, más abajo). Para el destino de los avisos.
   */
  const menuConRutaRef = useRef('');

  /**
   * A dónde lleva un aviso de pauta. "Se te asignó la ruta" (evento 'ruta')
   * va a Mis rutas si el usuario la tiene y no tiene Pauta: sus rutas no son
   * de Ecovallas Impreso (rutas, 5-oct-2026). Lo demás, a Pauta como antes.
   * null = no navegar: el aviso no tiene a dónde llevarlo en su menú.
   */
  const destinoAvisoPauta = (evento?: string | null, mensaje?: string | null): string | null => {
    const claves = menuConRutaRef.current;
    const menu = claves.split('|');
    const tieneMis = menu.includes('mis_rutas');
    const tienePauta = menu.includes('pauta');
    // (rutas, 5-oct-2026, revisión) Quien tiene Pauta Y Mis rutas: el texto
    // del aviso (notificar_ruta_asignada) dice dónde está la ruta. El push
    // no trae el texto: ahí decide el menú, como antes.
    if (evento === 'ruta' && mensaje) {
      if (tieneMis && mensaje.includes('Mis rutas')) return 'mis_rutas';
      if (tienePauta && mensaje.includes('Pauta')) return 'pauta';
    }
    // Sin Pauta en el menú, a Pauta no se le manda con NINGÚN aviso: antes
    // solo se revisaba con 'ruta' o sin evento, y una toma regresada abría
    // Pauta a un técnico o a un monitorista de otra unidad (revisión,
    // 8-oct-2026). Con los roles aún sin cargar (push con la app cerrada y
    // sin copia en el teléfono) va a Pauta y el efecto de clavesConRuta lo
    // corrige. Ese menú no viene vacío: con roles null trae 'dashboard', así
    // que se mira si hay roles y no si hay claves (revisión 3, 23-oct-2026).
    const rolesListos = !!rolesRef.current?.length;
    if (rolesListos && claves && !tienePauta) return tieneMis ? 'mis_rutas' : null;
    return 'pauta';
  };

  /**
   * Pauta RECARGADA (una lista ya abierta enseñaría la toma vieja), o a
   * donde lleve el aviso en su menú. Devuelve la pestaña a la que mandó
   * (null = se quedó donde estaba).
   */
  const irAPautaDirecto = (evento?: string | null): string | null => {
    const destino = destinoAvisoPauta(evento);
    if (destino) setTab(destino);
    if (destino === 'pauta') pedirVistaPauta(evento);
    if (destino === 'mis_rutas') pedirVistaMisRutas('rutas');
    setRecargarSignal((n) => n + 1);
    notifs.recargar();
    return destino;
  };

  /**
   * Lleva un aviso a Comprobaciones y decide si guardarlo para cuando
   * lleguen los roles de la red (avisoCompPendiente; revisión 3,
   * 23-oct-2026):
   *   · roles sin cargar (sin copia en el teléfono): se abre Comprobaciones
   *     y se guarda; al llegar los roles, si no la tiene, va a `alterno`;
   *   · el menú ya la tiene: se abre y NO se guarda. Antes se guardaba igual
   *     y, si la persona se movía antes de que llegaran los roles, la
   *     regresaba a Comprobaciones;
   *   · el menú (de la copia) no la tiene: `alterno` decide y, si la red aún
   *     no confirma los roles, se guarda por si los nuevos sí la traen.
   * `alterno` navega por su cuenta y devuelve la pestaña a la que mandó.
   */
  const avisoAComprobaciones = (
    evento: string | null,
    unidad: string | null,
    alterno: () => string | null,
    periodo: number | null = null
  ) => {
    const hasta = Date.now() + RUTA_PENDIENTE_MS;
    if (!rolesRef.current?.length) {
      irAComprobaciones(evento, unidad, periodo);
      avisoCompPendiente.current = { evento, unidad, periodo, desde: 'comprobaciones', hasta };
      return;
    }
    if (menuConRutaRef.current.split('|').includes('comprobaciones')) {
      avisoCompPendiente.current = null;
      irAComprobaciones(evento, unidad, periodo);
      return;
    }
    const destino = alterno();
    avisoCompPendiente.current =
      tokenRolesOk.current === null ? { evento, unidad, periodo, desde: destino ?? tabRef.current, hasta } : null;
  };

  /** Abre Pauta RECARGADA: una lista ya abierta enseñaría la toma vieja. */
  const irAPauta = useCallback((evento?: string | null) => {
    // Los avisos del analista van a «Tomas de Pauta» en Comprobaciones
    // (Erik, 23-oct-2026) si la tiene en el menú; si no, a Pauta como antes.
    if (esAvisoDelAnalista(evento)) {
      avisoAComprobaciones(evento ?? null, null, () => irAPautaDirecto(evento));
      return;
    }
    irAPautaDirecto(evento);
    // Las de arriba solo leen refs y llaman setState o estas dos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifs.recargar, irAComprobaciones]);

  /** Abre la Bitácora VV recargada: misma razón que irAPauta. */
  const irABitacora = useCallback(() => {
    setTab('bitacora_vv');
    setRecargarSignal((n) => n + 1);
    notifs.recargar();
  }, [notifs.recargar]);

  /** Abre Aviso NUC recargado (29-oct-2026). */
  const irAAvisoNuc = useCallback(() => {
    setTab('aviso_nuc');
    setRecargarSignal((n) => n + 1);
    notifs.recargar();
  }, [notifs.recargar]);

  /**
   * Abre Máquinas Biobox recargado (30-oct-2026): ruta asignada al técnico
   * de Op. Bio Box e incidencia de Digital o TI en una máquina de su ruta.
   * Van sin record_id: el técnico no puede abrir la incidencia de otra área;
   * la ve en la máquina («Ver incidencias»).
   */
  const irABiobox = useCallback(() => {
    setTab('biobox');
    setRecargarSignal((n) => n + 1);
    notifs.recargar();
  }, [notifs.recargar]);

  /**
   * Tocar una notificación push CON la app ya abierta.
   *
   * El service worker enfoca la ventana y manda este mensaje
   * (sw.js → notificationclick). Sin este listener, el postMessage caía al
   * vacío: la app solo pasaba al frente, sin navegar a la incidencia y con
   * la campana desactualizada hasta el siguiente sondeo (25 s).
   */
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.tipo !== 'notificacion-abierta') return;
      // Comprobaciones primero: comp_revision y comp_sin_analista traen
      // record_id = periodo (26-oct-2026) y no son incidencias. La unidad
      // viaja en el aviso (sw.js); sin ella se queda la última unidad usada.
      if (esEventoComp(e.data.evento))
        irAComprobaciones(e.data.evento, e.data.unidad ?? null, periodoDeAviso(e.data.record_id));
      // «Toma devuelta» (29-oct-2026): record_id es la toma, no una incidencia.
      else if (esAvisoTomaDevueltaComp(e.data.evento)) irADevueltasComp();
      else if (e.data.record_id) {
        enfocarDesdePush(e.data.record_id);
        // La tarjeta pudo cambiar desde la última carga: la lista se pone
        // al día (antes lo hacía la recarga completa del SW, 12-nov-2026).
        setRecargarSignal((n) => n + 1);
      } else if (esEventoPauta(e.data.evento)) irAPauta(e.data.evento);
      else if (esEventoBitacora(e.data.evento)) irABitacora();
      else if (esEventoNuc(e.data.evento)) irAAvisoNuc();
      else if (esEventoMaquina(e.data.evento)) irABiobox();
      else notifs.recargar();
      // «Listo» al service worker: ya no recarga la página (sw.js,
      // pedirALaApp). Sin respuesta, la recarga como antes.
      e.ports?.[0]?.postMessage({ ok: true });
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [enfocarDesdePush, irAPauta, irABitacora, irAAvisoNuc, irABiobox, irAComprobaciones, irADevueltasComp, notifs.recargar]);

  /**
   * Tocar una notificación push con la app CERRADA: el SW abre la app con
   * `?record=...` en la URL (no puede hacer postMessage a una ventana que
   * aún no existe). Se lee una vez al montar y se limpia la URL para que un
   * refresh no re-enfoque una incidencia vieja.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const record = params.get('record');
    const ir = params.get('ir');
    if (!record && !ir) return;
    // Se limpia la query SIN apilar. La ruta final (/incidencias, /pauta o
    // /bitacora-vv) la escribe la primera sincronía pestaña → URL, que
    // también reemplaza: el historial queda con UNA entrada, no con la URL
    // del aviso detrás (auditoría primer mes, 24-sep-2026).
    window.history.replaceState(null, '', window.location.pathname);
    // El destino del aviso manda sobre la ruta con que se abrió la app
    // (también sobre la que quedó pendiente de los roles de la red).
    if (record || ir === 'pauta' || ir === 'bitacora' || ir === 'comprobaciones' || ir === 'devueltas_comp' || ir === 'aviso_nuc' || ir === 'biobox') {
      setRutaPedida(null);
      rutaPendiente.current = null;
    }
    if (record) enfocarDesdePush(record);
    // `?ir=pauta`: push de pauta con la app cerrada (toma regresada, por
    // comprobar, ruta asignada) — aterriza directo en su pestaña. Con
    // `&evento=` (sw.js, 22-oct-2026) también elige la pestaña de Pauta
    // (Analista, Indicadores), igual que con la app abierta.
    else if (ir === 'pauta') irAPauta(params.get('evento'));
    // `?ir=bitacora`: push de la Bitácora VV con la app cerrada.
    else if (ir === 'bitacora') irABitacora();
    // `?ir=aviso_nuc`: push de Aviso NUC con la app cerrada (29-oct-2026).
    else if (ir === 'aviso_nuc') irAAvisoNuc();
    // `?ir=biobox`: ruta de técnico o incidencia en su máquina (30-oct-2026).
    else if (ir === 'biobox') irABiobox();
    // `?ir=comprobaciones&evento=comp_asignada&unidad=…`: listo para cuando
    // sw.js lo mande (hoy el clic del push de Comprobaciones abre la portada).
    // Sin la pestaña en el menú de la copia no se mueve: se guarda por si
    // los roles de la red la traen.
    // `&periodo=` (26-oct-2026): «Tomas por revisar» y «Tomas sin analista»
    // abren el periodo del aviso.
    else if (ir === 'comprobaciones')
      avisoAComprobaciones(params.get('evento'), params.get('unidad'), () => null, periodoDeAviso(params.get('periodo')));
    // `?ir=devueltas_comp` (sw.js, 29-oct-2026): «Toma devuelta» (comp_toma)
    // con la app cerrada: Mis rutas › Comprobaciones, chip «Devueltas».
    else if (ir === 'devueltas_comp') irADevueltasComp();
    // Solo al montar: el parámetro llega únicamente en el arranque.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Roles con copia en el teléfono (modo sin señal, 24-sep-2026).
   *
   * Reglas al refrescar:
   *   · con filas → se guardan y se usan;
   *   · [] SIN error y CON sesión real → se borra la copia y SinAcceso,
   *     como siempre;
   *   · sin sesión real → NO se consulta: al volver la red hay hasta ~60 s
   *     en que auth-js aún no renueva el token, la consulta saldría como
   *     anon y la RLS respondería [] SIN ser verdad (mandaría a SinAcceso a
   *     un usuario con permisos);
   *   · error de red (o 401/5xx) → se queda la copia;
   *   · otro error → errRoles, como antes (si hay copia, el menú sigue).
   * Se refresca al montar, cuando auth-js confirma o renueva la sesión
   * (cambia el access_token: TOKEN_REFRESHED) y, si el último intento no
   * salió, al volver la red o la app a primer plano.
   */
  const rolesRef = useRef<UsuarioRol[] | null>(roles);
  rolesRef.current = roles;
  const errRolesRef = useRef('');
  errRolesRef.current = errRoles;
  /** access_token con que salió bien la última consulta (evita repetirla). */
  const tokenRolesOk = useRef<string | null>(null);
  const rolesEnCurso = useRef(false);
  /** Llegó otro disparo mientras corría una consulta: se repite al terminar. */
  const rolesOtraVez = useRef(false);
  /** …y ese disparo pedía saltarse el "ya se consultó con este token". */
  const rolesOtraVezForzar = useRef(false);

  /**
   * `forzar`: vuelve a consultar aunque ya haya salido bien con este mismo
   * token. Un cambio de rol hecho en Usuarios no renueva el token, así que
   * sin esto no se veía hasta recargar la página (Erik, 28-sep-2026).
   */
  const refrescarRoles = useCallback(async (forzar = false): Promise<void> => {
    if (rolesEnCurso.current) {
      rolesOtraVez.current = true;
      if (forzar) rolesOtraVezForzar.current = true;
      return;
    }
    rolesEnCurso.current = true;
    rolesOtraVez.current = false;
    rolesOtraVezForzar.current = false;
    try {
      const hayCopia = !!rolesRef.current && rolesRef.current.length > 0;
      // Sesión REAL: la que auth-js confirma (vigente o ya renovada). Con
      // tope: sin red y con el token vencido getSession tarda ~25 s.
      const r = await conTope(sb.auth.getSession(), TOPE_SESION_MS, null);
      const real = r?.data.session ?? null;
      if (!real || (real.user.email || '').toLowerCase() !== email) {
        if (!hayCopia) {
          // Sin copia y sin sesión confirmada: no hay de dónde sacar el
          // menú. Se avisa y se reintenta solo (online / TOKEN_REFRESHED).
          setErrRoles(
            'Sin señal: no se pudieron cargar tus permisos. Se cargan solos al volver la red.'
          );
          setRoles((prev) => prev ?? []);
          setReady(true);
        }
        return;
      }
      if (!forzar && tokenRolesOk.current === real.access_token) return;

      // Con copia no hace falta insistir: sin reintentos y con tope corto.
      // Sin copia, los reintentos de siempre, pero con un tope para que una
      // señal colgada no deje "Cargando tu perfil…" para siempre.
      // `medio` va porque acota Fijación y Pauta a Impreso (Erik, 8-oct-2026;
      // ver abreModuloEcovallasImpreso).
      const q = sb
        .from('usuario_roles')
        // `zona` (Metro/Foránea, 24-nov-2026) acota validador y técnicos.
        // `subarea` (PPD/SRD/OPC, 30-nov-2026) acota a los técnicos de Digital.
        .select('rol,unidad_negocio,departamento,medio,zona,subarea')
        .ilike('usuario_email', email);
      const { data, error, status } =
        hayCopia || !enLineaAhora()
          ? await q.retry(false).abortSignal(tope(TOPE_ROLES_CON_COPIA_MS))
          : await q.abortSignal(tope(TOPE_ROLES_SIN_COPIA_MS));

      if (error) {
        const transitorio = pareceSinRed(error, status) || status === 401 || status >= 500;
        // Lo último que confirmó la red con este token cuenta como copia
        // (p. ej. "sin roles" en SinAcceso): una falla de un refresco forzado
        // no debe cambiarlo por el menú de emergencia.
        const confirmado = tokenRolesOk.current === real.access_token;
        // Que 'online' / primer plano puedan volver a consultar.
        tokenRolesOk.current = null;
        if ((hayCopia || confirmado) && transitorio) return; // se queda lo que había
        // Distinguir "falló la consulta" de "no tiene roles": si no, un error
        // de red o RLS se ve como "no tienes rol asignado" y manda al usuario
        // a pedir un alta que no necesita.
        setErrRoles(
          transitorio
            ? 'Sin señal: no se pudieron cargar tus permisos. Se cargan solos al volver la red.'
            : 'usuario_roles: ' + error.message
        );
        setRoles((prev) => (prev && prev.length ? prev : []));
        setReady(true);
        return;
      }

      const filas = (data as UsuarioRol[]) || [];
      tokenRolesOk.current = real.access_token;
      if (filas.length) guardarRoles(email, filas);
      else borrarRolesGuardados(email);
      // Si se estaba con el menú de emergencia (falló sin copia), la ruta de
      // arranque se vuelve a resolver con el menú de verdad: la URL no se
      // tocó mientras tanto. Con copia NO: movería al usuario de pestaña.
      if (!rolesRef.current || rolesRef.current.length === 0) setRutaResuelta(false);
      setErrRoles('');
      setRoles((prev) => (mismosRoles(prev, filas) ? prev : filas));
      setReady(true);
      // En el MISMO render que los roles nuevos: ahí se decide la ruta que
      // la copia no tenía (ver rutaPendiente).
      setRolesDeRed(true);
    } finally {
      rolesEnCurso.current = false;
      if (rolesOtraVez.current) {
        const otraForzada = rolesOtraVezForzar.current;
        rolesOtraVez.current = false;
        rolesOtraVezForzar.current = false;
        window.setTimeout(() => void refrescarRolesRef.current(otraForzada), 0);
      }
    }
  }, [email]);
  const refrescarRolesRef = useRef(refrescarRoles);
  refrescarRolesRef.current = refrescarRoles;

  // Al montar y cada vez que auth-js confirma o renueva la sesión.
  useEffect(() => {
    void refrescarRoles();
  }, [refrescarRoles, session.access_token, verificada]);

  // Un cambio de rol no cambia el token: al volver a la app (foco o primer
  // plano) y cada 10 min con la app a la vista se vuelven a pedir, a lo más
  // una vez por minuto; ↻ los pide siempre (Erik, 28-sep-2026).
  useEffect(() => {
    // Desde ya: al montar ya salió la consulta de siempre.
    let ultima = Date.now();
    const revisar = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - ultima < 60 * 1000) return;
      ultima = Date.now();
      void refrescarRoles(true);
    };
    window.addEventListener('focus', revisar);
    document.addEventListener('visibilitychange', revisar);
    const t = window.setInterval(revisar, 10 * 60 * 1000);
    return () => {
      window.removeEventListener('focus', revisar);
      document.removeEventListener('visibilitychange', revisar);
      window.clearInterval(t);
    };
  }, [refrescarRoles]);

  // Si el último intento no salió: al volver la red o la app al frente.
  useEffect(() => {
    const reintentar = () => {
      if (document.visibilityState !== 'visible') return;
      if (tokenRolesOk.current && !errRolesRef.current) return;
      void refrescarRoles();
    };
    window.addEventListener('online', reintentar);
    document.addEventListener('visibilitychange', reintentar);
    return () => {
      window.removeEventListener('online', reintentar);
      document.removeEventListener('visibilitychange', reintentar);
    };
  }, [refrescarRoles]);

  /**
   * Derivados de los roles con identidad ESTABLE (app pasmada sin señal,
   * 24-sep-2026). Eran arreglos nuevos en cada render de Main: cada
   * setNuevaAbierta, aviso o badge rehacía en IncidenciasView la bandeja,
   * las alertas de SLA y las 150 tarjetas (60-75 ms en escritorio, varias
   * veces más en iPhone). La llave es TEXTO y no el arreglo `roles`: roles
   * también se arma con updaters (`prev ?? []`), y un updater re-aplicado
   * da un arreglo nuevo con el mismo contenido.
   */
  const firmaRoles = JSON.stringify(roles ?? null);
  const misRoles = useMemo(
    () => [...new Set((roles || []).map((r) => r.rol))] as string[],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firmaRoles]
  );
  // El área de pertenencia primero: misDep[0] es el area_reportante de lo
  // que levanta (ver departamentosDelUsuario).
  const misDep = useMemo(
    () => departamentosDelUsuario(roles || []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firmaRoles]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rolesDetalle = useMemo(() => roles || [], [firmaRoles]);
  const role = ROLE_PRIORITY.find((r) => misRoles.includes(r)) || 'viewer';

  /**
   * ¿SOLO monitorista? Entonces su app es Pauta y Monitoreo y nada más:
   * ni indicadores ni bandejas — el monitoreo va separado de la
   * reparación (Erik, 21-sep-2026). Si además tiene otro rol, ese rol
   * abre lo suyo con normalidad.
   */
  const esMonitoristaPuro =
    misRoles.length > 0 && misRoles.every((r) => r === 'monitorista');

  /**
   * Mismo criterio para la dupla de la Bitácora VV: si SOLO es comercial
   * y/o pautas, los indicadores de reparación no son su mundo — su app
   * empieza en la bitácora.
   */
  const esBitacoraPuro =
    misRoles.length > 0 &&
    misRoles.every((r) => r === 'comercial' || r === 'pautas');

  /**
   * Lo mismo para el equipo de Comprobaciones: analista y/o supervisor y
   * nada más (antes solo analista, 20-oct-2026). Con el rol supervisor
   * (23-oct-2026) Victor dejaba de ser «analista puro» y habría visto
   * Indicadores, que mide reparación: por eso cuentan los dos.
   */
  const esEquipoCompPuro =
    misRoles.length > 0 && misRoles.every((r) => r === 'analista' || r === 'supervisor');

  /**
   * Fijación Externa y Pauta y Monitoreo son operación de Ecovallas
   * IMPRESO: los abre quien tiene el rol del módulo en una fila de esa
   * unidad cuyo medio no lo excluya (ver abreModuloEcovallasImpreso).
   * (Subió de lugar con Mis rutas, 5-oct-2026: la pestaña de inicio del
   * monitorista depende de vePauta.)
   */
  const veFijacionExterna = abreModuloEcovallasImpreso(rolesDetalle, ROLES_FIJACION_EXTERNA);
  const vePauta = abreModuloEcovallasImpreso(rolesDetalle, ROLES_PAUTA);
  /**
   * Comprobaciones (23-oct-2026): supervisor, analista o coordinador con
   * una fila de Ecovallas (Digital), Biobox o Vía Verde; el manager, todo.
   * Rol y unidad de la MISMA fila (unidadesComprobaciones, espejo de
   * comp_mis_unidades en la base).
   */
  const veComprobaciones = abreComprobaciones(rolesDetalle);
  /**
   * Mis rutas › Comprobaciones (fase 3, 26-oct-2026): monitorista con una
   * fila de Ecovallas (Digital), Biobox o Vía Verde, o el manager. La misma
   * regla que comp_mis_unidades(array['monitorista']), con la que
   * comp_mis_tomas decide a quién contestar.
   */
  const veCompMonitorista = useMemo(
    () => unidadesComprobaciones(rolesDetalle, ['monitorista']).size > 0,
    [rolesDetalle]
  );

  /**
   * Su pestaña de inicio es la suya, no un dashboard que no ve. También es
   * a donde cae una ruta que el usuario no tiene en su menú.
   *
   * Antes era un efecto que, con los roles ya cargados, cambiaba
   * 'dashboard' por 'pauta'/'bitacora_vv'. Ahora lo aplica la resolución de
   * la ruta (más abajo, junto al menú) en el MISMO render en que llegan los
   * roles: una ruta válida pedida por URL (p. ej. /biobox) no se pisa, y el
   * monitorista ya no monta un instante Indicadores —que además pediría su
   * chunk— antes de saltar a Pauta (auditoría primer mes, 24-sep-2026).
   */
  // Monitorista puro: Pauta sigue siendo su inicio; si no tiene Ecovallas
  // Impreso (Pauta no está en su menú), Mis rutas (rutas, 5-oct-2026).
  const tabDeSiempre = esMonitoristaPuro
    ? vePauta
      ? 'pauta'
      : 'mis_rutas'
    : esBitacoraPuro
      ? 'bitacora_vv'
      : // El equipo de Comprobaciones (analista y Supervisor) abre en
        // Comprobaciones: desde el 23-oct-2026 ahí también vive la revisión
        // de las tomas de Pauta («Tomas de Pauta»). Sin ella, en Pauta; si
        // tampoco, en Indicadores.
        esEquipoCompPuro && veComprobaciones
        ? 'comprobaciones'
        : esEquipoCompPuro && vePauta
          ? 'pauta'
          : 'dashboard';
  const nombre =
    (session.user.user_metadata?.name as string) || email.split('@')[0];

  // manager es comodín: puede lo que puede cualquier otro rol.
  const has = (r: string) => misRoles.includes(r) || misRoles.includes('manager');
  /**
   * Analista sin otro rol de Pauta (Erik, 24-oct-2026: el analista «es solo
   * de revisión»): en Pauta y Monitoreo no registra tomas ni sube fotos.
   */
  const soloRevisaPauta =
    misRoles.includes('analista') &&
    !misRoles.some((r) => r === 'manager' || r === 'coordinador' || r === 'monitorista' || r === 'fijador');
  /**
   * Equipos (15-oct-2026): historial de equipos de Digital. Lo ven los
   * técnicos de Digital, coordinador, manager y consulta (Erik).
   */
  const veEquipos =
    has('coordinador') ||
    has('viewer') ||
    rolesDetalle.some(
      (r) => r.rol === 'reparacion' && (r.departamento || '').trim().toLowerCase() === 'digital'
    );

  /**
   * Aviso NUC (29-oct-2026): unidades cuyo tablero ve (vacío = no lo ve) y
   * su contador del menú (pendientesNuc): a quien recibe los avisos, las
   * fuera de línea de sus unidades; a Digital, todas. Se cuenta cada 2 min
   * con la app a la vista y al volver de un aviso. Desde el 4-nov-2026 entran
   * Ecovallas y Vía Verde, y las unidades a las que el manager agregó a esta
   * persona a mano (nuc_avisos_extra; si falla, solo cuentan sus roles).
   */
  const [extrasNuc, setExtrasNuc] = useState<string[]>([]);
  useEffect(() => {
    let vivo = true;
    void sb.from('nuc_avisos_extra').select('unidad_negocio').eq('usuario_email', email)
      .then(({ data, error }) => {
        if (vivo && !error) setExtrasNuc(((data || []) as { unidad_negocio: string }[]).map((x) => x.unidad_negocio));
      });
    return () => { vivo = false; };
  }, [email]);
  const unidadesNuc = useMemo(() => unidadesAvisoNuc(rolesDetalle, extrasNuc), [rolesDetalle, extrasNuc]);
  const [pendientesNucMenu, setPendientesNucMenu] = useState(0);
  useEffect(() => {
    if (!unidadesNuc.length) {
      setPendientesNucMenu(0);
      return;
    }
    let vivo = true;
    const contar = async () => {
      if (document.visibilityState !== 'visible') return;
      const { data, error } = await sb
        .from('nuc_avisos')
        .select('estado,unidad_negocio')
        .neq('estado', 'en_linea');
      // Si falla (p. ej. la tabla aún no existe) el menú queda sin número.
      if (vivo && !error) setPendientesNucMenu(pendientesNuc(data || [], rolesDetalle, extrasNuc));
    };
    void contar();
    const id = window.setInterval(() => void contar(), 2 * 60 * 1000);
    document.addEventListener('visibilitychange', contar);
    return () => {
      vivo = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', contar);
    };
  }, [unidadesNuc, rolesDetalle, extrasNuc, recargarSignal]);

  /**
   * Unidades del usuario, para acotar módulos y filtros. Una fila sin
   * unidad (= todas), el manager o el viewer abren la lista completa.
   */
  // La fila de supervisor sin unidad (Victor, «todas») solo abre
  // Comprobaciones: no cuenta para la copia del inventario ni para Biobox
  // (revisión de pantallas, 23-oct-2026); si no, su iPhone bajaba el
  // inventario de todas las unidades para módulos que no usa.
  // El viewer ya no abre todas por ser viewer (Erik, 10-nov-2026): solo si su
  // fila de viewer es sin unidad, como cualquier otro rol.
  const tieneTodasLasUnidades =
    misRoles.includes('manager') ||
    (roles || []).some((r) => !r.unidad_negocio && r.rol !== 'supervisor');
  // Misma llave que misRoles (ver firmaRoles): la lista filtrada era nueva
  // en cada render.
  const misUnidades = useMemo(
    () =>
      tieneTodasLasUnidades
        ? UNIDADES
        : UNIDADES.filter((u) =>
            (roles || []).some(
              (r) => (r.unidad_negocio || '').toLowerCase() === u.toLowerCase()
            )
          ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firmaRoles]
  );

  /**
   * Copias de datos en el teléfono (inventario, catálogos, árbol Digital…)
   * para buscar sitios, validar y reparar sin señal (modo sin señal,
   * 24-sep-2026; src/lib/datosLocales.ts). Arranca en cuanto hay roles —de
   * la copia o de la red— y se detiene al salir o cambiar de usuario o de
   * unidades. null = todas las unidades. Ella misma decide cuándo bajar
   * (con red y sesión real, solo lo que esté viejo).
   */
  const conAcceso = ready && !!roles && roles.length > 0;
  const unidadesSync = tieneTodasLasUnidades ? '*' : misUnidades.join('|');
  useEffect(() => {
    if (!conAcceso) return;
    pedirAlmacenamientoPersistente();
    let detener: (() => void) | null = null;
    try {
      detener = iniciarSincronizacion({
        email,
        unidades: unidadesSync === '*' ? null : unidadesSync ? unidadesSync.split('|') : [],
      });
    } catch (e) {
      // Una copia que no arranca no debe tumbar la app: se trabaja con red.
      console.error('[datosLocales] no arrancó la sincronización:', e);
    }
    return () => {
      try {
        detener?.();
      } catch {
        /* nada que detener */
      }
    };
  }, [conAcceso, email, unidadesSync]);

  // Días de uso para la pestaña Actividad (13-nov-2026): marca al abrir y
  // cada 15 minutos mientras la app está a la vista.
  useEffect(() => {
    if (!conAcceso) return;
    return iniciarMarcaActividad();
  }, [conAcceso, email]);

  /**
   * Máquinas Biobox: técnicos y coordinadores de Op. Bio Box, coordinadores
   * de Biobox sin área y el manager (Erik, 6-nov-2026). Antes bastaba una
   * fila sin unidad y un técnico de Digital de todas las unidades lo veía.
   * Rol, unidad y área de la MISMA fila (abreMaquinasBiobox).
   */
  const veMaquinasBiobox = abreMaquinasBiobox(rolesDetalle);
  const veReportesApp = abreReportesAppBiobox(rolesDetalle);

  /**
   * Viewer = Consulta (Erik, 3 y 10-nov-2026): mira los módulos de operación
   * de SU unidad (rol y unidad de la MISMA fila; fila sin unidad = todas),
   * sin ninguna acción que escriba. No entra a Pauta VV ni a Comprobaciones
   * (datos comerciales y de personas que no necesita), ni a Usuarios o
   * BioGuard. Si además tiene un rol que trabaja en un módulo, ahí manda ese
   * rol. La base aplica la misma regla (viewer_de en la migración del 10-nov).
   */
  const filasViewer = rolesDetalle.filter((r) => r.rol === 'viewer');
  const esConsulta = filasViewer.length > 0;
  const consultaEcovallasImpreso = esConsulta && abreModuloEcovallasImpreso(filasViewer, ['viewer']);
  const consultaBiobox = filasViewer.some(
    (r) => !(r.unidad_negocio || '').trim() || /^biobox/i.test((r.unidad_negocio || '').trim())
  );
  const gestionaRutas = has('manager') || has('coordinador');

  /**
   * LA confirmación de salir vive AQUÍ, una sola vez, y los dos botones que
   * cierran sesión —el del menú del avatar y el de la barra de escritorio—
   * llaman a esta misma función.
   *
   * La primera versión puso el confirm dentro de MenuUsuario, y el botón de
   * escritorio quedó sin él: mismo texto, mismo icono, distinta conducta
   * según por dónde salieras (lo cachó Erik, 29-ago-2026). Cuando una
   * conducta tiene que ser idéntica en dos lugares, no se copia — se
   * centraliza, y el gemelo no puede volver a divergir.
   *
   * La pantalla de "sin acceso" NO usa esto a propósito: ahí cerrar sesión
   * es la salida esperada y preguntarlo solo estorbaría.
   *
   * SIN SEÑAL (modo sin señal, 24-sep-2026):
   *   · Si hay envíos o acciones en cola, el aviso dice que se quedan en el
   *     teléfono y se mandan al volver a entrar con ESTA cuenta (la cola es
   *     por correo; con otra cuenta no salen).
   *   · Con el token vencido y sin red, auth-js no cierra nada: signOut
   *     devuelve el error de la renovación fallida (o tarda ~25 s) y el
   *     usuario creía haber salido. Ahora, si falla o no contesta a tiempo,
   *     se borra la sesión del teléfono a mano y se va al Login. Con la
   *     sesión sin confirmar, directo a mano, sin signOut (ver abajo).
   *   · Se borran la copia de roles y la lista guardada de esta cuenta
   *     (teléfonos compartidos). La cola NO: se manda al volver a entrar.
   */
  const salir = async () => {
    // Lo pendiente de ESTA cuenta, con tope: una IndexedDB colgada no debe
    // trabar el botón.
    const contar = async () => {
      const [envios, acciones, tomas, tomasComp] = await Promise.all([
        listarPendientes(email).then((l) => l.length).catch(() => 0),
        accionesPendientes(email).then((l) => l.length).catch(() => 0),
        // Las fotos de las tomas de Pauta en cola (22-oct-2026).
        hayTomasPendientes(email).catch(() => 0),
        // Y las de Comprobaciones (fase 3, incremento 2, 26-oct-2026).
        hayTomasCompPendientes(email).catch(() => 0),
      ]);
      return envios + acciones + tomas + tomasComp;
    };
    const pendientes = await conTope(contar(), 2000, -1);
    const enRiesgo = (() => {
      try {
        return hayEnviosEnRiesgo();
      } catch {
        return false;
      }
    })();
    let texto = '¿Deseas salir de la app?';
    if (pendientes !== 0 || enRiesgo) {
      const cuantos =
        pendientes > 0
          ? `Tienes ${pendientes === 1 ? '1 envío pendiente' : `${pendientes} envíos pendientes`} en este teléfono.`
          : 'Puede que tengas envíos pendientes en este teléfono.';
      texto =
        `${cuantos} Se quedan guardados y se mandan solos cuando vuelvas a entrar con esta cuenta (${email}).` +
        (enRiesgo
          ? '\n\nOjo: uno se está enviando ahora o no cupo en el teléfono; si cierras la app se puede perder.'
          : '') +
        '\n\n¿Salir de todos modos?';
    }
    if (!confirm(texto)) return;
    // Los avisos de esta cuenta dejan de llegar a este teléfono (Erik,
    // 12-nov-2026): antes seguían llegando aunque entrara otra persona. Con
    // la sesión todavía viva y con tope: nunca traba la salida. Al volver a
    // entrar con esta cuenta se reactivan solos (usePush).
    await bajaAlSalir(email);
    borrarRolesGuardados(email);
    void borrarListaLocal(email);
    // Las copias de los chats también son de esta cuenta (teléfono compartido).
    void borrarChatsLocal(email);
    // Sin sesión confirmada NO se llama signOut() (revisión sin señal,
    // 24-sep-2026): la inicialización de auth-js puede seguir reintentando
    // renovar el token sin red (~25-60 s) y signOut la espera. Colgado tras
    // el tope, corría al terminar la inicialización, leía la sesión que
    // hubiera ENTONCES —la de quien acabara de entrar en este teléfono— y
    // la revocaba en el servidor con scope global. Aquí se sale solo en el
    // teléfono: la renovación vieja la descarta auth-js al ver la clave
    // borrada, y la que se cuele la cierra salidaForzada. Con la sesión
    // confirmada la inicialización ya terminó y signOut lee la de ESTA
    // cuenta al empezar; si el servidor tarda más del tope, lo colgado a lo
    // más cierra en este teléfono una sesión abierta en ese rato (no revoca
    // otra cuenta).
    const resultado = verificada
      ? await conTope(
          sb.auth.signOut().then(({ error }) => (error ? 'error' : 'ok')),
          TOPE_SALIR_MS,
          'tope' as const
        )
      : ('local' as const);
    if (resultado !== 'ok') {
      borrarSesionGuardada();
      onSalidaForzada();
    }
    // Otra vez ya fuera de Main: al desmontarse, IncidenciasView escribe la
    // copia que tuviera pendiente y la volvería a dejar.
    setTimeout(() => {
      void borrarListaLocal(email);
      void borrarChatsLocal(email);
    }, 2000);
  };

  const esTabIncidencias = tab === 'bandeja' || tab === 'todas';

  const nav: NavItem[] = [
    has('reportante') && {
      k: 'nueva',
      ic: '➕',
      // «Nueva» solo confundía (Erik, 20-nov-2026); en la barra del celular
      // no cabe completo y dice «Reportar» (CORTOS en IconoNav).
      t: 'Nueva incidencia',
      grupo: 'incidencias',
      action: () => {
        // Si no estamos en una pestaña de incidencias hay que ir a una:
        // el modal lo renderiza IncidenciasView (es quien sabe insertar).
        if (!esTabIncidencias) setTab('todas');
        // Ya en Incidencias no hay cambio de pestaña y no se apilaba nada:
        // si esa era la ÚNICA entrada del documento (app abierta por un
        // push, o recargada en /incidencias), Atrás cerraba la app —o
        // volvía al documento anterior— sin pasar por la protección de
        // onPop, y el alta en memoria se perdía. Una entrada propia,
        // apilada con el toque del usuario, deja debajo otra del MISMO
        // documento (revisión primer mes, 24-sep-2026).
        else if (!nuevaAbierta)
          window.history.pushState({ alta: MARCA_ALTA }, '', window.location.pathname);
        setNuevaAbierta(true);
        // Cada toque cambia la llave del ErrorBoundary: si el vigía cortó el
        // alta (AppPasmada), `nuevaAbierta` seguía en true y "+ Nueva" ya no
        // hacía nada mientras estaba el aviso de error (verificación del
        // blindaje, 24-sep-2026).
        setToquesNueva((n) => n + 1);
      },
    },
    (has('validador') || has('reparacion') || has('reportante')) && {
      k: 'bandeja',
      ic: '📥',
      // Para quien ACCIONA (validador/técnico) la bandeja es su lista de
      // trabajo y así se llama: "Mis pendientes" — lo cerrado se consulta
      // en Incidencias. El reportante puro conserva "Mi bandeja": la suya
      // enseña TODAS sus capturas, no solo lo accionable (Erik, ago-2026).
      t:
        has('validador') || has('reparacion')
          ? 'Mis pendientes'
          : 'Mi bandeja',
      badge: bandejaCount,
      grupo: 'incidencias',
    },
    // El técnico también entra a Incidencias: ahí vive su HISTORIAL — las
    // reparadas y cerradas de sus áreas, que la bandeja de pendientes ya no
    // enseña. Sin esto, al cerrar una orden la perdía de vista para siempre.
    // El viewer también: consulta pura sin hurgar KPI por KPI (Erik, 2-sep-2026).
    (has('manager') ||
      has('validador') ||
      has('coordinador') ||
      has('reparacion') ||
      has('viewer')) && {
      k: 'todas',
      ic: '🗂️',
      t: 'Incidencias',
      grupo: 'incidencias',
    },
    // Reportes de la app Biobox (9-nov-2026): validadora, coordinadores,
    // Consulta y técnicos de TI (solo ven) de Biobox y Biobox Perú, por unidad
    // (ver abreReportesAppBiobox).
    veReportesApp && {
      k: 'reportes_app',
      ic: '📲',
      t: 'Reportes App Biobox',
      grupo: 'incidencias',
    },
    // Indicadores no es del monitorista puro ni de comercial/pautas puros:
    // mide reparación y carga de áreas, trabajo que no es el suyo.
    // El equipo de Comprobaciones tampoco, SALVO que no abra ni
    // Comprobaciones ni Pauta (p. ej. supervisor o analista en Biobox Perú):
    // sin esto se quedaba con la barra vacía (revisión 2, regresiones-6).
    !esMonitoristaPuro &&
      !esBitacoraPuro &&
      !(esEquipoCompPuro && (veComprobaciones || vePauta)) && {
        k: 'dashboard',
        ic: '📊',
        t: 'Indicadores',
        grupo: 'indicadores',
      },
    // Disponibilidad (desde el 19-oct-2026 se llama «Inventario») nació para comercial cuando aún no tenía rol propio;
    // desde el 22-sep-2026 el rol `comercial` existe (Bitácora VV) y entra
    // por derecho propio. Viewer sigue: es el rol de quien solo consulta.
    (has('manager') || has('coordinador') || has('comercial') || has('viewer')) && {
      k: 'disponibilidad',
      ic: '🔎',
      t: 'Inventario',
      grupo: 'comercial',
    },
    // Bitácora de Vía Verde: comercial captura campañas y cambios de
    // versión; pautas los programa. Sustituye el Excel "BITACORA <MES>"
    // que viajaba por correo (Erik, 22-sep-2026).
    (has('manager') || has('comercial') || has('pautas')) && {
      k: 'bitacora_vv',
      ic: '🛣️',
      // Antes «Bitácora VV»; Erik la renombró el 19-oct-2026 al sumarle la
      // disponibilidad (el título al entrar es «Disponibilidad y Pauta VV»).
      t: 'Pauta VV',
      grupo: 'comercial',
    },
    // Fijación Externa es operación de Ecovallas Impreso. El coordinador
    // ya no la ve: gestiona pauta y rutas, la fijación es de los técnicos
    // (Erik, 21-sep-2026). El rol tiene que ser de Ecovallas Impreso, no
    // de otra unidad (veFijacionExterna, 8-oct-2026).
    (veFijacionExterna || consultaEcovallasImpreso) && {
      k: 'fijacion_externa',
      ic: '📎',
      t: 'Fijación Externa',
      grupo: 'campo',
    },
    (gestionaRutas || esConsulta) && {
      k: 'rutas',
      ic: '🗺️',
      t: 'Rutas de Operación',
      grupo: 'campo',
    },
    // Trabajo de campo sobre la pauta: del MONITORISTA (rol propio desde
    // el 21-sep-2026) y del fijador, que recorre las mismas rutas. El
    // técnico de reparación YA NO la ve: su trabajo es otro y mezclarlos
    // empalmaba funciones (antes se le daba 'reparacion' al monitorista
    // por no existir su rol). Pauta y Monitoreo es de Ecovallas Impreso: un
    // monitorista o coordinador de otra unidad no la ve aunque tenga otro
    // rol en Ecovallas (vePauta, 8-oct-2026).
    (vePauta || consultaEcovallasImpreso) && {
      k: 'pauta',
      ic: '📋',
      t: 'Pauta y Monitoreo',
      grupo: 'campo',
    },
    // Comprobaciones (fase 2, 23-oct-2026): Supervisor, manager y analistas
    // de Ecovallas Digital, Biobox y Vía Verde, más «Tomas de Pauta» (la
    // revisión del analista de Pauta). El coordinador ya no (Erik, 23-oct).
    veComprobaciones && {
      k: 'comprobaciones',
      ic: '📑',
      t: 'Comprobaciones',
      grupo: 'campo',
    },
    // Mis rutas (rutas, 5-oct-2026): las rutas asignadas al monitorista que
    // NO son de Ecovallas Impreso (Biobox, Vía Verde, pantallas…), con mapa,
    // "Marcar visita" sin señal y "Levantar incidencia". El manager la ve
    // para probar (has() lo deja pasar).
    has('monitorista') && {
      k: 'mis_rutas',
      ic: '🧭',
      t: 'Mis rutas',
      grupo: 'campo',
    },
    // Revisión de máquinas Biobox: solo Op. Bio Box (ver veMaquinasBiobox).
    // La consulta de Biobox la ve en solo lectura (10-nov-2026).
    (veMaquinasBiobox || consultaBiobox) && {
        k: 'biobox',
        ic: '♻️',
        t: 'Máquinas Biobox',
        grupo: 'campo',
      },
    // Usuarios NO usa has(): solo el manager real, no por comodín.
    // La RLS (ur_manager_all / usr_write) exige manager de todos modos.
    // Historial de los equipos que se cambian en Digital (15-oct-2026).
    veEquipos && { k: 'equipos', ic: '🖥️', t: 'Equipos', grupo: 'campo' },
    // NUC fuera de línea en máquinas Biobox: Digital lo revisa y lo pone en
    // línea; Op. Bio Box y el validador se enteran (29-oct-2026).
    unidadesNuc.length > 0 && {
      k: 'aviso_nuc',
      ic: '📡',
      t: 'Aviso NUC',
      badge: pendientesNucMenu,
      grupo: 'campo',
    },
    misRoles.includes('manager') && { k: 'usuarios', ic: '👥', t: 'Usuarios', grupo: 'admin' },
    // Actividad del equipo (13-nov-2026): el coordinador ve quién de su
    // unidad y su área usa la app. El manager la tiene dentro de Usuarios.
    !misRoles.includes('manager') &&
      misRoles.includes('coordinador') && { k: 'actividad', ic: '📈', t: 'Actividad', grupo: 'admin' },
    // BioGuard es otra app (de Biobox): aquí solo es un enlace que se abre en
    // otra pestaña. Lo ven el manager y quien pertenece al área SRD (Erik,
    // 20-oct-2026). Sin ruta propia: es `action`, como "Nueva".
    (misRoles.includes('manager') || misDep.includes('SRD')) && {
      k: 'bioguard',
      ic: '🛡️',
      t: 'BioGuard',
      grupo: 'admin',
      action: () => {
        window.open(URL_BIOGUARD, '_blank', 'noopener,noreferrer');
      },
    },
  ].filter(Boolean) as NavItem[];

  // ---- Rutas por URL (auditoría primer mes, 24-sep-2026) ----------------

  /** Pestañas del menú de ESTE usuario que tienen ruta. Solo esas abre una URL. */
  const tabsConRuta = nav
    .filter((n) => !n.action && RUTA_DE_TAB[n.k])
    .map((n) => n.k);
  // Texto estable para las dependencias: `nav` es un arreglo nuevo en cada render.
  const clavesConRuta = tabsConRuta.join('|');
  // Para el destino de los avisos (destinoAvisoPauta; rutas, 5-oct-2026).
  menuConRutaRef.current = clavesConRuta;

  /**
   * Resolución de la ruta de arranque, en el MISMO render en que llegan los
   * roles (patrón de React "ajustar estado al renderizar"): React descarta
   * este render y repinta con la pestaña buena antes de mostrar nada, así
   * que nunca se monta —ni se descarga— un módulo que no toca.
   *   · Ruta que el usuario TIENE en su menú → esa pestaña.
   *   · Si no, la de siempre; pero si un aviso push ya eligió pestaña antes
   *     de que cargaran los roles (?record= → 'todas'), esa se respeta.
   * Cerrar sesión y volver a entrar remonta Main: la ruta actual se vuelve
   * a leer y, si es válida para la cuenta nueva, se respeta.
   */
  if (ready && !rutaResuelta) {
    setRutaResuelta(true);
    if (rutaPedida && tabsConRuta.includes(rutaPedida)) {
      setTab(rutaPedida);
      rutaPendiente.current = null;
    } else {
      setTab((t) => (t === 'dashboard' ? tabDeSiempre : t));
      // Resuelta con roles que la red aún no confirma (la copia): la pedida
      // se vuelve a probar cuando lleguen (revisión sin señal, 24-sep-2026).
      rutaPendiente.current =
        rutaPedida && tokenRolesOk.current === null
          ? {
              tab: rutaPedida,
              desde: tab === 'dashboard' ? tabDeSiempre : tab,
              hasta: Date.now() + RUTA_PENDIENTE_MS,
            }
          : null;
    }
  }

  /**
   * La URL solo se toca con menú de verdad. En "Falta darte acceso" o si
   * falló la consulta de roles se deja como llegó: al recargar (o cuando le
   * den acceso) el enlace /pauta sigue abriendo Pauta. Con los roles de la
   * copia del teléfono el menú SÍ es de verdad, aunque el refresco haya
   * fallado (modo sin señal, 24-sep-2026): ahí roles no viene vacío.
   */
  const rutasActivas = conAcceso;

  /**
   * Los roles refrescados pueden quitar una pestaña que la copia del
   * teléfono sí tenía (le cambiaron el rol mientras tanto): si la que está
   * a la vista ya no es de su menú, a la de siempre. Incidencias no se toca:
   * "Nueva" lleva al reportante puro a 'todas' aunque no esté en su menú.
   * También al cambiar de pestaña: un aviso no debe dejar montado un módulo
   * que el menú no ofrece (revisión, 8-oct-2026). Los demás caminos (menú,
   * URL, Atrás) ya llegan validados, así que esto no los toca.
   */
  useEffect(() => {
    if (!rutaResuelta || !rutasActivas) return;
    if (tab === 'bandeja' || tab === 'todas' || !RUTA_DE_TAB[tab]) return;
    if (!clavesConRuta.split('|').includes(tab)) setTab(tabDeSiempre);
    // tabDeSiempre se deriva de los mismos roles que clavesConRuta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clavesConRuta, tab]);

  /**
   * Primera respuesta buena de usuario_roles: la ruta que la copia no tenía
   * se abre si ahora SÍ está en el menú, el usuario sigue en la pestaña en
   * que lo dejó la resolución y no ha pasado RUTA_PENDIENTE_MS. Se usa o se
   * descarta una sola vez (revisión sin señal, 24-sep-2026). Va DESPUÉS del
   * efecto de arriba: si ese manda a la de siempre, este gana. La URL se
   * REEMPLAZA, como si el enlace hubiera abierto así desde el principio.
   */
  useEffect(() => {
    const p = rutaPendiente.current;
    if (!rolesDeRed || !p) return;
    rutaPendiente.current = null;
    if (Date.now() > p.hasta || tab !== p.desde || tab === p.tab) return;
    if (!rutasActivas || !clavesConRuta.split('|').includes(p.tab)) return;
    modoHistorial.current = 'reemplazar';
    setTab(p.tab);
    // Solo al llegar los roles de la red.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolesDeRed]);

  // El aviso de Comprobaciones que llegó antes que los roles (ver
  // avisoCompPendiente): una sola vez, dentro de RUTA_PENDIENTE_MS y solo si
  // la persona sigue en la pestaña en que se le dejó (revisión 3,
  // 23-oct-2026: antes la sacaba de donde se hubiera ido). Si ahora tiene
  // Comprobaciones, ahí; si se le abrió a ciegas (roles sin cargar) y no la
  // tiene, los avisos de Pauta van a Pauta como antes del 23-oct-2026 y no a
  // la de siempre (el efecto de clavesConRuta corre antes; esto gana).
  useEffect(() => {
    const a = avisoCompPendiente.current;
    if (!rolesDeRed || !a) return;
    avisoCompPendiente.current = null;
    if (Date.now() > a.hasta || tab !== a.desde) return;
    if (clavesConRuta.split('|').includes('comprobaciones')) {
      if (tab !== 'comprobaciones') irAComprobaciones(a.evento, a.unidad, a.periodo);
    } else if (tab === 'comprobaciones' && esAvisoDelAnalista(a.evento)) {
      irAPautaDirecto(a.evento);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolesDeRed, clavesConRuta]);

  // Refs para el manejador de popstate, que vive fuera del ciclo de render.
  // El alta solo cuenta como abierta si se VE: `nuevaAbierta` puede quedarse
  // en true si se salió de Incidencias por la campana con el alta abierta, y
  // entonces bloquearía el Atrás en un módulo sin alta a la vista.
  const tabActual = useRef(tab);
  const altaVisible = useRef(false);
  useEffect(() => {
    tabActual.current = tab;
    altaVisible.current = nuevaAbierta && esTabIncidencias;
  }, [tab, nuevaAbierta, esTabIncidencias]);
  /** El siguiente popstate es el history.back() de cerrarNueva: se ignora. */
  const ignorarPop = useRef(false);

  /**
   * Cierra el alta con sus propios botones (Cancelar, o al guardar). Si
   * "Nueva" apiló su entrada y sigue siendo la actual, se consume con
   * history.back(): si no, el siguiente Atrás caería en la misma pestaña y
   * parecería no hacer nada. Ese popstate se ignora: la entrada de abajo es
   * de la misma pestaña, y onPop, con el alta aún "visible" en su ref,
   * volvería a apilar (revisión primer mes, 24-sep-2026).
   */
  const cerrarNueva = () => {
    setNuevaAbierta(false);
    if (window.history.state?.alta === MARCA_ALTA) {
      ignorarPop.current = true;
      window.history.back();
    }
  };

  /**
   * Pestaña → URL. Todos los setTab (menú, irAPauta, irABitacora,
   * enfocarDesdePush, la campana, "Nueva") quedan sincronizados aquí sin
   * tocar su lógica. La query no se conserva: ?record= e ?ir= ya se
   * consumieron al montar.
   */
  useEffect(() => {
    if (!rutasActivas) return;
    const ruta = RUTA_DE_TAB[tab];
    // Pestaña sin ruta (el prototipo local): la URL se queda como está.
    if (!ruta) return;
    const { pathname, search, hash } = window.location;
    const reemplazar = modoHistorial.current === 'reemplazar';
    modoHistorial.current = 'apilar';
    if (pathname === ruta) {
      // Misma pestaña; solo se limpia lo que sobre, sin apilar.
      if (search || hash) window.history.replaceState(null, '', ruta);
      return;
    }
    if (reemplazar) window.history.replaceState(null, '', ruta);
    else window.history.pushState(null, '', ruta);
  }, [tab, rutasActivas]);

  /**
   * URL → pestaña (Atrás / Adelante). Con esto el botón Atrás de Android
   * regresa a la pestaña anterior en vez de cerrar la app.
   */
  useEffect(() => {
    if (!rutasActivas) return;
    // La app ya sube arriba al cambiar de pestaña (efecto de scroll de
    // arriba); que el navegador no intente además restaurar el scroll de
    // la entrada sobre un módulo que apenas está en "Cargando…".
    try {
      window.history.scrollRestoration = 'manual';
    } catch {
      /* navegador sin soporte: se queda el comportamiento por omisión */
    }
    const validas = clavesConRuta.split('|');
    const onPop = () => {
      if (ignorarPop.current) {
        ignorarPop.current = false;
        return;
      }
      // Con una ventana de captura abierta (Reparar, Chat, revisión…), Atrás
      // la cierra con su cierre seguro en vez de cambiar de pestaña
      // (lib/atrasVentana.ts, 12-nov-2026).
      if (atrasEnVentana(RUTA_DE_TAB[tabActual.current])) return;
      // Con el alta abierta, Atrás NO la tira: antes cerraba la app y ahora
      // cambiaría de pestaña, y en ambos casos se perdían fotos y GPS ya
      // capturados. Se devuelve la entrada y el alta sigue ahí; se sale
      // con su propio botón de cerrar.
      if (altaVisible.current) {
        const ruta = RUTA_DE_TAB[tabActual.current];
        // Si se regresó a una entrada de la MISMA pestaña, la que se vuelve
        // a apilar lleva la marca del alta: así cerrarNueva la consume con
        // history.back() y no queda un Atrás muerto. Si la de abajo es de
        // otra pestaña va sin marca: ahí un back() dejaría la URL de esa
        // pestaña con Incidencias en pantalla (revisión primer mes,
        // 24-sep-2026).
        const mismaPestana = tabDeRuta(window.location.pathname) === tabActual.current;
        if (ruta)
          window.history.pushState(mismaPestana ? { alta: MARCA_ALTA } : null, '', ruta);
        return;
      }
      const pedida = tabDeRuta(window.location.pathname);
      if (pedida && validas.includes(pedida)) {
        setTab(pedida);
        return;
      }
      // Una entrada que no es de su menú (otra cuenta en este navegador,
      // una ruta vieja): va a su pestaña de siempre, REEMPLAZANDO la
      // entrada para no dejar basura en el historial.
      const ruta = RUTA_DE_TAB[tabDeSiempre];
      if (ruta) window.history.replaceState(null, '', ruta);
      setTab(tabDeSiempre);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [rutasActivas, clavesConRuta, tabDeSiempre]);

  if (!ready) return <div className="loading">Cargando tu perfil…</div>;
  // Sin roles Y sin error de consulta = la cuenta existe pero nadie le ha
  // dado permisos. Se atiende antes de pintar el menú: no tiene caso mostrar
  // pestañas que estarían vacías.
  if (!errRoles && roles && roles.length === 0)
    return <SinAcceso email={email} />;

  const irANav = (n: NavItem) => (n.action ? n.action() : setTab(n.k));
  /**
   * Cuántos módulos van en la barra de abajo del celular (rediseño, oct-2026).
   * Con 5 o menos caben todos; con más, los 4 primeros y el resto en "Más".
   */
  const enBarra = nav.length > 5 ? 4 : nav.length;
  const titulosGrupo = conTitulosDeGrupo(nav);

  const recargarTodo = () => {
    // Primero la sesión: las recargas de abajo esperan su getSession y, con
    // la falla de hace un rato guardada, saldrían sin sesión hasta 60 s
    // (ver renovarSesionYa).
    renovarSesionYa();
    setRecargarSignal((n) => n + 1);
    setRecargaManual((n) => n + 1);
    notifs.recargar();
    // También los permisos y la versión: un cambio de rol o una publicación
    // nueva se ven al tocar ↻, sin recargar la página (Erik, 28-sep-2026).
    void refrescarRoles(true);
    revisarVersionAhora();
    // Y si este dispositivo sigue recibiendo avisos (9-nov-2026).
    void refrescarPush(email);
  };

  return (
    <div>
      <div className="topbar">
        <div className="brand">
          <div className="logo">
            <LogoValla />
          </div>
          <div>
            <h1>Central de Operaciones</h1>
            <div className="sub">GPO VALLAS</div>
          </div>
        </div>
        <div className="who">
          <button
            className="btn ghost sm"
            onClick={recargarTodo}
            title="Recargar"
            aria-label="Recargar"
          >
            <RefreshCw size={16} strokeWidth={2} aria-hidden="true" style={{ verticalAlign: -3 }} />
          </button>
          <BotonPush email={email} />
          <CampanaNotifs
            notifs={notifs.notifs}
            noLeidas={notifs.noLeidas}
            error={notifs.error}
            onMarcarTodas={notifs.marcarTodas}
            onIr={(n) => {
              notifs.marcarLeida(n.id);
              if (esEventoComp(n.evento)) {
                // Campañas asignadas, tomas por revisar o sin analista
                // (26-oct-2026): a Comprobaciones en la unidad y el periodo
                // del aviso. Antes que record_id: estos lo usan para el periodo.
                irAComprobaciones(n.evento, n.unidad_negocio, periodoDeAviso(n.record_id));
              } else if (esAvisoTomaDevueltaComp(n.evento)) {
                // «Te devolvieron N tomas» (29-oct-2026): a Mis rutas ›
                // Comprobaciones, Devueltas. Antes que record_id (es la toma).
                irADevueltasComp();
              } else if (n.record_id) {
                // Se manda a la lista completa y se enfoca por record_id:
                // el folio lo pone un trigger y la notificación no lo trae.
                setTab('todas');
                setFocoRecordId(n.record_id);
              } else if (
                esAvisoDelAnalista(n.evento) &&
                clavesConRuta.split('|').includes('comprobaciones')
              ) {
                // Toma o campaña por revisar: a «Tomas de Pauta» en
                // Comprobaciones (Erik, 23-oct-2026).
                irAComprobaciones(n.evento);
              } else if (esEventoPauta(n.evento)) {
                // Toma regresada / por comprobar / ruta asignada: el
                // destino es Pauta, RECARGADA — una lista ya abierta
                // seguía enseñando la toma vieja. La ruta asignada fuera
                // de Ecovallas Impreso, a Mis rutas (rutas, 5-oct-2026).
                const destino = destinoAvisoPauta(n.evento, n.mensaje);
                if (destino) setTab(destino);
                if (destino === 'pauta') pedirVistaPauta(n.evento);
                if (destino === 'mis_rutas') pedirVistaMisRutas('rutas');
                setRecargarSignal((x) => x + 1);
              } else if (esEventoBitacora(n.evento)) {
                // Versión por programar / programada: a la Bitácora VV,
                // también recargada.
                setTab('bitacora_vv');
                setRecargarSignal((x) => x + 1);
              } else if (esEventoNuc(n.evento)) {
                // NUC fuera de línea / en línea (29-oct-2026).
                setTab('aviso_nuc');
                setRecargarSignal((x) => x + 1);
              } else if (esEventoMaquina(n.evento)) {
                // Ruta del técnico o incidencia en su máquina (30-oct-2026).
                setTab('biobox');
                setRecargarSignal((x) => x + 1);
              }
            }}
          />
          <div className="info">
            <div className="n">{nombre}</div>
            <div className="r">
              {ROLE_ICON[role]}{' '}
              {misRoles.map((r) => ROLE_LABEL[r] || r).join(' · ') ||
                ROLE_LABEL[role]}
            </div>
          </div>
          {/* El avatar es el único lugar donde el rol se puede consultar
              desde el celular: ahí `.who .info` se oculta por espacio. */}
          <MenuUsuario
            nombre={nombre}
            email={email}
            iniciales={initials(nombre)}
            role={role}
            misRoles={misRoles}
            misDep={misDep}
            onSalir={salir}
          />
          {/* En celular «Salir» vive dentro del menú del avatar: aquí solo
              ocupaba espacio en la barra más apretada. */}
          <button className="btn ghost sm solo-escritorio" onClick={salir}>
            Salir
          </button>
        </div>
      </div>

      {/* Sin señal (modo sin señal, 24-sep-2026): que se sepa que se trabaja
          con lo guardado y que lo capturado no se pierde. */}
      {!enLinea && (
        <div className="banner" style={{ margin: '10px 16px 0' }} role="status">
          <Ic i={WifiOff} />Sin señal: trabajas con lo guardado en el teléfono. Lo que hagas se
          envía solo al volver la red.
        </div>
      )}

      {actualizacionDisponible && (
        <div className="banner" style={{ margin: '10px 16px 0' }} role="status">
          {actualizando === 'revisando'
            ? 'Buscando la versión nueva…'
            : actualizando === 'descargando'
              ? 'Descargando la versión nueva… con poca señal puede tardar hasta un minuto.'
              : actualizando === 'abriendo'
                ? 'Abriendo la versión nueva…'
                : actualizando === 'sinSenal'
                  ? 'Hay una versión nueva, pero necesitas señal para bajarla. Inténtalo cuando tengas señal.'
                  : 'Hay una versión nueva de la app.'}
          {/* Un reporte que se está enviando o que no cupo en el teléfono
              se perdería con la recarga: se pregunta antes (integración
              primer mes, 24-sep-2026). Ya no es un reload a secas: con
              señal lenta el SW volvía a servir la versión vieja; ver
              traerVersionNueva (revisión sin señal, 24-sep-2026). */}
          <button
            className="btn sm"
            style={{ marginLeft: 10 }}
            disabled={
              actualizando === 'revisando' ||
              actualizando === 'descargando' ||
              actualizando === 'abriendo'
            }
            onClick={async () => {
              if (!confirmarRecargaConEnvios()) return;
              setActualizando('revisando');
              const r = await traerVersionNueva(setActualizando, confirmarRecargaConEnvios);
              if (r === 'sinSenal') setActualizando('sinSenal');
              else if (r === 'cancelada') setActualizando('');
            }}
          >
            Actualizar ahora
          </button>
        </div>
      )}

      {/* Este dispositivo no recibe avisos push (9-nov-2026): sin esto,
          un tercio de los avisos solo se veía al abrir la app. */}
      <AvisoPush email={email} />

      {/* Aviso de envíos que no han salido (frente B, auditoría primer mes).
          Vive en el armazón, no en un módulo: debe verse desde cualquier
          pestaña. Al salir uno, se recargan las listas como con ↻. */}
      <EnviosPendientes
        email={email}
        onEnviado={() => setRecargarSignal((n) => n + 1)}
      />

      <div className="layout">
        <div className="side">
          {nav.map((n, i) => (
            <Fragment key={n.k}>
              {/* Título de sección al empezar un grupo. Solo en escritorio:
                  en el celular la barra de abajo no lleva títulos (CSS). */}
              {titulosGrupo && n.grupo && n.grupo !== nav[i - 1]?.grupo && (
                <div className={'nav-grupo' + (i === 0 ? ' primero' : '')}>
                  {TITULOS_GRUPO[n.grupo]}
                </div>
              )}
              <div
                className={
                  'nav-item' +
                  (tab === n.k ? ' active' : '') +
                  // En celular, lo que no cabe en la barra se va a "Más"
                  // (MenuMas). En escritorio .nav-extra no cambia nada.
                  (i >= enBarra ? ' nav-extra' : '')
                }
                onClick={() => irANav(n)}
              >
                <IconoNav k={n.k} emoji={n.ic} />
                <span className="nav-t">{n.t}</span>
                <span className="nav-t-corto">{tituloCorto(n.k, n.t)}</span>
                {!!n.badge && n.badge > 0 && (
                  <span className="badge">{n.badge}</span>
                )}
              </div>
            </Fragment>
          ))}
          {enBarra < nav.length && (
            <MenuMas
              items={nav.slice(enBarra)}
              activa={nav.slice(enBarra).some((n) => n.k === tab)}
              onElegir={(m) => {
                const n = nav.find((x) => x.k === m.k);
                if (n) irANav(n);
              }}
            />
          )}
        </div>

        <div className="main">
          {errRoles && <div className="err">{errRoles}</div>}

          {/* Un error de render queda contenido en el módulo: la barra y el
              menú sobreviven. Las dos pestañas de incidencias comparten
              nombre para que alternar entre ellas no resetee nada. */}
          <ErrorBoundary
            modulo={esTabIncidencias ? 'incidencias' : tab}
            resetKey={`${tab}|${recargarSignal}|${focoRecordId || ''}|${nuevaAbierta}|${toquesNueva}`}
          >
          {/* Una sola instancia para ambas pestañas: no se remonta al
            alternar, así que conserva lista, filtros y búsqueda. */}
            {esTabIncidencias && (
              <IncidenciasView
                email={email}
                nombre={nombre}
                misRoles={misRoles}
                misDep={misDep}
                rolesDetalle={rolesDetalle}
                role={role}
                modo={tab === 'bandeja' ? 'bandeja' : 'todas'}
                chatCounts={notifs.chatCounts}
                onChatLeido={notifs.marcarChatLeido}
                onRecargarNotifs={notifs.recargar}
                onNotifAtendida={notifs.marcarDeRegistro}
                focoRecordId={focoRecordId}
                onFocoAplicado={limpiarFoco}
                nuevaAbierta={nuevaAbierta}
                onCerrarNueva={cerrarNueva}
                recargarSignal={recargarSignal}
                onBandejaCount={setBandejaCount}
              />
            )}
            {/* Módulos diferidos: su chunk se descarga al abrir la pestaña.
                El Suspense va DENTRO del ErrorBoundary para que un chunk
                que no llegó caiga en su aviso (con "Recargar la app") y la
                barra y el menú sigan vivos. Incidencias queda fuera: es
                estático y no debe pasar nunca por "Cargando…". La llave
                reinicia el aviso de "tarda más de lo normal" por módulo. */}
            <Suspense fallback={<CargandoModulo key={tab} />}>
              {/* recargarSignal: sin él, ↻ no reintentaba un periodo cuya
                  carga falló (revisión primer mes, 24-sep-2026). Va el
                  contador del ↻ y no el general: ver recargaManual. */}
              {tab === 'dashboard' && (
                <IndicadoresView
                  puedeConfigurarSla={has('manager')}
                  // Pestaña MKT: manager, coordinadores y el área MKT (18-nov-2026).
                  veMkt={has('manager') || has('coordinador') || misDep.some((d) => d.trim().toUpperCase() === 'MKT')}
                  // Pestaña App Biobox: los mismos que la bandeja (18-nov-2026).
                  unidadesApp={unidadesBandeja(rolesDetalle)}
                  // Pestaña Técnicos: manager, coordinadores y técnicos (18-nov-2026).
                  roles={rolesDetalle}
                  email={session.user.email || ''}
                  recargarSignal={recargaManual}
                />
              )}
              {tab === 'disponibilidad' && <DisponibilidadView roles={rolesDetalle} />}
              {tab === 'equipos' && <EquiposView recargarSignal={recargaManual} />}
              {tab === 'reportes_app' && (
                <ReportesAppBioboxView roles={rolesDetalle} recargarSignal={recargaManual} />
              )}
              {tab === 'aviso_nuc' && (
                <AvisoNucView
                  roles={rolesDetalle}
                  unidades={unidadesNuc}
                  recargarSignal={recargarSignal}
                />
              )}
              {tab === 'bitacora_vv' && (
                <BitacoraVVView
                  email={email}
                  puedeCapturar={has('comercial')}
                  puedeProgramar={has('pautas')}
                  recargarSignal={recargarSignal}
                />
              )}
              {tab === 'fijacion_externa' && (
                <FijacionExternaView
                  email={email}
                  verTodo={has('manager') || consultaEcovallasImpreso}
                  soloLectura={consultaEcovallasImpreso && !veFijacionExterna}
                  onNotifAtendida={notifs.marcarDeRegistro}
                />
              )}
              {tab === 'rutas' && (
                <RutasView
                  puedeGestionar={gestionaRutas}
                  soloLectura={esConsulta && !gestionaRutas}
                  unidades={misUnidades}
                />
              )}
              {tab === 'pauta' && (
                <PautaView
                  email={email}
                  misDep={misDep}
                  puedeImportar={has('manager') || has('coordinador')}
                  recargarSignal={recargarSignal}
                  revisaAnalista={has('analista')}
                  soloRevisa={soloRevisaPauta}
                  soloLectura={consultaEcovallasImpreso && !vePauta}
                  vistaPedida={vistaPauta}
                  onIrATomas={
                    veTomasPauta(rolesDetalle) && clavesConRuta.split('|').includes('comprobaciones')
                      ? () => irAComprobaciones('pauta_revision')
                      : undefined
                  }
                />
              )}
              {tab === 'comprobaciones' && (
                <ComprobacionesView
                  email={email}
                  roles={rolesDetalle}
                  misDep={misDep}
                  recargarSignal={recargarSignal}
                  vistaPedida={vistaComp}
                />
              )}
              {tab === 'biobox' && (
                <BioboxView
                  email={email}
                  misDep={misDep}
                  unidadesNuc={unidadesNuc}
                  recargarSignal={recargarSignal}
                  soloLectura={consultaBiobox && !veMaquinasBiobox}
                  onAbrirIncidencia={enfocarDesdePush}
                />
              )}
              {tab === 'usuarios' && <UsuariosView email={email} />}
              {tab === 'actividad' && <ActividadView conTitulo />}
              {tab === 'mis_rutas' && (
                <MisRutasView
                  email={email}
                  misDep={misDep}
                  recargarSignal={recargarSignal}
                  veComprobaciones={veCompMonitorista}
                  vistaPedida={vistaMisRutas}
                />
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>

    </div>
  );
}

// --- Root: decide login / recuperación / app según la sesión ---
export default function App() {
  /**
   * Arranque optimista (modo sin señal, 24-sep-2026): con sesión guardada
   * se pinta Main de inmediato, sin esperar a getSession — que sin red y
   * con el token vencido tarda ~25 s y luego devuelve null—. Al regresar de
   * Google o del correo de restablecimiento se espera a auth-js como antes.
   */
  const [inicial] = useState<Session | null>(() =>
    esRegresoDeAuth() ? null : leerSesionGuardada()
  );
  const [session, setSession] = useState<Session | null>(inicial);
  /** false mientras la sesión sea la guardada y auth-js no la confirme. */
  const [verificada, setVerificada] = useState(false);
  const [ready, setReady] = useState(inicial !== null);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    let vivo = true;
    sb.auth
      .getSession()
      .then(({ data, error }) => {
        if (!vivo) return;
        if (data.session) {
          setSession(data.session);
          setVerificada(true);
        } else {
          // null + error REINTENTABLE (sin red, servidor caído) con la sesión
          // aún guardada: no murió, solo no se pudo renovar. Se entra (o se
          // sigue) con la guardada; auth-js la renueva sola al volver la red
          // y avisa con TOKEN_REFRESHED.
          const guardada = isAuthRetryableFetchError(error) ? leerSesionGuardada() : null;
          setSession((prev) => (guardada ? prev ?? guardada : null));
        }
        setReady(true);
      })
      .catch(() => {
        if (vivo) setReady(true);
      });
    const { data: sub } = sb.auth.onAuthStateChange((e, s) => {
      // Al llegar del correo de restablecimiento, Supabase abre sesión y
      // emite PASSWORD_RECOVERY: hay que pedir la contraseña nueva antes
      // de dejar entrar a la app.
      if (e === 'PASSWORD_RECOVERY') setRecovery(true);
      if (s) {
        if (salidaForzada && e !== 'PASSWORD_RECOVERY') {
          // Una renovación que ya iba en camino al tocar "Salir" sin red
          // volvió a guardar la sesión: se cierra otra vez. Fuera del
          // callback: auth-js no debe llamarse desde dentro de su aviso.
          window.setTimeout(() => {
            void sb.auth.signOut({ scope: 'local' }).catch(() => {});
          }, 0);
          return;
        }
        setSession(s);
        setVerificada(true);
        setReady(true);
        return;
      }
      if (e === 'SIGNED_OUT') {
        setSession(null);
        setVerificada(false);
        setReady(true);
        return;
      }
      // INITIAL_SESSION con null y la sesión todavía guardada = la
      // renovación falló por red (auth-js no borra nada en ese caso): se
      // queda la sesión optimista. Una muerte real borra la clave y llega
      // como SIGNED_OUT.
      if (e === 'INITIAL_SESSION' && leerSesionGuardada()) return;
      setSession(null);
      setVerificada(false);
    });
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  /** "Salir" sin red: la sesión ya se borró a mano (ver Main.salir). */
  const alSalidaForzada = useCallback(() => {
    salidaForzada = true;
    setSession(null);
    setVerificada(false);
    setReady(true);
  }, []);

  if (!ready) return <div className="loading">Cargando…</div>;
  if (recovery) return <UpdatePassword onDone={() => setRecovery(false)} />;
  if (!session) return <Login />;
  // key por correo: si auth-js cambia de cuenta sin pasar por el Login
  // (regreso de Google con otra sesión guardada), Main arranca de cero.
  return (
    <Main
      key={(session.user.email || '').toLowerCase()}
      session={session}
      verificada={verificada}
      onSalidaForzada={alSalidaForzada}
    />
  );
}
