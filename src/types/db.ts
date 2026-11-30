// ============================================================
// src/types/db.ts
// Tipos TypeScript del esquema de Supabase.
//
// VERIFICADO contra la base (diagnostico_incidencias.sql, ago-2026).
// No son suposiciones: las columnas y sus nulabilidades salen de
// information_schema. Si la base cambia, este archivo se actualiza aquí y
// TypeScript marca todos los usos rotos.
//
// REGLA: la base es COMPARTIDA con el HTML viejo. Estos tipos la describen,
// no la definen.
// ============================================================

// --- Enums de Postgres ---

/** ENUM app_role. OJO: el rol de admin se llama 'manager'. */
export type AppRole =
  | 'reportante'
  | 'validador'
  | 'reparacion'
  | 'manager'
  | 'viewer'
  | 'coordinador'
  | 'fijador'
  | 'monitorista'
  | 'comercial'
  | 'pautas'
  | 'analista'
  // Encargado de los analistas en Comprobaciones (Erik, 22-oct-2026): arma
  // el periodo, reparte campañas, ve el avance y cierra. Va en su propia
  // migración (20261023192154_rol_supervisor.sql).
  | 'supervisor';

/** ENUM estatus_incidencia. */
export type EstatusInc =
  | 'reportado'
  | 'por_validar'
  | 'rechazada'
  | 'en_proceso'
  | 'reparado'
  | 'cerrada'
  | 'no_reparado'
  /** Descartada como duplicada de otra en proceso (23-nov-2026). */
  | 'duplicada';

export type Nivel = 'Alto' | 'Medio' | 'Bajo';

/** Etapa de una evidencia: al reportar, o al reparar. */
export type EtapaEvidencia = 'reporte' | 'reparacion';

export type TipoEvidencia = 'foto' | 'video';

/** Estatus del archivo de rutas (se guardan tal cual, HANDOFF §4.2). */
export type EstatusArchivo = 'ACTIVA' | 'INHABILITADA' | 'RETIRADA';

/** Estado en la tabla externa de Mario (HANDOFF §4.1). */
export type EstadoFijacionExterna = 'PENDIENTE' | 'COMPLETO' | 'RESUELTO';

// --- incidencias ---

/**
 * tabla `incidencias`. PK = `record_id` (text, no uuid: se genera con
 * crypto.randomUUID().slice(0,8)).
 *
 * QUÉ LLENA LA BASE Y QUÉ NO. Verificado leyendo las funciones el
 * 26-ago-2026; el comentario anterior estaba equivocado y por eso se deja
 * escrito el detalle:
 *
 *   folio                  → set_folio,  BEFORE INSERT
 *   semana, catorcena      → set_derivados, BEFORE INSERT. Solo eso, y solo
 *                            si vienen en null. NO toca la ubicación.
 *   sla_reparacion_inicio  → set_sla, BEFORE INSERT + UPDATE. Se reinicia al
 *                            ENTRAR a 'en_proceso' y también si cambia
 *                            `area_responsable` estando ya en 'en_proceso'.
 *   sla_validacion_inicio  → set_sla, al entrar a 'reparado'.
 *
 * TRIGGER ELIMINADO (30-ago-2026): inc_auto_en_proceso (BEFORE INSERT)
 * pisaba el estatus que mandaba la app y TODO lo capturado en fin de
 * semana caía directo en 'en_proceso'. El estatus inicial lo decide SOLO
 * el frontend: Nueva incidencia auto-rutea únicamente Digital fuera de
 * horario; la revisión de Biobox manda siempre 'por_validar'.
 * Ver fix_auto_en_proceso.sql.
 *
 * LO QUE MANDA EL FRONTEND, aunque parezca derivado: direccion, municipio,
 * plaza, medio, tipo_mueble y nombre_biobox. Se copian de `inventario` al
 * capturar (NuevaInc) y hay que volver a copiarlos si alguien cambia la
 * clave de sitio o la cara (EditModal). Nada del lado del servidor los
 * recalcula.
 *
 * COLUMNAS MUERTAS: `latitud` y `longitud`. Ningún trigger las escribe y
 * ningún componente las lee — la navegación sale de `inventario`. Solo traen
 * dato en filas migradas del sistema viejo.
 */
export interface Incidencia {
  record_id: string;
  /** Lo asigna el trigger set_folio. Nunca mandarlo desde el frontend. */
  folio: string | null;

  // Ubicación / valla
  clave_sitio: string | null;
  /** vendor_face_id de la cara afectada. */
  clave_medio: string | null;
  direccion: string | null;
  municipio: string | null;
  /** Estado/plaza. Lo deriva el trigger set_derivados. */
  plaza: string | null;
  /**
   * 'metro' (CM, EM) o 'foranea' (24-nov-2026). La calcula el trigger
   * inc_set_zona en cada alta y cambio; nunca mandarla. Opcional porque
   * las copias guardadas de antes no la traen: leerla con zonaDe().
   */
  zona?: 'metro' | 'foranea' | null;
  /**
   * Sub-departamento de Digital según la falla: PPD, SRD u OPC (30-nov-2026).
   * Lo pone el trigger inc_set_subarea; nunca mandarlo. Ver lib/subarea.ts.
   */
  subarea?: 'PPD' | 'SRD' | 'OPC' | null;
  tipo_medio: string | null;
  medio: string | null;
  tipo_mueble: string | null;
  /**
   * Nombre "amigable" del MEDIO, pese al nombre histórico de la columna:
   * en Biobox es el nombre de máquina (inventario.site_legacy_id); en
   * Ecovallas, el de la pantalla (tabla nombres_pantallas, por cara,
   * sembrada con nombres_pantallas.sql — Erik, 17-sep-2026).
   */
  nombre_biobox: string | null;
  unidad_negocio: string | null;
  latitud: number | null;
  longitud: number | null;

  // Periodo (derivados por trigger)
  semana: string | null;
  catorcena: number | null;
  /** Año de la catorcena (calendario oficial; 14-oct-2026). */
  anio?: number | null;

  // Reporte
  fecha_reporte: string | null;
  hora_reporte: string | null;
  area_reportante: string | null;
  /**
   * Área responsable ANTERIOR cuando llegó aquí por una reasignación
   * aprobada; NULL = nunca fue reasignada. La escribe la app al aprobar y
   * el trigger trg_notificar_reasignacion_aprobada la rellena si faltara
   * (ver notificar_reasignacion_aprobada.sql, 30-ago-2026).
   */
  reasignada_de: string | null;
  nombre_incidencia: string | null;
  observaciones: string | null;
  campania: string | null;
  nivel: Nivel | string | null;
  origen: string | null;
  tipo: string | null;
  /**
   * 'Norte' | 'Sur' | 'Ambas', y en los pórticos de Vía Verde el valor
   * fijo 'Norte a Sur' | 'Sur a Norte' (PORTICOS_LADO_FIJO). Solo se
   * captura en las unidades de UNIDADES_CON_LADO. NULL en el resto y en
   * todo lo capturado antes de ago-2026. La base tiene un CHECK que solo
   * acepta esos cinco valores o NULL — ver incidencias_lado_porticos.sql.
   */
  lado: string | null;
  captured_by: string | null;

  // Flujo
  estatus: EstatusInc;
  estatus_inicial: string | null;
  estatus_final: string | null;
  area_responsable: string | null;

  // Validación
  validator_approved: boolean | null;
  validator_email: string | null;
  validator_at: string | null;

  // Asignación de área / técnico
  /**
   * ── Columnas del flujo de asignación a técnico, retirado en ago-2026 ──
   * Ya nada las escribe. Se conservan con lo que tenían porque son histórico
   * real de quién estuvo asignado a qué. Ver quitar_asignacion_tecnico.sql y
   * la nota al final de components/IncCard.tsx.
   */
  assigned_to: string | null;
  assigned_area: string | null;
  asignado_tecnico: string | null;
  asignado_tecnico_email: string | null;
  asignado_por: string | null;
  asignado_en: string | null;

  // Reparación
  fecha_reparacion: string | null;
  repaired_by_email: string | null;
  repaired_at: string | null;
  /** Cuándo pasó a 'cerrada'. Lo pone el trigger inc_marca_cierre (8-oct-2026). */
  cerrada_en?: string | null;
  /** Cuándo pasó a 'no_reparado'. Lo pone el mismo trigger (31-oct-2026, retención del chat). */
  no_reparado_en?: string | null;
  /**
   * «Descartar como duplicada» (23-nov-2026, inc_descartar_duplicada): la
   * original (record_id y folio), quién y cuándo. Solo con estatus 'duplicada'.
   */
  duplicada_de?: string | null;
  duplicada_folio?: string | null;
  duplicada_por?: string | null;
  duplicada_en?: string | null;
  /** Equipo que salió y que entró en la reparación de Digital (lib/equipos.ts). */
  cambio_equipo?: import('../lib/equipos').CambioEquipo | null;
  /** Técnico de Op. Bio Box que apoyó la reparación (lib/apoyoReparacion.ts, 29-oct-2026). */
  apoyo_reparacion_email?: string | null;
  diagnostico: string | null;
  detalle_reparacion: string | null;
  /** Clasificación técnica elegida por Digital; no sustituye nombre_incidencia. */
  incidencia_srd?: string | null;
  /** Fila exacta del árbol Digital usada para causa/diagnóstico/solución. */
  arbol_digital_id?: number | string | null;
  causa_raiz: string | null;
  solucion: string | null;
  motivo_rechazo_reparacion: string | null;
  /**
   * Veces que el validador rechazó la reparación (reparado→en_proceso).
   * Lo incrementa el trigger inc_cuenta_rechazo en la base — el frontend
   * solo lo lee. Nullable en el tipo porque hasta que se corra
   * rechazos_reparacion.sql la columna no existe y llega undefined:
   * leer siempre con (i.rechazos_reparacion || 0).
   */
  rechazos_reparacion?: number | null;

  /**
   * Contacto de quien pidió el reporte, capturado solo por MKT (que reporta
   * en nombre de terceros). Opcionales en el tipo porque hasta correr
   * incidencias_contacto_mkt.sql las columnas no existen.
   */
  contacto_correo?: string | null;
  contacto_telefono?: string | null;
  /**
   * Vía por la que llegó la solicitud (WhatsApp, Instagram, Facebook o
   * Correo — CHECK en incidencias_via_reporte.sql). Solo la captura MKT.
   */
  via_reporte?: string | null;

  // Reasignación (NOT NULL, default false)
  reasignacion_pendiente: boolean;

  // Prevalidación — flujo de auto-ruteo fuera del horario del validador
  // (ambas NOT NULL, default false)
  requiere_prevalidacion: boolean;
  prevalidada: boolean;

  // SLA (los pone el trigger set_sla)
  sla_reparacion_inicio: string | null;
  sla_validacion_inicio: string | null;

  creado_en: string | null;
}

/** Campos que el frontend SÍ manda al insertar una incidencia nueva. */
export type IncidenciaNueva = Partial<Incidencia> &
  Pick<Incidencia, 'record_id' | 'estatus'>;

// --- Tablas de apoyo de Incidencias ---

/** tabla `mensajes` — el chat de cada incidencia (realtime). */
export interface Mensaje {
  id: number;
  record_id: string;
  autor_email: string | null;
  autor_nombre: string | null;
  texto: string;
  creado_en: string;
  /**
   * Cuándo se editó por última vez (null = nunca). El autor puede corregir
   * su mensaje 15 minutos, como WhatsApp; el trigger msg_marca_edicion pone
   * la fecha y conserva el texto original en `texto_original` (auditoría) —
   * ver chat_editar_mensajes.sql. El cliente solo manda `texto`.
   */
  editado_en?: string | null;
  texto_original?: string | null;
  /**
   * Id del mensaje al que responde (null = mensaje suelto). Solo puede ser
   * del mismo hilo y no se reescribe al editar — ver
   * supabase/migrations/…_chat_respuestas_lecturas.sql. La cita se arma
   * con el original.
   */
  responde_a?: number | null;
  /**
   * A quién mencionó con @ (4-nov-2026): [{tipo:'persona', email, nombre}]
   * o [{tipo:'area', area, nombre}]. Solo viaja si hay menciones; la base
   * las valida y guarda a los mencionados en `chat_menciones` — ver
   * supabase/migrations/…_chat_menciones.sql y lib/menciones.ts.
   */
  menciones?: unknown;
}

/**
 * tabla `chat_adjuntos` — fotos y videos cortos del chat.
 *
 * Son TEMPORALES: un proceso diario los borra de Storage cuando la incidencia
 * cierra. La fila sobrevive con `purgado_en` lleno, para poder mostrar
 * "archivo eliminado" en el hilo en vez de un hueco sin explicación.
 * La evidencia que debe perdurar va por 📎 Evidencia, a `evidencias`.
 */
export interface ChatAdjunto {
  id: number;
  record_id: string;
  mensaje_id: number;
  tipo: 'foto' | 'video';
  url: string;
  path: string;
  nombre: string | null;
  bytes: number | null;
  subido_por: string;
  creado_en: string;
  /** Con fecha = el archivo ya no existe en Storage. */
  purgado_en: string | null;
  /**
   * Medidas en px (null en los adjuntos anteriores al 25-sep-2026): la
   * burbuja reserva esa proporción antes de que el archivo cargue.
   */
  ancho?: number | null;
  alto?: number | null;
}

/**
 * tabla `chat_lecturas` — quién vio el chat de una incidencia, hasta qué
 * mensaje y cuándo por última vez. Una fila por persona y chat; se escribe
 * SOLO con la RPC marcar_chat_leido (toma el correo de la sesión).
 */
export interface ChatLectura {
  record_id: string;
  usuario_email: string;
  usuario_nombre: string | null;
  /** El mensaje más reciente que tuvo a la vista. */
  ultimo_id: number;
  /** La última vez que abrió o siguió el chat. */
  visto_en: string;
}

/** tabla `notificaciones` — alimenta la campana y el globito de chat. */
export interface Notificacion {
  id: number;
  /** 'chat' | 'incidencia' | 'reasignacion' | 'tecnico' | 'ruta' | 'mantenimiento' */
  evento: string;
  record_id: string | null;
  mensaje: string;
  unidad_negocio: string | null;
  leida: boolean;
  creado_en: string;
}

/** tabla `reasignaciones` — solicitudes de cambio de área responsable. */
export interface Reasignacion {
  reassign_id: string;
  record_id: string;
  folio: string | null;
  unidad_negocio: string | null;
  area_origen: string | null;
  area_destino: string;
  /**
   * Entrada del catálogo propuesta al solicitar (detalle). Al aprobar, la
   * incidencia se reclasifica con ella. NULL en solicitudes viejas, que
   * solo movían el área. Columna agregada el 30-ago-2026
   * (reasignacion_incidencia.sql).
   */
  nueva_incidencia: string | null;
  motivo: string | null;
  evidencia: string | null;
  solicitado_por: string | null;
  fecha_solicitud: string | null;
  estado: 'Solicitada' | 'Aprobada' | 'Rechazada';
  resuelta_por: string | null;
  fecha_resolucion: string | null;
  comentario: string | null;
}

/** tabla `evidencias` — fotos/videos de incidencias. */
export interface Evidencia {
  id: number;
  record_id: string | null;
  etapa: EtapaEvidencia;
  tipo: TipoEvidencia | null;
  url: string;
  path: string | null;
  subido_por: string | null;
  creado_en: string | null;
  /** Texto libre: "esquina superior", "cara norte"… */
  referencia: string | null;
}

/**
 * tabla `tecnicos` — padrón de campo por área.
 *
 * Ya no se usa para asignar (ese flujo se quitó en ago-2026), pero sigue
 * viva: de aquí salen los nombres del ranking "Quién repara más" en los
 * indicadores. Ver lib/nombres.ts.
 */
export interface Tecnico {
  id: number;
  nombre: string;
  area: string | null;
  email: string | null;
  activo: boolean | null;
}

/** tabla `catalogo_incidencias` — qué fallas se pueden reportar por unidad. */
export interface CatalogoIncidencia {
  detalle: string;
  area: string | null;
  /** Se mapea a incidencias.nivel. Viene con espacios: usar .trim(). */
  impacto: string | null;
  origen: string | null;
  tipo: string | null;
  tipo_mueble: string | null;
  /**
   * Opcional a propósito: no está confirmado que la tabla tenga esta columna
   * hoy. Por eso las consultas del catálogo usan `select('*')` — pedirla por
   * nombre daría error 400 de PostgREST si no existe, y el modal se quedaría
   * en blanco. Con `*` viene si está y no estorba si no.
   *
   * Cuando existe, es el criterio con MÁS peso para desempatar entre copias
   * de la misma incidencia: es el que decide el área. Ver lib/catalogo.ts.
   */
  tipo_medio?: string | null;
  unidad_negocio?: string | null;
  /** Sub-departamento de Digital de esta falla (PPD/SRD/OPC), solo en Digital (30-nov-2026). */
  subarea?: string | null;
}

/** tabla `causas_raiz` — causas por tipo de incidencia (áreas no-Digital). */
export interface CausaRaiz {
  incidencia: string;
  causa: string;
  activo?: boolean | null;
}

/** tabla `arbol_digital` — pares causa→solución guiados, solo área Digital. */
export interface ArbolDigital {
  id: number | string;
  incidencia: string | null;
  categoria_principal: string | null;
  incidencia_srd: string | null;
  causa_raiz: string | null;
  diagnostico: string | null;
  solucion: string | null;
  sla_min: number | null;
  sla: number | null;
  sla_fuera: number | null;
  /**
   * Tipo de equipo que cambia esta solución (NUC, Equipo de red…), o null si
   * no pide historial del equipo (15-oct-2026, ver lib/equipos.ts).
   */
  equipo?: string | null;
}

/**
 * tabla `checklist_causas` — lista cerrada de causas por punto del checklist
 * de Biobox (biobox_causas.sql). Al marcar anomalía, el revisor elige la
 * causa y esta trae prioridad, la incidencia del catálogo que se levanta y
 * una nota de acción que se suma a las observaciones. Empata con el punto
 * por TEXTO (`punto_texto` ≈ checklist_puntos.texto, sin acentos).
 */
export interface ChecklistCausa {
  id: number;
  /** 'Ambas' | 'Impresa' | 'Digital'. */
  medio: string;
  grupo: string | null;
  punto_texto: string;
  causa: string;
  prioridad: string | null;
  genera_orden: boolean;
  incidencia_detalle: string | null;
  nota: string | null;
  tipo_mueble: string;
}

/** tabla `sla_areas` — horas de SLA por área responsable. */
export interface SlaArea {
  area: string | null;
  area_codigo: string | null;
  sla_horas: string | number | null;
}

/** SLA global del validador; los tiempos se guardan en minutos. */
export interface SlaValidacion {
  etapa: 'reporte' | 'reparacion';
  minutos: number;
  actualizado_en?: string | null;
}

// --- Usuarios / roles ---

/** tabla `usuarios`. */
export interface Usuario {
  id: string;
  email: string;
  nombre: string | null;
  telefono: string | null;
}

/**
 * tabla `usuario_roles`. Un usuario puede tener VARIAS filas.
 * unidad_negocio / departamento / medio acotan el alcance del rol y las
 * políticas RLS los usan; el frontend debe respetarlos para no ofrecer
 * acciones que la base va a rechazar.
 */
export interface UsuarioRol {
  id: number;
  usuario_email: string;
  rol: AppRole;
  unidad_negocio: string | null;
  departamento: string | null;
  medio: string | null;
  /** Zona que cubre (validador y técnicos): 'metro', 'foranea' o null = las dos (24-nov-2026). */
  zona?: string | null;
  /** Sub-departamento de Digital del técnico: PPD, SRD, OPC o null = todo Digital (30-nov-2026). */
  subarea?: string | null;
}

// --- Inventario / cuadrillas ---

/**
 * tabla `inventario`. `vendor_face_id` = la cara; `site_id` = la ubicación.
 */
export interface InventarioItem {
  vendor_face_id: string;
  site_id: string | null;
  site_legacy_id: string | null;
  cara: string | null;
  categoria: string | null;
  unidad_negocio: string | null;
  tipo_medio: string | null;
  tipo_mueble: string | null;
  latitud: number | null;
  longitud: number | null;
  direccion: string | null;
  municipio: string | null;
  estado: string | null;
}

/** tabla `cuadrillas`. */
export interface Cuadrilla {
  id: number;
  nombre: string;
  unidad_negocio: string | null;
  creada_por: string | null;
  activa: boolean | null;
  creada_en: string | null;
  actualizada_en: string | null;
}

/** tabla `fijacion_evidencias` (fijación INTERNA — pendiente 9.2). */
export interface FijacionEvidencia {
  id: number;
  selected_face_id: number;
  vendor_face_id: string | null;
  tipo: TipoEvidencia | null;
  url: string;
  path: string | null;
  subido_por: string | null;
  creado_en: string | null;
}

// --- Módulo Rutas de Monitoreo ---

/** tabla `rutas_monitoreo`. UNIQUE(numero, unidad_negocio, tipo_medio). */
export interface RutaMonitoreo {
  id: number;
  numero: number;
  nombre: string | null;
  color: string;
  unidad_negocio: string;
  tipo_medio: string;
  descripcion: string | null;
  activa: boolean;
  creada_en: string | null;
}

/** tabla `ruta_ubicaciones`. UNIQUE(site_id) → una ubicación en una sola ruta. */
export interface RutaUbicacion {
  id: number;
  ruta_id: number;
  site_id: string;
  secuencia: number | null;
  estatus_archivo: EstatusArchivo | null;
  vallas_archivo: number | null;
  direccion_archivo: string | null;
  agregada_en: string | null;
  /**
   * Qué dirección se queda para el sitio (rutas, 5-oct-2026). La elige
   * quien importa el Excel de rutas; nadie la corrige en campo.
   * 'qtm' = inventario.direccion en vivo; 'archivo' = direccion_archivo.
   */
  direccion_fuente: DireccionFuente;
  /** Por dónde entró la parada. Nulo en las de antes del 5-oct-2026. */
  origen: OrigenParada | null;
  /** Quién la puso en su ruta actual (correo en minúsculas). */
  agregada_por: string | null;
}

/** De dónde sale la dirección que se enseña de una parada. */
export type DireccionFuente = 'qtm' | 'archivo';

/**
 * Por dónde entró una parada: Excel de rutas, mapa KML / Excel de Biobox
 * (capas), Pauta → Sincronizar rutas, o armada en la app (+ Nueva ruta).
 */
export type OrigenParada = 'archivo' | 'capas' | 'pauta' | 'app';

/**
 * Fila de `vw_rutas_con_coords`: una parada con su ruta y lo que hay en
 * inventario del MISMO segmento (unidad + medio) de la ruta.
 */
export interface RutaConCoords {
  ubicacion_id: number;
  ruta_id: number;
  ruta_numero: number;
  ruta_nombre: string | null;
  ruta_color: string;
  ruta_unidad: string;
  ruta_tipo: string;
  ruta_activa: boolean;
  site_id: string;
  secuencia: number | null;
  estatus_archivo: string | null;
  vallas_archivo: number | null;
  direccion_archivo: string | null;
  caras_reales: number | null;
  latitud: number | null;
  longitud: number | null;
  municipio: string | null;
  sin_match_inventario: boolean;
  /** inventario.direccion de la primera cara del sitio en el segmento. */
  direccion_qtm: string | null;
  direccion_fuente: DireccionFuente;
  /**
   * LA dirección elegida: la del archivo si la fuente es 'archivo' y no
   * está vacía; si no, la de QTM. Es la que se enseña en Rutas / Mis rutas
   * y la que llevan las incidencias nuevas del sitio, SALVO en Ecovallas
   * Impreso: ahí la incidencia lleva `direccion_qtm`, porque la del archivo
   * es la de la pauta, cambia cada catorcena y nadie la eligió (Erik,
   * 5-oct-2026). La vista no cambia: lo decide la app con ruta_unidad y
   * ruta_tipo.
   */
  direccion: string | null;
  origen: OrigenParada | null;
}

/** Una fila de `importar_rutas(p_unidad, p_tipo, p_filas)`. */
export interface ImportarRutasFila {
  site_id: string;
  ruta: number;
  secuencia: number | null;
  estatus: string;
  vallas: number | null;
  direccion: string;
  /** Opcional. Sin ella: fila nueva 'archivo' si trae dirección; existente, se conserva. */
  fuente_direccion?: DireccionFuente;
  /** Opcional; default 'archivo'. */
  origen?: OrigenParada;
}

/** Lo que regresa `importar_rutas`. */
export interface ImportarRutasResultado {
  rutas_creadas: number;
  ubicaciones_procesadas: number;
  omitidas: number;
  /** Hasta 8 omitidas con el porqué. (OJO: en importar_rutas_capas es string[].) */
  omitidos_ejemplo: { site_id: string | null; motivo: string }[];
}

/** Sitio que se quiere en una ruta pero ya vive en otra. */
export interface ParadaEnOtraRuta {
  site_id: string;
  ruta_id: number;
  ruta_numero: number;
  ruta_nombre: string | null;
}

/** Sitio que `guardar_paradas_ruta` no aceptó. */
export interface ParadaRechazada {
  site_id: string;
  motivo: string;
}

/**
 * Lo que regresa `guardar_paradas_ruta(p_ruta_id, p_site_ids, p_mover)`.
 * Con `requiere_confirmar` NO se cambió nada: se pregunta y se vuelve a
 * llamar con p_mover = true. Una lista vacía (o toda rechazada) regresa
 * ok:false con `mensaje` y tampoco cambia nada.
 */
export type GuardarParadasResultado =
  | {
      ok: true;
      total: number;
      /** Nuevas + movidas desde otra ruta. */
      agregadas: number;
      quitadas: number;
      movidas: { site_id: string; ruta_origen_id: number; ruta_origen_numero: number }[];
      rechazadas: ParadaRechazada[];
    }
  | {
      ok: false;
      requiere_confirmar: true;
      en_otra_ruta: ParadaEnOtraRuta[];
      rechazadas: ParadaRechazada[];
    }
  | {
      ok: false;
      requiere_confirmar?: undefined;
      mensaje: string;
      rechazadas: ParadaRechazada[];
    };

/** Foto de una visita: bucket evidencias, 'rutas/<site_id>/<cliente_id>_<n>.<ext>'. */
export interface RutaVisitaFoto {
  path: string;
  url: string;
}

/**
 * tabla `ruta_visitas` (rutas, 5-oct-2026): "visité este sitio" desde
 * Mis rutas. Sin update ni delete. Si un sitio se visita dos veces en la
 * catorcena, cuenta la última (visitado_en más reciente).
 */
export interface RutaVisita {
  id: number;
  /** Llave idempotente que genera el teléfono (UNIQUE): la cola reenvía sin duplicar. */
  cliente_id: string;
  /** Null si la ruta se borró después. */
  ruta_id: number | null;
  site_id: string;
  usuario_email: string;
  /** Hora del teléfono al tocar "Marcar visita". */
  visitado_en: string;
  /** Hora del servidor al llegar (puede ser después, por la cola). */
  registrado_en: string;
  lat: number | null;
  lng: number | null;
  precision_m: number | null;
  fotos: RutaVisitaFoto[];
  nota: string | null;
}

/** Lo que manda el teléfono al insertar (el resto lo pone la base). */
export type RutaVisitaNueva = Pick<RutaVisita, 'cliente_id' | 'ruta_id' | 'site_id' | 'visitado_en'> &
  Partial<Pick<RutaVisita, 'lat' | 'lng' | 'precision_m' | 'fotos' | 'nota'>>;

/**
 * Fila de `usuarios_asignables_ruta(p_ruta_id)` (rutas, 5-oct-2026): los
 * monitoristas que TIENEN la unidad de la ruta (rol monitorista con unidad
 * vacía = todas, o la de la ruta). Es exactamente lo que el trigger de
 * `ruta_asignaciones` acepta; a quien no es coordinador/manager le regresa
 * vacío. Misma forma que `usuarios_asignables()` (Pauta): `email` y
 * `nombre` (corrector, 5-oct-2026: antes regresaba `correo` y Asignar
 * tronaba al leer `email`).
 */
export interface UsuarioAsignableRuta {
  /** En minúsculas. */
  email: string;
  nombre: string;
}

/**
 * tabla `ruta_asignaciones_historial` (rutas, 5-oct-2026): asignaciones
 * RETIRADAS, la llena un trigger al borrar de `ruta_asignaciones`. Solo
 * lectura para coordinador/manager. Con ella la base acepta una visita
 * hecha sin señal mientras la ruta era del monitorista (asignado_en <=
 * visitado_en <= retirada_en) aunque llegue después del retiro.
 */
export interface RutaAsignacionHistorial {
  id: number;
  /** Sin llave foránea: puede apuntar a una ruta ya borrada. */
  ruta_id: number;
  /** En minúsculas. */
  usuario_email: string;
  asignado_por: string | null;
  /** Null en asignaciones muy viejas: cuenta como "desde siempre". */
  asignado_en: string | null;
  retirada_en: string;
  /** Null si la quitó el sistema (p. ej. al borrar la ruta desde el servidor). */
  retirada_por: string | null;
}

/** tabla `catorcenas` (periodos de 14 días de la pauta). */
export interface Catorcena {
  numero: number;
  /** Año del calendario oficial: la llave es (anio, numero) desde el 14-oct-2026. */
  anio: number;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  mes: string | null;
  mes_texto: string | null;
  cat_texto: string | null;
}

// --- Permisos ---

/** Capacidades del usuario, derivadas de sus roles. */
export interface CanInc {
  crear?: boolean;
  validar?: boolean;
  reparar?: boolean;
  /**
   * ¿Puede reparar ESTA incidencia? Afina `reparar` por área: el rol dice
   * si trae la llave; el departamento, de qué puerta es. La calcula
   * IncidenciasView con las filas reales de usuario_roles.
   */
  reparaEn?: (i: Incidencia) => boolean;
  /**
   * ¿Puede validar ESTA incidencia? Afina `validar` por unidad y medio, como
   * la base (inc_upd_validador; lib/validaEn.ts). También manda en
   * `aprobarReasign`.
   */
  validaEn?: (i: Incidencia) => boolean;
  reasignar?: boolean;
  aprobarReasign?: boolean;
}

/** Horas de SLA por área en minúsculas. Ej: { mantenimiento: 48 }. */
export type SlaMap = Record<string, number>;

/** Totales del Dashboard. */
export interface StatsInc {
  total: number;
  porValidar: number;
  enProceso: number;
  cerradas: number;
  noRep: number;
  efect: number;
}

// --- Pauta por catorcena (campañas y avance de monitoreo) ---

/** Avance de una cara en la catorcena. Lo calcula la vista. */
export type AvancePauta = 'PENDIENTE' | 'TOMADA' | 'COMPROBADA';

/**
 * Fila de `vw_pauta_ruta`: pauta del archivo + avance registrado en la app
 * + coordenadas del inventario, ya resueltas.
 */
export interface PautaRuta {
  id: number;
  catorcena: number;
  /** Año de la catorcena (14-oct-2026). */
  anio: number;
  etiqueta: string | null;

  site_id: string;
  vendor_face_id: string;
  cara: string | null;
  direccion: string | null;
  estado: string | null;
  medio: string | null;

  /** Valor tal cual del archivo: '1'..'8', 'PLAZA', 'EDOMEX'. */
  ruta_clave: string | null;
  /** Solo cuando ruta_clave es numérica. Las foráneas van en null. */
  ruta_numero: number | null;
  secuencia: number | null;

  campana: string | null;
  version: string | null;
  campana_anterior: string | null;
  /** NUEVO = hay que fijar. REPITE = el arte se queda. */
  estatus: string | null;
  corte: string | null;
  contract_number: string | null;
  orden_fijacion: string | null;
  fecha_fijacion: string | null;

  // Avance real (lo escribe la app; sobrevive a reimportar).
  fecha_toma: string | null;
  toma_por: string | null;
  fecha_comprobacion: string | null;
  comprobacion_por: string | null;
  // Referencia histórica del archivo.
  fecha_toma_archivo: string | null;
  fecha_comprobacion_archivo: string | null;

  avance: AvancePauta;
  /** Cuántos archivos de evidencia lleva esta cara en esta catorcena. */
  fotos: number;

  latitud: number | null;
  longitud: number | null;
  /** Ya calculado por la vista: si es false, no hay a dónde navegar. */
  navegable: boolean;

  /**
   * Rastro de la ÚLTIMA reapertura de una toma comprobada (reabrir_toma,
   * 25-oct-2026): no se limpia al volver a comprobar. Vienen al final de la
   * vista; una base sin la migración no los trae (undefined).
   */
  reabierta_motivo?: string | null;
  reabierta_por?: string | null;
  reabierta_en?: string | null;

  ruta_monitoreo_id: number | null;

  /**
   * Especificación de toma del archivo ("TOMA CORTA, MEDIA Y LARGA"…).
   * Decide cuántas fotos exige el registro — ver lib/especToma.ts.
   * Requiere la vista de pauta_espec_toma.sql; ausente = estándar (3).
   */
  espec_toma?: string | null;

  /**
   * La toma anterior fue regresada por el coordinador con este motivo;
   * se limpia sola al registrar la toma de reposición
   * (pauta_comprobacion_coordinador.sql).
   */
  rechazo_motivo?: string | null;
  rechazada_por?: string | null;
}

/** Fila de `vw_pauta_resumen`: totales por ruta y campaña. */
export interface PautaResumen {
  catorcena: number;
  anio: number;
  ruta_clave: string | null;
  campana: string | null;
  caras: number;
  sitios: number;
  nuevas: number;
  repiten: number;
  pendientes: number;
  tomadas: number;
  comprobadas: number;
  sin_coordenadas: number;
}

// --- Módulo de revisiones / hoja de vida (Biobox) ---

/** Cómo quedó un punto del checklist. */
export type ValorRespuesta = 'ok' | 'anomalia' | 'na';

/** Estado general de la máquina al cerrar la revisión. */
export type EstadoMaquina = 'operando' | 'con_falla' | 'fuera_de_linea';

/** tabla `checklist_plantillas`. */
export interface ChecklistPlantilla {
  id: number;
  nombre: string;
  unidad_negocio: string;
  tipo_medio: string | null;
  descripcion: string | null;
  activa: boolean;
  creada_por: string | null;
  creada_en: string | null;
}

/** tabla `checklist_puntos`. */
export interface ChecklistPunto {
  id: number;
  plantilla_id: number;
  orden: number;
  grupo: string | null;
  texto: string;
  ayuda: string | null;
  /** Empata con catalogo_incidencias.detalle. NULL = el revisor elige. */
  incidencia_sugerida: string | null;
  exige_foto_anomalia: boolean;
  critico: boolean;
  activo: boolean;
}

/** tabla `revisiones`. */
export interface Revision {
  id: number;
  plantilla_id: number | null;
  site_id: string;
  vendor_face_id: string | null;
  unidad_negocio: string | null;
  nombre_maquina: string | null;
  direccion: string | null;
  ruta_id: number | null;
  revisado_por: string | null;
  revisado_en: string | null;
  lat: number | null;
  lng: number | null;
  estado_maquina: EstadoMaquina | string | null;
  observaciones: string | null;
  puntos_ok: number;
  puntos_anomalia: number;
  puntos_na: number;
  creado_en: string | null;
}

/** tabla `revision_respuestas`. */
export interface RevisionRespuesta {
  id: number;
  revision_id: number;
  punto_id: number | null;
  /** Copia del texto del punto al momento de contestar. Ver el SQL. */
  punto_texto: string;
  grupo: string | null;
  orden: number | null;
  valor: ValorRespuesta;
  nota: string | null;
  incidencia_record_id: string | null;
}

/** tabla `revision_evidencias`. */
export interface RevisionEvidencia {
  id: number;
  revision_id: number;
  respuesta_id: number | null;
  tipo: string | null;
  url: string;
  path: string | null;
  referencia: string | null;
  subido_por: string | null;
  creado_en: string | null;
}

/**
 * Fila de `vw_revision_ubicaciones`: una máquina de una ruta, con
 * coordenadas y el resumen de su última revisión.
 */
export interface UbicacionRevision {
  ubicacion_id: number;
  ruta_id: number;
  ruta_numero: number;
  ruta_nombre: string | null;
  ruta_color: string;
  unidad_negocio: string;
  /**
   * Tipo de medio del SEGMENTO de la ruta. No confundir con `medio`.
   * Biobox mezcla Digital e Impreso en un mismo recorrido geográfico, y por
   * el trigger `ruta_ubic_valida_segmento` esa ruta queda partida en dos
   * filas con el mismo nombre. Para agrupar, se usa el nombre.
   */
  tipo_medio: string;
  ruta_activa: boolean;
  site_id: string;
  secuencia: number | null;

  vendor_face_id: string | null;
  site_legacy_id: string | null;
  direccion: string | null;
  municipio: string | null;
  estado: string | null;
  tipo_mueble: string | null;
  /**
   * Tipo de medio de la MÁQUINA, de inventario. Éste es el que decide qué
   * checklist se usa y qué se escribe en la incidencia.
   */
  medio: string | null;
  latitud: number | null;
  longitud: number | null;
  navegable: boolean;

  revision_id: number | null;
  ultima_revision: string | null;
  ultimo_revisor: string | null;
  estado_maquina: string | null;
  puntos_anomalia: number | null;
  /** NULL = nunca se ha revisado. */
  dias_sin_revision: number | null;
}
