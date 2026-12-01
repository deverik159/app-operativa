// ============================================================
// src/modules/bitacora-vv/BitacoraVVView.tsx
// Bitácora de Vía Verde: campañas, pautas y versiones.
//
// SUSTITUYE AL EXCEL "BITACORA <MES>": cada hoja de campaña de ese archivo
// es aquí una campaña con sus renglones de pauta. La diferencia de fondo no
// es la captura — es que un CAMBIO DE VERSIÓN deja de ser un correo: cierra
// la vigencia anterior, abre la nueva, y el historial (que escribe un
// trigger, no esta vista) guarda quién y cuándo. Los avisos también los
// pone la base (bitacora_vv_notificaciones.sql): un alta o cambio de versión
// avisa al rol pautas, y «programada» avisa a quien capturó la pauta.
//
// Reglas que el Excel no podía validar y aquí sí:
//   · La vigencia de una pauta vive DENTRO de las fechas de la campaña.
//   · Empalmes: si un espacio ya está pautado en esas fechas se avisa con
//     lista, pero se deja continuar — comercial revisa disponibilidad entre
//     ellos y hay bonus legítimos encimados (Erik, 22-sep-2026).
// ============================================================
import {
  Camera,
  CircleCheck,
  Clock,
  Download,
  LayoutGrid,
  Palette,
  Pencil,
  Plus,
  RadioTower,
  Repeat,
  RotateCw,
  Trash,
} from 'lucide-react';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { cargarXlsx } from '../../lib/xlsxDiferido';
import { sb } from '../../lib/supabase';
import { tope } from '../../lib/envios';
import { pareceSinRed } from '../../lib/enLinea';
import { prepararArchivos } from '../../lib/comprimirImagen';
import {
  aFotosLocales,
  revocarPreviews,
  subirFotos,
  type FotoLocal,
} from '../../lib/storage';
import { vigilarRender } from '../../lib/vigia';
import { diaCdmx } from '../../lib/fechasCdmx';
import { fondoTono } from '../../lib/tonos';
import CerrarModal from '../../components/CerrarModal';
import Ic from '../../components/Ic';
import DisponibilidadVV from './DisponibilidadVV';
import { etiquetaMes, planoDelDia, type PlanoDelDia } from './planoDelDia';
import { franjasTexto, type LineaOcup } from '../../lib/ocupacionVV';

/**
 * Texto del error de una escritura (12-nov-2026). Cada consulta lleva tope:
 * sin red no se sabe si alcanzó a guardarse, así que se pide revisar.
 */
function motivoRed(e: { message: string }): string {
  return pareceSinRed(e)
    ? 'la red no respondió y pudo haber quedado hecho. Recarga y revisa antes de repetirlo.'
    : e.message;
}

type Espacio = {
  clave: string;
  tipo_espacio: 'columna' | 'portico';
  tramo: string | null;
  tipo: string | null;
  sitio: string | null;
  nombre: string | null;
  activo: boolean;
  /** Slots que rotan en el espacio (vv_ocupacion, 19-oct-2026); sin la columna, el estándar. */
  slots?: number | null;
};

type Campana = {
  id: number;
  cliente: string;
  nombre: string;
  vendedor: string | null;
  administrador: string | null;
  quantum: string | null;
  fecha_inicio: string;
  fecha_fin: string;
  mediamonitor: boolean;
  espec_tomas: string | null;
  /** Campo nuevo del alta (comercial, 30-nov-2026). */
  observaciones?: string | null;
  estatus: string;
  creada_por: string;
};

/** Reservada o confirmada (30-nov-2026): por ahora es un dato de la pauta; no aparta el slot del plano. */
type EstatusVenta = 'reservada' | 'confirmada';

type Pauta = {
  id: number;
  campana_id: number;
  espacio_clave: string;
  /** VENTA, BONIFICACION o INTERCAMBIO; vacío solo si está reservada. */
  tipo_venta: string | null;
  /** Vacía hasta «Agregar versión» (30-nov-2026). */
  version: string | null;
  inicio: string;
  fin: string;
  horario_lv: string;
  horario_sd: string;
  testigos: boolean;
  observaciones: string | null;
  estatus: string;
  estatus_venta: EstatusVenta;
  /** Días elegidos (0 = lunes … 6 = domingo); null = todos los de la vigencia. */
  dias: number[] | null;
};

// Tipo de venta: las tres negociaciones del plano (antes VENTA o BONUS).
const TIPOS_VENTA: { v: string; l: string }[] = [
  { v: 'VENTA', l: 'Venta' },
  { v: 'BONIFICACION', l: 'Bonificación' },
  { v: 'INTERCAMBIO', l: 'Intercambio' },
];
const nombreTipo = (t: string | null) =>
  t ? TIPOS_VENTA.find((x) => x.v === t)?.l || t : 'Sin tipo';
const ESTATUS_VENTA: Record<EstatusVenta, { l: string; c: string; bg: string }> = {
  reservada: { l: 'Reservada', c: 'var(--st-amarillo)', bg: 'var(--st-amarillo-fondo)' },
  confirmada: { l: 'Confirmada', c: 'var(--st-azul)', bg: 'var(--st-azul-fondo)' },
};
const textoVersion = (v: string | null) => v ?? 'Sin versión';

/** Una pauta confirmada necesita el tipo; una reservada puede ir sin él. */
function errorVenta(estatus: EstatusVenta, tipo: string): string | null {
  if (estatus === 'confirmada' && !tipo)
    return 'Una pauta confirmada necesita el tipo: Venta, Bonificación o Intercambio.';
  return null;
}

/** Estatus y tipo, juntos en los tres formularios de pauta. */
function CamposVenta({
  estatus,
  tipo,
  onEstatus,
  onTipo,
}: {
  estatus: EstatusVenta;
  tipo: string;
  onEstatus: (e: EstatusVenta) => void;
  onTipo: (t: string) => void;
}) {
  return (
    <div className="row2">
      <div className="field">
        <label>Estatus</label>
        <select value={estatus} onChange={(e) => onEstatus(e.target.value as EstatusVenta)}>
          <option value="reservada">Reservada</option>
          <option value="confirmada">Confirmada</option>
        </select>
      </div>
      <div className="field">
        <label>Tipo{estatus === 'reservada' ? ' (opcional)' : ''}</label>
        <select value={tipo} onChange={(e) => onTipo(e.target.value)}>
          <option value="">{estatus === 'reservada' ? 'Sin tipo todavía' : '— elige —'}</option>
          {TIPOS_VENTA.map((t) => (
            <option key={t.v} value={t.v}>
              {t.l}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

type Hist = {
  id: number;
  accion: string;
  detalle: string | null;
  hecho_por: string;
  hecho_en: string;
};

/** Un visual de una versión: HOMBRE-MEX_A.jpg, MATADOR_PORT.jpg… */
type Arte = {
  id: number;
  campana_id: number;
  version: string;
  etiqueta: string | null;
  url: string;
  subido_por: string;
};

// Los fondos eran tintes oscuros escritos a mano (#2e2413, #12291c…): en el
// tema claro quedaban manchas negras bajo texto oscuro. Ahora son el tinte
// del tono, con su pareja clara (tema claro/oscuro, 24-sep-2026).
const EST_PAUTA: Record<string, { l: string; c: string; bg: string }> = {
  por_programar: { l: 'Por programar', c: 'var(--warn)', bg: fondoTono('ambar') },
  programada: { l: 'Programada', c: 'var(--ok)', bg: fondoTono('verde') },
  cerrada: { l: 'Cerrada', c: 'var(--muted)', bg: 'var(--tag-fondo)' },
};

const HORARIO_FULL = '00:00 - 23:59HRS';

// ------------------------------------------------------------
// Horario por franjas: el usuario marca horas, la base guarda el texto
// del formato ('07:00 - 21:59HRS'). Sin cambios de esquema.
// ------------------------------------------------------------
const DIAS_SEMANA = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'];
const TODAS_LAS_HORAS = Array.from({ length: 24 }, (_, i) => i);

/** Qué días de la semana (0=lun … 6=dom) toca la vigencia elegida. */
function diasEnRango(inicio: string, fin: string): Set<number> {
  const s = new Set<number>();
  if (!inicio || !fin || fin < inicio) return s;
  const d = new Date(inicio + 'T12:00:00');
  const limite = new Date(fin + 'T12:00:00');
  for (let i = 0; i < 7 && d <= limite; i++) {
    s.add((d.getDay() + 6) % 7);
    d.setDate(d.getDate() + 1);
  }
  return s;
}

/**
 * Días que de verdad lleva la pauta: los que toca la vigencia, limitados a
 * los elegidos (null = todos). Comercial pidió no amarrar los días a la
 * vigencia: en un mes puede ir solo lunes, miércoles y viernes (30-nov-2026).
 */
function diasEfectivos(inicio: string, fin: string, elegidos: number[] | null): Set<number> {
  const s = diasEnRango(inicio, fin);
  if (!elegidos) return s;
  return new Set([...s].filter((d) => elegidos.includes(d)));
}

/** Lo que se guarda en vv_pautas.dias: null si van todos los días de la vigencia. */
function diasAGuardar(inicio: string, fin: string, elegidos: number[] | null): number[] | null {
  if (!elegidos) return null;
  const rango = diasEnRango(inicio, fin);
  const efectivos = [...diasEfectivos(inicio, fin, elegidos)].sort((a, b) => a - b);
  return efectivos.length === rango.size ? null : efectivos;
}

/** [0, 2, 4] → 'LUN, MIE, VIE' (solo cuando no son todos). */
function textoDias(dias: number[] | null): string {
  return dias ? dias.map((d) => DIAS_SEMANA[d]).join(', ') : '';
}

/** De franjas marcadas al texto del formato. Contiguas se colapsan. */
function horasATexto(horas: number[]): string {
  const set = [...new Set(horas)].sort((a, b) => a - b);
  if (set.length === 24) return HORARIO_FULL;
  if (!set.length) return '';
  const partes: string[] = [];
  let ini = set[0];
  let prev = set[0];
  for (let i = 1; i <= set.length; i++) {
    const h = set[i];
    if (h !== prev + 1) {
      partes.push(
        `${String(ini).padStart(2, '0')}:00 - ${String(prev).padStart(2, '0')}:59HRS`
      );
      ini = h;
    }
    prev = h;
  }
  return partes.join(' / ');
}

/** Del texto guardado a franjas, para precargar "Siguiente versión". */
function textoAHoras(texto: string): number[] {
  const t = (texto || '').trim();
  if (!t || /24\s*HRS/i.test(t)) return [...TODAS_LAS_HORAS];
  const horas = new Set<number>();
  const re = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g;
  let m: RegExpExecArray | null;
  let alguna = false;
  while ((m = re.exec(t))) {
    alguna = true;
    const a = Math.min(23, parseInt(m[1], 10));
    let b = Math.min(23, parseInt(m[3], 10));
    // '22:00' como fin significa que la franja 22 ya NO va.
    if (m[4] === '00' && b > a) b -= 1;
    for (let h = a; h <= b; h++) horas.add(h);
  }
  // Texto a mano que no se entiende → día completo, que es el default del formato.
  return alguna ? [...horas] : [...TODAS_LAS_HORAS];
}

/**
 * Del estado de franjas a los textos que se guardan, validando según los
 * días que toca la vigencia. Lo comparten el alta en lote y la captura
 * por espacio: una sola fuente de la regla.
 */
function textosHorario(
  inicio: string,
  fin: string,
  diasSel: number[] | null,
  horasLV: number[],
  horasSD: number[],
  sdIgual: boolean
): { error?: string; lv: string; sd: string } {
  const dias = diasEfectivos(inicio, fin, diasSel);
  if (inicio && fin && fin >= inicio && dias.size === 0)
    return { error: 'Elige al menos un día de la semana.', lv: '', sd: '' };
  const hayLV = [0, 1, 2, 3, 4].some((d) => dias.has(d));
  const haySD = dias.has(5) || dias.has(6);
  const sdHereda = hayLV && sdIgual;
  if (hayLV && horasLV.length === 0)
    return { error: 'Marca las franjas del horario de lunes a viernes.', lv: '', sd: '' };
  if (haySD && !sdHereda && horasSD.length === 0)
    return { error: 'Marca las franjas del horario de sábado y domingo.', lv: '', sd: '' };
  return {
    lv: hayLV ? horasATexto(horasLV) : 'NO APLICA',
    sd: haySD ? horasATexto(sdHereda ? horasLV : horasSD) : 'NO APLICA',
  };
}

/** Rejilla de 24 franjas con "24 HRS" y "Limpiar", como el mockup de Erik. */
function FranjaHoras({
  titulo,
  horas,
  onChange,
}: {
  titulo: string;
  horas: number[];
  onChange: (h: number[]) => void;
}) {
  const toggle = (h: number) =>
    onChange(horas.includes(h) ? horas.filter((x) => x !== h) : [...horas, h]);
  return (
    <div className="field">
      <label>{titulo}</label>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
        <button type="button" className="btn ghost sm" onClick={() => onChange([...TODAS_LAS_HORAS])}>
          24 HRS
        </button>
        <button type="button" className="btn ghost sm" onClick={() => onChange([])}>
          Limpiar
        </button>
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
          {horas.length === 0
            ? 'Marca las franjas (cada una = 1 hora)'
            : horasATexto(horas)}
        </span>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(44px, 1fr))',
          gap: 6,
        }}
      >
        {TODAS_LAS_HORAS.map((h) => {
          const activa = horas.includes(h);
          return (
            <button
              key={h}
              type="button"
              onClick={() => toggle(h)}
              style={{
                // 40 px de alto (12-nov-2026): medían ~29 en el teléfono.
                minHeight: 40,
                padding: '7px 0',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid ' + (activa ? 'var(--accent)' : 'var(--line)'),
                background: activa ? 'var(--accent)' : 'var(--panel2)',
                color: activa ? 'var(--sobre-acento)' : 'var(--txt)',
              }}
            >
              {String(h).padStart(2, '0')}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function fechaCorta(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  const meses = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  return `${Number(d)} ${meses[Number(m) - 1]} ${a}`;
}

/**
 * Cuándo pasó un movimiento del historial, en hora de CDMX y no del
 * teléfono: el día salía de la fecha UTC, y lo hecho después de las 18:00
 * aparecía con el día siguiente (mismo criterio que lib/fechasCdmx).
 */
function cuandoCdmx(iso: string): string {
  const opciones = { hour: '2-digit', minute: '2-digit' } as const;
  let hora: string;
  try {
    hora = new Date(iso).toLocaleTimeString('es-MX', { ...opciones, timeZone: 'America/Mexico_City' });
  } catch {
    hora = new Date(iso).toLocaleTimeString('es-MX', opciones); // teléfono sin la zona
  }
  return `${fechaCorta(diaCdmx(iso))} ${hora}`;
}

/** Suma días a una fecha ISO sin pelearse con zonas horarias. */
function sumarDias(iso: string, dias: number): string {
  const d = new Date(iso.slice(0, 10) + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Hoy en hora LOCAL: toISOString() es UTC y de noche ya marca mañana. */
function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * La RLS niega un cambio SIN error: responde 0 filas. Un guardado que no
 * tocó nada nunca se muestra como éxito, así que cada edición y borrado
 * pide de vuelta las filas tocadas (.select('id')) y pasa por aquí.
 * Da true si se aplicó a todas las esperadas; si no, avisa y da false.
 */
function aplicoATodas(accion: string, tocadas: unknown[] | null, esperadas: number): boolean {
  const n = tocadas?.length ?? 0;
  if (n >= esperadas) return true;
  const porque =
    'Puede que tu rol no lo permita o que alguien más ya lo haya cambiado o quitado. Refresca con ↻ (Recargar) para ver lo último.';
  alert(
    n === 0
      ? `No se pudo ${accion}: la base no aplicó el cambio. ${porque}`
      : `Al ${accion} solo se aplicó a ${n} de ${esperadas} espacios. ${porque}`
  );
  return false;
}

/**
 * Nombre presentable de un espacio: '414' o 'POR_0008 · San Antonio Norte'.
 * Los pórticos llevan clave y nombre (comercial, 30-nov-2026).
 */
function nombreEspacio(e: Espacio): string {
  if (e.tipo_espacio === 'portico') return `${e.clave} · ${e.sitio} ${e.nombre}`;
  return e.clave;
}

/** Nombre de campaña en «Hoy al aire»: hasta 2 líneas (en una se cortaba casi siempre). */
const DOS_LINEAS: React.CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  overflowWrap: 'anywhere',
};

/**
 * Grupo de renglones que comparten versión y vigencia: es la unidad con la
 * que se piensa la bitácora ("esta versión, en estas columnas, estas
 * fechas") y sobre la que operan los botones.
 */
type Grupo = {
  key: string;
  version: string | null;
  tipo_venta: string | null;
  estatus_venta: EstatusVenta;
  dias: number[] | null;
  inicio: string;
  fin: string;
  horario_lv: string;
  horario_sd: string;
  testigos: boolean;
  observaciones: string | null;
  filas: Pauta[];
  estatus: string; // el común, o 'mixto'
};

function agrupar(pautas: Pauta[]): Grupo[] {
  const m = new Map<string, Grupo>();
  pautas.forEach((p) => {
    const key = [
      p.version ?? '∅',
      p.tipo_venta ?? '∅',
      p.estatus_venta,
      (p.dias || []).join(','),
      p.inicio,
      p.fin,
      p.horario_lv,
      p.horario_sd,
    ].join('|');
    const g = m.get(key);
    if (g) {
      g.filas.push(p);
      if (g.estatus !== p.estatus) g.estatus = 'mixto';
    } else {
      m.set(key, {
        key,
        version: p.version,
        tipo_venta: p.tipo_venta,
        estatus_venta: p.estatus_venta,
        dias: p.dias,
        inicio: p.inicio,
        fin: p.fin,
        horario_lv: p.horario_lv,
        horario_sd: p.horario_sd,
        testigos: p.testigos,
        observaciones: p.observaciones,
        filas: [p],
        estatus: p.estatus,
      });
    }
  });
  // Vigencia más reciente arriba; a igual inicio, por orden alfabético del
  // tipo (BONIFICACION antes que VENTA). Ojo: el primero es el que precarga
  // «Agregar pauta».
  return [...m.values()].sort(
    (a, b) =>
      b.inicio.localeCompare(a.inicio) || (a.tipo_venta || '').localeCompare(b.tipo_venta || '')
  );
}

/**
 * Días derivados de la vigencia + rejillas de franjas. Si el rango no toca
 * fin de semana, la sección S-D ni aparece (y al revés). Lo usan el alta
 * en lote y la captura por espacio.
 */
function SelectorHorario({
  inicio,
  fin,
  diasSel,
  onDias,
  horasLV,
  horasSD,
  sdIgual,
  onLV,
  onSD,
  onSdIgual,
}: {
  inicio: string;
  fin: string;
  /** Días elegidos; null = todos los que toca la vigencia. */
  diasSel: number[] | null;
  onDias: React.Dispatch<React.SetStateAction<number[] | null>>;
  horasLV: number[];
  horasSD: number[];
  sdIgual: boolean;
  onLV: (h: number[]) => void;
  onSD: (h: number[]) => void;
  onSdIgual: (v: boolean) => void;
}) {
  const rango = diasEnRango(inicio, fin);
  const dias = diasEfectivos(inicio, fin, diasSel);
  const hayLV = [0, 1, 2, 3, 4].some((d) => dias.has(d));
  const haySD = dias.has(5) || dias.has(6);
  // Ya no se bloquean (30-nov-2026): dentro de la vigencia se puede quitar
  // cualquier día. Si quedan todos, se guarda como «todos» (null).
  // Sobre el valor más reciente: dos toques seguidos no se pisan.
  const toggleDia = (i: number) =>
    onDias((prev) => {
      const base = prev ? prev.filter((d) => rango.has(d)) : [...rango];
      const nuevo = base.includes(i) ? base.filter((d) => d !== i) : [...base, i];
      return nuevo.length === rango.size ? null : nuevo.sort((a, b) => a - b);
    });
  return (
    <>
      <div className="field">
        <label>Días de la semana</label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {DIAS_SEMANA.map((d, i) => {
            const posible = rango.has(i);
            const activo = dias.has(i);
            return (
              <button
                key={d}
                type="button"
                disabled={!posible}
                aria-pressed={activo}
                onClick={() => toggleDia(i)}
                title={posible ? undefined : 'La vigencia no toca este día'}
                style={{
                  minHeight: 40,
                  minWidth: 48,
                  padding: '6px 11px',
                  borderRadius: 8,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: posible ? 'pointer' : 'default',
                  border: '1px solid ' + (activo ? 'var(--accent)' : 'var(--line)'),
                  background: activo ? 'var(--accent)' : 'transparent',
                  color: activo ? 'var(--sobre-acento)' : 'var(--muted)',
                  opacity: posible ? 1 : 0.4,
                }}
              >
                {d}
              </button>
            );
          })}
        </div>
        {rango.size > 1 && (
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
            Toca un día para quitarlo; por ejemplo, solo lunes, miércoles y viernes.
          </div>
        )}
      </div>

      {hayLV && (
        <FranjaHoras titulo="Horario lunes a viernes" horas={horasLV} onChange={onLV} />
      )}
      {haySD && hayLV && (
        <div className="field">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={sdIgual}
              onChange={(e) => onSdIgual(e.target.checked)}
              style={{ width: 'auto' }}
            />
            Sábado y domingo con el mismo horario
          </label>
        </div>
      )}
      {haySD && !(hayLV && sdIgual) && (
        <FranjaHoras titulo="Horario sábado y domingo" horas={horasSD} onChange={onSD} />
      )}
    </>
  );
}

// ------------------------------------------------------------
// Formulario de campaña (alta y edición comparten el mismo modal)
// ------------------------------------------------------------
type CampForm = {
  cliente: string;
  nombre: string;
  vendedor: string;
  administrador: string;
  quantum: string;
  fecha_inicio: string;
  fecha_fin: string;
  mediamonitor: boolean;
  espec_tomas: string;
  observaciones: string;
};

const CAMP_VACIA: CampForm = {
  cliente: '', nombre: '', vendedor: '', administrador: '', quantum: '',
  fecha_inicio: '', fecha_fin: '', mediamonitor: false, espec_tomas: '', observaciones: '',
};

function BitacoraVVView({
  email,
  puedeCapturar,
  puedeProgramar,
  recargarSignal = 0,
}: {
  email: string;
  puedeCapturar: boolean;
  puedeProgramar: boolean;
  /** Se incrementa al tocar una notificación de la bitácora: recarga los datos. */
  recargarSignal?: number;
}) {
  vigilarRender('BitacoraVVView');
  const [espacios, setEspacios] = useState<Espacio[]>([]);
  const [campanas, setCampanas] = useState<Campana[]>([]);
  const [pautas, setPautas] = useState<Pauta[]>([]);
  const [artes, setArtes] = useState<Arte[]>([]);
  /** Catálogo para el desplegable de vendedor (vv_vendedores, 30-nov-2026). */
  const [vendedores, setVendedores] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [err, setErr] = useState('');

  const [q, setQ] = useState('');
  const [verCerradas, setVerCerradas] = useState(false);
  const [campSel, setCampSel] = useState<Campana | null>(null);

  // Modales
  const [formCamp, setFormCamp] = useState<CampForm | null>(null);
  const [editando, setEditando] = useState<number | null>(null); // id si es edición
  const [addPauta, setAddPauta] = useState(false);
  const [cambioDe, setCambioDe] = useState<Grupo | null>(null);
  const [guardando, setGuardando] = useState(false);

  // Historial de la campaña abierta (se pide al desplegarlo, no antes)
  const [histAbierto, setHistAbierto] = useState(false);
  const [hist, setHist] = useState<Hist[] | null>(null);

  const cargar = useCallback(async () => {
    setErr('');
    const [re, rc, rp, ra, rv] = await Promise.all([
      sb.from('vv_espacios').select('*').eq('activo', true).order('clave'),
      sb.from('vv_campanas').select('*').order('fecha_inicio', { ascending: false }),
      sb.from('vv_pautas').select('*').order('inicio'),
      sb.from('vv_artes').select('*').order('version').order('etiqueta'),
      sb.from('vv_vendedores').select('nombre').eq('activo', true).order('nombre'),
    ]);
    // El catálogo de vendedores no tumba la vista: sin él, el campo queda
    // como texto libre.
    if (!rv.error) setVendedores(((rv.data as { nombre: string }[]) || []).map((v) => v.nombre));
    const e = re.error || rc.error || rp.error || ra.error;
    if (e) {
      // Con mala señal se CONSERVA lo que ya estaba: vaciar las listas en
      // una recarga fallida hacía desaparecer la bitácora de la pantalla.
      setErr('No se pudo cargar Pauta VV: ' + e.message);
      setCargando(false);
      return;
    }
    setEspacios((re.data as Espacio[]) || []);
    setCampanas((rc.data as Campana[]) || []);
    // Sin la migración del 30-nov-2026 las filas no traen estatus de venta
    // ni días: se leen como confirmadas y de todos los días.
    setPautas(
      ((rp.data as Pauta[]) || []).map((p) => ({
        ...p,
        estatus_venta: p.estatus_venta ?? 'confirmada',
        dias: p.dias ?? null,
      }))
    );
    setArtes((ra.data as Arte[]) || []);
    setCargando(false);
  }, []);

  // recargarSignal: tocar una notificación de la bitácora con la pestaña ya
  // abierta debe refrescar los datos, no dejar la lista vieja.
  useEffect(() => {
    cargar();
  }, [cargar, recargarSignal]);

  const porClave = useMemo(() => {
    const m: Record<string, Espacio> = {};
    espacios.forEach((e) => (m[e.clave] = e));
    return m;
  }, [espacios]);

  const pautasDe = useMemo(() => {
    const m = new Map<number, Pauta[]>();
    pautas.forEach((p) => {
      const arr = m.get(p.campana_id) || [];
      arr.push(p);
      m.set(p.campana_id, arr);
    });
    return m;
  }, [pautas]);

  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return campanas.filter((c) => {
      if (!verCerradas && c.estatus === 'cerrada') return false;
      if (!t) return true;
      return (
        c.cliente.toLowerCase().includes(t) ||
        c.nombre.toLowerCase().includes(t) ||
        (c.quantum || '').toLowerCase().includes(t)
      );
    });
  }, [campanas, q, verCerradas]);

  // La seleccionada, siempre fresca tras recargar.
  const campana = useMemo(
    () => (campSel ? campanas.find((c) => c.id === campSel.id) || null : null),
    [campSel, campanas]
  );
  const grupos = useMemo(
    () => (campana ? agrupar(pautasDe.get(campana.id) || []) : []),
    [campana, pautasDe]
  );

  const abrirCampana = (c: Campana) => {
    setCampSel(c);
    setHistAbierto(false);
    setHist(null);
  };

  // ------------------------------------------------------------
  // Campaña: guardar (alta o edición) y cerrar
  // ------------------------------------------------------------
  const guardarCampana = async () => {
    if (!formCamp) return;
    const f = formCamp;
    if (!f.cliente.trim() || !f.nombre.trim() || !f.fecha_inicio || !f.fecha_fin) {
      alert('Cliente, campaña y las dos fechas son obligatorios.');
      return;
    }
    if (f.fecha_fin < f.fecha_inicio) {
      alert('La fecha fin no puede ser antes del inicio.');
      return;
    }
    setGuardando(true);
    const datos = {
      cliente: f.cliente.trim(),
      nombre: f.nombre.trim(),
      vendedor: f.vendedor.trim() || null,
      administrador: f.administrador.trim() || null,
      quantum: f.quantum.trim() || null,
      fecha_inicio: f.fecha_inicio,
      fecha_fin: f.fecha_fin,
      mediamonitor: f.mediamonitor,
      espec_tomas: f.espec_tomas.trim() || null,
      observaciones: f.observaciones.trim() || null,
    };
    // Si falla, la ventana se queda abierta con lo capturado para
    // reintentar: cerrarla tiraba todo lo escrito.
    let ok = false;
    if (editando) {
      const { data, error } = await sb
        .from('vv_campanas')
        .update(datos)
        .eq('id', editando)
        .select('id').abortSignal(tope(30000));
      if (error) alert('No se pudo guardar: ' + motivoRed(error));
      else ok = aplicoATodas('guardar la campaña', data, 1);
    } else {
      const { data, error } = await sb
        .from('vv_campanas')
        .insert({ ...datos, creada_por: email })
        .select()
        .abortSignal(tope(30000)).single();
      if (error) alert('No se pudo crear la campaña: ' + motivoRed(error));
      else {
        ok = true;
        if (data) setCampSel(data as Campana);
      }
    }
    setGuardando(false);
    if (ok) {
      setFormCamp(null);
      setEditando(null);
    }
    cargar();
  };

  const cerrarCampana = async (c: Campana) => {
    if (
      !confirm(
        `¿Cerrar la campaña "${c.nombre}"? Deja de salir en «Hoy al aire» y en la lista (solo con «Ver cerradas»). No se puede reabrir desde la app.`
      )
    )
      return;
    const { data, error } = await sb
      .from('vv_campanas')
      .update({ estatus: 'cerrada' })
      .eq('id', c.id)
      .select('id').abortSignal(tope(30000));
    if (error) alert('No se pudo cerrar: ' + motivoRed(error));
    else aplicoATodas('cerrar la campaña', data, 1);
    cargar();
  };

  // ------------------------------------------------------------
  // Empalmes: mismas fechas, mismo espacio, en OTRA campaña. Cuentan
  // también las campañas cerradas: el filtro es el estatus de la PAUTA, y
  // ningún código la pone en 'cerrada'.
  // Dentro de la misma campaña encimarse es normal (la VENTA y su BONUS
  // comparten fechas); el empalme que importa es la doble venta.
  // Devuelve las líneas del aviso, o [] si está libre.
  // ------------------------------------------------------------
  const buscarEmpalmes = async (
    claves: string[],
    inicio: string,
    fin: string,
    campanaId: number
  ): Promise<string[]> => {
    const { data } = await sb
      .from('vv_pautas')
      .select('id,espacio_clave,version,inicio,fin,campana_id,vv_campanas(cliente,nombre)')
      .in('espacio_clave', claves)
      .neq('estatus', 'cerrada')
      .neq('campana_id', campanaId)
      .lte('inicio', fin)
      .gte('fin', inicio).abortSignal(tope(30000));
    return ((data as unknown as (Pauta & { vv_campanas: { cliente: string; nombre: string } | null })[]) || [])
      .map(
        (p) =>
          `· ${p.espacio_clave}: ${p.vv_campanas?.nombre || 'otra campaña'} (${textoVersion(p.version)}) ${fechaCorta(p.inicio)}–${fechaCorta(p.fin)}`
      );
  };

  // ------------------------------------------------------------
  // Alta de pauta (un renglón por espacio elegido)
  // ------------------------------------------------------------
  // Desde el 30-nov-2026 el alta ya no pide versión (nombre del arte) ni
  // testigos: lleva estatus (reservada o confirmada), tipo y días. La
  // versión se pone después con «Agregar versión».
  const [nf, setNf] = useState({
    estatus_venta: 'reservada' as EstatusVenta,
    tipo_venta: '',
    inicio: '',
    fin: '',
    observaciones: '',
    claves: [] as string[],
  });
  // Horario por franjas. sdIgual: en la mayoría de las pautas el fin de
  // semana lleva el mismo horario; solo se abre la segunda rejilla si no.
  const [horasLV, setHorasLV] = useState<number[]>([...TODAS_LAS_HORAS]);
  const [horasSD, setHorasSD] = useState<number[]>([...TODAS_LAS_HORAS]);
  const [sdIgual, setSdIgual] = useState(true);
  /** Días elegidos dentro de la vigencia; null = todos. */
  const [diasSel, setDiasSel] = useState<number[] | null>(null);

  /**
   * El alta arranca precargada con la vigencia MÁS RECIENTE de la campaña
   * (ids, fechas, días y horario): casi nunca cambian (Erik, 22-sep-2026).
   * Sin pautas previas, los defaults de siempre.
   */
  const abrirAddPauta = () => {
    if (!campana) return;
    const ultima = grupos[0]; // agrupar() ordena por inicio descendente
    setNf({
      estatus_venta: 'reservada',
      tipo_venta: '',
      inicio: ultima ? ultima.inicio : campana.fecha_inicio,
      fin: ultima ? ultima.fin : campana.fecha_fin,
      observaciones: '',
      claves: ultima ? ultima.filas.map((f) => f.espacio_clave) : [],
    });
    setDiasSel(ultima ? ultima.dias : null);
    setHorasLV(ultima ? textoAHoras(ultima.horario_lv) : [...TODAS_LAS_HORAS]);
    setHorasSD(ultima ? textoAHoras(ultima.horario_sd) : [...TODAS_LAS_HORAS]);
    setSdIgual(ultima ? ultima.horario_sd.trim() === ultima.horario_lv.trim() : true);
    setAddPauta(true);
  };

  const guardarPauta = async () => {
    if (!campana) return;
    if (!nf.claves.length) return alert('Elige al menos un espacio.');
    const ev = errorVenta(nf.estatus_venta, nf.tipo_venta);
    if (ev) return alert(ev);
    if (!nf.inicio || !nf.fin || nf.fin < nf.inicio)
      return alert('Revisa la vigencia: fin no puede ser antes del inicio.');
    if (nf.inicio < campana.fecha_inicio || nf.fin > campana.fecha_fin)
      return alert(
        `La vigencia debe caer dentro de la campaña (${fechaCorta(campana.fecha_inicio)} – ${fechaCorta(campana.fecha_fin)}).`
      );

    // El horario sale de las franjas, y solo el que aplica según los días
    // elegidos (una pauta de fin de semana no lleva L-V).
    const th = textosHorario(nf.inicio, nf.fin, diasSel, horasLV, horasSD, sdIgual);
    if (th.error) return alert(th.error);
    const textoLV = th.lv;
    const textoSD = th.sd;

    setGuardando(true);
    const empalmes = await buscarEmpalmes(nf.claves, nf.inicio, nf.fin, campana.id);
    if (empalmes.length) {
      const sigue = confirm(
        `OJO — ${empalmes.length} empalme(s) en esas fechas:\n\n${empalmes.slice(0, 12).join('\n')}${empalmes.length > 12 ? '\n…' : ''}\n\n¿Continuar de todos modos?`
      );
      if (!sigue) {
        setGuardando(false);
        return;
      }
    }
    const filas = nf.claves.map((clave) => ({
      campana_id: campana.id,
      espacio_clave: clave,
      estatus_venta: nf.estatus_venta,
      tipo_venta: nf.tipo_venta || null,
      version: null,
      inicio: nf.inicio,
      fin: nf.fin,
      dias: diasAGuardar(nf.inicio, nf.fin, diasSel),
      horario_lv: textoLV,
      horario_sd: textoSD,
      observaciones: nf.observaciones.trim() || null,
      creada_por: email,
    }));
    const { error } = await sb.from('vv_pautas').insert(filas).abortSignal(tope(30000));
    if (error) alert('No se pudo guardar la pauta: ' + motivoRed(error));
    else setAddPauta(false);
    setGuardando(false);
    cargar();
  };

  // ------------------------------------------------------------
  // "Hoy al aire": qué versión tiene cada espacio en una fecha — la vista
  // que pautas nunca tuvo con el Excel. Las versiones salen de lo ya
  // cargado (pautas vigentes de campañas activas); desde el 19-oct-2026
  // se cruzan con el plano de columnas (planoDelDia): lo que el plano pone
  // al aire esa fecha, con slot y horario.
  // ------------------------------------------------------------
  // Vista de la lista: campañas, «Hoy al aire» o la disponibilidad por
  // slot (DisponibilidadVV, fase 1 del 19-oct-2026).
  // Desde el 30-nov-2026 se entra a Disponibilidad (es la primera pestaña);
  // al tocar un aviso de la Bitácora se va a Campañas, que es donde está
  // lo que avisa.
  const [vista, setVista] = useState<'campanas' | 'aire' | 'disponibilidad'>(
    recargarSignal > 0 ? 'campanas' : 'disponibilidad'
  );
  useEffect(() => {
    if (recargarSignal > 0) setVista('campanas');
  }, [recargarSignal]);
  const vistaAire = vista === 'aire';
  const [fechaAire, setFechaAire] = useState(hoyLocal());

  const alAire = useMemo(() => {
    const f = fechaAire || hoyLocal();
    const activas = new Map(
      campanas.filter((c) => c.estatus === 'activa').map((c) => [c.id, c])
    );
    // Día de la semana de la fecha (0 = lunes): una pauta con días elegidos
    // solo está al aire esos días.
    const diaSemana = (new Date(f + 'T12:00:00').getDay() + 6) % 7;
    const m = new Map<string, { c: Campana; p: Pauta }[]>();
    pautas.forEach((p) => {
      const c = activas.get(p.campana_id);
      if (!c || p.estatus === 'cerrada') return;
      if (p.inicio > f || p.fin < f) return;
      if (p.dias && !p.dias.includes(diaSemana)) return;
      const arr = m.get(p.espacio_clave) || [];
      arr.push({ c, p });
      m.set(p.espacio_clave, arr);
    });
    return m;
  }, [pautas, campanas, fechaAire]);

  // Cruce con el plano (Erik, 19-oct-2026): al elegir una fecha, cada
  // columna y pórtico muestra lo que el plano pone al aire ese día.
  const [planoAire, setPlanoAire] = useState<PlanoDelDia | null>(null);
  const [cargandoPlano, setCargandoPlano] = useState(true); // hasta la primera respuesta
  const [aireAbiertas, setAireAbiertas] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!vistaAire) return;
    let vigente = true; // una fecha nueva gana a la respuesta vieja
    setPlanoAire(null); // no mostrar lo de la fecha anterior mientras carga
    setCargandoPlano(true);
    planoDelDia(fechaAire || hoyLocal())
      .catch((e) => ({ lineas: [], plano: null, error: (e as Error).message }) as PlanoDelDia)
      .then((r) => {
        if (!vigente) return;
        setPlanoAire(r);
        setCargandoPlano(false);
      });
    return () => {
      vigente = false;
    };
  }, [vistaAire, fechaAire, recargarSignal]);
  const planoPorEspacio = useMemo(() => {
    const m = new Map<string, LineaOcup[]>();
    (planoAire?.lineas || []).forEach((l) => {
      const arr = m.get(l.espacio) || [];
      arr.push(l);
      m.set(l.espacio, arr);
    });
    m.forEach((arr) => arr.sort((a, b) => a.slot - b.slot || (a.horas[0] ?? 0) - (b.horas[0] ?? 0)));
    return m;
  }, [planoAire]);

  // ------------------------------------------------------------
  // Export a Excel con el FORMATO BITACORA: se sigue entregando el mismo
  // archivo de siempre (cliente, Mediamonitor), pero generado, no tecleado.
  // ------------------------------------------------------------
  const exportarExcel = async (c: Campana) => {
    // La librería se baja hasta aquí (ver xlsxDiferido): sin red, se avisa.
    let XLSX: typeof import('xlsx');
    try {
      XLSX = await cargarXlsx();
    } catch {
      alert('No se pudo preparar el Excel. Revisa tu conexión e inténtalo de nuevo.');
      return;
    }
    const filas = (pautasDe.get(c.id) || [])
      .slice()
      .sort(
        (a, b) =>
          a.espacio_clave.localeCompare(b.espacio_clave) ||
          a.inicio.localeCompare(b.inicio)
      );
    const aoa: (string | number)[][] = [
      ['CLIENTE', c.cliente],
      ['CAMPAÑA', c.nombre],
      ['VENDEDOR', c.vendedor || '', '', 'ADMINISTRADOR', c.administrador || ''],
      ['FECHA INICIO', c.fecha_inicio, '', 'FECHA FIN', c.fecha_fin],
      ['MEDIAMONITOR', c.mediamonitor ? 'SI' : 'NO', '', 'QUANTUM', c.quantum || ''],
      ['ESPECIFICACIONES DE TOMAS', c.espec_tomas || ''],
      ['OBSERVACIONES', c.observaciones || ''],
      [],
      [
        'ID COLUMNA', 'TIPO', 'UBICACIÓN', 'CAMPAÑA', 'ESTATUS', 'TIPO DE VENTA',
        'VERSION', 'INICIO', 'FIN', 'DÍAS', 'HORARIO LUNES A VIERNES',
        'HORARIO SABADO Y DOMINGO', 'OBSERVACIONES', 'PROGRAMACIÓN',
      ],
      ...filas.map((p) => {
        const e = porClave[p.espacio_clave];
        return [
          p.espacio_clave,
          e ? (e.tipo_espacio === 'portico' ? 'PÓRTICO' : e.tipo || '') : '',
          e ? (e.tipo_espacio === 'portico' ? `${e.sitio} ${e.nombre}` : e.tramo || '') : '',
          c.nombre,
          ESTATUS_VENTA[p.estatus_venta]?.l.toUpperCase() || p.estatus_venta,
          p.tipo_venta || '',
          p.version || '',
          p.inicio,
          p.fin,
          textoDias(p.dias) || 'TODOS',
          p.horario_lv,
          p.horario_sd,
          p.observaciones || '',
          EST_PAUTA[p.estatus]?.l || p.estatus,
        ];
      }),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 12 }, { wch: 9 }, { wch: 16 }, { wch: 24 }, { wch: 12 }, { wch: 14 },
      { wch: 30 }, { wch: 11 }, { wch: 11 }, { wch: 16 }, { wch: 24 }, { wch: 24 },
      { wch: 34 }, { wch: 14 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BITACORA');
    const limpio = (t: string) => t.replace(/[^\p{L}\p{N} _-]/gu, '').trim();
    XLSX.writeFile(wb, `BITACORA_${limpio(c.cliente)}_${limpio(c.nombre)}.xlsx`);
  };

  // ------------------------------------------------------------
  // FULL con rotación: todas las columnas, cada una con SU versión, en
  // ciclo (el patrón de IKEA: CAMASTRO → FRUTERO → MESA CAFÉ → … repetido
  // en el orden del inventario), con la previa editable espacio por
  // espacio. Los pórticos llevan su versión propia (MESA EXTERIOR_PORT).
  // ------------------------------------------------------------
  const [full, setFull] = useState<null | {
    versiones: string;
    estatus_venta: EstatusVenta;
    tipo_venta: string;
    inicio: string;
    fin: string;
    incluirPorticos: boolean;
    versionPorticos: string;
    asignacion: Record<string, string> | null;
  }>(null);

  const abrirFull = () => {
    if (!campana) return;
    setFull({
      versiones: '',
      estatus_venta: 'confirmada',
      tipo_venta: 'VENTA',
      inicio: campana.fecha_inicio,
      fin: campana.fecha_fin,
      incluirPorticos: true,
      versionPorticos: '',
      asignacion: null,
    });
    setDiasSel(null);
    setHorasLV([...TODAS_LAS_HORAS]);
    setHorasSD([...TODAS_LAS_HORAS]);
    setSdIgual(true);
  };

  const versionesDeFull = (texto: string): string[] =>
    texto
      .split('\n')
      .map((v) => v.trim())
      .filter(Boolean);

  const generarRotacion = () => {
    if (!full) return;
    const lista = versionesDeFull(full.versiones);
    if (!lista.length) return alert('Escribe las versiones, una por renglón, en el orden del layout.');
    if (full.incluirPorticos && !full.versionPorticos.trim())
      return alert('Falta la versión de los pórticos (o desmarca "incluir pórticos").');
    const asignacion: Record<string, string> = {};
    // El catálogo ya viene ordenado por clave: la rotación sigue ese orden,
    // igual que el layout recorre la vía.
    espacios
      .filter((e) => e.tipo_espacio === 'columna')
      .forEach((e, i) => {
        asignacion[e.clave] = lista[i % lista.length];
      });
    if (full.incluirPorticos) {
      espacios
        .filter((e) => e.tipo_espacio === 'portico')
        .forEach((e) => {
          asignacion[e.clave] = full.versionPorticos.trim();
        });
    }
    setFull({ ...full, asignacion });
  };

  const guardarFull = async () => {
    if (!campana || !full || !full.asignacion) return;
    if (!full.inicio || !full.fin || full.fin < full.inicio)
      return alert('Revisa la vigencia: fin no puede ser antes del inicio.');
    if (full.inicio < campana.fecha_inicio || full.fin > campana.fecha_fin)
      return alert(
        `La vigencia debe caer dentro de la campaña (${fechaCorta(campana.fecha_inicio)} – ${fechaCorta(campana.fecha_fin)}).`
      );
    const ev = errorVenta(full.estatus_venta, full.tipo_venta);
    if (ev) return alert(ev);
    const th = textosHorario(full.inicio, full.fin, diasSel, horasLV, horasSD, sdIgual);
    if (th.error) return alert(th.error);

    const claves = Object.keys(full.asignacion);
    setGuardando(true);
    const empalmes = await buscarEmpalmes(claves, full.inicio, full.fin, campana.id);
    if (empalmes.length) {
      const sigue = confirm(
        `OJO — ${empalmes.length} empalme(s) con otras campañas:\n\n${empalmes.slice(0, 12).join('\n')}${empalmes.length > 12 ? '\n…' : ''}\n\n¿Continuar de todos modos?`
      );
      if (!sigue) {
        setGuardando(false);
        return;
      }
    }
    const filas = claves.map((clave) => ({
      campana_id: campana.id,
      espacio_clave: clave,
      estatus_venta: full.estatus_venta,
      tipo_venta: full.tipo_venta || null,
      version: full.asignacion![clave],
      inicio: full.inicio,
      fin: full.fin,
      dias: diasAGuardar(full.inicio, full.fin, diasSel),
      horario_lv: th.lv,
      horario_sd: th.sd,
      observaciones: null,
      creada_por: email,
    }));
    const { error } = await sb.from('vv_pautas').insert(filas).abortSignal(tope(30000));
    setGuardando(false);
    if (error) {
      alert('No se pudo guardar el FULL: ' + motivoRed(error));
      return;
    }
    setFull(null);
    cargar();
  };

  // ------------------------------------------------------------
  // Pauta POR ESPACIO: para campañas tipo SAMS donde cada id lleva su
  // propia línea de tiempo (el 459 tuvo 5 periodos con horarios
  // distintos). Se elige el id, se ven sus periodos y se le agrega el
  // siguiente; "guardar" deja el modal abierto listo para el que sigue.
  // ------------------------------------------------------------
  const [ppe, setPpe] = useState<null | {
    clave: string;
    /** Opcional desde el 30-nov-2026: se puede poner después con «Agregar versión». */
    version: string;
    estatus_venta: EstatusVenta;
    tipo_venta: string;
    inicio: string;
    fin: string;
  }>(null);

  const abrirPorEspacio = () => {
    if (!campana) return;
    setPpe({
      clave: '',
      version: '',
      estatus_venta: 'reservada',
      tipo_venta: '',
      inicio: campana.fecha_inicio,
      fin: campana.fecha_fin,
    });
    setDiasSel(null);
    setHorasLV([...TODAS_LAS_HORAS]);
    setHorasSD([...TODAS_LAS_HORAS]);
    setSdIgual(true);
  };

  /** Periodos ya capturados del espacio elegido, en orden cronológico. */
  const periodosDe = (clave: string): Pauta[] =>
    campana
      ? (pautasDe.get(campana.id) || [])
          .filter((p) => p.espacio_clave === clave)
          .sort((a, b) => a.inicio.localeCompare(b.inicio))
      : [];

  const guardarPeriodo = async () => {
    if (!campana || !ppe) return;
    if (!ppe.clave) return alert('Elige el espacio.');
    const ev = errorVenta(ppe.estatus_venta, ppe.tipo_venta);
    if (ev) return alert(ev);
    if (!ppe.inicio || !ppe.fin || ppe.fin < ppe.inicio)
      return alert('Revisa la vigencia: fin no puede ser antes del inicio.');
    if (ppe.inicio < campana.fecha_inicio || ppe.fin > campana.fecha_fin)
      return alert(
        `La vigencia debe caer dentro de la campaña (${fechaCorta(campana.fecha_inicio)} – ${fechaCorta(campana.fecha_fin)}).`
      );
    const th = textosHorario(ppe.inicio, ppe.fin, diasSel, horasLV, horasSD, sdIgual);
    if (th.error) return alert(th.error);

    setGuardando(true);
    const empalmes = await buscarEmpalmes([ppe.clave], ppe.inicio, ppe.fin, campana.id);
    if (empalmes.length) {
      const sigue = confirm(
        `OJO — este espacio ya está pautado en OTRA campaña en esas fechas:\n\n${empalmes.join('\n')}\n\n¿Continuar de todos modos?`
      );
      if (!sigue) {
        setGuardando(false);
        return;
      }
    }
    const { error } = await sb.from('vv_pautas').insert({
      campana_id: campana.id,
      espacio_clave: ppe.clave,
      estatus_venta: ppe.estatus_venta,
      tipo_venta: ppe.tipo_venta || null,
      version: ppe.version.trim() || null,
      inicio: ppe.inicio,
      fin: ppe.fin,
      dias: diasAGuardar(ppe.inicio, ppe.fin, diasSel),
      horario_lv: th.lv,
      horario_sd: th.sd,
      observaciones: null,
      creada_por: email,
    }).abortSignal(tope(30000));
    setGuardando(false);
    if (error) {
      alert('No se pudo guardar el periodo: ' + motivoRed(error));
      return;
    }
    // Listo para el periodo que sigue: mismo espacio, arrancando al día
    // siguiente. Cambiar de espacio o cerrar, decide el usuario.
    const siguiente = sumarDias(ppe.fin, 1);
    setPpe({
      ...ppe,
      inicio: siguiente <= campana.fecha_fin ? siguiente : campana.fecha_fin,
      fin: campana.fecha_fin,
    });
    cargar();
  };

  const quitarPeriodo = async (p: Pauta) => {
    if (!confirm(`¿Quitar el periodo ${fechaCorta(p.inicio)} – ${fechaCorta(p.fin)} de ${p.espacio_clave}?`))
      return;
    const { data, error } = await sb.from('vv_pautas').delete().eq('id', p.id).select('id').abortSignal(tope(30000));
    if (error) alert('No se pudo quitar: ' + motivoRed(error));
    else aplicoATodas('quitar el periodo', data, 1);
    cargar();
  };

  // ------------------------------------------------------------
  // Cambio de versión: cierra la vigencia anterior y abre la nueva.
  // Los mismos espacios, mismo horario; solo cambian versión y fechas.
  // ------------------------------------------------------------
  // Desde el 30-nov-2026 se eligen los espacios de la pauta que cambian
  // (comercial): los demás siguen con su versión toda la vigencia. Si el
  // cambio es desde el primer día, no se corta nada: se cambia la versión.
  const [cv, setCv] = useState({ version: '', desde: '', claves: [] as string[] });

  const guardarCambioVersion = async () => {
    if (!campana || !cambioDe) return;
    const g = cambioDe;
    if (!cv.version.trim()) return alert('Falta la versión nueva.');
    if (!cv.claves.length) return alert('Elige al menos un espacio para la versión nueva.');
    if (!cv.desde || cv.desde < g.inicio || cv.desde > g.fin)
      return alert(
        `La fecha de cambio debe caer dentro de la vigencia actual (${fechaCorta(g.inicio)} – ${fechaCorta(g.fin)}).`
      );
    const elegidas = g.filas.filter((f) => cv.claves.includes(f.espacio_clave));
    setGuardando(true);
    if (cv.desde === g.inicio) {
      // Desde el primer día: misma fila, versión nueva, otra vez por programar.
      const { data, error } = await sb
        .from('vv_pautas')
        .update({ version: cv.version.trim(), estatus: 'por_programar' })
        .in('id', elegidas.map((f) => f.id))
        .select('id').abortSignal(tope(30000));
      if (error) alert('No se pudo cambiar la versión: ' + motivoRed(error));
      else if (aplicoATodas('cambiar la versión', data, elegidas.length)) setCambioDe(null);
      setGuardando(false);
      cargar();
      return;
    }
    const ids = elegidas.map((f) => f.id);
    // 1) La vigencia vieja termina el día ANTERIOR al cambio.
    const { data: cortadas, error: e1 } = await sb
      .from('vv_pautas')
      .update({ fin: sumarDias(cv.desde, -1) })
      .in('id', ids)
      .select('id').abortSignal(tope(30000));
    if (e1) {
      alert('No se pudo cerrar la vigencia anterior: ' + motivoRed(e1));
      setGuardando(false);
      return;
    }
    // Si la base no cortó ninguna, no nace nada; si cortó solo algunas, la
    // versión nueva se abre solo en esos espacios (las dos mitades cuadran).
    aplicoATodas('cerrar la vigencia anterior', cortadas, ids.length);
    const idsCortados = new Set((cortadas || []).map((r) => r.id));
    if (!idsCortados.size) {
      setGuardando(false);
      cargar();
      return;
    }
    // 2) Nace la nueva, por programar. El historial lo firma el trigger.
    const filas = elegidas.filter((f) => idsCortados.has(f.id)).map((f) => ({
      campana_id: campana.id,
      espacio_clave: f.espacio_clave,
      estatus_venta: f.estatus_venta,
      tipo_venta: f.tipo_venta,
      version: cv.version.trim(),
      inicio: cv.desde,
      fin: g.fin,
      dias: f.dias,
      horario_lv: f.horario_lv,
      horario_sd: f.horario_sd,
      testigos: f.testigos,
      observaciones: f.observaciones,
      creada_por: email,
    }));
    const { error: e2 } = await sb.from('vv_pautas').insert(filas).abortSignal(tope(30000));
    if (e2) alert('La vigencia anterior se cerró pero la nueva no se pudo crear: ' + motivoRed(e2));
    else setCambioDe(null);
    setGuardando(false);
    cargar();
  };

  // ------------------------------------------------------------
  // «Agregar versión» (30-nov-2026, sustituye a «Siguiente versión»): la
  // pauta se captura sin versión y aquí se le pone el nombre del arte a
  // los espacios elegidos. Al ponerla, la base avisa a pautas.
  // ------------------------------------------------------------
  const [av, setAv] = useState<null | { grupo: string; version: string; claves: string[] }>(null);
  const gruposSinVersion = grupos.filter((g) => g.version === null);

  const abrirAgregarVersion = (g?: Grupo) => {
    const base = g || gruposSinVersion[0];
    if (!base) return;
    setAv({ grupo: base.key, version: '', claves: base.filas.map((f) => f.espacio_clave) });
  };

  const guardarAgregarVersion = async () => {
    if (!av) return;
    const g = gruposSinVersion.find((x) => x.key === av.grupo);
    if (!g) return alert('Esa pauta ya no está sin versión. Recarga con ↻.');
    if (!av.version.trim()) return alert('Escribe la versión (nombre del arte).');
    const ids = g.filas.filter((f) => av.claves.includes(f.espacio_clave)).map((f) => f.id);
    if (!ids.length) return alert('Elige al menos un espacio.');
    setGuardando(true);
    // .is('version', null): si otra persona ya le puso versión, no se pisa.
    const { data, error } = await sb
      .from('vv_pautas')
      .update({ version: av.version.trim() })
      .in('id', ids)
      .is('version', null)
      .select('id').abortSignal(tope(30000));
    if (error) alert('No se pudo agregar la versión: ' + motivoRed(error));
    else if (aplicoATodas('agregar la versión', data, ids.length)) setAv(null);
    setGuardando(false);
    cargar();
  };

  const marcarProgramada = async (g: Grupo) => {
    // Sin versión no hay qué programar (la base tampoco lo deja).
    if (g.version === null) return;
    const ids = g.filas.filter((f) => f.estatus === 'por_programar').map((f) => f.id);
    if (!ids.length) return;
    const { data, error } = await sb
      .from('vv_pautas')
      .update({ estatus: 'programada' })
      .in('id', ids)
      .select('id').abortSignal(tope(30000));
    if (error) alert('No se pudo marcar: ' + motivoRed(error));
    else aplicoATodas('marcar programada', data, ids.length);
    cargar();
  };

  const quitarGrupo = async (g: Grupo) => {
    if (
      !confirm(
        `¿Quitar "${textoVersion(g.version)}" (${g.filas.length} espacio${g.filas.length === 1 ? '' : 's'}, ${fechaCorta(g.inicio)}–${fechaCorta(g.fin)})? Quedará registrado en el historial.`
      )
    )
      return;
    const { data, error } = await sb
      .from('vv_pautas')
      .delete()
      .in('id', g.filas.map((f) => f.id))
      .select('id').abortSignal(tope(30000));
    if (error) alert('No se pudo quitar: ' + motivoRed(error));
    else aplicoATodas(`quitar "${textoVersion(g.version)}"`, data, g.filas.length);
    cargar();
  };

  const abrirHistorial = async () => {
    if (histAbierto) {
      setHistAbierto(false);
      return;
    }
    setHistAbierto(true);
    if (hist || !campana) return;
    const { data } = await sb
      .from('vv_pauta_historial')
      .select('id,accion,detalle,hecho_por,hecho_en')
      .eq('campana_id', campana.id)
      .order('hecho_en', { ascending: false })
      .limit(120).abortSignal(tope(30000));
    setHist((data as Hist[]) || []);
  };

  // ------------------------------------------------------------
  // Artes: los visuales de cada versión (como venían pegados en el Excel)
  // ------------------------------------------------------------
  const artesDe = useMemo(() => {
    const m = new Map<number, Arte[]>();
    artes.forEach((a) => {
      const arr = m.get(a.campana_id) || [];
      arr.push(a);
      m.set(a.campana_id, arr);
    });
    return m;
  }, [artes]);

  /**
   * Artes que ilustran una versión de pauta. Primero el empate exacto; si
   * no hay, por contención en ambos sentidos: la pauta de Amazon decía
   * "R1_HOMBRE-MEX / R1_MATADOR / R1_MUJER-MEX" y los artes se registran
   * de uno en uno.
   */
  const artesParaVersion = (campanaId: number, version: string | null): Arte[] => {
    if (!version) return [];
    const lista = artesDe.get(campanaId) || [];
    const v = version.trim().toUpperCase();
    const exactos = lista.filter((a) => a.version.trim().toUpperCase() === v);
    if (exactos.length) return exactos;
    return lista.filter((a) => {
      const av = a.version.trim().toUpperCase();
      return av.length >= 3 && (v.includes(av) || av.includes(v));
    });
  };

  /** Versiones de pauta a las que se le mostraría este arte (misma regla que artesParaVersion). */
  const artesParaVersionDe = (versiones: string[], a: Arte): string[] =>
    versiones.filter((v) =>
      artesParaVersion(a.campana_id, v).some((x) => x.id === a.id)
    );

  const [verArte, setVerArte] = useState<Arte | null>(null);
  const [subiendoArtes, setSubiendoArtes] = useState(false);
  const [sa, setSa] = useState<{ version: string; fotos: FotoLocal[] } | null>(null);

  const cerrarSubirArtes = () => {
    if (sa) revocarPreviews(sa.fotos);
    setSa(null);
  };

  const guardarArtes = async () => {
    if (!campana || !sa) return;
    if (!sa.version.trim()) return alert('Falta a qué versión pertenecen estos artes.');
    if (!sa.fotos.length) return alert('Elige al menos una imagen.');
    setSubiendoArtes(true);
    try {
      const { listos, rechazos } = await prepararArchivos(sa.fotos.map((f) => f.file));
      if (rechazos.length) alert(rechazos.join('\n'));
      if (!listos.length) return;
      const urls = await subirFotos(
        listos.map((file) => ({ file, preview: '' })),
        'bitacora-vv',
        `c${campana.id}_${sa.version}`
      );
      const filas = urls.map((url, i) => ({
        campana_id: campana.id,
        version: sa.version.trim(),
        // La variante viene del nombre del archivo: HOMBRE-MEX_A.jpg → HOMBRE-MEX_A
        etiqueta: (listos[i].name || '').replace(/\.[^.]+$/, '') || null,
        url,
        subido_por: email,
      }));
      const { error } = await sb.from('vv_artes').insert(filas).abortSignal(tope(30000));
      if (error) alert('Las imágenes subieron pero no se pudieron registrar: ' + motivoRed(error));
      else cerrarSubirArtes();
      cargar();
    } catch (e) {
      alert('No se pudieron subir los artes: ' + (e as Error).message);
    } finally {
      setSubiendoArtes(false);
    }
  };

  const quitarArte = async (a: Arte) => {
    if (!confirm(`¿Quitar el arte "${a.etiqueta || a.version}"?`)) return;
    const { data, error } = await sb.from('vv_artes').delete().eq('id', a.id).select('id').abortSignal(tope(30000));
    if (error) alert('No se pudo quitar: ' + motivoRed(error));
    else aplicoATodas('quitar el arte', data, 1);
    cargar();
  };

  // ------------------------------------------------------------
  // Selector de espacios del modal de pauta
  // ------------------------------------------------------------
  const toggleClave = (clave: string) =>
    setNf((f) => ({
      ...f,
      claves: f.claves.includes(clave)
        ? f.claves.filter((c) => c !== clave)
        : [...f.claves, clave],
    }));

  const setClaves = (claves: string[]) => setNf((f) => ({ ...f, claves }));

  const columnasCDMX = espacios.filter((e) => e.tipo_espacio === 'columna' && e.tramo === 'CDMX');
  const columnasEdoMex = espacios.filter(
    (e) => e.tipo_espacio === 'columna' && e.tramo !== 'CDMX'
  );
  const porticos = espacios.filter((e) => e.tipo_espacio === 'portico');

  const chipEspacio = (e: Espacio) => {
    const activo = nf.claves.includes(e.clave);
    return (
      <button
        key={e.clave}
        type="button"
        onClick={() => toggleClave(e.clave)}
        title={e.tipo_espacio === 'portico' ? `${e.sitio} ${e.nombre} · ${e.clave}` : `Tipo ${e.tipo}`}
        style={{
          // 40 px de alto como mínimo (12-nov-2026): medían ~27 y en el
          // teléfono se atinaba al espacio de al lado.
          minHeight: 40,
          padding: '5px 10px',
          borderRadius: 8,
          fontSize: 12,
          fontWeight: 700,
          cursor: 'pointer',
          border: '1px solid ' + (activo ? 'var(--accent)' : 'var(--line)'),
          background: activo ? 'var(--accent)' : 'var(--panel2)',
          color: activo ? 'var(--sobre-acento)' : 'var(--txt)',
        }}
      >
        {nombreEspacio(e)}
      </button>
    );
  };

  /**
   * Los espacios de UNA pauta, para elegir cuáles llevan la versión
   * («Agregar versión» y «Cambiar versión», 30-nov-2026). Pórticos y
   * columnas por separado.
   */
  const selectorEspaciosDe = (
    g: Grupo,
    elegidas: string[],
    /** Recibe una función sobre lo elegido más reciente: dos toques seguidos no se pisan. */
    onChange: (cambio: (prev: string[]) => string[]) => void,
    titulo: string
  ) => {
    const todas = g.filas.map((f) => f.espacio_clave);
    const deTipo = (t: Espacio['tipo_espacio']) =>
      todas
        .filter((c) => (porClave[c]?.tipo_espacio || 'columna') === t)
        .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
    const chip = (clave: string) => {
      const on = elegidas.includes(clave);
      const e = porClave[clave];
      return (
        <button
          key={clave}
          type="button"
          aria-pressed={on}
          onClick={() =>
            onChange((prev) => (prev.includes(clave) ? prev.filter((c) => c !== clave) : [...prev, clave]))
          }
          style={{
            minHeight: 40,
            padding: '5px 10px',
            borderRadius: 8,
            fontSize: 12,
            fontWeight: 700,
            cursor: 'pointer',
            border: '1px solid ' + (on ? 'var(--accent)' : 'var(--line)'),
            background: on ? 'var(--accent)' : 'var(--panel2)',
            color: on ? 'var(--sobre-acento)' : 'var(--txt)',
          }}
        >
          {e ? nombreEspacio(e) : clave}
        </button>
      );
    };
    const bloque = (rotulo: string, claves: string[]) =>
      claves.length > 0 && (
        <>
          <div style={{ fontSize: 11, color: 'var(--muted)', margin: '8px 0 4px' }}>{rotulo}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{claves.map(chip)}</div>
        </>
      );
    return (
      <div className="field">
        <label>
          {titulo} ({elegidas.length} de {todas.length})
        </label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
          <button type="button" className="btn ghost sm" onClick={() => onChange(() => todas)}>
            Todos
          </button>
          <button type="button" className="btn ghost sm" onClick={() => onChange(() => [])}>
            Ninguno
          </button>
        </div>
        {bloque('PÓRTICOS', deTipo('portico'))}
        {bloque('COLUMNAS', deTipo('columna'))}
      </div>
    );
  };

  // ------------------------------------------------------------
  // Render
  // ------------------------------------------------------------
  if (cargando) return <div className="loading">Cargando Pauta VV…</div>;

  // ---------- Detalle de una campaña ----------
  if (campana) {
    const totalEspacios = new Set((pautasDe.get(campana.id) || []).map((p) => p.espacio_clave)).size;
    return (
      <>
        <div className="toolbar" style={{ alignItems: 'center' }}>
          <button className="btn ghost sm" onClick={() => setCampSel(null)}>
            ← Campañas
          </button>
          <span className="tag">{campana.cliente}</span>
          {campana.quantum && <span className="tag">QTM {campana.quantum}</span>}
          {campana.estatus === 'cerrada' && (
            <span className="pill" style={{ background: EST_PAUTA.cerrada.bg, color: EST_PAUTA.cerrada.c }}>
              Cerrada
            </span>
          )}
        </div>

        <h2 className="page" style={{ marginTop: 4 }}>
          {campana.nombre}
        </h2>
        <p className="phint">
          {fechaCorta(campana.fecha_inicio)} – {fechaCorta(campana.fecha_fin)}
          {campana.vendedor && <> · Vendedor: {campana.vendedor}</>}
          {campana.administrador && <> · Admin: {campana.administrador}</>}
          {' · '}Mediamonitor: {campana.mediamonitor ? 'SÍ' : 'NO'}
          {totalEspacios > 0 && <> · {totalEspacios} espacio{totalEspacios === 1 ? '' : 's'}</>}
        </p>
        {campana.espec_tomas && (
          <p className="phint" style={{ marginTop: -6 }}>
            <Ic i={Camera} />{campana.espec_tomas}
          </p>
        )}
        {campana.observaciones && <div className="obs" style={{ marginBottom: 10 }}>{campana.observaciones}</div>}

        {err && (
          <div className="err" onClick={() => setErr('')}>
            {err}
          </div>
        )}

        <div className="toolbar">
          {puedeCapturar && campana.estatus === 'activa' && (
            <button className="btn" onClick={abrirAddPauta}>
              <Ic i={Plus} />Agregar pauta
            </button>
          )}
          {puedeCapturar && campana.estatus === 'activa' && (
            <button
              className="btn ghost"
              disabled={!gruposSinVersion.length}
              title={
                gruposSinVersion.length
                  ? 'Ponle el nombre del arte a una pauta que todavía no tiene versión'
                  : 'Todas las pautas ya tienen versión; para cambiarla usa «Cambiar versión»'
              }
              onClick={() => abrirAgregarVersion()}
            >
              <Ic i={Palette} />Agregar versión
            </button>
          )}
          {puedeCapturar && campana.estatus === 'activa' && (
            <button
              className="btn ghost"
              title="Para campañas donde cada id lleva sus propias fechas y horarios"
              onClick={abrirPorEspacio}
            >
              <Ic i={Clock} />Pauta por espacio
            </button>
          )}
          {puedeCapturar && campana.estatus === 'activa' && (
            <button
              className="btn ghost"
              title="Todas las columnas, cada una con su versión en rotación"
              onClick={abrirFull}
            >
              <Ic i={RotateCw} />FULL (rotación)
            </button>
          )}
          <button
            className="btn ghost"
            title="El mismo archivo de siempre, pero generado"
            onClick={() => exportarExcel(campana)}
          >
            <Ic i={Download} />Exportar Excel
          </button>
          {puedeCapturar && (
            <button
              className="btn ghost"
              onClick={() => {
                setEditando(campana.id);
                setFormCamp({
                  cliente: campana.cliente,
                  nombre: campana.nombre,
                  vendedor: campana.vendedor || '',
                  administrador: campana.administrador || '',
                  quantum: campana.quantum || '',
                  fecha_inicio: campana.fecha_inicio,
                  fecha_fin: campana.fecha_fin,
                  mediamonitor: campana.mediamonitor,
                  espec_tomas: campana.espec_tomas || '',
                  observaciones: campana.observaciones || '',
                });
              }}
            >
              <Ic i={Pencil} />Editar datos
            </button>
          )}
          <button className="btn ghost" onClick={abrirHistorial}>
            {histAbierto ? 'Ocultar historial' : 'Historial'}
          </button>
          {puedeCapturar && campana.estatus === 'activa' && (
            <button className="btn ghost" onClick={() => cerrarCampana(campana)}>
              Cerrar campaña
            </button>
          )}
        </div>

        {histAbierto && (
          <div className="inc" style={{ marginBottom: 14 }}>
            <div className="folio">HISTORIAL — todo lo que ha pasado en esta campaña</div>
            {!hist ? (
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>Cargando…</div>
            ) : hist.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
                Sin movimientos todavía.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
                {hist.map((h) => (
                  <div key={h.id} style={{ fontSize: 12, lineHeight: 1.5 }}>
                    <span style={{ color: 'var(--muted)' }}>{cuandoCdmx(h.hecho_en)}</span>{' '}
                    · <b>{h.accion}</b> — {h.detalle}
                    <span style={{ color: 'var(--muted)' }}> · {h.hecho_por.split('@')[0]}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {(() => {
          // Una tarjeta por VERSIÓN (comercial, 1-dic-2026): arriba sus artes
          // con su propio «Subir artes» (antes había un panel general de
          // artes arriba de todo) y abajo cada vigencia de esa versión; si la
          // misma versión va con horarios o columnas distintas, cada
          // combinación sale debajo, en la misma tarjeta.
          const porVersion = new Map<string, Grupo[]>();
          grupos.forEach((g) => {
            const k = g.version ?? '';
            const arr = porVersion.get(k) || [];
            arr.push(g);
            porVersion.set(k, arr);
          });
          // Artes cuya versión no tiene pauta (subidos antes o con otro
          // nombre): no se pierden; van en su propia tarjeta al final.
          const versionesConPauta = grupos.map((g) => g.version).filter((v): v is string => !!v);
          const huerfanos = (artesDe.get(campana.id) || []).filter(
            (a) => artesParaVersionDe(versionesConPauta, a).length === 0
          );
          const miniaturas = (lista: Arte[]) =>
            lista.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 9 }}>
                {lista.map((a) => (
                  <div key={a.id} style={{ width: 58, textAlign: 'center' }}>
                    <img
                      src={a.url}
                      alt={a.etiqueta || a.version}
                      title={a.etiqueta || a.version}
                      onClick={() => setVerArte(a)}
                      style={{
                        width: 58,
                        height: 82,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: '1px solid var(--line)',
                        cursor: 'pointer',
                        display: 'block',
                      }}
                    />
                    <div
                      style={{
                        fontSize: 10,
                        color: 'var(--muted)',
                        marginTop: 2,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={a.etiqueta || ''}
                    >
                      {a.etiqueta || '—'}
                    </div>
                  </div>
                ))}
              </div>
            );
          if (grupos.length === 0 && huerfanos.length === 0)
            return (
              <div className="empty">
                Sin pautas todavía. {puedeCapturar ? 'Agrega la primera con "Agregar pauta".' : ''}
              </div>
            );
          return (
            <div className="inc-list">
              {[...porVersion.entries()].map(([k, gs]) => {
                const version = gs[0].version;
                const sinVersion = version === null;
                const suyos = artesParaVersion(campana.id, version);
                const nEsp = new Set(gs.flatMap((g) => g.filas.map((f) => f.espacio_clave))).size;
                return (
                  <div className="inc" key={'v|' + k}>
                    <div className="inc-top">
                      <div style={{ minWidth: 0 }}>
                        <div className="titulo" style={sinVersion ? { color: 'var(--muted)' } : undefined}>
                          {textoVersion(version)}
                        </div>
                        <div className="meta">
                          {nEsp} espacio{nEsp === 1 ? '' : 's'}
                          {gs.length > 1 && <> · {gs.length} horarios o grupos de columnas</>}
                          {!sinVersion && <> · {suyos.length} arte{suyos.length === 1 ? '' : 's'}</>}
                        </div>
                      </div>
                      {puedeCapturar && campana.estatus === 'activa' && !sinVersion && (
                        <button
                          className="btn ghost sm"
                          onClick={() => setSa({ version: version!, fotos: [] })}
                        >
                          <Ic i={Plus} />Subir artes
                        </button>
                      )}
                    </div>
                    {sinVersion ? (
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
                        Ponle versión con «Agregar versión» para poder subir sus artes y programarla.
                      </div>
                    ) : (
                      miniaturas(suyos)
                    )}

                    {gs.map((g) => {
                      const est = EST_PAUTA[g.estatus] || {
                        l: 'Mixto',
                        c: 'var(--accent2)',
                        bg: fondoTono('azul'),
                      };
                      const puedeCambiar =
                        puedeCapturar && campana.estatus === 'activa' && g.estatus !== 'cerrada';
                      const ev = ESTATUS_VENTA[g.estatus_venta];
                      return (
                        <div
                          key={g.key}
                          style={{ borderTop: '1px dashed var(--line)', marginTop: 12, paddingTop: 10 }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                            <div className="meta" style={{ marginTop: 0, minWidth: 0 }}>
                              {fechaCorta(g.inicio)} – {fechaCorta(g.fin)} · {nombreTipo(g.tipo_venta)}
                              {g.dias && <> · {textoDias(g.dias)}</>}
                              {' · '}L-V {g.horario_lv} · S-D {g.horario_sd}
                            </div>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <span className="pill" style={{ background: ev.bg, color: ev.c }}>
                                {ev.l}
                              </span>
                              {!sinVersion && (
                                <span className="pill" style={{ background: est.bg, color: est.c }}>
                                  {est.l}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="chips">
                            {g.filas
                              .slice()
                              .sort((a, b) => a.espacio_clave.localeCompare(b.espacio_clave, 'es', { numeric: true }))
                              .map((p) => {
                                const e = porClave[p.espacio_clave];
                                return (
                                  <span key={p.id} className="tag" title={p.espacio_clave}>
                                    {e ? nombreEspacio(e) : p.espacio_clave}
                                  </span>
                                );
                              })}
                            <span className="tag" style={{ color: 'var(--accent2)' }}>
                              {g.filas.length} espacio{g.filas.length === 1 ? '' : 's'}
                            </span>
                          </div>

                          {g.observaciones && <div className="obs">{g.observaciones}</div>}

                          {(puedeCambiar || puedeProgramar) && (
                            <div className="inc-actions">
                              {puedeCambiar && sinVersion && (
                                <button className="btn sm" onClick={() => abrirAgregarVersion(g)}>
                                  <Ic i={Palette} />Agregar versión
                                </button>
                              )}
                              {puedeCambiar && !sinVersion && (
                                <button
                                  className="btn ghost sm"
                                  title="Elige los espacios y desde qué día llevan la versión nueva"
                                  onClick={() => {
                                    setCambioDe(g);
                                    setCv({ version: '', desde: '', claves: g.filas.map((f) => f.espacio_clave) });
                                  }}
                                >
                                  <Ic i={Repeat} />Cambiar versión
                                </button>
                              )}
                              {puedeProgramar && !sinVersion && g.estatus === 'por_programar' && (
                                <button className="btn ok sm" onClick={() => marcarProgramada(g)}>
                                  <Ic i={CircleCheck} />Marcar programada
                                </button>
                              )}
                              {puedeCambiar && (
                                <button className="btn ghost sm" onClick={() => quitarGrupo(g)}>
                                  <Ic i={Trash} />Quitar
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {huerfanos.length > 0 && (
                <div className="inc">
                  <div className="folio"><Ic i={Palette} />ARTES SIN PAUTA</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                    Su versión no coincide con ninguna pauta de esta campaña.
                  </div>
                  {miniaturas(huerfanos)}
                </div>
              )}
            </div>
          );
        })()}

        {/* ---------- Modal: agregar pauta ---------- */}
        {addPauta && (
          <div className="overlay" onClick={() => !guardando && setAddPauta(false)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <CerrarModal onClick={() => setAddPauta(false)} disabled={guardando} />
              <h3 style={{ marginTop: 0 }}>Agregar pauta — {campana.nombre}</h3>
              <p className="phint">
                La versión (nombre del arte) se pone después, con «Agregar versión».
              </p>

              <CamposVenta
                estatus={nf.estatus_venta}
                tipo={nf.tipo_venta}
                onEstatus={(estatus_venta) => setNf({ ...nf, estatus_venta })}
                onTipo={(tipo_venta) => setNf({ ...nf, tipo_venta })}
              />

              <div className="row2">
                <div className="field">
                  <label>Inicio</label>
                  <input
                    type="date"
                    value={nf.inicio}
                    min={campana.fecha_inicio}
                    max={campana.fecha_fin}
                    onChange={(e) => setNf({ ...nf, inicio: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Fin</label>
                  <input
                    type="date"
                    value={nf.fin}
                    min={campana.fecha_inicio}
                    max={campana.fecha_fin}
                    onChange={(e) => setNf({ ...nf, fin: e.target.value })}
                  />
                </div>
              </div>

              <SelectorHorario
                inicio={nf.inicio}
                fin={nf.fin}
                diasSel={diasSel}
                onDias={setDiasSel}
                horasLV={horasLV}
                horasSD={horasSD}
                sdIgual={sdIgual}
                onLV={setHorasLV}
                onSD={setHorasSD}
                onSdIgual={setSdIgual}
              />

              <div className="field">
                <label>
                  Espacios ({nf.claves.length} elegido{nf.claves.length === 1 ? '' : 's'})
                </label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setClaves(espacios.map((e) => e.clave))}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setClaves(columnasCDMX.map((e) => e.clave))}
                  >
                    Columnas CDMX
                  </button>
                  {columnasEdoMex.length > 0 && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => setClaves(columnasEdoMex.map((e) => e.clave))}
                    >
                      Columnas EDO MEX
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setClaves(porticos.map((e) => e.clave))}
                  >
                    Pórticos
                  </button>
                  <button type="button" className="btn ghost sm" onClick={() => setClaves([])}>
                    Ninguno
                  </button>
                </div>

                {porticos.length > 0 && (
                  <>
                    <div style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0 4px' }}>
                      PÓRTICOS
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {porticos.map(chipEspacio)}
                    </div>
                  </>
                )}
                <div style={{ fontSize: 11, color: 'var(--muted)', margin: '8px 0 4px' }}>
                  COLUMNAS CDMX
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {columnasCDMX.map(chipEspacio)}
                </div>
                {columnasEdoMex.length > 0 && (
                  <>
                    <div style={{ fontSize: 11, color: 'var(--muted)', margin: '8px 0 4px' }}>
                      COLUMNAS EDO MEX
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {columnasEdoMex.map(chipEspacio)}
                    </div>
                  </>
                )}
              </div>

              <div className="field">
                <label>Observaciones</label>
                <textarea
                  rows={2}
                  value={nf.observaciones}
                  onChange={(e) => setNf({ ...nf, observaciones: e.target.value })}
                  placeholder="Lo que pautas deba saber de esta pauta…"
                />
              </div>

              <div className="modal-actions">
                <button className="btn ghost" onClick={() => setAddPauta(false)} disabled={guardando}>
                  Cancelar
                </button>
                <button className="btn" onClick={guardarPauta} disabled={guardando}>
                  {guardando ? 'Guardando…' : 'Guardar pauta'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ---------- Modal: FULL con rotación ---------- */}
        {full && (
          <div className="overlay" onClick={() => !guardando && setFull(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <CerrarModal onClick={() => setFull(null)} disabled={guardando} />
              <h3 style={{ marginTop: 0 }}><Ic i={RotateCw} />FULL con rotación — {campana.nombre}</h3>
              <p className="phint">
                Todas las columnas, cada una con su versión: escribe las
                versiones en el orden del layout (una por renglón) y se
                reparten en ciclo siguiendo el orden de las columnas. Después
                puedes ajustar cualquier espacio antes de guardar.
              </p>

              <div className="field">
                <label>Versiones, en orden (una por renglón)</label>
                <textarea
                  rows={4}
                  value={full.versiones}
                  onChange={(e) => setFull({ ...full, versiones: e.target.value, asignacion: null })}
                  placeholder={'CAMASTRO\nFRUTERO\nMESA CAFÉ\nMESA EXTERIOR'}
                />
              </div>

              <div className="row2">
                <div className="field">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 8 }}>
                    <input
                      type="checkbox"
                      checked={full.incluirPorticos}
                      onChange={(e) =>
                        setFull({ ...full, incluirPorticos: e.target.checked, asignacion: null })
                      }
                      style={{ width: 'auto' }}
                    />
                    Incluir los 4 pórticos
                  </label>
                </div>
                {full.incluirPorticos && (
                  <div className="field">
                    <label>Versión de los pórticos</label>
                    <input
                      value={full.versionPorticos}
                      onChange={(e) =>
                        setFull({ ...full, versionPorticos: e.target.value, asignacion: null })
                      }
                      placeholder="MESA EXTERIOR_PORT"
                    />
                  </div>
                )}
              </div>

              <div className="row2">
                <div className="field">
                  <label>Inicio</label>
                  <input
                    type="date"
                    value={full.inicio}
                    min={campana.fecha_inicio}
                    max={campana.fecha_fin}
                    onChange={(e) => setFull({ ...full, inicio: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Fin</label>
                  <input
                    type="date"
                    value={full.fin}
                    min={campana.fecha_inicio}
                    max={campana.fecha_fin}
                    onChange={(e) => setFull({ ...full, fin: e.target.value })}
                  />
                </div>
              </div>

              <SelectorHorario
                inicio={full.inicio}
                fin={full.fin}
                diasSel={diasSel}
                onDias={setDiasSel}
                horasLV={horasLV}
                horasSD={horasSD}
                sdIgual={sdIgual}
                onLV={setHorasLV}
                onSD={setHorasSD}
                onSdIgual={setSdIgual}
              />

              <CamposVenta
                estatus={full.estatus_venta}
                tipo={full.tipo_venta}
                onEstatus={(estatus_venta) => setFull({ ...full, estatus_venta })}
                onTipo={(tipo_venta) => setFull({ ...full, tipo_venta })}
              />

              {!full.asignacion ? (
                <div className="modal-actions">
                  <button className="btn ghost" onClick={() => setFull(null)}>
                    Cancelar
                  </button>
                  <button className="btn" onClick={generarRotacion}>
                    Generar rotación →
                  </button>
                </div>
              ) : (
                <>
                  <div className="field">
                    <label>
                      Rotación ({Object.keys(full.asignacion).length} espacios) — ajusta el que haga falta
                    </label>
                    <div
                      className="lista-scroll"
                      style={{
                        border: '1px dashed var(--line)',
                        borderRadius: 10,
                        padding: 10,
                        maxHeight: 300,
                        overflow: 'auto',
                        display: 'grid',
                        gap: 6,
                      }}
                    >
                      {Object.keys(full.asignacion).map((clave) => {
                        const e = porClave[clave];
                        const opciones = [
                          ...new Set([
                            ...versionesDeFull(full.versiones),
                            ...(full.incluirPorticos && full.versionPorticos.trim()
                              ? [full.versionPorticos.trim()]
                              : []),
                          ]),
                        ];
                        return (
                          <div
                            key={clave}
                            style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}
                          >
                            <span style={{ width: 130, flexShrink: 0, fontWeight: 700 }}>
                              {e ? nombreEspacio(e) : clave}
                            </span>
                            <select
                              value={full.asignacion![clave]}
                              // minWidth 0: con versiones de nombre largo el
                              // select se salía de la caja a 320 px (12-nov-2026).
                              style={{ flex: 1, minWidth: 0 }}
                              onChange={(ev) =>
                                setFull({
                                  ...full,
                                  asignacion: { ...full.asignacion!, [clave]: ev.target.value },
                                })
                              }
                            >
                              {opciones.map((v) => (
                                <option key={v}>{v}</option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="modal-actions">
                    <button className="btn ghost" onClick={() => setFull(null)} disabled={guardando}>
                      Cancelar
                    </button>
                    <button
                      className="btn ghost"
                      onClick={() => setFull({ ...full, asignacion: null })}
                      disabled={guardando}
                    >
                      ← Editar versiones
                    </button>
                    <button className="btn" onClick={guardarFull} disabled={guardando}>
                      {guardando ? 'Guardando…' : 'Guardar FULL'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ---------- Modal: pauta por espacio ---------- */}
        {ppe && (
          <div className="overlay" onClick={() => !guardando && setPpe(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <CerrarModal onClick={() => setPpe(null)} disabled={guardando} />
              <h3 style={{ marginTop: 0 }}><Ic i={Clock} />Pauta por espacio — {campana.nombre}</h3>
              <p className="phint">
                Para campañas donde cada id lleva sus propias fechas y horarios:
                elige el espacio, captura un periodo y guarda — el modal queda
                listo para el siguiente periodo del mismo espacio.
              </p>

              <div className="row2">
                <div className="field">
                  <label>Espacio</label>
                  <select
                    value={ppe.clave}
                    onChange={(e) => setPpe({ ...ppe, clave: e.target.value })}
                  >
                    <option value="">— elige —</option>
                    {porticos.length > 0 && (
                      <optgroup label="Pórticos">
                        {porticos.map((e) => (
                          <option key={e.clave} value={e.clave}>
                            {nombreEspacio(e)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Columnas CDMX">
                      {columnasCDMX.map((e) => (
                        <option key={e.clave} value={e.clave}>
                          {e.clave} ({e.tipo})
                        </option>
                      ))}
                    </optgroup>
                    {columnasEdoMex.length > 0 && (
                      <optgroup label="Columnas EDO MEX">
                        {columnasEdoMex.map((e) => (
                          <option key={e.clave} value={e.clave}>
                            {e.clave} ({e.tipo})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <CamposVenta
                estatus={ppe.estatus_venta}
                tipo={ppe.tipo_venta}
                onEstatus={(estatus_venta) => setPpe({ ...ppe, estatus_venta })}
                onTipo={(tipo_venta) => setPpe({ ...ppe, tipo_venta })}
              />

              {ppe.clave &&
                (() => {
                  const previos = periodosDe(ppe.clave);
                  if (!previos.length) return null;
                  return (
                    <div
                      style={{
                        border: '1px dashed var(--line)',
                        borderRadius: 10,
                        padding: 10,
                        marginBottom: 12,
                      }}
                    >
                      <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 700, marginBottom: 6 }}>
                        PERIODOS DE {ppe.clave} EN ESTA CAMPAÑA
                      </div>
                      <div style={{ display: 'grid', gap: 5 }}>
                        {previos.map((p) => (
                          <div
                            key={p.id}
                            style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}
                          >
                            <span style={{ flex: 1, minWidth: 0 }}>
                              {fechaCorta(p.inicio)} – {fechaCorta(p.fin)} · {textoVersion(p.version)} ·{' '}
                              {ESTATUS_VENTA[p.estatus_venta]?.l} · {nombreTipo(p.tipo_venta)} ·{' '}
                              <span style={{ color: 'var(--muted)' }}>{p.horario_lv}</span>
                            </span>
                            <button
                              type="button"
                              className="btn-icono"
                              title="Quitar este periodo"
                              onClick={() => quitarPeriodo(p)}
                            >
                              <Ic i={Trash} className="solo" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

              <div className="field">
                <label>Versión (opcional; se puede poner después)</label>
                <input
                  list="vv-versiones"
                  value={ppe.version}
                  onChange={(e) => setPpe({ ...ppe, version: e.target.value })}
                  placeholder="SAMS_PIZZA / SAMS_VINO"
                />
              </div>

              <div className="row2">
                <div className="field">
                  <label>Inicio</label>
                  <input
                    type="date"
                    value={ppe.inicio}
                    min={campana.fecha_inicio}
                    max={campana.fecha_fin}
                    onChange={(e) => setPpe({ ...ppe, inicio: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Fin</label>
                  <input
                    type="date"
                    value={ppe.fin}
                    min={campana.fecha_inicio}
                    max={campana.fecha_fin}
                    onChange={(e) => setPpe({ ...ppe, fin: e.target.value })}
                  />
                </div>
              </div>

              <SelectorHorario
                inicio={ppe.inicio}
                fin={ppe.fin}
                diasSel={diasSel}
                onDias={setDiasSel}
                horasLV={horasLV}
                horasSD={horasSD}
                sdIgual={sdIgual}
                onLV={setHorasLV}
                onSD={setHorasSD}
                onSdIgual={setSdIgual}
              />

              <div className="modal-actions">
                <button className="btn ghost" onClick={() => setPpe(null)} disabled={guardando}>
                  Cerrar
                </button>
                <button className="btn" onClick={guardarPeriodo} disabled={guardando}>
                  {guardando ? 'Guardando…' : 'Guardar periodo'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ---------- Modal: cambio de versión ---------- */}
        {cambioDe && (
          <div className="overlay" onClick={() => !guardando && setCambioDe(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <CerrarModal onClick={() => setCambioDe(null)} disabled={guardando} />
              <h3 style={{ marginTop: 0 }}><Ic i={Repeat} />Cambio de versión</h3>
              <p className="phint">
                Hoy: <b>{textoVersion(cambioDe.version)}</b> en {cambioDe.filas.length} espacio
                {cambioDe.filas.length === 1 ? '' : 's'}, vigente{' '}
                {fechaCorta(cambioDe.inicio)} – {fechaCorta(cambioDe.fin)}. En los espacios
                elegidos, la vigencia actual se cierra el día anterior al cambio y la versión
                nueva queda <b>por programar</b>. Los demás siguen igual.
              </p>
              <div className="field">
                <label>Versión nueva</label>
                <input
                  list="vv-versiones"
                  value={cv.version}
                  onChange={(e) => setCv({ ...cv, version: e.target.value })}
                  placeholder="R2_MUJER-MEX"
                />
              </div>
              <div className="field">
                <label>Cambia a partir del</label>
                <input
                  type="date"
                  value={cv.desde}
                  min={cambioDe.inicio}
                  max={cambioDe.fin}
                  onChange={(e) => setCv({ ...cv, desde: e.target.value })}
                />
              </div>
              {selectorEspaciosDe(
                cambioDe,
                cv.claves,
                (cambio) => setCv((c) => ({ ...c, claves: cambio(c.claves) })),
                'Espacios que llevan la versión nueva'
              )}
              <div className="modal-actions">
                <button className="btn ghost" onClick={() => setCambioDe(null)} disabled={guardando}>
                  Cancelar
                </button>
                <button className="btn" onClick={guardarCambioVersion} disabled={guardando}>
                  {guardando ? 'Aplicando…' : 'Aplicar cambio'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ---------- Modal: agregar versión ---------- */}
        {av && (() => {
          const g = gruposSinVersion.find((x) => x.key === av.grupo);
          const cerrar = () => !guardando && setAv(null);
          return (
            <div className="overlay" onClick={cerrar}>
              <div className="modal" onClick={(e) => e.stopPropagation()}>
                <CerrarModal onClick={() => setAv(null)} disabled={guardando} />
                <h3 style={{ marginTop: 0 }}><Ic i={Palette} />Agregar versión — {campana.nombre}</h3>
                <p className="phint">
                  Ponle el nombre del arte a los espacios elegidos. Al guardar, la versión queda{' '}
                  <b>por programar</b> y se le avisa a pautas.
                </p>
                {gruposSinVersion.length > 1 && (
                  <div className="field">
                    <label>Pauta</label>
                    <select
                      value={av.grupo}
                      onChange={(e) => {
                        const ng = gruposSinVersion.find((x) => x.key === e.target.value);
                        setAv({ ...av, grupo: e.target.value, claves: ng ? ng.filas.map((f) => f.espacio_clave) : [] });
                      }}
                    >
                      {gruposSinVersion.map((x) => (
                        <option key={x.key} value={x.key}>
                          {fechaCorta(x.inicio)} – {fechaCorta(x.fin)} · {ESTATUS_VENTA[x.estatus_venta].l} ·{' '}
                          {x.filas.length} espacio{x.filas.length === 1 ? '' : 's'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {g && gruposSinVersion.length === 1 && (
                  <p className="phint" style={{ marginTop: 0 }}>
                    Pauta del {fechaCorta(g.inicio)} al {fechaCorta(g.fin)} · {ESTATUS_VENTA[g.estatus_venta].l}
                  </p>
                )}
                <div className="field">
                  <label>Versión (nombre del arte)</label>
                  <input
                    list="vv-versiones"
                    value={av.version}
                    onChange={(e) => setAv({ ...av, version: e.target.value })}
                    placeholder="R1_HOMBRE-MEX"
                  />
                </div>
                {g && selectorEspaciosDe(g, av.claves, (cambio) => setAv((a) => (a ? { ...a, claves: cambio(a.claves) } : a)), 'Espacios con esta versión')}
                <div className="modal-actions">
                  <button className="btn ghost" onClick={() => setAv(null)} disabled={guardando}>
                    Cancelar
                  </button>
                  <button className="btn" onClick={guardarAgregarVersion} disabled={guardando || !g}>
                    {guardando ? 'Guardando…' : 'Agregar versión'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* ---------- Modal: subir artes ---------- */}
        {sa && (
          <div className="overlay" onClick={() => !subiendoArtes && cerrarSubirArtes()}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <CerrarModal onClick={cerrarSubirArtes} disabled={subiendoArtes} />
              <h3 style={{ marginTop: 0 }}><Ic i={Palette} />Subir artes — {campana.nombre}</h3>
              <div className="field">
                <label>Versión a la que pertenecen</label>
                <input
                  list="vv-versiones"
                  value={sa.version}
                  onChange={(e) => setSa({ ...sa, version: e.target.value })}
                  placeholder="R1_HOMBRE-MEX"
                />
              </div>
              <div className="field">
                <label>Imágenes (la variante se toma del nombre: HOMBRE-MEX_A.jpg)</label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) =>
                    setSa({ ...sa, fotos: [...sa.fotos, ...aFotosLocales(e.target.files)] })
                  }
                />
              </div>
              {sa.fotos.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  {sa.fotos.map((f, i) => (
                    <div key={i} style={{ position: 'relative' }}>
                      <img
                        src={f.preview}
                        alt=""
                        style={{
                          width: 64,
                          height: 90,
                          objectFit: 'cover',
                          borderRadius: 8,
                          border: '1px solid var(--line)',
                          display: 'block',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setSa({ ...sa, fotos: sa.fotos.filter((_, j) => j !== i) })
                        }
                        aria-label="Quitar imagen"
                        style={{
                          position: 'absolute',
                          top: 2,
                          right: 2,
                          /* 30 y no 22: mismo criterio que SubirArchivos — un
                             ✕ de 22px en celular es imposible de atinar y se
                             quitaba el arte equivocado. */
                          width: 30,
                          height: 30,
                          borderRadius: '50%',
                          border: 'none',
                          background: 'rgba(0,0,0,.75)',
                          color: '#fff',
                          fontSize: 14,
                          cursor: 'pointer',
                          lineHeight: 1,
                          padding: 0,
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="modal-actions">
                <button className="btn ghost" onClick={cerrarSubirArtes} disabled={subiendoArtes}>
                  Cancelar
                </button>
                <button className="btn" onClick={guardarArtes} disabled={subiendoArtes}>
                  {subiendoArtes ? (
                    <>
                      <span className="spinner" /> Subiendo…
                    </>
                  ) : (
                    'Subir'
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ---------- Visor de arte ---------- */}
        {verArte && (
          <div className="overlay" onClick={() => setVerArte(null)}>
            <div
              className="modal"
              style={{ maxWidth: 420, textAlign: 'center' }}
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={verArte.url}
                alt={verArte.etiqueta || verArte.version}
                style={{
                  maxWidth: '100%',
                  maxHeight: '65vh',
                  borderRadius: 10,
                  border: '1px solid var(--line)',
                }}
              />
              <div style={{ fontSize: 13, marginTop: 8 }}>
                <b>{verArte.version}</b>
                {verArte.etiqueta && (
                  <span style={{ color: 'var(--muted)' }}> · {verArte.etiqueta}</span>
                )}
              </div>
              <div className="modal-actions" style={{ justifyContent: 'center' }}>
                {puedeCapturar && (
                  <button
                    className="btn ghost sm"
                    onClick={() => {
                      setVerArte(null);
                      quitarArte(verArte);
                    }}
                  >
                    <Ic i={Trash} />Quitar arte
                  </button>
                )}
                <button className="btn sm" onClick={() => setVerArte(null)}>
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Versiones conocidas de esta campaña, para autocompletar. */}
        <datalist id="vv-versiones">
          {[
            ...new Set([
              ...(artesDe.get(campana.id) || []).map((a) => a.version),
              ...grupos.map((g) => g.version),
            ]),
          ].filter((v): v is string => !!v).map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>

        {formCamp && modalCampana()}
      </>
    );
  }

  // ---------- Lista de campañas ----------
  function modalCampana() {
    if (!formCamp) return null;
    const f = formCamp;
    // Mientras guarda no se cierra: el resultado tiene que llegar a la vista.
    const cerrar = () => {
      if (guardando) return;
      setFormCamp(null);
      setEditando(null);
    };
    return (
      <div className="overlay" onClick={cerrar}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <CerrarModal onClick={cerrar} disabled={guardando} />
          <h3 style={{ marginTop: 0 }}>{editando ? 'Editar campaña' : 'Nueva campaña'}</h3>
          <div className="row2">
            <div className="field">
              <label>Cliente</label>
              <input
                value={f.cliente}
                onChange={(e) => setFormCamp({ ...f, cliente: e.target.value })}
                placeholder="AMAZON"
              />
            </div>
            <div className="field">
              <label>Campaña</label>
              <input
                value={f.nombre}
                onChange={(e) => setFormCamp({ ...f, nombre: e.target.value })}
                placeholder="AMAZON MUNDIAL"
              />
            </div>
          </div>
          <div className="row2">
            <div className="field">
              <label>Vendedor</label>
              {/* Desplegable del catálogo vv_vendedores (30-nov-2026). Al
                  editar, un vendedor escrito a mano antes sigue en la lista
                  para no perderlo. Sin catálogo, texto libre. */}
              {vendedores.length ? (
                <select value={f.vendedor} onChange={(e) => setFormCamp({ ...f, vendedor: e.target.value })}>
                  <option value="">— elige —</option>
                  {(f.vendedor && !vendedores.includes(f.vendedor) ? [f.vendedor, ...vendedores] : vendedores).map(
                    (v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    )
                  )}
                </select>
              ) : (
                <input value={f.vendedor} onChange={(e) => setFormCamp({ ...f, vendedor: e.target.value })} />
              )}
            </div>
            <div className="field">
              <label>Administrador</label>
              <input
                value={f.administrador}
                onChange={(e) => setFormCamp({ ...f, administrador: e.target.value })}
              />
            </div>
          </div>
          <div className="row2">
            <div className="field">
              <label>Fecha inicio</label>
              <input
                type="date"
                value={f.fecha_inicio}
                onChange={(e) => setFormCamp({ ...f, fecha_inicio: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Fecha fin</label>
              <input
                type="date"
                value={f.fecha_fin}
                onChange={(e) => setFormCamp({ ...f, fecha_fin: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label>Observaciones</label>
            <textarea
              rows={2}
              value={f.observaciones}
              onChange={(e) => setFormCamp({ ...f, observaciones: e.target.value })}
              placeholder="Lo que deba saber quien recibe la campaña…"
            />
          </div>
          {/* Quantum, Mediamonitor y especificaciones son de «otro paso»
              (comercial, 30-nov-2026): solo al editar la campaña. */}
          {editando ? (
            <>
              <div className="row2">
                <div className="field">
                  <label>Quantum (opcional)</label>
                  <input
                    value={f.quantum}
                    onChange={(e) => setFormCamp({ ...f, quantum: e.target.value })}
                    placeholder="P537897"
                  />
                </div>
                <div className="field">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 22 }}>
                    <input
                      type="checkbox"
                      checked={f.mediamonitor}
                      onChange={(e) => setFormCamp({ ...f, mediamonitor: e.target.checked })}
                      style={{ width: 'auto' }}
                    />
                    Mediamonitor
                  </label>
                </div>
              </div>
              <div className="field">
                <label>Especificaciones de tomas</label>
                <textarea
                  rows={2}
                  value={f.espec_tomas}
                  onChange={(e) => setFormCamp({ ...f, espec_tomas: e.target.value })}
                  placeholder="Testigos completos de todas las columnas al inicio y fin de mes…"
                />
              </div>
            </>
          ) : (
            <p className="phint" style={{ marginTop: 0 }}>
              Quantum, Mediamonitor y especificaciones se agregan después, en «Editar datos».
            </p>
          )}
          <div className="modal-actions">
            <button className="btn ghost" onClick={cerrar} disabled={guardando}>
              Cancelar
            </button>
            <button className="btn" onClick={guardarCampana} disabled={guardando}>
              {guardando ? 'Guardando…' : editando ? 'Guardar cambios' : 'Crear campaña'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <h2 className="page">Disponibilidad y Pauta VV</h2>
      <p className="phint">
        Campañas y versiones de Vía Verde. Cada cambio de versión queda registrado con
        quién y cuándo — lo que antes se perdía en el correo.
      </p>

      {err && (
        <div className="err" onClick={() => setErr('')}>
          {err}
        </div>
      )}

      <div className="toolbar">
        <input
          className="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cliente, campaña o Quantum…"
        />
        {puedeCapturar && (
          <button
            className="btn"
            onClick={() => {
              setEditando(null);
              setFormCamp({ ...CAMP_VACIA });
            }}
          >
            <Ic i={Plus} />Nueva campaña
          </button>
        )}
      </div>
      {/* Vista en segmento (rediseño, oct-2026): se ve en cuál estás. Antes
          era un botón que decía la OTRA vista ("📡 Ver campañas"). Con tres
          botones, «Ver cerradas» baja de renglón en el celular en vez de
          quedar fuera de vista (19-oct-2026). */}
      <div className="toolbar filtros-pildora" style={{ flexWrap: 'wrap', overflowX: 'visible' }}>
        {/* Orden de comercial (30-nov-2026): Disponibilidad, Campañas, Al aire. */}
        <div className="segmento" role="group" aria-label="Vista">
          <button
            type="button"
            aria-pressed={vista === 'disponibilidad'}
            onClick={() => setVista('disponibilidad')}
          >
            <Ic i={LayoutGrid} />Disponibilidad
          </button>
          <button type="button" aria-pressed={vista === 'campanas'} onClick={() => setVista('campanas')}>
            Campañas
          </button>
          <button type="button" aria-pressed={vistaAire} onClick={() => setVista('aire')}>
            <Ic i={RadioTower} />Al aire
          </button>
        </div>
        {vista !== 'disponibilidad' && (
          <button
            type="button"
            className={'btn ghost sm' + (verCerradas ? ' on' : '')}
            aria-pressed={verCerradas}
            onClick={() => setVerCerradas((v) => !v)}
          >
            Ver cerradas
          </button>
        )}
      </div>

      {vista === 'disponibilidad' ? (
        <DisponibilidadVV espacios={espacios} puedeImportar={puedeCapturar} onCatalogo={cargar} />
      ) : vistaAire ? (
        (() => {
          // Al aire = con versión de la Bitácora o con algo VENDIDO o pautado
          // del plano ese día; lo apartado se ve, pero no está al aire.
          // Mientras el plano carga o si falló, no se marca nada «libre»
          // (un falso libre es peor que no decir nada; revisión 19-oct-2026).
          const planoListo = !cargandoPlano && !!planoAire && !planoAire.error;
          const firmesDe = (clave: string) =>
            (planoPorEspacio.get(clave) || []).filter((l) => l.estatus !== 'reservada');
          const ocupados = espacios.filter(
            (e) => (alAire.get(e.clave) || []).length > 0 || firmesDe(e.clave).length > 0
          ).length;
          const mesAire = (fechaAire || hoyLocal()).slice(0, 7);
          // Cada versión muestra el horario de ESE día: el de sábado y
          // domingo si la fecha cae en fin de semana (misma regla que la
          // captura, diasEnRango).
          const diaAire = fechaAire || hoyLocal();
          const findeAire = [5, 6].some((d) => diasEnRango(diaAire, diaAire).has(d));
          const seccion = (titulo: string, lista: Espacio[]) => (
            <div key={titulo} style={{ marginBottom: 16 }}>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--muted)',
                  fontWeight: 700,
                  letterSpacing: '.4px',
                  margin: '0 0 8px',
                }}
              >
                {titulo}
              </div>
              {/* alignItems start: abrir «Ver N más» en una tarjeta no estira
                  las de su renglón (revisión del 19-oct-2026). */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                  gap: 8,
                  alignItems: 'start',
                }}
              >
                {lista.map((e) => {
                  const encima = alAire.get(e.clave) || [];
                  const delPlano = planoPorEspacio.get(e.clave) || [];
                  const firmes = firmesDe(e.clave);
                  const alAireEsp = encima.length > 0 || firmes.length > 0;
                  const vacia = encima.length === 0 && delPlano.length === 0;
                  const libre = vacia && planoListo;
                  const abierta = aireAbiertas.has(e.clave);
                  const slotsUsados = new Set(firmes.map((l) => l.slot)).size;
                  return (
                    <div
                      key={e.clave}
                      onClick={() => {
                        if (encima.length) abrirCampana(encima[0].c);
                      }}
                      title={encima.length ? 'Abrir la campaña' : undefined}
                      style={{
                        border: '1px solid var(--line)',
                        borderLeft: `3px solid ${
                          alAireEsp ? 'var(--ok)' : delPlano.length ? 'var(--st-amarillo)' : 'var(--line)'
                        }`,
                        borderRadius: 10,
                        padding: '8px 10px',
                        background: 'var(--panel)',
                        cursor: encima.length ? 'pointer' : 'default',
                        opacity: libre ? 0.65 : 1,
                        minWidth: 0,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
                        <span style={{ fontWeight: 800, fontSize: 13 }}>{nombreEspacio(e)}</span>
                        {firmes.length > 0 && (
                          <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                            {slotsUsados}/{e.slots || 8} slots
                          </span>
                        )}
                      </div>
                      {vacia ? (
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                          {libre ? 'libre' : cargandoPlano ? 'cargando…' : 'sin datos del plano'}
                        </div>
                      ) : (
                        <>
                        {encima.map(({ c, p }) => (
                          <div key={p.id} style={{ fontSize: 11, marginTop: 3, minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 700,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={textoVersion(p.version)}
                            >
                              {textoVersion(p.version)}
                              {p.tipo_venta && p.tipo_venta !== 'VENTA' && (
                                <span style={{ color: 'var(--accent2)' }}>
                                  {' '}
                                  · {p.tipo_venta === 'BONIFICACION' ? 'BONIF' : 'INTERC'}
                                </span>
                              )}
                              {p.estatus_venta === 'reservada' && (
                                <span style={{ color: 'var(--st-amarillo)' }}> · reservada</span>
                              )}
                            </div>
                            <div
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Ic i={Clock} />
                              {findeAire ? p.horario_sd : p.horario_lv}
                            </div>
                            <div style={{ ...DOS_LINEAS, color: 'var(--muted)' }} title={c.nombre}>
                              {c.nombre}
                            </div>
                          </div>
                        ))}
                        {/* Lo que el plano pone al aire ese día: campaña, slot y horario. */}
                        {delPlano.length > 0 && (
                          <div
                            style={{
                              marginTop: encima.length ? 6 : 2,
                              paddingTop: encima.length ? 6 : 0,
                              borderTop: encima.length ? '1px dashed var(--line)' : undefined,
                            }}
                          >
                            {(abierta ? delPlano : delPlano.slice(0, 6)).map((l, k) => (
                              <div key={k} style={{ fontSize: 11, marginTop: 3, minWidth: 0 }}>
                                <div style={{ ...DOS_LINEAS, fontWeight: 700 }} title={l.campana}>
                                  {l.campana}
                                  {l.negociacion !== 'VENTA' && (
                                    <span style={{ color: 'var(--accent2)' }}>
                                      {' '}
                                      · {l.negociacion === 'BONIFICACION' ? 'BONIF' : 'INTERC'}
                                    </span>
                                  )}
                                  {l.estatus === 'reservada' && (
                                    <span style={{ color: 'var(--st-amarillo)' }}> · apartada</span>
                                  )}
                                </div>
                                <div style={{ color: 'var(--muted)' }}>
                                  S{l.slot} · {franjasTexto(l.horas)}
                                </div>
                              </div>
                            ))}
                            {delPlano.length > 6 && (
                              <button
                                type="button"
                                className="btn ghost sm"
                                style={{ marginTop: 6 }}
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  setAireAbiertas((s) => {
                                    const n = new Set(s);
                                    if (n.has(e.clave)) n.delete(e.clave);
                                    else n.add(e.clave);
                                    return n;
                                  });
                                }}
                              >
                                {abierta ? 'Ver menos' : `Ver ${delPlano.length - 6} más`}
                              </button>
                            )}
                          </div>
                        )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
          return (
            <>
              <div className="chips" style={{ marginBottom: 14, alignItems: 'center' }}>
                <input
                  type="date"
                  value={fechaAire}
                  onChange={(e) => setFechaAire(e.target.value)}
                  style={{ width: 'auto' }}
                  title="Cualquier fecha: también sirve para ver qué estará al aire mañana"
                />
                <span className="tag" style={{ color: 'var(--ok)' }}>
                  {ocupados} al aire
                </span>
                {(() => {
                  const apartados = espacios.filter(
                    (e) =>
                      !(alAire.get(e.clave) || []).length &&
                      !firmesDe(e.clave).length &&
                      (planoPorEspacio.get(e.clave) || []).length > 0
                  ).length;
                  const libres = espacios.length - ocupados - apartados;
                  return (
                    <>
                      {apartados > 0 && (
                        <span className="tag" style={{ color: 'var(--st-amarillo)' }}>
                          {apartados} solo apartado{apartados === 1 ? '' : 's'}
                        </span>
                      )}
                      <span className="tag">
                        {planoListo ? `${libres} libre${libres === 1 ? '' : 's'}` : 'libres: —'}
                      </span>
                    </>
                  );
                })()}
                <span className="tag">
                  <Ic i={Clock} />
                  {findeAire ? 'Horario de sábado y domingo' : 'Horario de lunes a viernes'}
                </span>
                <span className="tag" style={planoAire?.error ? { color: 'var(--st-rojo)' } : undefined}>
                  <Ic i={LayoutGrid} />
                  {cargandoPlano
                    ? 'Cargando el plano…'
                    : planoAire?.error
                      ? 'No se pudo leer el plano'
                      : !planoAire?.plano
                        ? 'Sin plano importado'
                        : planoAire.plano === mesAire
                          ? `Plano de ${etiquetaMes(planoAire.plano)}`
                          : `Plano de ${etiquetaMes(planoAire.plano)} (no hay de ${etiquetaMes(mesAire)})`}
                </span>
              </div>
              {seccion('PÓRTICOS', porticos)}
              {seccion('COLUMNAS CDMX', columnasCDMX)}
              {columnasEdoMex.length > 0 && seccion('COLUMNAS EDO MEX', columnasEdoMex)}
            </>
          );
        })()
      ) : visibles.length === 0 ? (
        <div className="empty">
          {campanas.length === 0
            ? 'Todavía no hay campañas. Crea la primera con "Nueva campaña".'
            : 'Nada coincide con ese filtro.'}
        </div>
      ) : (
        <div className="inc-list agrupada">
          {visibles.map((c) => {
            const suyas = pautasDe.get(c.id) || [];
            // Sin versión no hay qué programar: no cuenta como pendiente de pautas.
            const porProg = suyas.filter((p) => p.estatus === 'por_programar' && p.version).length;
            const nEspacios = new Set(suyas.map((p) => p.espacio_clave)).size;
            const versiones = new Set(suyas.filter((p) => p.version).map((p) => p.version)).size;
            // Estatus de venta de la campaña (comercial, 30-nov-2026): lo
            // que tienen sus pautas, reservada, confirmada o las dos.
            const nRes = suyas.filter((p) => p.estatus_venta === 'reservada').length;
            const nConf = suyas.length - nRes;
            const sinVersion = suyas.filter((p) => !p.version).length;
            return (
              <div
                className="inc"
                key={c.id}
                style={{ cursor: 'pointer' }}
                onClick={() => abrirCampana(c)}
              >
                <div className="inc-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="folio">{c.cliente}</div>
                    <div className="titulo">{c.nombre}</div>
                    <div className="meta">
                      {fechaCorta(c.fecha_inicio)} – {fechaCorta(c.fecha_fin)}
                      {c.administrador && <> · Admin: {c.administrador}</>}
                    </div>
                  </div>
                  {c.estatus === 'cerrada' ? (
                    <span className="pill" style={{ background: EST_PAUTA.cerrada.bg, color: EST_PAUTA.cerrada.c }}>
                      Cerrada
                    </span>
                  ) : porProg > 0 ? (
                    <span className="pill" style={{ background: EST_PAUTA.por_programar.bg, color: EST_PAUTA.por_programar.c }}>
                      {porProg} por programar
                    </span>
                  ) : suyas.length > 0 ? (
                    <span className="pill" style={{ background: EST_PAUTA.programada.bg, color: EST_PAUTA.programada.c }}>
                      Al día
                    </span>
                  ) : (
                    <span className="pill" style={{ background: fondoTono('azul'), color: 'var(--accent2)' }}>
                      Sin pauta
                    </span>
                  )}
                </div>
                <div className="chips">
                  {nConf > 0 && (
                    <span
                      className="pill"
                      style={{ background: ESTATUS_VENTA.confirmada.bg, color: ESTATUS_VENTA.confirmada.c }}
                    >
                      {nRes > 0 ? `${nConf} confirmada${nConf === 1 ? '' : 's'}` : 'Confirmada'}
                    </span>
                  )}
                  {nRes > 0 && (
                    <span
                      className="pill"
                      style={{ background: ESTATUS_VENTA.reservada.bg, color: ESTATUS_VENTA.reservada.c }}
                    >
                      {nConf > 0 ? `${nRes} reservada${nRes === 1 ? '' : 's'}` : 'Reservada'}
                    </span>
                  )}
                  {sinVersion > 0 && (
                    <span className="tag">
                      {sinVersion} sin versión
                    </span>
                  )}
                  {nEspacios > 0 && (
                    <span className="tag">
                      {nEspacios} espacio{nEspacios === 1 ? '' : 's'}
                    </span>
                  )}
                  {versiones > 0 && (
                    <span className="tag">
                      {versiones} versi{versiones === 1 ? 'ón' : 'ones'}
                    </span>
                  )}
                  {c.mediamonitor && <span className="tag">Mediamonitor</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {formCamp && modalCampana()}
    </>
  );
}

export default BitacoraVVView;
