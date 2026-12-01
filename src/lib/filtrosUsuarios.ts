// ============================================================
// src/lib/filtrosUsuarios.ts
// Búsqueda y filtros de la pestaña Usuarios (Erik, 30-nov-2026): para
// revisar rápido, por ejemplo, quién de Digital no tiene sub-departamento.
//
// Los filtros de rol, unidad, área, sub-departamento y zona se cumplen en
// UNA MISMA fila de rol, igual que los permisos de la base: «Técnico» +
// «Biobox» no deja pasar a quien es técnico en Ecovallas y reportante en
// Biobox.
//
// El valor SIN pide las filas con ese campo vacío. Vacío en la base quiere
// decir «todas» (unidad, área, zona) o «todo Digital» (sub-departamento);
// aquí se filtra lo que está escrito, sin expandirlo, para que se vea
// exactamente a quién le falta el dato.
//
// Sin imports a propósito: las pruebas lo cargan transpilado y solo.
// ============================================================

/** Valor de filtro que pide el campo vacío (o, en Rol, sin ningún rol). */
export const SIN = '__sin__';

export type FiltrosUsuarios = {
  /** Texto libre: nombre, correo o teléfono. */
  q: string;
  /** '' = cualquiera; SIN = usuarios sin ningún rol. */
  rol: string;
  /** '' = cualquiera; SIN = fila sin unidad (todas). */
  unidad: string;
  /** '' = cualquiera; SIN = fila sin área. */
  area: string;
  /** '' = cualquiera; PPD/SRD/OPC; SIN = de Digital sin sub-departamento. */
  subarea: string;
  /** '' = cualquiera; metro/foranea; SIN = lleva zona y no la tiene. */
  zona: string;
};

export const FILTROS_VACIOS: FiltrosUsuarios = {
  q: '',
  rol: '',
  unidad: '',
  area: '',
  subarea: '',
  zona: '',
};

type Usr = { email: string; nombre?: string | null; telefono?: string | null };

type Fila = {
  usuario_email?: string | null;
  rol: string;
  unidad_negocio?: string | null;
  departamento?: string | null;
  subarea?: string | null;
  zona?: string | null;
};

/** Sin acentos, sin mayúsculas y sin espacios de sobra. */
export function normalizar(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const vacio = (s: string | null | undefined) => !(s ?? '').trim();

/** Espejo de llevaSubarea de UsuariosView: técnico o coordinador de Digital. */
function llevaSubarea(f: Fila): boolean {
  return (
    (f.rol === 'reparacion' || f.rol === 'coordinador') &&
    normalizar(f.departamento) === 'digital'
  );
}

/** Espejo de llevaZona: validador o técnico de Ecovallas, Biobox o sin unidad. */
function llevaZona(f: Fila): boolean {
  const u = normalizar(f.unidad_negocio);
  return (
    (f.rol === 'validador' || f.rol === 'reparacion') &&
    (!u || u === 'ecovallas' || u === 'biobox')
  );
}

/** ¿Hay algún filtro de los que miran las filas de rol? */
export function filtraPorRol(f: FiltrosUsuarios): boolean {
  return !!(f.rol || f.unidad || f.area || f.subarea || f.zona);
}

/** ¿Hay algún filtro puesto, incluida la búsqueda? */
export function hayFiltros(f: FiltrosUsuarios): boolean {
  return filtraPorRol(f) || !!f.q.trim();
}

/** ¿Esta fila de rol cumple todos los filtros de rol a la vez? */
export function filaCoincide(r: Fila, f: FiltrosUsuarios): boolean {
  if (f.rol && f.rol !== SIN && r.rol !== f.rol) return false;

  if (f.unidad === SIN) {
    if (!vacio(r.unidad_negocio)) return false;
  } else if (f.unidad && normalizar(r.unidad_negocio) !== normalizar(f.unidad)) {
    return false;
  }

  if (f.area === SIN) {
    if (!vacio(r.departamento)) return false;
  } else if (f.area && normalizar(r.departamento) !== normalizar(f.area)) {
    return false;
  }

  if (f.subarea === SIN) {
    if (!llevaSubarea(r) || !vacio(r.subarea)) return false;
  } else if (f.subarea && (r.subarea ?? '') !== f.subarea) {
    return false;
  }

  if (f.zona === SIN) {
    if (!llevaZona(r) || !vacio(r.zona)) return false;
  } else if (f.zona && (r.zona ?? '') !== f.zona) {
    return false;
  }

  return true;
}

/** ¿El texto de búsqueda aparece en el nombre, el correo o el teléfono? */
export function coincideTexto(u: Usr, q: string): boolean {
  const palabras = normalizar(q).split(' ').filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = normalizar(`${u.nombre ?? ''} ${u.email} ${u.telefono ?? ''}`);
  const digitos = (u.telefono ?? '').replace(/\D/g, '');
  // Cada palabra en cualquier orden: «perez ana» encuentra a Ana Pérez. Un
  // número también se busca en el teléfono sin espacios ni guiones.
  return palabras.every((p) => {
    if (texto.includes(p)) return true;
    const d = p.replace(/\D/g, '');
    return d.length >= 3 && d === p.replace(/[\s-]/g, '') && digitos.includes(d);
  });
}

/** Las filas de rol de un correo (sin importar mayúsculas). */
export function filasDe<F extends Fila>(roles: F[], email: string): F[] {
  const e = email.toLowerCase();
  return roles.filter((r) => (r.usuario_email ?? '').toLowerCase() === e);
}

/** Los usuarios que pasan la búsqueda y los filtros, en el mismo orden. */
export function filtrarUsuarios<U extends Usr, F extends Fila>(
  usuarios: U[],
  roles: F[],
  f: FiltrosUsuarios
): U[] {
  return usuarios.filter((u) => {
    if (!coincideTexto(u, f.q)) return false;
    if (!filtraPorRol(f)) return true;
    const filas = filasDe(roles, u.email);
    // «Sin roles» manda: los demás filtros de rol no tienen fila que mirar.
    if (f.rol === SIN) return filas.length === 0;
    return filas.some((r) => filaCoincide(r, f));
  });
}

/** Áreas escritas en las filas de rol, sin repetir, en orden alfabético. */
export function opcionesArea(roles: Fila[]): string[] {
  const vistas = new Map<string, string>();
  for (const r of roles) {
    const a = (r.departamento ?? '').trim();
    if (a && !vistas.has(normalizar(a))) vistas.set(normalizar(a), a);
  }
  return [...vistas.values()].sort((a, b) => a.localeCompare(b, 'es'));
}
