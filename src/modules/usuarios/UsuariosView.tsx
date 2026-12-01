// ============================================================
// src/modules/usuarios/UsuariosView.tsx
// Alta de usuarios y asignación de roles. Solo para manager
// (la RLS `ur_manager_all` y `usr_write` lo exigen del lado de la base).
//
// Un usuario puede tener VARIOS roles, y cada rol se acota con
// unidad_negocio / departamento / medio. Esos tres campos no son decorativos:
// las políticas RLS de incidencias los leen para decidir qué ve cada quien.
//   - unidad_negocio vacío  → todas las unidades
//   - departamento vacío    → todas las áreas
//   - medio (solo validador) vacío → Impreso y Digital
//   - zona (validador y técnicos, Ecovallas y Biobox) vacía → Metro y
//     Foránea (24-nov-2026; ver lib/zona.ts)
// ============================================================
import { Copy, Plus, Trash } from 'lucide-react';
import { useState, useEffect } from 'react';
import { sb } from '../../lib/supabase';
import {
  ROLE_LABEL,
  UNIDADES,
  AREAS_USUARIOS,
  getAreasReparacionPorUnidad,
} from '../../lib/constants';
import { colorTono, fondoTono } from '../../lib/tonos';
import type { AppRole, Usuario, UsuarioRol } from '../../types/db';
import Ic from '../../components/Ic';
import ActividadView from './ActividadView';
import { ZONA_LABEL, unidadConZona, type Zona } from '../../lib/zona';
import { SUBAREAS, SUBAREA_LABEL, esAreaDigital } from '../../lib/subarea';
import {
  SIN,
  FILTROS_VACIOS,
  filaCoincide,
  filtraPorRol,
  filtrarUsuarios,
  hayFiltros,
  opcionesArea,
  type FiltrosUsuarios,
} from '../../lib/filtrosUsuarios';

/** El técnico y el coordinador de Digital llevan sub-departamento (30-nov-2026). */
const llevaSubarea = (rol: string, depto: string) =>
  (rol === 'reparacion' || rol === 'coordinador') && esAreaDigital(depto);

/** Roles que se acotan por zona: los que validan y los que reparan. */
const ROLES_CON_ZONA = ['validador', 'reparacion'];

/** ¿Este borrador de rol lleva zona? Sin unidad (todas) también. */
const llevaZona = (rol: string, unidad: string) =>
  ROLES_CON_ZONA.includes(rol) && (!unidad || unidadConZona(unidad));

/** Borrador del alta de usuario. */
type NuevoUsuario = { nombre: string; email: string; telefono: string };

/** Borrador de la asignación de rol. */
type NuevoRol = {
  rol: string;
  unidad: string;
  depto: string;
  medio: string;
  /** '' = Metro y Foránea. */
  zona: string;
  /** '' = todo Digital. */
  subarea: string;
};

const ROL_VACIO: NuevoRol = {
  rol: 'reportante',
  unidad: '',
  depto: '',
  medio: '',
  zona: '',
  subarea: '',
};

const USUARIO_VACIO: NuevoUsuario = { nombre: '', email: '', telefono: '' };

/**
 * Mensaje para mandarle a la persona nueva por WhatsApp o correo. Sustituye
 * al "Send invitation" de Supabase, que llega en inglés y con un enlace de
 * Supabase en vez del de la app (21-oct-2026). La cuenta se crea en
 * Authentication → Add user → Create new user, que no manda correo.
 */
function mensajeBienvenida(u: Usuario): string {
  const nombre = (u.nombre || '').trim().split(/\s+/)[0];
  return [
    `Hola${nombre ? ' ' + nombre : ''}, ya tienes acceso a la Central de Operaciones de GPO VALLAS.`,
    '',
    `Entra aquí: ${window.location.origin}`,
    '',
    `Toca «Continuar con Google» y elige tu correo ${u.email}.`,
    'Si prefieres entrar con contraseña, escribe tu correo y toca «Olvidé mi contraseña»: te llega un correo para crearla.',
    '',
    'En iPhone, ábrela en Safari y agrégala a la pantalla de inicio (Compartir → Agregar a inicio) para recibir los avisos.',
  ].join('\n');
}

/** Copia al portapapeles; si el navegador no deja, con un campo oculto. */
async function copiarTexto(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** ¿La RPC no existe (el SQL aún no se corrió)? PostgREST responde PGRST202. */
function faltaFuncion(e: { code?: string; message?: string }): boolean {
  return e.code === 'PGRST202' || /could not find the function/i.test(e.message || '');
}

function UsuariosView({ email = '' }: { email?: string }) {
  const [vista, setVista] = useState<'roles' | 'actividad'>('roles');
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [roles, setRoles] = useState<UsuarioRol[]>([]);
  const [loading, setLoading] = useState(true);
  const [nu, setNu] = useState<NuevoUsuario>(USUARIO_VACIO);
  /** Correo del usuario cuyo formulario de rol está abierto (uno a la vez). */
  const [rolesFor, setRolesFor] = useState<string | null>(null);
  const [nr, setNr] = useState<NuevoRol>(ROL_VACIO);
  /** Búsqueda y filtros de la lista (30-nov-2026). */
  const [fil, setFil] = useState<FiltrosUsuarios>(FILTROS_VACIOS);
  const ponFiltro = (campo: keyof FiltrosUsuarios, valor: string) =>
    setFil((f) => ({ ...f, [campo]: valor }));
  /** Resultado de copiar la bienvenida, junto al botón de ese usuario. */
  const [copia, setCopia] = useState<{ email: string; texto: string } | null>(null);
  /** Unidad y área de cada entrada del catálogo: de ahí salen las áreas técnicas. */
  const [areasCat, setAreasCat] = useState<
    { unidad_negocio: string | null; area: string | null }[]
  >([]);

  useEffect(() => {
    // Si no llega, el menú se queda con la lista fija, como antes.
    sb.from('catalogo_incidencias')
      .select('unidad_negocio, area')
      .limit(5000)
      .then(({ data }) => setAreasCat(data || []));
  }, []);

  const cargar = async () => {
    setLoading(true);
    const [{ data: u }, { data: r }] = await Promise.all([
      sb.from('usuarios').select('*').order('nombre'),
      sb.from('usuario_roles').select('*'),
    ]);
    setUsuarios((u as Usuario[]) || []);
    setRoles((r as UsuarioRol[]) || []);
    setLoading(false);
  };

  useEffect(() => {
    cargar();
  }, []);

  const addUser = async () => {
    if (!nu.email.trim()) {
      alert('El correo es obligatorio.');
      return;
    }
    const { error } = await sb.from('usuarios').insert({
      // El correo es la llave de todo el sistema de permisos: siempre en
      // minúsculas, porque las políticas RLS comparan con lower().
      email: nu.email.trim().toLowerCase(),
      nombre: nu.nombre.trim() || null,
      telefono: nu.telefono.trim() || null,
    });
    if (error) {
      alert('No se pudo crear: ' + error.message);
      return;
    }
    // Si ese correo había sido dado de baja, su cuenta de acceso sigue
    // bloqueada: se reactiva aquí. Sin cuenta previa, o si la función aún no
    // existe, no pasa nada.
    const email = nu.email.trim().toLowerCase();
    const { data: rea } = await sb.rpc('reactivar_usuario', { p_email: email });
    if ((rea as { reactivado?: boolean } | null)?.reactivado)
      alert(email + ' estaba dado de baja: su acceso quedó reactivado.');
    setNu(USUARIO_VACIO);
    cargar();
  };

  /** Guarda al salir del campo (onBlur). No recarga la lista completa. */
  const updUser = async (em: string, patch: Partial<Usuario>) => {
    const { error } = await sb
      .from('usuarios')
      .update(patch)
      .eq('email', em);
    if (error) {
      alert(error.message);
      return;
    }
    // Refleja el cambio en memoria para que la lista no quede desfasada.
    setUsuarios((prev) =>
      prev.map((u) => (u.email === em ? { ...u, ...patch } : u))
    );
  };

  /**
   * Baja REAL, en la base (RPC dar_baja_usuario, ver
   * prelanzamiento_300.sql): quita roles y ficha, desactiva su push y
   * bloquea su cuenta de acceso cerrando sus sesiones.
   *
   * Antes solo se borraba la fila de `usuarios`: la cuenta de Supabase Auth
   * y su sesión seguían vivas, y un exempleado podía seguir leyendo por la
   * API todo lo abierto a "cualquiera con sesión" (auditoría, 24-sep-2026).
   */
  const delUser = async (em: string) => {
    if (
      !confirm(
        '¿Dar de baja a ' +
          em +
          '?\n\nSe le quitan todos sus roles, se desactivan sus notificaciones ' +
          'y se bloquea su acceso a la app.'
      )
    )
      return;
    const { data, error } = await sb.rpc('dar_baja_usuario', { p_email: em });
    if (error) {
      alert(
        faltaFuncion(error)
          ? 'La baja todavía no está habilitada: falta correr ' +
              'prelanzamiento_300.sql en Supabase. Avisa a sistemas.'
          : 'No se pudo dar de baja: ' + error.message
      );
      return;
    }
    const r = (data || {}) as { acceso_bloqueado?: boolean; detalle?: string };
    if (!r.acceso_bloqueado)
      alert(
        'Se quitaron sus roles y sus notificaciones, pero NO se pudo bloquear ' +
          'su cuenta desde aquí' +
          (r.detalle ? ' (' + r.detalle + ')' : '') +
          '.\n\nTermina la baja en Supabase → Authentication → Users → ' +
          em +
          ' → Delete user.'
      );
    cargar();
  };

  const addRole = async (em: string) => {
    const requiereAreaPertenencia =
      nr.rol === 'reportante' || nr.rol === 'validador';
    if (requiereAreaPertenencia && !nr.depto) {
      alert('Elige el área de pertenencia del usuario.');
      return;
    }
    // Sin área, el técnico no puede registrar reparaciones y le llegarían los
    // avisos de todas las áreas: el técnico va siempre con su área, una fila
    // por área si atiende varias (Erik, 21-oct-2026).
    if (nr.rol === 'reparacion' && !nr.depto) {
      alert('Elige el área técnica responsable del técnico.');
      return;
    }
    const { error } = await sb.from('usuario_roles').insert({
      usuario_email: em.toLowerCase(),
      rol: nr.rol as AppRole,
      unidad_negocio: nr.unidad || null,
      departamento: nr.depto || null,
      // `medio` solo aplica al validador; en cualquier otro rol se ignora
      // para no dejar un filtro colgado que después confunda.
      medio: nr.rol === 'validador' ? nr.medio || null : null,
      // `zona` igual: solo validador y técnicos de Ecovallas y Biobox.
      zona: llevaZona(nr.rol, nr.unidad) ? nr.zona || null : null,
      // Sub-departamento de Digital, solo en el técnico de Digital.
      subarea: llevaSubarea(nr.rol, nr.depto) ? nr.subarea || null : null,
    });
    // Duplicado = el rol ya existía: no es un error que valga reportar.
    if (error && !String(error.message).includes('duplicate')) {
      alert(error.message);
      return;
    }
    setNr(ROL_VACIO);
    cargar();
  };

  const delRole = async (id: number, etiqueta: string) => {
    // confirm como en delUser: en táctil, un roce al hacer scroll caía en
    // el ✕ y borraba permisos RLS al instante y sin aviso.
    if (!confirm(`¿Quitar el rol "${etiqueta}"?`)) return;
    const { error } = await sb.from('usuario_roles').delete().eq('id', id);
    if (error) alert(error.message);
    else cargar();
  };

  const copiarBienvenida = async (u: Usuario) => {
    const ok = await copiarTexto(mensajeBienvenida(u));
    // Sin rol, la persona entraría a "Falta darte acceso": se avisa aquí.
    const texto = !ok
      ? 'No se pudo copiar el mensaje.'
      : rolesDe(u.email).length === 0
        ? 'Mensaje copiado. Ojo: todavía no tiene roles.'
        : 'Mensaje copiado. Pégalo en WhatsApp o en un correo.';
    setCopia({ email: u.email, texto });
    window.setTimeout(
      () => setCopia((c) => (c?.email === u.email && c.texto === texto ? null : c)),
      6000
    );
  };

  const rolesDe = (em: string) =>
    roles.filter(
      (r) => (r.usuario_email || '').toLowerCase() === em.toLowerCase()
    );

  const lista = filtrarUsuarios(usuarios, roles, fil);
  const areasEscritas = opcionesArea(roles);
  /** Con filtros de rol, se marca el chip de la fila que cumple. */
  const marcarChips = filtraPorRol(fil) && fil.rol !== SIN;

  const esPersonalUsuario = nr.rol === 'reportante' || nr.rol === 'validador';
  const esPersonalTecnico = nr.rol === 'coordinador' || nr.rol === 'reparacion';

  /** El mismo campo representa conceptos distintos según el rol. */
  const labelDepto = esPersonalUsuario
    ? 'Área de pertenencia'
    : esPersonalTecnico
      ? 'Área técnica responsable'
      : 'Área / departamento (opcional)';

  const opcionesDepto = esPersonalUsuario
    ? AREAS_USUARIOS
    : esPersonalTecnico
      ? getAreasReparacionPorUnidad(nr.unidad, areasCat)
      : [];

  const pestanas = (
    <div className="segmento" role="group" aria-label="Vista" style={{ marginBottom: 14 }}>
      <button type="button" aria-pressed={vista === 'roles'} onClick={() => setVista('roles')}>
        Usuarios y roles
      </button>
      <button type="button" aria-pressed={vista === 'actividad'} onClick={() => setVista('actividad')}>
        Actividad
      </button>
    </div>
  );

  if (vista === 'actividad') {
    return (
      <>
        <h2 className="page">Usuarios</h2>
        {pestanas}
        <ActividadView />
      </>
    );
  }

  return (
    <>
      <h2 className="page">Usuarios y roles</h2>
      {pestanas}
      <p className="phint">
        Da de alta usuarios, edita sus datos y asigna roles por unidad de
        negocio y departamento.
      </p>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
          <Ic i={Plus} />Nuevo usuario
        </div>
        <div className="row2">
          <div className="field">
            <label>Nombre</label>
            <input
              value={nu.nombre}
              onChange={(e) => setNu({ ...nu, nombre: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Correo</label>
            <input
              value={nu.email}
              onChange={(e) => setNu({ ...nu, email: e.target.value })}
              placeholder="correo@gpovallas.com"
            />
          </div>
        </div>
        <div className="row2">
          <div className="field">
            <label>Teléfono</label>
            <input
              value={nu.telefono}
              onChange={(e) => setNu({ ...nu, telefono: e.target.value })}
              placeholder="+52..."
            />
          </div>
          <div className="field" style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button className="btn" onClick={addUser} style={{ width: '100%' }}>
              Agregar usuario
            </button>
          </div>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)' }}>
          Créale también su cuenta en Supabase → Authentication → Add user →
          Create new user, con «Auto Confirm User». Luego mándale el mensaje de
          bienvenida desde su tarjeta.
        </div>
      </div>

      <div className="toolbar">
        <input
          className="search"
          type="search"
          aria-label="Buscar usuario"
          placeholder="Buscar por nombre, correo o teléfono…"
          value={fil.q}
          onChange={(e) => ponFiltro('q', e.target.value)}
        />
      </div>
      {/* Los filtros se cumplen en UNA misma fila de rol, como los permisos.
          «Sin …» pide el campo vacío (en la base, vacío = todas). */}
      <div className="toolbar filtros-pildora">
        <select
          aria-label="Rol"
          className={fil.rol ? 'on' : undefined}
          value={fil.rol}
          onChange={(e) => ponFiltro('rol', e.target.value)}
        >
          <option value="">Rol: todos</option>
          {Object.keys(ROLE_LABEL).map((k) => (
            <option key={k} value={k}>
              {ROLE_LABEL[k]}
            </option>
          ))}
          <option value={SIN}>Sin roles</option>
        </select>
        <select
          aria-label="Unidad"
          className={fil.unidad ? 'on' : undefined}
          value={fil.unidad}
          onChange={(e) => ponFiltro('unidad', e.target.value)}
        >
          <option value="">Unidad: todas</option>
          {UNIDADES.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
          <option value={SIN}>Sin unidad (todas)</option>
        </select>
        <select
          aria-label="Área"
          className={fil.area ? 'on' : undefined}
          value={fil.area}
          onChange={(e) => ponFiltro('area', e.target.value)}
        >
          <option value="">Área: todas</option>
          {areasEscritas.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
          <option value={SIN}>Sin área</option>
        </select>
        <select
          aria-label="Sub-departamento de Digital"
          className={fil.subarea ? 'on' : undefined}
          value={fil.subarea}
          onChange={(e) => ponFiltro('subarea', e.target.value)}
        >
          <option value="">Sub-depto.: todos</option>
          {SUBAREAS.map((s) => (
            <option key={s} value={s}>
              {s} · {SUBAREA_LABEL[s]}
            </option>
          ))}
          <option value={SIN}>Digital sin sub-depto.</option>
        </select>
        <select
          aria-label="Zona"
          className={fil.zona ? 'on' : undefined}
          value={fil.zona}
          onChange={(e) => ponFiltro('zona', e.target.value)}
        >
          <option value="">Zona: todas</option>
          <option value="metro">{ZONA_LABEL.metro}</option>
          <option value="foranea">{ZONA_LABEL.foranea}</option>
          <option value={SIN}>Sin zona (Metro y Foránea)</option>
        </select>
        {hayFiltros(fil) && (
          <button type="button" className="btn ghost sm" onClick={() => setFil(FILTROS_VACIOS)}>
            Limpiar
          </button>
        )}
      </div>
      {!loading && (
        <div className="phint" role="status" style={{ marginTop: -6 }}>
          {hayFiltros(fil)
            ? `${lista.length} de ${usuarios.length} usuarios`
            : `${usuarios.length} usuarios`}
        </div>
      )}

      {loading ? (
        <div className="loading">Cargando…</div>
      ) : lista.length === 0 ? (
        <div className="empty">Sin usuarios que coincidan.</div>
      ) : (
        <div className="inc-list agrupada">
          {lista.map((u) => (
            <div key={u.email} className="inc">
              <div className="row2">
                <div className="field" style={{ marginBottom: 6 }}>
                  <label>Nombre</label>
                  {/* No controlado + onBlur: se guarda al salir del campo,
                      no en cada tecla. */}
                  <input
                    defaultValue={u.nombre || ''}
                    onBlur={(e) => {
                      if (e.target.value !== (u.nombre || ''))
                        updUser(u.email, { nombre: e.target.value || null });
                    }}
                  />
                </div>
                <div className="field" style={{ marginBottom: 6 }}>
                  <label>Teléfono</label>
                  <input
                    defaultValue={u.telefono || ''}
                    onBlur={(e) => {
                      if (e.target.value !== (u.telefono || ''))
                        updUser(u.email, { telefono: e.target.value || null });
                    }}
                  />
                </div>
              </div>

              <div
                style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}
              >
                {u.email}
              </div>

              <div className="chips">
                {rolesDe(u.email).length === 0 && (
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                    Sin roles
                  </span>
                )}
                {rolesDe(u.email).map((r) => (
                  <span
                    key={r.id}
                    className="pill multilinea"
                    style={{
                      // Azul de estatus con su pareja clara (tema
                      // claro/oscuro, 24-sep-2026).
                      background: fondoTono('azul'),
                      color: colorTono('azul'),
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      borderRadius: 14,
                      // Con filtros, la fila que cumple lleva contorno (sin
                      // atenuar las demás, que perderían contraste).
                      boxShadow:
                        marcarChips && filaCoincide(r, fil)
                          ? 'inset 0 0 0 1.5px currentColor'
                          : undefined,
                    }}
                  >
                    <span style={{ minWidth: 0 }}>
                      {ROLE_LABEL[r.rol] || r.rol}
                      {r.unidad_negocio ? ` · ${r.unidad_negocio}` : ''}
                      {r.medio ? ` · ${r.medio}` : ''}
                      {r.zona ? ` · ${ZONA_LABEL[r.zona as Zona] ?? r.zona}` : ''}
                      {r.departamento ? ` · ${r.departamento}` : ''}
                      {r.subarea ? ` · ${r.subarea}` : ''}
                    </span>
                    <button
                      type="button"
                      className="btn-icono"
                      onClick={() => delRole(r.id, ROLE_LABEL[r.rol] || r.rol)}
                      aria-label="Quitar este rol"
                      title="Quitar este rol"
                      style={{
                        margin: '-6px 0 -6px 2px',
                        fontSize: 13,
                        fontWeight: 800,
                        color: 'inherit',
                      }}
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>

              <div
                className="inc-actions"
                style={{ justifyContent: 'space-between' }}
              >
                <button
                  className="btn ghost sm"
                  onClick={() => {
                    const abriendo = rolesFor !== u.email;
                    setRolesFor(abriendo ? u.email : null);
                    if (abriendo) setNr(ROL_VACIO);
                  }}
                >
                  {rolesFor === u.email ? 'Cerrar' : 'Asignar rol'}
                </button>
                <button className="btn ghost sm" onClick={() => copiarBienvenida(u)}>
                  <Ic i={Copy} />Mensaje de bienvenida
                </button>
                {/* A uno mismo no se le ofrece: la base también lo impide. */}
                {u.email.toLowerCase() !== email.toLowerCase() && (
                  <button className="btn ghost sm" onClick={() => delUser(u.email)}>
                    <Ic i={Trash} />Dar de baja
                  </button>
                )}
              </div>
              {copia?.email === u.email && (
                <div className="ok-msg" role="status" style={{ marginTop: 8, marginBottom: 0 }}>
                  {copia.texto}
                </div>
              )}

              {rolesFor === u.email && (
                <div
                  style={{
                    border: '1px dashed var(--line)',
                    borderRadius: 10,
                    padding: 10,
                    marginTop: 8,
                  }}
                >
                  <div className="row2">
                    <div className="field">
                      <label>Rol</label>
                      <select
                        value={nr.rol}
                        onChange={(e) => setNr({ ...nr, rol: e.target.value })}
                      >
                        {Object.keys(ROLE_LABEL).map((k) => (
                          <option key={k} value={k}>
                            {ROLE_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Unidad</label>
                      <select
                        value={nr.unidad}
                        onChange={(e) =>
                          setNr({ ...nr, unidad: e.target.value, depto: '' })
                        }
                      >
                        <option value="">(todas)</option>
                        {UNIDADES.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {nr.rol === 'validador' && (
                    <div className="field">
                      <label>Medio (para validador)</label>
                      <select
                        value={nr.medio}
                        onChange={(e) => setNr({ ...nr, medio: e.target.value })}
                      >
                        <option value="">Ambos</option>
                        <option>Impreso</option>
                        <option>Digital</option>
                      </select>
                    </div>
                  )}

                  {llevaZona(nr.rol, nr.unidad) && (
                    <div className="field">
                      <label>Zona</label>
                      <select
                        value={nr.zona}
                        onChange={(e) => setNr({ ...nr, zona: e.target.value })}
                      >
                        <option value="">Metro y Foránea</option>
                        <option value="metro">Solo Metro (CDMX y Edomex)</option>
                        <option value="foranea">Solo Foránea (el resto de las plazas)</option>
                      </select>
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                        Con zona, solo ve y recibe avisos de las incidencias de esa zona. Sin
                        zona ve las dos: para que no se mezclen, ponle zona también a quien
                        atiende Metro. En un técnico, la zona vale para todas sus áreas de
                        esa unidad.
                      </div>
                    </div>
                  )}

                  <div className="field">
                    <label>{labelDepto}</label>
                    <select
                      value={nr.depto}
                      onChange={(e) => setNr({ ...nr, depto: e.target.value })}
                    >
                      <option value="">
                        {esPersonalUsuario || nr.rol === 'reparacion'
                          ? '(elige un área)'
                          : '(ninguna / todas)'}
                      </option>
                      {opcionesDepto.map((x) => (
                        <option key={x} value={x}>
                          {x}
                        </option>
                      ))}
                    </select>
                    {esPersonalUsuario && (
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                        Esta área identifica a qué equipo pertenece. No le asigna
                        reparaciones ni cambia qué técnico atiende incidencias.
                      </div>
                    )}
                    {esPersonalTecnico && (
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                        Esta área sí determina qué incidencias puede atender el técnico.
                        {nr.rol === 'reparacion' &&
                          ' Si atiende varias áreas, agrega una fila por cada una.'}
                      </div>
                    )}
                  </div>

                  {llevaSubarea(nr.rol, nr.depto) && (
                    <div className="field">
                      <label>Sub-departamento de Digital</label>
                      <select
                        value={nr.subarea}
                        onChange={(e) => setNr({ ...nr, subarea: e.target.value })}
                      >
                        <option value="">Todo Digital</option>
                        {SUBAREAS.map((s) => (
                          <option key={s} value={s}>
                            {s} · {SUBAREA_LABEL[s]}
                          </option>
                        ))}
                      </select>
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                        {nr.rol === 'coordinador'
                          ? 'Con sub-departamento, el coordinador solo ve las incidencias de Digital de ese sub-departamento. «Todo Digital» ve todo Digital.'
                          : 'Con sub-departamento, solo ve y recibe avisos de las incidencias de Digital de ese sub-departamento. «Todo Digital» las ve todas.'}
                      </div>
                    </div>
                  )}

                  <button className="btn sm" onClick={() => addRole(u.email)}>
                    Agregar rol
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default UsuariosView;
