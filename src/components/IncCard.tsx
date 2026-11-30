// ============================================================
// src/components/IncCard.tsx
// Tarjeta de una incidencia con sus acciones. Traducido del HTML.
// ============================================================
import { memo, type CSSProperties } from 'react';
import {
  Check,
  Clock,
  Compass,
  Copy,
  Cpu,
  Hourglass,
  MapPin,
  MessageSquare,
  Paperclip,
  Pencil,
  Repeat,
  Shuffle,
  Smartphone,
  Target,
  Undo2,
  User,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  EST_COLOR,
  EST_LABEL,
  NIVEL_COLOR,
  esTerminal,
} from '../lib/constants';
import { slaInfo, slaInfoValidador, caraIncidencia, areaEfectiva, tieneAreaRedirigida } from '../lib/helpers';
import { alFallarMiniatura, esUrlVideo, urlMiniatura } from '../lib/storage';
import { etiquetaCatorcena } from '../lib/catorcena';
import { lineasHistorial, type EventoHistorial } from '../lib/historialInc';
import { esSinMaquina, ORIGEN_LABEL, origenInc } from '../lib/origenInc';
import { estadoFueraHorario, FUERA_HORARIO_LABEL } from '../lib/fueraHorario';
import PreviaVideo from './PreviaVideo';
import DatosUsuarioApp from './DatosUsuarioApp';
import { colorTono, fondoTono, tonoDe, type Tono } from '../lib/tonos';
import type { CanInc, EstatusInc, Incidencia, SlaMap } from '../types/db';
import Ic from './Ic';
import { zonaDe } from '../lib/zona';
import { esAreaDigital } from '../lib/subarea';

/**
 * Colores de un chip (tema claro/oscuro, 24-sep-2026): el texto y el tinte
 * salen de las variables por tono de index.css, legibles en los dos temas.
 * Antes era `color` + `color + '22'`, y en el tema claro el ámbar y el verde
 * quedaban ilegibles al sol. Los hex de siempre (EST_COLOR, NIVEL_COLOR, el
 * reloj de SLA) solo deciden el tono; uno fuera de la paleta (un estatus
 * desconocido) cae en gris, como el '#666'/'#aaa' de antes.
 */
const chip = (t: Tono) => ({ background: fondoTono(t), color: colorTono(t) });
const chipDe = (hex: string | null | undefined) => chip(tonoDe(hex) ?? 'gris');
/**
 * Rediseño "Precisión" (oct-2026): el estatus y el nivel van como un punto
 * de color con texto (.inc-estado, .chip-tono en estilo/precision.css). El
 * tono sale de las mismas variables de tema; aquí solo se pasa en --c.
 */
const tonoVar = (hex: string | null | undefined) =>
  ({ '--c': colorTono(tonoDe(hex) ?? 'gris') }) as CSSProperties;
/** Íconos de los botones de la tarjeta: mismo tamaño en todos. */
const IC = { size: 15, strokeWidth: 2, 'aria-hidden': true } as const;

/** Modo del modal de reasignación: pedirla, o revisarla como coordinador. */
/**
 * «Pasar a Op. Bio Box» oculto (Erik, 11-nov-2026): confundía junto a las
 * menciones del chat; Digital y TI usan Reasignar. El modal y la función de
 * la base siguen, por si vuelve.
 */
const PASAR_A_OP_BIOBOX_VISIBLE = false;

/** 'op_biobox' = «Pasar a Op. Bio Box» directo (Digital/TI, Biobox, 30-oct-2026). */
export type ModoReasign = 'solicitar' | 'aprobar' | 'op_biobox';

type IncCardProps = {
  i: Incidencia;
  can: CanInc;
  email: string;
  onEstatus: (recordId: string, estatus: EstatusInc) => void;
  onRepair: (i: Incidencia) => void;
  onEvidence: (i: Incidencia) => void;
  onChat: (i: Incidencia) => void;
  onReassign: (i: Incidencia, mode: ModoReasign) => void;
  /** Corrección del validador: cambia qué incidencia es, según el catálogo. */
  onCorregir: (i: Incidencia) => void;
  /**
   * Ponerle la máquina a una reportada sin máquina antes de que la reparen
   * (validador de la unidad o manager, 17-nov-2026).
   */
  onAsignarMaquina?: (i: Incidencia) => void;
  onEdit: (i: Incidencia) => void;
  onRechazarRep: (i: Incidencia) => void;
  /** Primera foto del reporte. La tarjeta la enseña sin abrir la galería. */
  foto?: string | null;
  /**
   * Lo que le ha pasado después de capturarse (validada, reparada,
   * reasignada…), con fecha y quién (17-nov-2026). Va bajo «Capturada»;
   * sin eventos no se pinta nada.
   */
  historial?: EventoHistorial[];
  onPrevalidar: (i: Incidencia) => void;
  onDescartar: (i: Incidencia) => void;
  /** ↩ Devolver al reportante un reporte mal hecho (abre el motivo). */
  onDevolver: (i: Incidencia) => void;
  /** Descartar como duplicada de otra en proceso (23-nov-2026). */
  onDuplicada?: (i: Incidencia) => void;
  /**
   * El validador cambia el sitio o la cara, por validar o en proceso
   * (Erik, 25-nov-2026). Abre EditModal en modo validador.
   */
  onUbicacion?: (i: Incidencia) => void;
  slaMap: SlaMap;
  /** Minutos configurados para validar captura y reparación. */
  slaValidacion: { reporte: number; reparacion: number };
  nChat: number;
  /**
   * La tarjeta tiene una acción (validar, reparar…) guardada en el
   * teléfono que se manda sola al volver la señal (modo sin señal,
   * 24-sep-2026). Enseña el chip "⏳ En cola" y apaga lo que va directo al
   * servidor (editar, corrección, reasignación): el servidor todavía no
   * tiene el estatus que se ve. Las acciones de la cola siguen: la que se
   * encoló ya no aparece (la tarjeta enseña su resultado) y la siguiente
   * —p. ej. reparar tras prevalidar, sin señal— sale en orden detrás de
   * ella (lib/acciones.ts).
   */
  enCola?: boolean;
  /**
   * La acción guardada en el teléfono se quedó con un error que no es de
   * red: NO se enviará sola (revisión sin señal, 24-sep-2026). La tarjeta
   * enseña el estatus real (la vista no la superpone) y el chip lo dice, en
   * vez de un "⏳ En cola" que prometía un envío que nunca llegaba.
   */
  conError?: boolean;
  /** Una acción de esta tarjeta se está mandando ahora: evita el doble toque. */
  ocupada?: boolean;
  /**
   * Minuto en curso (Date.now() / 60 000). La tarjeta no lo lee: está para
   * React.memo (ver el export). El reloj de SLA se calcula al pintar con la
   * hora de ese momento, y sin esto una tarjeta memorizada lo dejaría viejo.
   */
  minuto?: number;
};

function IncCard({
  i,
  can,
  email,
  onEstatus,
  onRepair,
  onEvidence,
  onChat,
  onReassign,
  onCorregir,
  onAsignarMaquina,
  onEdit,
  onRechazarRep,
  foto,
  historial,
  onPrevalidar,
  onDescartar,
  onDevolver,
  onDuplicada,
  onUbicacion,
  slaMap,
  slaValidacion,
  nChat,
  enCola = false,
  conError = false,
  ocupada = false,
}: IncCardProps) {
  // Evidencia y chat siguen abiertos siempre. Mientras una acción se manda,
  // nada más que cambie la incidencia; con algo en la cola, nada de lo que
  // va directo al servidor.
  const bloqueada = ocupada;
  const bloqueadaRed = enCola || ocupada;
  const activa = !esTerminal(i.estatus);
  const prevalidacionPend =
    i.requiere_prevalidacion && !i.prevalidada && i.estatus === 'en_proceso';
  const fueraHorario = estadoFueraHorario(i);
  // Se evalúa contra el área EFECTIVA: si la incidencia se redirigió a
  // Mantenimiento, los técnicos que aplican son los de Mantenimiento, no los
  // del área que dice el catálogo.
  const areaReal = areaEfectiva(i);
  // Reparar exige rol Y área. `reparaEn` llega de IncidenciasView con los
  // departamentos reales del usuario; si no viene, se conserva el
  // comportamiento por rol de siempre.
  const puedeReparar =
    !!can.reparar && (can.reparaEn ? can.reparaEn(i) : true);
  // Validar exige rol Y unidad/medio, como la base (12-nov-2026): la lista
  // trae también lo que ve por otros roles. Sin `validaEn`, solo el rol.
  const puedeValidar =
    !!can.validar && (can.validaEn ? can.validaEn(i) : true);
  const redirigida = tieneAreaRedirigida(i);
  // Datos del usuario de la app Biobox (11-nov-2026): al técnico que la
  // repara si está en TI y abierta, y a la validadora (manager incluido).
  // El área se calcula como la base (espacios fuera), no con areaEfectiva.
  const areaParaDatos = ((i.assigned_area || '').trim() || i.area_responsable || '').trim();
  const verDatosApp =
    i.area_reportante === 'App Biobox' &&
    ((puedeReparar && activa && areaParaDatos.toLowerCase() === 'ti') || puedeValidar);
  const mio =
    (i.captured_by || '').toLowerCase() === (email || '').toLowerCase();

  // EDITAR es del REPORTANTE, sobre lo suyo y solo mientras la base se lo
  // permita (política inc_upd_reportante: por_validar y rechazada).
  //
  // OJO con `can.crear` en vez de `role === 'reportante'`: `role` es el rol
  // PRINCIPAL, el que gana por ROLE_PRIORITY. Quien tiene reportante +
  // reparación acaba con role='reparacion' y perdía el botón sobre sus
  // propias capturas — el mismo defecto que ya nos costó la bandeja de Dulce.
  // `can.crear` mira TODOS sus roles.
  const puedeEditar =
    !!can.crear && mio && ['por_validar', 'rechazada'].includes(i.estatus);

  // CORREGIR es del VALIDADOR: cambia la clasificación contra el catálogo.
  // Solo mientras la incidencia esté ANTES de la reparación: una vez
  // reparada, el técnico ya trabajó sobre esa clasificación y reclasificarla
  // desharía el contexto de lo que se reparó (Erik, sep-2026). Una cerrada
  // tampoco se reclasifica.
  const puedeCorregir =
    puedeValidar && activa && i.estatus !== 'reparado';

  const slaRep =
    i.estatus === 'en_proceso' && i.sla_reparacion_inicio
      ? slaInfo(
          i.sla_reparacion_inicio,
          (slaMap || {})[areaReal.toLowerCase()]
        )
      : null;
  const slaValReporte =
    i.estatus === 'por_validar' && i.fecha_reporte
      ? slaInfoValidador(i.fecha_reporte, slaValidacion.reporte)
      : null;
  const slaValReparacion =
    i.estatus === 'reparado' && i.sla_validacion_inicio
      ? slaInfoValidador(i.sla_validacion_inicio, slaValidacion.reparacion)
      : null;
  const sla = slaRep || slaValReporte || slaValReparacion;
  const etiquetaSla = slaRep
    ? 'SLA área'
    : slaValReporte
      ? 'Validar reporte'
      : 'Validar reparación';
  return (
    <div className="inc">
      <div className="inc-top">
        <div>
          <div className="folio">
            {i.folio || '(sin folio)'} · {i.unidad_negocio}
            {/* Foránea: fuera de CDMX y Edomex (24-nov-2026). Metro no se
                dice: es casi todo y solo sería ruido. */}
            {zonaDe(i) === 'foranea' && (i.plaza ? ` · Foránea (${i.plaza})` : ' · Foránea')}
          </div>
          <div className="titulo">{i.nombre_incidencia}</div>
          {i.incidencia_srd && (
            <div className="inc-srd"><Ic i={Cpu} />Digital: {i.incidencia_srd}</div>
          )}
          <div className="meta">
            <span className="inc-clave">
              {i.medio} · {i.clave_sitio}
              {i.lado || i.clave_medio ? ` · cara ${caraIncidencia(i)}` : ''}
              {i.nombre_biobox ? ` · ${i.nombre_biobox}` : ''}
            </span>
            {i.direccion && (
              <span className="inc-dir">
                <MapPin size={13} strokeWidth={2} aria-hidden="true" />
                {i.direccion}
              </span>
            )}
          </div>
        </div>
        <div className="inc-col-estado">
          <span className="inc-estado" style={tonoVar(EST_COLOR[i.estatus])}>
            <i />
            {EST_LABEL[i.estatus] || i.estatus}
          </span>
          {sla && (
            <div>
              {/* sla.color sigue siendo el hex de helpers.ts (lo comparan
                  los avisos de IncidenciasView); aquí solo elige el tono. */}
              <span className="pill multilinea" style={chipDe(sla.color)}>
                <Ic i={Clock} />{etiquetaSla}: {sla.label}
              </span>
            </div>
          )}
          {(ocupada || enCola) && (
            <div>
              <span
                className="pill multilinea"
                style={chip('ambar')}
                title={
                  ocupada
                    ? 'Mandando…'
                    : 'Guardada en el teléfono: se envía sola al volver la señal'
                }
              >
                {ocupada ? (
                  <>
                    <span className="spinner" />
                    Guardando…
                  </>
                ) : (
                  <><Ic i={Hourglass} />En cola</>
                )}
              </span>
            </div>
          )}
          {conError && !ocupada && (
            <div>
              <span
                className="pill multilinea"
                style={chip('rojo')}
                title="No se enviará sola: vuelve a hacerla (se ofrece descartar la anterior) o descártala en el aviso de pendientes"
              >
                ⚠ No se pudo enviar: vuelve a hacerla o descártala en el aviso
              </span>
            </div>
          )}
        </div>
      </div>
      {i.observaciones && <div className="obs">“{i.observaciones}”</div>}
      {/* Contacto del solicitante (lo captura MKT): quien atiende ve a
          quién regresarle respuesta sin buscar en ningún otro lado. */}
      {(i.contacto_correo || i.contacto_telefono || i.via_reporte) && (
        <div className="inc-contacto">
          <Ic i={User} />Solicitó{i.via_reporte ? ` por ${i.via_reporte}` : ''}:{' '}
          {[i.contacto_correo, i.contacto_telefono].filter(Boolean).join(' · ')}
        </div>
      )}
      {/* Vino de la app Biobox: quien la atiende en TI (y la validadora)
          puede ver al usuario (11-nov-2026). La base vuelve a revisar el
          permiso: el botón solo evita ofrecerlo a quien no le toca. */}
      {verDatosApp && <DatosUsuarioApp recordId={i.record_id} />}
      {/* La foto del reporte, abajo del encabezado (pliego petitorio,
          ago-2026): el validador decide viendo, no abriendo la galería.
          El tamaño lo gobierna .inc-foto en index.css — en celular toma el
          ancho completo de la tarjeta, en escritorio se acota, y el
          object-fit:cover evita que una foto vertical de celular estire la
          tarjeta tres pantallas. Clic = galería completa. */}
      {/* Reportada solo con video: su cuadro con ▶ (o "🎬 Video" si es un
          video viejo sin cuadro). Antes no salía nada y parecía que no se
          había adjuntado nada. Proporción fija: sin cuadro, la caja no
          tendría alto. */}
      {foto && esUrlVideo(foto) ? (
        <PreviaVideo
          key={foto}
          url={foto}
          className="inc-foto"
          style={{ aspectRatio: '16 / 9' }}
          alt={'Video de la incidencia ' + (i.folio || '')}
          onClick={() => onEvidence(i)}
        />
      ) : foto && (
        <img
          // key: si la tarjeta cambia de foto (p. ej. al pasar a reparado),
          // se crea un <img> nuevo y no hereda el estado del anterior.
          key={foto}
          className="inc-foto"
          // La MINIATURA (640 px, ~50 KB) y no el original de 1600 px que se
          // pintaba a 200 px de alto: con 300 usuarios era el grueso del
          // egress (auditoría, 24-sep-2026). Las fotos subidas antes de las
          // miniaturas no la tienen y caen solas al original.
          src={urlMiniatura(foto)}
          onError={alFallarMiniatura(foto)}
          alt={'Evidencia del reporte ' + (i.folio || '')}
          loading="lazy"
          onClick={() => onEvidence(i)}
        />
      )}
      <div className="chips">
        {i.nivel && (
          <span className="chip-tono" style={tonoVar(NIVEL_COLOR[i.nivel])}>
            <i />
            Nivel {i.nivel}
          </span>
        )}
        {i.lado && (
          <span
            className="tag"
            style={chip('morado')}
            title="Lado de la cara reportada"
          >
            <Ic i={Compass} />Cara {i.lado}
          </span>
        )}
        {/* Reportada por un usuario final desde la app, no por la operación
            (Erik, 17-nov-2026): el técnico de Op. Bio Box no las distinguía.
            Las de campo no llevan etiqueta: son la mayoría. */}
        {origenInc(i) === 'app' && (
          <span className="tag" style={chip('azul')} title="La reportó un usuario desde la app Biobox">
            <Ic i={Smartphone} />{ORIGEN_LABEL.app}
          </span>
        )}
        {/* tipo (Imponderable…) y origen ya no se muestran en la tarjeta:
            se siguen guardando para los KPIs (Erik, 30-ago-2026). */}
        {/* Los .tag apagan a propósito el quiebre de palabra del body; aquí
            el contenido es dato libre y hay que reponerlo o desborda. */}
        {i.area_responsable && (
          <span className="tag" style={{ overflowWrap: 'anywhere', maxWidth: '100%' }}>
            → {i.area_responsable}
            {/* Sub-departamento de Digital (30-nov-2026). */}
            {i.subarea && esAreaDigital(i.area_responsable) ? ` · ${i.subarea}` : ''}
          </span>
        )}
        {/* Rastro visible de la reasignación: quien la recibe ve de un
            vistazo que antes le pertenecía a otra área. */}
        {i.reasignada_de && (
          <span
            className="pill multilinea"
            style={chip('morado')}
            title={`Reasignada: antes pertenecía a ${i.reasignada_de}`}
          >
            <Ic i={Repeat} />Antes: {i.reasignada_de}
          </span>
        )}
        {redirigida && (
          <span
            className="pill multilinea"
            style={chip('acento')}
            title="Área que realmente repara (el catálogo decía otra)"
          >
            <Ic i={Wrench} />Repara: {i.assigned_area}
          </span>
        )}
        {i.campania && (
          <span className="tag" style={{ overflowWrap: 'anywhere', maxWidth: '100%' }}>
            <Ic i={Target} />{i.campania}
          </span>
        )}
        {/* Rastro visible de los rechazos: el motivo se sobrescribe con cada
            rechazo nuevo, así que sin este chip dos rechazos se ven igual
            que uno. El contador lo lleva la base (trigger). */}
        {(i.rechazos_reparacion || 0) > 0 && (
          <span
            className="pill multilinea"
            style={chip('rojo')}
            title="Veces que el validador rechazó la reparación"
          >
            ↩ {i.rechazos_reparacion} rechazo
            {(i.rechazos_reparacion || 0) > 1 ? 's' : ''} de reparación
          </span>
        )}
      </div>
      <div className="inc-captura">
        Capturada:{' '}
        {i.fecha_reporte
          ? new Date(i.fecha_reporte).toLocaleString('es-MX', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
          : '—'}
        {i.catorcena ? ` · ${etiquetaCatorcena(i.catorcena, i.anio)}` : ''}
        {i.semana ? ` · Sem ${i.semana}` : ''}
        {i.captured_by ? ` · por ${String(i.captured_by).split('@')[0]}` : ''}
      </div>
      {/* Cada cambio después de la captura, con fecha y quién (Erik,
          17-nov-2026). Solo lo que sí pasó: una recién capturada no
          enseña nada más. */}
      {historial && historial.length > 0 &&
        lineasHistorial(historial).map((l) => (
          <div key={l.clave} className="inc-captura" title={l.detalle || undefined}>
            {l.titulo}
            {l.detalle && /→/.test(l.detalle) ? ` (${l.detalle})` : ''}:{' '}
            {new Date(l.en).toLocaleString('es-MX', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
            {l.por ? ` · por ${l.por}` : ''}
            {/* El motivo de cada devolución o rechazo: la tarjeta solo
                guardaba el último. */}
            {l.detalle && !/→/.test(l.detalle) ? ` — «${l.detalle}»` : ''}
          </div>
        ))}
      {(i.detalle_reparacion || i.diagnostico || i.causa_raiz || i.solucion || i.apoyo_reparacion_email) && (
        <div className="obs inc-detalle">
          {i.diagnostico && (
            <div>
              <b>Diagnóstico:</b> {i.diagnostico}
            </div>
          )}
          {i.causa_raiz && (
            <div>
              <b>Causa raíz:</b> {i.causa_raiz}
            </div>
          )}
          {i.solucion && (
            <div>
              <b>Solución:</b> {i.solucion}
            </div>
          )}
          {i.detalle_reparacion && (
            <div>
              <b>Reparación:</b> {i.detalle_reparacion}
            </div>
          )}
          {/* Técnico que apoyó (Op. Bio Box de Biobox, 29-oct-2026). */}
          {i.apoyo_reparacion_email && (
            <div>
              <b>Apoyó:</b> {i.apoyo_reparacion_email.split('@')[0]}
            </div>
          )}
        </div>
      )}
      {i.estatus === 'duplicada' && (
        // Descartada como duplicada (23-nov-2026): no hay nada que hacer con
        // ella; la que se trabaja es la original.
        <div className="obs">
          <Ic i={Copy} />Duplicada de <b>{i.duplicada_folio || 'otra incidencia'}</b>
          {i.duplicada_por ? ` · la descartó ${i.duplicada_por.split('@')[0]}` : ''}
          {i.duplicada_en ? ` el ${new Date(i.duplicada_en).toLocaleDateString('es-MX')}` : ''}. No cuenta en
          los indicadores.
        </div>
      )}
      {i.estatus === 'rechazada' && i.motivo_rechazo_reparacion && (
        // Devuelta (o descartada): el reportante ve en la tarjeta qué debe
        // corregir, sin abrir ✏️ Editar (13-oct-2026). Texto neutro: igual
        // la regresa el validador ("↩ Devolver al reportante") que el técnico
        // al descartar la prevalidación, y la base no guarda quién fue
        // (16-oct-2026). El motivo es obligatorio en los dos (MotivoModal).
        <div className="obs inc-rechazo">
          ↩ Devuelta para corregir: “{i.motivo_rechazo_reparacion}”
          {puedeEditar && ' Corrígela con Editar y vuelve a validación.'}
        </div>
      )}
      {i.estatus === 'en_proceso' && i.motivo_rechazo_reparacion && (
        // Los colores de la caja .err, con su pareja del tema claro
        // (tema claro/oscuro, 24-sep-2026). Ver .inc-rechazo.
        <div className="obs inc-rechazo">
          ⚠️ Reparación rechazada por el validador: “
          {i.motivo_rechazo_reparacion}”
        </div>
      )}
      {i.reasignacion_pendiente && (
        <div className="inc-aviso">
          <span className="pill" style={chip('morado')}>
            <Ic i={Shuffle} />Reasignación pendiente
          </span>
        </div>
      )}
      {puedeValidar && i.estatus === 'por_validar' && (
        <div className="inc-actions">
          {/* Validar es UN botón (estuvo partido en "Validar" y "Validar y
              asignar" mientras existió la asignación de técnico). Devolver
              regresa al reportante un reporte mal hecho, con su motivo: ver
              la nota del final (13-oct-2026). */}
          <button
            className="btn sm"
            onClick={() => onEstatus(i.record_id, 'en_proceso')}
            disabled={bloqueada}
          >
            <Check {...IC} />
            Validar incidencia
          </button>
          <button
            className="btn ghost sm peligro"
            onClick={() => onDevolver(i)}
            disabled={bloqueada}
          >
            <Undo2 {...IC} />
            Devolver al reportante
          </button>
          {/* Ya hay otra igual en proceso (23-nov-2026): la busca sola con la
              regla de duplicados. Necesita señal (va directo al servidor). */}
          {onDuplicada && (
            <button
              className="btn ghost sm"
              onClick={() => onDuplicada(i)}
              disabled={bloqueadaRed}
            >
              <Copy {...IC} />
              Duplicada…
            </button>
          )}
        </div>
      )}

      {prevalidacionPend && (
        <div className="inc-aviso">
          {/* multilinea: la frase completa mide ~320px en nowrap y en un
              teléfono ensanchaba TODA la lista de tarjetas (los items del
              grid no encogen por debajo de su min-content). */}
          <span className="pill multilinea" style={chip('azul')}>
            <Ic i={Zap} />Directa a {i.area_responsable || 'tu área'} · prevalidación pendiente
          </span>
        </div>
      )}
      {/* Entró fuera de horario y el área ya decidió (Erik, 18-nov-2026): el
          validador ve en qué quedó sin abrirla. */}
      {!prevalidacionPend && fueraHorario && fueraHorario !== 'pendiente' && (
        <div className="inc-aviso">
          <span
            className="pill multilinea"
            style={chip(fueraHorario === 'descartada' ? 'ambar' : 'azul')}
          >
            <Ic i={Zap} />Entró fuera de horario · {FUERA_HORARIO_LABEL[fueraHorario].toLowerCase()}
          </span>
        </div>
      )}
      {puedeReparar && i.estatus === 'en_proceso' && prevalidacionPend && (
        <div className="inc-actions">
          <button
            className="btn sm"
            onClick={() => onPrevalidar(i)}
            disabled={bloqueada}
          >
            <Check {...IC} />
            Prevalidar
          </button>
          <button
            className="btn ghost sm peligro"
            onClick={() => onDescartar(i)}
            disabled={bloqueada}
          >
            <X {...IC} />
            Descartar
          </button>
        </div>
      )}
      {puedeReparar && i.estatus === 'en_proceso' && !prevalidacionPend && (
        <div className="inc-actions">
          <button
            className="btn sm"
            onClick={() => onRepair(i)}
            disabled={bloqueada}
          >
            <Wrench {...IC} />
            Registrar reparación
          </button>
        </div>
      )}
      {puedeValidar && i.estatus === 'reparado' && (
        <div className="inc-actions">
          <button
            className="btn sm"
            disabled={bloqueada}
            onClick={() => {
              // Aprobar CIERRA la incidencia y ya no hay vuelta atrás desde
              // la app: merece el mismo seguro que salir con captura a
              // medias. El rechazo no lo necesita — su modal de motivo ya
              // es un paso deliberado.
              if (
                !confirm(
                  `¿Aprobar la reparación de ${i.folio || 'esta incidencia'}? ` +
                    'La incidencia se cierra.'
                )
              )
                return;
              onEstatus(i.record_id, 'cerrada');
            }}
          >
            <Check {...IC} />
            Aprobar reparación
          </button>
          <button
            className="btn ghost sm peligro"
            onClick={() => onRechazarRep(i)}
            disabled={bloqueada}
          >
            <Undo2 {...IC} />
            Rechazar (regresar al área)
          </button>
        </div>
      )}
      {/* Rediseño (oct-2026): primero la acción principal (arriba), luego
          Evidencia, Chat y lo demás. Solo cambia el orden en pantalla. */}
      <div className="inc-actions">
        <button className="btn ghost sm" onClick={() => onEvidence(i)}>
          <Paperclip {...IC} />
          Evidencia
        </button>
        <button className="btn ghost sm" onClick={() => onChat(i)}>
          <MessageSquare {...IC} />
          Chat
          {nChat > 0 && (
            // Globo sólido: verde con texto verde oscuro se lee igual en los
            // dos temas (≈5:1), por eso sus colores se quedan fijos (.inc-globo-chat).
            <span className="badge-pulse inc-globo-chat">
              {nChat}
            </span>
          )}
        </button>
        {puedeEditar && (
          <button
            className="btn ghost sm"
            onClick={() => onEdit(i)}
            disabled={bloqueadaRed}
          >
            <Pencil {...IC} />
            Editar
          </button>
        )}
        {/* Reasignar es del técnico que repara ESTA incidencia (rol y área,
            como «Registrar reparación»). Desde el 30-oct-2026 quien escribió
            en el chat la sigue viendo aunque haya pasado a otra área
            (inc_sel_participante_chat); sin `puedeReparar` le salía el botón
            en un folio que ya no es suyo. */}
        {i.estatus === 'en_proceso' &&
          !i.reasignacion_pendiente &&
          can.reasignar &&
          puedeReparar && (
            <button
              className="btn ghost sm"
              onClick={() => onReassign(i, 'solicitar')}
              disabled={bloqueadaRed}
            >
              <Shuffle {...IC} />
              Reasignar
            </button>
          )}
        {/* (30-oct-2026) Digital o TI no pudieron a distancia: directo a Op.
            Bio Box, sin validador; le llega al técnico de la ruta. La base
            vuelve a revisar todo (inc_pasar_a_op_biobox).
            OCULTO desde el 11-nov-2026 (Erik): con las menciones del chat
            (@usuario o @área) confundía; ahora eso va por Reasignar. Para
            volver a enseñarlo, PASAR_A_OP_BIOBOX_VISIBLE = true. */}
        {PASAR_A_OP_BIOBOX_VISIBLE &&
          i.estatus === 'en_proceso' &&
          !i.reasignacion_pendiente &&
          can.reasignar &&
          puedeReparar &&
          /^biobox/i.test((i.unidad_negocio || '').trim()) &&
          /^(digital|ti)$/i.test(areaReal.trim()) && (
            <button
              className="btn ghost sm"
              onClick={() => onReassign(i, 'op_biobox')}
              disabled={bloqueadaRed}
            >
              <Wrench {...IC} />
              Pasar a Op. Bio Box
            </button>
          )}
        {i.reasignacion_pendiente &&
          can.aprobarReasign &&
          (can.validaEn ? can.validaEn(i) : true) && (
          <button
            className="btn ghost sm"
            onClick={() => onReassign(i, 'aprobar')}
            disabled={bloqueadaRed}
          >
            <Shuffle {...IC} />
            Revisar reasignación
          </button>
        )}
        {puedeCorregir && (
          <button
            className="btn ghost sm"
            onClick={() => onCorregir(i)}
            disabled={bloqueadaRed}
          >
            <Compass {...IC} />
            Corrección
          </button>
        )}
        {/* En proceso también (30-nov-2026, caso EV00203/EV00204): dos
            iguales que se validaron una tras otra. La base exige que la
            original esté en proceso y sea otra. */}
        {onDuplicada && puedeValidar && i.estatus === 'en_proceso' && (
          <button
            className="btn ghost sm"
            onClick={() => onDuplicada(i)}
            disabled={bloqueadaRed}
          >
            <Copy {...IC} />
            Duplicada…
          </button>
        )}
        {/* Reportada sin máquina: el validador de la unidad o el manager se
            la ponen antes de que la reparen (Erik, 17-nov-2026). */}
        {onUbicacion &&
          puedeValidar &&
          (i.estatus === 'por_validar' || i.estatus === 'en_proceso') &&
          !esSinMaquina(i) && (
            <button
              className="btn ghost sm"
              onClick={() => onUbicacion(i)}
              disabled={bloqueadaRed}
            >
              <MapPin {...IC} />
              Sitio o cara
            </button>
          )}
        {onAsignarMaquina && puedeValidar && activa && esSinMaquina(i) && (
          <button
            className="btn ghost sm"
            onClick={() => onAsignarMaquina(i)}
            disabled={bloqueadaRed}
          >
            <MapPin {...IC} />
            Asignar máquina
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * memo (app pasmada sin señal, 24-sep-2026): la lista pinta hasta 150 y
 * antes se repintaban TODAS con cualquier render de la vista (abrir el alta,
 * un aviso, una tecla en el buscador). IncidenciasView le pasa props con
 * identidad estable (callbacks con useCallback, `can` con useMemo, la fila
 * tal cual de la lista); lo que cambie la tarjeta tiene que llegar por
 * props, incluido `minuto` para el reloj de SLA.
 */
export default memo(IncCard);

// ============================================================
// NOTA — "DEVOLVER AL REPORTANTE" EN LA VALIDACIÓN DE CAPTURA
// ============================================================
// El 26-ago-2026 se quitó el "Rechazar" de la captura (Erik), con el
// argumento de que ya existía el rechazo de la reparación. Son dos cosas
// distintas:
//
//   Rechazar reparación   El trabajo se hizo mal. Regresa al ÁREA para que
//                         lo rehaga. Estado: en_proceso.
//
//   Devolver captura      El reporte está mal: sitio equivocado, duplicado,
//                         o no es una incidencia. Regresa al REPORTANTE.
//                         Estado: rechazada.
//
// Sin el segundo, el validador solo podía aprobar un reporte mal hecho (y
// cargarle trabajo a un área, que además contaba en indicadores) o dejarlo
// en `por_validar` para siempre. En una prueba de Biobox (BBMM00017) se
// aprobó uno sin querer y hubo que rechazarlo a mano en la base.
//
// Volvió el 13-oct-2026 como "↩ Devolver al reportante", sin estado nuevo:
// el flujo ya existía del otro lado. La acción `devolver_captura` (cola de
// lib/acciones.ts) la pone `rechazada` con el motivo; la base avisa al
// reportante (rama `rechazada` de notificar_incidencia), la tarjeta enseña el
// motivo, el reportante corrige con ✏️ Editar y EditModal la regresa a
// `por_validar`. Al validarla de nuevo, el motivo se borra.

// ============================================================
// NOTA — SE QUITÓ TODO LO DE ASIGNAR TÉCNICO (ago-2026)
// ============================================================
// Por decisión de Erik. La razón de fondo: eran DOS modelos distintos
// conviviendo, y el segundo es el que la operación necesita.
//
//   MODELO VIEJO — la persona.  Un coordinador reparte incidencias entre
//     técnicos de tres áreas (AREAS_ASIGNABLES). El trabajo "es de alguien".
//
//   MODELO NUEVO — la máquina.  El operador llega a su sitio y ve TODO lo
//     abierto ahí, sea de quien sea. Si le toca, lo repara; si no, va con
//     quien le toca y pregunta por qué sigue detenido. El trabajo "es del
//     área", y la máquina es de su operador.
//
// Con los dos encendidos, una incidencia podía estar asignada a un técnico y
// al mismo tiempo ser responsabilidad del operador del sitio, sin que ninguno
// de los dos supiera cuál de las dos cosas mandaba.
//
// QUÉ SE QUITÓ: el botón, el modal, el chip 👷, el filtro "Mis asignadas", la
// constante AREAS_ASIGNABLES y el segundo botón de validar.
//
// QUÉ NO SE TOCÓ, y por qué:
//   · Las columnas `asignado_tecnico`, `asignado_tecnico_email`,
//     `asignado_por`, `asignado_en` y `assigned_to` siguen en la base con lo
//     que ya tenían. Borrarlas perdería el histórico de quién estuvo asignado
//     a qué, que es dato real aunque el flujo cambie.
//   · El trigger `notificar_tecnico` queda DESACTIVADO, no borrado
//     (ver quitar_asignacion_tecnico.sql). Reactivarlo es una línea.
//   · `repaired_by_email` no tiene nada que ver con esto y sigue igual: es
//     quien REGISTRÓ la reparación, y de ahí sale "Quién repara más". Que el
//     operador arregle algo y se le cuente sigue funcionando exactamente
//     igual que antes.
