# HANDOFF COMPLETO — Central de Operaciones GPO VALLAS
### Documento de traspaso para retomar el proyecto sin empezar de cero

_Última actualización: 24 de septiembre de 2026. Reemplaza la versión anterior
(agosto 2026, "migración en curso"). Este documento captura TODO el contexto:
arquitectura, módulos, esquema de datos, decisiones tomadas, errores cometidos
y pendientes. Léelo completo antes de continuar._

> **(31-oct-2026) Los `.sql` que cita este documento ya no están en la raíz.** Se
> movieron al repo privado de contexto (`contexto/_archivo/sql-historico/`, con
> su `INDICE.md`) y **no se vuelven a correr**: varios regresan funciones que una
> migración cambió después. Todo cambio de base va como migración en
> `supabase/migrations/`.

---

## 0. RESUMEN EJECUTIVO (leer primero)

**Ajuste local del 24-sep:** alcance Pantalla/Columna/Pórtico; folios nuevos MF
(Físico) y MS (Software), cada uno con consecutivo propio; atención por etapas
con checks, fecha, resultado y evidencia de cada visita. Los avances parciales
se guardan y solo el reporte completo pasa a validación. Las solicitudes MD
anteriores conservan sus datos. Sigue exclusivamente local, sin publicar.

**Qué es:** app operativa interna para GPO VALLAS (publicidad exterior).
Gestiona incidencias, fijación de pautas, rutas de monitoreo y el recorrido de
campo por catorcena.

**Estado de la migración: TERMINADA.** El proyecto nació como un solo archivo
HTML (~2750 líneas, React por CDN sin build) y hoy es un proyecto
**Vite + React 18 + TypeScript** completo. El HTML viejo ya NO se necesita.

**Módulos en producción:**

| Módulo | Estado |
|---|---|
| Auth (correo + Google + recuperar contraseña) | ✅ |
| Incidencias (+8 modales) | ✅ |
| Indicadores / KPIs | ✅ |
| Usuarios y roles | ✅ |
| Fijación Externa (FDW con el sistema de Mario) | ✅ |
| Rutas de Monitoreo (mapa + navegación) | ✅ |
| Pauta y Monitoreo (campañas por catorcena) | ✅ nuevo |
| Máquinas Biobox (revisión/checklist/hoja de vida) | ✅ |
| Disponibilidad de inventario | ✅ |

**Descartados a propósito** (decisión de Erik, agosto 2026): Bitácora,
Mantenimiento Biobox, Fijación interna, Cuadrillas, RutaCuadrilla. No se
migraron y no se van a migrar. El rol `fijador` se deja en la base por si en
el futuro se retoma.

**Regla de oro:** las funciones y políticas RLS viven en **Supabase** y son
compartidas. No se migran ni se duplican. Un módulo nuevo USA las existentes
(`tiene_rol`, `auth_email`), nunca crea funciones redundantes.

### Estado operativo a septiembre de 2026

- El responsive y la PWA están verificados en iPhone y Android: safe areas,
  cámara, modales, mapas táctiles y carga de archivos ya tienen tratamiento
  específico para móvil.
- El estatus inicial lo decide el frontend. Solo incidencias de **Digital**
  fuera del horario del validador se auto-rutean; una anomalía levantada desde
  Biobox entra siempre a `por_validar`.
- Las incidencias duplicadas en `en_proceso` se bloquean tanto en Nueva
  incidencia como en Biobox, usando la cara, unidad, medio e incidencia.
- El repositorio y Vercel se sincronizan por Git; no copiar ZIP entre Windows
  y macOS. Antes de desarrollar, ejecutar `git fetch origin` y confirmar que
  `main` coincide con `origin/main`.
- **Roles separados por trabajo (21–22-sep):** existe el rol `monitorista`
  (solo ve Pauta y Monitoreo, arranca ahí); el técnico ya NO ve Pauta; el
  coordinador GESTIONA (Pauta y Rutas con acciones) pero en Incidencias es de
  consulta — sin reparar, sin reasignar, sin Fijación Externa.
- **El ciclo de campo de Pauta está completo y notificado en sus tres
  esquinas:** ruta asignada → push al monitorista; toma nueva → push al
  coordinador ("Toma por comprobar"); toma regresada con motivo → push al
  monitorista. Tocar cualquiera de esos push aterriza en Pauta RECARGADA.
- **Supabase sigue en plan Free**: sin backups automáticos, 1 GB de Storage y
  5 GB/mes de egress. Acordado: upgrade a Pro ANTES del lanzamiento global
  (la razón #1 son los respaldos). `medir_almacenamiento.sql` da el desglose;
  a la fecha el video de reparaciones es el 81% del consumo.

---

## 1. STACK Y ACCESOS

- **Vite 5 + React 18 + TypeScript 5**.
- Librerías: `@supabase/supabase-js`, `leaflet` + `@types/leaflet`,
  `xlsx` (SheetJS), `@vitejs/plugin-basic-ssl` (dev).
- Leaflet CSS se incluye en el bundle desde `src/main.tsx`; estilos propios en
  `src/index.css`.
- **Supabase** (Postgres + Auth + RLS + Storage + RPC + Realtime).
  - Project ref: `qztxpcfbbbmvgmtjnlxg`
  - URL: `https://qztxpcfbbbmvgmtjnlxg.supabase.co`
- **Integración externa** (sistema de Mario Luna, también construido con
  Supabase + Vercel) vía `postgres_fdw`.
  Servidor: `aws-0-us-west-2.pooler.supabase.com:6543`, sslmode `require`.
  Tabla importada al esquema local `externo` como `externo.fijacion`.
  Las contraseñas expuestas en chat durante la configuración **ya se rotaron**.

### Variables de entorno (`.env.local`)

```
VITE_SUPABASE_URL=https://qztxpcfbbbmvgmtjnlxg.supabase.co
VITE_SUPABASE_ANON_KEY=<la anon key real>
```

Se leen en `src/lib/supabase.ts` vía `import.meta.env`. Está en `.gitignore`:
**no se sube al repo** y hay que crearlo en cada máquina desde `.env.example`.

### Cómo correr

```bash
npm install
npm run dev        # HTTPS  → el GPS funciona
npm run dev:http   # HTTP   → sin GPS, por si el certificado estorba
```

**HTTPS y GPS — importante.** La geolocalización del navegador solo funciona en
orígenes seguros (`https://` o `localhost`). Por eso `npm run dev` levanta con
certificado autofirmado. **Al probar desde el celular hay que escribir el
`https://` completo**: si se escribe solo la IP, el navegador asume `http://`,
el servidor TLS corta la conexión y aparece *"se interrumpió la conexión"* —
parece problema de red pero no lo es. Ese fue el síntoma exacto que costó una
sesión de diagnóstico.

---

## 2. ESTRUCTURA DEL PROYECTO

```
gpo-vallas/
  .env.example            → plantilla; copiar a .env.local
  .gitattributes          → normaliza CRLF/LF entre Windows y macOS
  vite.config.ts          → HTTPS opcional, host:true, strictPort
  index.html
  src/
    main.tsx
    App.tsx               → sesión, login, recuperar contraseña, navegación
    index.css             → todos los estilos, incluido el responsive
    types/db.ts           → tipos del esquema, VERIFICADOS contra la base
    lib/
      supabase.ts         → cliente único (env)
      constants.ts        → catálogos, colores, roles, horario del validador
      helpers.ts          → SLA, distancias, caraLabel, areaEfectiva
      storage.ts          → subida al bucket `evidencias`
      navegacion.ts       → deep links a Google Maps / Waze / Apple Maps
      useNotificaciones.ts→ campana + globitos de chat
      duplicados.ts       → regla compartida contra incidencias en proceso
      plataforma.ts       → detección confiable de iPhone/iPad
      mapaTactil.ts       → interacción segura de mapas en celular
      comprimirImagen.ts  → compresión de fotos antes de subir
      haversine.ts        → distancias, nearestRoute
      convexHull.ts       → áreas sombreadas de rutas
    components/
      IncCard.tsx         → tarjeta de incidencia
      CampanaNotifs.tsx   → campana 🔔
      SubirArchivos.tsx   → cámara / galería con miniaturas
      IrAqui.tsx          → botón de navegación
    modules/
      incidencias/        → IncidenciasView, KpiView, IndicadoresView
                            NuevaInc, RepararModal, EvidenciaModal,
                            ChatModal, ReasignModal, CorreccionModal,
                            EditModal, KpiDetalleModal, TablaIncidencias
      rutas/RutasView.tsx
      pauta/              → PautaView, ImportarPautaModal
      fijacion-externa/FijacionExternaView.tsx
      biobox/             → BioboxView, RevisionModal, HistorialModal,
                            ChecklistConfigModal
      inventario/DisponibilidadView.tsx
      usuarios/UsuariosView.tsx
```

### Patrón de arquitectura

`App.tsx` hace **solo** sesión y navegación. Cada módulo carga sus propios
datos. Lo único global es la campana de notificaciones, porque la comparten
todos los módulos.

**Detalle que importa:** las pestañas `bandeja` y `todas` renderizan el MISMO
`<IncidenciasView>` en la misma posición del árbol, cambiando solo la prop
`modo`. React lo reconcilia como el mismo componente, así que alternar entre
ellas **no remonta** y conserva lista, filtros y búsqueda — igual que el HTML
viejo, donde todo vivía en `App`.

---

## 3. ESQUEMA DE DATOS (verificado contra la base)

### 3.1. Tablas existentes (del HTML original)

`incidencias` (PK = **`record_id`** text, no `id`), `evidencias`, `mensajes`,
`notificaciones`, `reasignaciones`, `tecnicos`, `catalogo_incidencias`,
`causas_raiz`, `arbol_digital`, `sla_areas`, `usuarios`, `usuario_roles`,
`inventario`, `cuadrillas`, `cuadrilla_integrantes`, `cuadrilla_pautas`,
`qtm_pautas`, `qtm_contratos`, `fijaciones`, `fijacion_evidencias`,
`catorcenas`, `areas`, `equipos`, `miembros_equipo`, `mantenimientos`,
`bitacoras`, `refacciones`, `folio_counters`, `arbol_digital`, `rutas`,
`unidades_negocio`, `rutas_monitoreo`, `ruta_ubicaciones`.

`sla_validacion` guarda dos SLA globales del validador en minutos: `reporte`
(desde que se captura) y `reparacion` (desde que el técnico la marca como
reparada). Ambos inician en 20 minutos y un manager los ajusta desde
Indicadores. La bandeja avisa de forma discreta cuando una validación está por
vencer o vencida. El reloj solo consume jornada hábil del validador: lunes a
viernes, 8:15–17:00 CDMX desde el 9-nov-2026 (antes 9:30–18:30; `VAL_DESDE` y
`VAL_HASTA` en `src/lib/constants.ts`); se pausa por noche y fin de semana.
`sla_validacion.sql` crea la tabla, sus datos iniciales y RLS.

**Columnas de `incidencias` que el frontend NO debe mandar** — las llenan
triggers: `folio` (`set_folio`), `catorcena`/`semana`/`plaza`/`latitud`/
`longitud` (`set_derivados`), `sla_reparacion_inicio`/`sla_validacion_inicio`
(`set_sla`). El trigger `inc_auto_en_proceso` se ELIMINÓ el 30-ago-2026
(ver `fix_auto_en_proceso.sql`): pisaba el estatus de la app y mandaba todo
lo capturado en fin de semana directo a `en_proceso`. El estatus inicial lo
decide solo el frontend (auto-ruteo únicamente Digital fuera de horario;
Biobox siempre `por_validar`).

### 3.2. `area_responsable` vs `assigned_area` — CLAVE

La base ya tenía las dos columnas y la RLS ya las usaba, pero **el frontend
nunca escribía `assigned_area`** (ni el HTML viejo ni la migración). Ahora sí.

- **`area_responsable`** — la que asigna el catálogo de incidencias al
  reportar. Es el dato con el que los KPIs miden qué área **origina** la carga.
  No se toca.
- **`assigned_area`** — área que realmente repara cuando exista una
  redirección histórica. La precede sobre `area_responsable` al decidir quién
  puede atender la incidencia.

**Reasignar es el único flujo nuevo para cambiar de área.** El técnico elige
la incidencia correcta del catálogo; el catálogo propone la nueva área y se
crea una solicitud. Hasta que el validador aprueba, la incidencia no cambia de
dueño ni llega al técnico nuevo. Al aprobar se actualizan nombre, área, nivel,
origen y tipo desde el catálogo, se conserva el área anterior en
`reasignada_de` y la nueva área recibe una notificación/push de reasignación.

La RLS ya razonaba así: `inc_sel_reparacion` e `inc_upd_reparacion` aceptan
`area_responsable IN mis_departamentos() OR assigned_area IN mis_departamentos()`.
Por eso el técnico del área destino ve y edita la incidencia sin cambios en la
base.

`helpers.ts` expone `areaEfectiva(inc)` = `assigned_area || area_responsable`.
Se usa para el SLA, para filtrar técnicos y para el filtro de área.

### 3.3. Roles: área de pertenencia vs área técnica

La columna `usuario_roles.departamento` tiene dos significados según el rol:

- **Reportante y Validador:** área de pertenencia del usuario. Catálogo actual:
  `Monitoreo`, `Operaciones`, `SRD`, `PPD`. Es obligatoria al crear el rol y
  nunca decide quién repara.
- **Técnico:** área técnica responsable. Sí limita qué incidencias puede
  atender: se compara contra `areaEfectiva(inc)` y la unidad asignada al rol.
- **Coordinador (desde 22-sep):** GESTIONA, no repara. Sus acciones viven en
  Pauta y Rutas; en Incidencias es de consulta (conserva la tabla de
  trazabilidad con export). `reparaEn` y `can.reparar/reasignar` ya no lo
  incluyen. Si a un coordinador le llegan notificaciones de trabajo de área,
  es que su cuenta trae el rol `reparacion` encimado: se limpia en Usuarios.
- **Monitorista (desde 21-sep):** quien recorre la ruta. SOLO ve Pauta y
  Monitoreo (un monitorista puro arranca ahí); levanta reportes desde el flujo
  post-toma con políticas RLS aditivas propias (`inc_ins/sel_monitorista`,
  `ev_ins_monitorista` — ver `rol_monitorista.sql`). Las rutas se asignan
  únicamente a este rol.

No mezclar los dos catálogos en Usuarios y roles. Para auditar roles existentes
sin modificar datos, correr `auditar_areas_roles.sql` en Supabase. Su paso 4
detecta áreas efectivas con incidencias abiertas que no tienen ningún técnico o
coordinador capaz de atenderlas.

### 3.4. `notificaciones`

Columnas: `id`, `record_id`, **`para_email`** (NOT NULL), `evento`, `mensaje`,
`unidad_negocio`, `leida`, `enviada_wa`, `creado_en`.

RLS: `notif_sel` y `notif_upd` con `lower(para_email) = lower(auth_email())`.
**No hay política de INSERT**: el frontend NO puede crear notificaciones. Solo
las crean los triggers `security definer`.

Eventos en uso: `captura`, `asignacion`, `asignacion_area`,
`asignacion_tecnico`, `reparado`, `reparado_reportante`, `cierre`, `reabierta`,
`reasignacion`, `chat`, `ruta`, `pauta_toma` (toma regresada),
`pauta_revision` (toma por comprobar), `mant_autorizado`, `mant_correctivo`.

**Enrutamiento del clic (22-sep):** las notificaciones con `record_id` llevan a
la incidencia; las de pauta (`pauta_toma`, `pauta_revision`, `ruta`) llevan a
Pauta y Monitoreo RECARGADA — el sw.js agrega `?ir=pauta` a la URL y
`enviar-push` manda el `evento` en el payload. Sin la recarga, una lista ya
abierta seguía enseñando la toma vieja y el monitorista no podía reponer.

Hasta el 10-nov-2026 hubo además un trigger `notificaciones` →
`supabase_functions.http_request` hacia la Edge Function `dynamic-worker`
(WhatsApp por Twilio), que llenaba `enviada_wa`. Se quitó porque no se usaba
(migración `20261110215622_notificaciones_quitar_webhook_whatsapp`); la
columna queda solo como histórico.

El push web se dispara después de insertar cada fila de `notificaciones`.
`public/sw.js` navega a la incidencia tocada, aun si la app estaba cerrada.
Las suscripciones se vuelven a crear cuando cambia la llave VAPID. Si alguien
no recibe push, primero verificar que exista la fila de notificación para su
correo; después revisar su suscripción activa y la configuración VAPID.

### 3.5. Módulo Pauta (nuevo) — DOS tablas a propósito

```
pautas            → lo que viene DEL ARCHIVO. Se reemplaza al reimportar.
pauta_monitoreo   → lo que genera LA APP. NO se toca al reimportar.
```

Esta separación es la decisión de diseño más importante del módulo. Al
reimportar una catorcena —cosa que pasa seguido por correcciones y cortes— se
borra y recarga `pautas`, pero el trabajo de campo ya registrado (fecha de
toma, comprobación, quién) vive en `pauta_monitoreo` y **sobrevive**. Si todo
estuviera en una tabla, volver a subir el Excel borraría el avance del equipo.

`pautas` llave natural: `(catorcena, vendor_face_id, coalesce(contract_number,''),
coalesce(corte,''))`. No basta `vendor_face_id`: una cara puede aparecer varias
veces legítimamente (dos campañas, o `REPITE` + `NUEVO` por corte a media
catorcena). El `coalesce` es necesario porque en Postgres dos NULL no chocan en
un UNIQUE.

`pauta_monitoreo` se liga por `(catorcena, vendor_face_id)`: a nivel cara, el
trabajo físico es uno solo aunque haya varios contratos.

**Vistas:** `vw_pauta_ruta` (pauta + avance + coordenadas + `navegable` y
`avance` ya calculados; desde el 21–22-sep expone también `fotos`,
`espec_toma` y `rechazo_motivo`/`rechazada_por` — columnas nuevas SIEMPRE al
final, `create or replace view` no permite en medio) y `vw_pauta_resumen`
(totales por ruta y campaña).

**RPCs:** `importar_pauta`, `registrar_toma`, `registrar_comprobacion`,
`rechazar_toma`, `sincronizar_rutas_desde_pauta`, `usuarios_asignables`.
`registrar_toma` NO pisa una toma anterior vigente (la primera responde
"cuándo estuvo ahí"), limpia el rechazo cuando entra la reposición y notifica
`pauta_revision` a los coordinadores solo en toma NUEVA.
`registrar_comprobacion` y `rechazar_toma` exigen coordinador/manager: la
comprobación es la validación del coordinador, con las fotos a la vista.

**Asignación de rutas:** tabla `ruta_asignaciones` (ruta + usuario, leen
todos, escriben coordinador/manager) con trigger que notifica `ruta` al
asignar Y al retirar. `usuarios_asignables` regresa SOLO monitoristas.

### 3.6. Vistas existentes

`vw_fijacion_externa`, `vw_rutas_con_coords`, `vw_rutas_resumen`,
`vw_cuadrilla_ruta`, `vw_pautas_por_fijar`, `vw_pauta_ruta`, `vw_pauta_resumen`.

### 3.7. Permisos: el hueco del coordinador

En `incidencias` las políticas de UPDATE son: `inc_upd_manager`,
`inc_upd_validador`, `inc_upd_reparacion`, `inc_upd_reportante`.
**No existe `inc_upd_coordinador`.**

Consecuencia: un coordinador puro (sin rol manager) no puede actualizar
incidencias. El HTML viejo mostraba "Asignar técnico" gateado en coordinador,
así que ese botón **nunca funcionó** para ellos — guardaba, no daba error y no
pasaba nada (RLS filtra y afecta 0 filas sin lanzar excepción).

Decisión (Erik, ago-2026): **no crear la política**. `asignarTecnico` y
`asignarArea` van gateados en `validador` (con manager como comodín).

Actualización (22-sep): el "hueco" se volvió DISEÑO. El coordinador es de
consulta en Incidencias a propósito — la app tampoco le enseña ya los botones
de reparar/reasignar, así que la RLS y la interfaz por fin cuentan la misma
historia.

---

## 4. MÓDULOS — NOTAS DE IMPLEMENTACIÓN

### 4.1. Incidencias

Alta por **reporte de sitio**: se elige el sitio una vez y se agregan N
incidencias, cada una a las caras que apliquen. Cada par (incidencia × cara)
es una fila.

**La evidencia va POR PARTIDA, no por reporte.** Cada falla lleva sus propias
fotos y se ligan solo a las caras de esa falla. La cara queda en el nombre del
archivo en Storage y en la columna `referencia` de `evidencias`, que es lo que
pinta la galería. Antes la evidencia se ligaba a todas las filas del reporte y
no se sabía qué foto correspondía a qué cara.

El `record_id` se genera **antes** del insert (`crypto.randomUUID().slice(0,8)`)
para saber qué filas son de qué grupo sin depender del orden que devuelva
Postgres.

**Cola de envíos (24-sep, auditoría primer mes):** el `record_id`, la fecha, el
estatus y las rutas de Storage se fijan UNA vez al tocar Guardar
(`lib/crearReporte.ts` arma el envío) y el envío se guarda en IndexedDB antes
de mandar nada (`lib/envios.ts`). Reintentar no duplica: cada paso consulta
primero qué ya quedó. Sin red, `crearReporte` devuelve `[]` (el modal se
cierra y el aviso global `EnviosPendientes` lo manda solo al volver la señal).
Desde el 20-nov-2026 el modal se cierra en cuanto se crean los folios y las
fotos siguen subiendo solas, 3 a la vez (ver §12.20).

Las partidas ya agregadas se pueden **editar** (✏️). La partida no se saca de
la lista mientras se edita, y al guardar se reemplaza en su posición. Si se
intenta guardar el reporte con una edición abierta, avisa.

**Auto-ruteo:** fuera del horario del validador (Lun–Vie 8:15–17:00 CDMX desde el
9-nov-2026), las áreas de `AREAS_AUTORUTEO` (Digital; Op. Bio Box desde el
29-oct-2026; TI desde el 18-nov-2026) entran directo a `en_proceso` con
`requiere_prevalidacion=true`. `fueraHorarioValidador()` evalúa en zona horaria
de CDMX a propósito: el dispositivo del reportante puede estar en otra.

**Duplicidad:** antes de insertar, Nueva incidencia consulta incidencias en
`en_proceso`. Si coinciden unidad, medio, nombre de incidencia y cara, se
bloquea el alta y se muestra el folio existente. Biobox usa la RPC de estado de
máquina para no perder duplicados que la RLS del revisor no puede ver. Las filas
`por_validar` no bloquean: las revisa el validador.

**RepararModal** carga la evidencia de etapa `reparacion` que YA existe (subida
antes desde 📎 Evidencia) y la cuenta para el requisito obligatorio. Obligar a
resubirla sería pedirle al técnico el mismo trabajo dos veces.

**Catálogo por tipo de medio.** Nueva incidencia no decide el catálogo por la
unidad: lo decide por `inventario.tipo_medio` de las caras seleccionadas. Una
cara `Digital` obtiene la lista visible desde `arbol_digital.incidencia`; una
cara Impreso conserva `catalogo_incidencias`, restringido por `tipo_mueble`.
Esto aplica también a unidades mixtas como Ecovallas y Biobox. La incidencia
guardada desde Digital conserva exactamente el texto del árbol y nace con
`area_responsable = 'Digital'`, de modo que el técnico puede clasificarla en
`RepararModal` con la misma ruta SRD/causa/diagnóstico/solución y no queda
como “Sin clasificar”.

`catalogoDesdeArbol()` complementa nivel, origen y tipo con la fila Digital de
`catalogo_incidencias` cuando el mismo nombre existe; no sustituye el nombre
del árbol. Si el árbol no carga por RLS o red, Nueva incidencia cae al catálogo
general para no bloquear la captura: diagnosticar primero la lectura de
`arbol_digital` antes de cambiar ese comportamiento.

**Campaña POR CARA (Ecovallas, 11-sep-2026).** Una misma incidencia puede
pegarle a caras que están en campañas distintas, así que el campo Campaña ya
no es uno por partida: cada cara marcada trae su selector, **prellenado solo**
con su campaña VIGENTE HOY según `qtm_pautas` (por `vendor_face_id`, ventana
de catorcena anterior/actual/siguiente, etiquetada "APAC · Cat-18"). Con
varias vigentes (rotación digital) o ninguna, no se adivina: el reportante
elige, con "Otra…" para texto libre. Cada fila del reporte guarda la campaña
de SU cara. La fecha de "vigente" es LOCAL del dispositivo, no UTC (de noche
UTC ya va en el día siguiente y el corte de catorcena asignaba mal). Requiere
`qtm_pautas_lectura.sql`: sin él, `qtm_pautas` tiene RLS sin políticas, la app
la ve vacía y el campo se comporta como texto libre. El prellenado nunca pisa
lo que el usuario ya decidió. Las fotos siguen compartidas por partida a
propósito: foto-por-cara exacta = capturar partidas separadas.

**Nombres de pantalla (Ecovallas, 17-sep-2026).** Como el nombre de máquina
de Biobox, pero para las 103 megapantallas: tabla `nombres_pantallas`
(`vendor_face_id` → nombre), sembrada con `nombres_pantallas.sql` (upsert:
para altas o correcciones se edita el VALUES y se re-corre). Va en tabla
propia y NO en columna de `inventario` porque el inventario se sincroniza con
QTM cada noche, y `site_legacy_id` (donde vive el nombre Biobox) en Ecovallas
trae el id legado real. El nombre es POR CARA ("… 218 1/4" … "4/4"). El alta y
EditModal lo enseñan junto a la clave y lo copian a
`incidencias.nombre_biobox` — esa columna es, en la práctica, "el nombre
amigable del medio" y toda la tubería de tarjetas y modales ya la muestra.

**`causas_raiz` es catálogo de Digital.** Durante la migración se agregó por
error un selector de causa raíz para áreas no-Digital, razonando que el HTML
cargaba la tabla y la usaba en `guardar()` pero no la renderizaba. No era un
bug: Digital captura su causa por el árbol guiado (`arbol_digital`) y las demás
áreas guardan `causa_raiz` en null. El selector se quitó.

### 4.2. Rutas de Monitoreo

Agrupa **ubicaciones** (`site_id`), no caras. Un sitio con 40 caras sería
miles de puntos encimados en la misma coordenada.

Cada ruta pertenece a UNA `unidad_negocio` y UN `tipo_medio`. Hay un trigger
(`ruta_ubic_valida_segmento`) que impide mezclar segmentos.

**Navegación (sin costo):** botón 🧭 por ubicación con Google Maps, Waze y
—solo en iPhone— Apple Maps, vía deep links. No requiere API key ni
facturación. La URL de direcciones de Google admite **máximo 9 waypoints**, así
que una ruta larga se ofrece por tramos encadenados (cada tramo arranca donde
terminó el anterior). Verificado con 1, 5, 10, 11 y 43 paradas.

### 4.3. Pauta y Monitoreo

Vive en pestaña propia, no dentro de Rutas: RutasView es **administración** de
rutas y esto es **trabajo de campo** sobre una catorcena. Distinta audiencia y
distinto momento. La ven manager, coordinador, **monitorista** y fijador — el
técnico de reparación YA NO (21-sep): su trabajo es otro y mezclarlos
empalmaba funciones.

**El ciclo de campo completo (21–22-sep):**

1. **Importar la catorcena** (coordinador) y, con el botón **🗺️ Sincronizar
   rutas**, poblar `rutas_monitoreo` con los sitios y secuencias del archivo
   (RPC `sincronizar_rutas_desde_pauta`, que envuelve a `importar_rutas`;
   solo rutas numéricas — PLAZA/EDOMEX no son rutas de monitoreo). Sin esto,
   un sitio cuya ruta no existe en el módulo no se puede asignar.
2. **Asignar la ruta** a un monitorista (panel al filtrar una ruta; selector
   con SOLO monitoristas). Le llega push "Cambio en tu ruta" y al abrir Pauta
   su ruta viene pre-filtrada con ⭐ (una vez: si cambia el filtro, se
   respeta).
3. **Registrar la toma**: el modal enseña la `espec_toma` del archivo al pie
   de la tarjeta con color por regla, y EXIGE el mínimo de fotos —
   homologado contra los textos reales: tomas por DISTANCIA
   (corta/media/larga, "corta y media", comas de más, el typo "CORA") = 9;
   todo lo demás (comprobaciones del primer viernes con o sin día/noche,
   "sin obstrucción", vacío) = 3; texto no reconocido = 3 en ámbar. Las
   reglas viven en `lib/especToma.ts` (agregar una redacción = una línea);
   los videos suman evidencia pero no cuentan para el mínimo.
4. Al terminar la toma, un diálogo discreto ofrece **levantar incidencia del
   sitio**: abre el NuevaInc de siempre con el sitio ligado (unidad
   Ecovallas), guardando por `lib/crearReporte.ts` — la MISMA pieza que usa
   IncidenciasView (regla de duplicidad, RLS silenciosa y evidencia por
   grupo idénticas). Cada sitio muestra además su tag "N incidencias
   abiertas ›" (tocarlo abre un modal mínimo — nombre, área y estatus — para
   no reportar lo que ya existe; fuente: RPC `estado_maquina`, que ve todas
   las áreas).
5. **Comprobar es del coordinador**, desde el visor de fotos ("🔎 Revisar y
   comprobar"): el botón de la lista se retiró para que no se pueda validar
   sin ver las fotos. Ahí mismo puede **⛔ Regresar** la toma con motivo
   obligatorio: la cara vuelve a PENDIENTE con el motivo visible, el
   monitorista recibe push "Toma regresada" (que lo lleva a Pauta recargada)
   y su reposición limpia el rechazo sola.
6. **Tarjetas-filtro**: Sitios / Caras / Pendientes / Tomadas / Comprobadas /
   Incidencias son botones que filtran la lista al tocarse (los conteos
   salen del filtrado SIN esa dimensión, para que no se pongan en cero).

Los importadores de **Rutas de Monitoreo** son contextuales por unidad
(22-sep): Biobox ve su Excel de operación y su mapa KML; las demás unidades
ven el Excel genérico — con una línea de ayuda visible de qué archivo espera
cada uno (los `title` no existen en táctil).

Agrupa por sitio con sus caras dentro: se navega al poste una vez y ahí hay que
saber qué anuncio va en cada cara. **Dos de cada tres sitios tienen más de una
campaña** (251 de 380 en la CAT 16).

**El importador detecta las columnas por patrón, no por texto exacto.** Los
encabezados de campaña traen la catorcena dentro del nombre
(`Campaign Version CAT 16 (15)`), así que cambian cada periodo. Se toma la de
número mayor como campaña actual y la menor como anterior. Si estuvieran fijas,
el siguiente archivo importaría la campaña en blanco sin dar error.

También autodetecta la hoja (`/^CAT\s*\d/`) y permite corregirla, porque el
nombre cambia (`CAT 16(15) 21JUL-03AGO`).

**`ESTATUS` explica las fechas:** los `NUEVO` tienen fecha de fijación, los
`REPITE` no — si el arte se repite no hay que fijar de nuevo. Así que
"pendiente de fijar" = `NUEVO`.

**Rutas no numéricas:** el archivo trae `PLAZA` y `EDOMEX` en la columna RUTA
(plazas foráneas: MT, GD, QR, PB, EM). Se guardan en `ruta_clave` tal cual y
`ruta_numero` queda NULL: se ven en búsquedas y reportes, no en el recorrido.

**Duplicados del archivo:** el import usa `distinct on` para colapsar
duplicados exactos. En la CAT 16 hay 11, incluida una cara repetida 12 veces
con el mismo contrato. Sin eso, un error de captura del Excel abortaría toda la
importación.

### 4.4. Fijación Externa

> **Borrada el 1-dic-2026** (Erik descartó el sistema de Mario): se quitó el
> módulo de la app y la migración `20261201161753_quitar_fijacion_externa.sql`
> quita la vista, la RPC, la tabla foránea, el servidor FDW y `postgres_fdw`.
> Lo de abajo queda como historia. Las incidencias del área Fijación se
> reparan desde Incidencias, como cualquier otra área.

Lee `vw_fijacion_externa`. El correo del grupo va en **`operadores_cuadrilla`**,
NO en `responsable_de_cuadrilla`. El estado real vive en `estado`
(PENDIENTE/COMPLETO/RESUELTO), NO en `validacion` (null en todos).

Marcar fijado sube fotos a Storage y llama a `marcar_fijacion_externa`, que
escribe en `externo.fijacion`. **Confirmado funcionando** en pruebas de agosto.

### 4.5. Máquinas Biobox (hoja de vida / revisión)

`src/modules/biobox/` — `BioboxView` + `RevisionModal` + `HistorialModal` +
`ChecklistConfigModal`.

Mismo patrón de campo que Pauta (ruta → paradas → navegación por tramos), pero
lo que se registra es una **revisión contra checklist**, no una foto de
campaña.

**El checklist es catálogo, no código.** `checklist_plantillas` /
`checklist_puntos` alimentan el botón Revisar. El botón de configuración
⚙️ Checklist se retiró el 10-sep-2026; el formato/Excel de revisión de Biobox
sigue en proceso y el flujo de captura permanece disponible.
Si los puntos vivieran en el código, cada ajuste operativo sería un
despliegue. La plantilla sembrada para Biobox es un **punto de partida**: 17
puntos en 4 grupos (Estructura, Publicidad, Operación, Entorno), armados con
lo que se puede revisar a simple vista. Se esperan cambios.

**Cada respuesta guarda una COPIA del texto del punto**
(`revision_respuestas.punto_texto`). No es redundancia por descuido: el
checklist se edita con el tiempo y una revisión de hace seis meses tiene que
seguir leyéndose tal como se contestó. Guardar solo el `punto_id` haría que
renombrar un punto reescribiera el pasado.

**Una anomalía NO es una incidencia.** Marcarla deja constancia en la
revisión; convertirla en incidencia es una casilla aparte. Si fuera
automático, una máquina grafiteada visitada cuatro veces generaría cuatro
incidencias abiertas del mismo problema. Cuando sí se levanta, se inserta en
`incidencias` con los campos necesarios de NuevaInc, pero **siempre entra a
`por_validar`**: una revisión de máquina nunca salta al técnico sin pasar por
validación. Antes de guardar también se comprueba duplicidad contra las
incidencias en proceso de toda la máquina. La foto de la anomalía
se escribe en `revision_evidencias` **y** en `evidencias` con
`etapa='reporte'`: sin lo segundo, quien atiende la incidencia por el flujo
normal la vería sin un solo archivo.

**Ligar el punto con el catálogo es lo que da valor.**
`checklist_puntos.incidencia_sugerida` empata con
`catalogo_incidencias.detalle`; de ahí salen área, impacto/nivel, origen y
tipo. Sin esa liga todo funciona, pero el revisor tiene que elegir del
catálogo completo a mano.

**El orden por default de la lista no es la secuencia de la ruta** sino el
abandono: nunca revisadas primero, luego las más viejas. La secuencia sirve
para *recorrer*; el abandono para *decidir a qué ruta ir*. Se cambia con el
selector.

`revision_respuestas` tiene el UPDATE acotado **a nivel de columna**
(`grant update (incidencia_record_id)`). Con el GRANT de tabla completa,
cualquier sesión podía mandar un PATCH y borrar una anomalía de una revisión
vieja. La política RLS sola no alcanzaba.

**«Ver incidencias» lleva al reporte completo (19-nov-2026, `8514ba7`).** En
la lista, cada folio del panel de la máquina (`EstadoMaquinaPanel`, alimentado
por la RPC `estado_maquina`) trae **«Abrir reporte y chat ›»**: App le pasa
`enfocarDesdePush`, el mismo camino de una notificación, y abre Incidencias con
el folio en el buscador y la tarjeta resaltada, desde donde se entra al chat.
Es un botón por folio y no un salto directo, porque el panel enseña también lo
de otras áreas (la RPC es `security definer`) y la RLS de `incidencias` no:
un folio de otra área solo se abre si a la persona la mencionaron o ya escribió
en el chat y no está cerrado (`inc_sel_participante_chat`); si no, Incidencias
dice que es de otra área. Dentro de Revisar el panel no lleva el botón (saltar
de pestaña tiraría el checklist a medio llenar).

---

### 4.6. Importación de rutas desde My Maps (KML)

`src/lib/kml.ts` + `src/modules/rutas/ImportarKmlModal.tsx`, botón
**🗺️ Importar mapa (KML)** en Rutas de Monitoreo. Cada **capa** (`<Folder>`)
se vuelve una ruta; cada **marcador**, una parada.

No hay API pública para leer un mapa de My Maps: se exporta el KML
(⋮ → Descargar KML → marcar *"Exportar a un archivo .KML"*, si no sale .kmz
comprimido y no se puede leer) y se sube.

**Lo delicado son los nombres.** Los marcadores se llaman `Leibnitz - 116`:
esquina y, tras un guion, un número.

**Ese número NO es `site_legacy_id`.** `site_legacy_id` es el *nombre* que la
operación le da a la máquina (`ALBERCA OLÍMPICA`, `AMSTERDAM LAREDO`). El
número del mapa es el **sufijo de `site_id`**:

```
"Alberca Olímpica - 99"  →  MX_CM_BB_MEC_0099  ("ALBERCA OLÍMPICA")
"Alfonso Reyes - 102"    →  MX_CM_BB_MED_0102  ("ALFONSO REYES")
```

Comprobado 10/10 contra la muestra del diagnóstico. Eso deja **dos señales
independientes** por marcador —número y nombre— más la distancia. `alta` exige
que dos coincidan; una sola señal no pasa de `media`; y cuando número y nombre
se contradicen, baja a `baja` diciendo cuál apunta a dónde en vez de elegir en
silencio.

Pero los nombres los escribió gente distinta durante meses y el mapa real
tiene:

| Caso | Qué hace el parser |
|---|---|
| `Leibnitz - 116` | ID confiable → empate `alta` |
| `Masarayk Moliere- 91` | guion pegado, igual lo toma → `alta` |
| `Masaryk Taine 34` | sin guion → **dudoso**, se resuelve por cercanía |
| `OXXO Héroes de 47` | el 47 es de la CALLE → dudoso, cercanía manda |
| `116` (solo el número) | dudoso; se confirma con el nombre o la distancia |
| `Nicolas Romero - UCL0002` | ID no numérico, funciona igual |
| `OXXO Apolonia` | sin ID → solo cercanía |

Solo se toma como ID lo que sigue a un guion. Un número suelto al final es
**dudoso**, y si además apunta a una máquina que está a kilómetros, se
**descarta por completo**: `OXXO Héroes de 47` sí empata con la máquina 47,
pero está a 58 km — el 47 es de la calle. Descartándolo, el marcador se
resuelve por nombre o cercanía, que es lo que de verdad lo identifica. Un
número *confiable* que queda lejos sí se conserva, marcado `baja`: ahí el dato
existe y alguien tiene que mirarlo. Por eso hay vista previa con nivel de
confianza y motivo por fila, y la importación es una decisión.

Detalles que costaron un bug cada uno:

- La llave de cada marcador es un **índice**, no el nombre. En el mapa real
  hay homónimos incluso en la misma capa (`Ejercito Nacional`); con llave por
  nombre, desmarcar uno desmarcaba el otro.
- `ruta_ubicaciones` tiene `UNIQUE(site_id)`, así que dos marcadores
  apuntando a la misma máquina no crean dos paradas: el segundo **mueve** la
  primera de ruta. Se bloquea al incluir y se deduplica en el payload.
- `importar_rutas_capas` recibe `p_conservar`: los `site_id` que venían en el
  mapa pero no se importaron (desmarcados u omitidos por segmento). Sin eso,
  la limpieza opcional los sacaría de su ruta, que es lo contrario de lo que
  promete la casilla.
- Las rutas se identifican **por nombre** dentro del segmento, y conservan su
  número y color al reimportar. Renumerar dejaría el histórico apuntando a
  rutas que cambiaron de identidad.
- El modal se renderiza **antes** del `if (loading)` de RutasView: si no, al
  terminar la importación el spinner lo desmontaba y su pantalla de resultado
  —con los avisos de omitidas y sobrantes— nunca se veía.

**El tipo de medio va por parada, no por importación.** Biobox tiene 125
máquinas Digital y 77 Impreso, y las capas del mapa son *geográficas*: una
ruta lleva de las dos. Pero el trigger `ruta_ubic_valida_segmento` exige que
la ubicación coincida con el tipo de medio de su ruta, así que **una ruta
mixta hoy no puede existir**.

En vez de aflojar ese trigger —que también cuida a Ecovallas— cada parada
entra a la ruta de *su* segmento. Si la capa es homogénea se crea una sola
ruta y no se nota nada; si viene mezclada quedan dos filas en
`rutas_monitoreo` con el mismo nombre y distinto tipo. **BioboxView agrupa por
NOMBRE**, no por `ruta_id`, así que el monitorista sigue viendo una sola ruta:
la partición es interna y no le llega.

De ahí que `vw_revision_ubicaciones` exponga **dos** campos de tipo:
`tipo_medio` (el del segmento de la ruta) y `medio` (el de la máquina, de
inventario). El segundo es el que decide qué checklist se usa y qué se escribe
en la incidencia — y por eso hay **dos plantillas sembradas**: una para
máquinas impresas (lona, arte, vitrina, iluminación) y otra para digitales
(pantalla, contenido en reproducción, conectividad). Un checklist común
obligaría a marcar N/A la mitad de los puntos en cada visita, y un punto que
casi siempre es N/A deja de leerse.

**Salvo eso, Biobox no necesitó cambios de esquema para rutas**:
`rutas_monitoreo` ya estaba segmentada y el selector de RutasView ya ofrecía
Biobox.

---

## 5. ARCHIVOS SQL

| Archivo | Estado |
|---|---|
| `pauta_schema.sql` | ✅ aplicado |
| `importar_pauta.sql` | ✅ aplicado |
| `notificar_area_asignada.sql` | ✅ aplicado |
| `fix_auto_en_proceso.sql` | ✅ aplicado — elimina trigger que pisaba el estatus inicial |
| `reasignacion_incidencia.sql` | ✅ aplicado — incidencia propuesta en reasignación |
| `notificar_reasignacion_aprobada.sql` | ✅ aplicado — avisa al área nueva y conserva `reasignada_de` |
| `fix_notificaciones_unidad_null.sql` | ✅ aplicado — unidad NULL en un rol es comodín |
| `push_secret_vault.sql` | ✅ aplicado — secreto del push en Vault |
| `chat_adjuntos.sql` | ✅ aplicado — adjuntos temporales del chat |
| `rechazos_reparacion.sql` | ✅ aplicado — rastro y KPI de rechazos |
| `incidencias_lado_porticos.sql` | ✅ aplicado — lado fijo para pórticos de Vía Verde |
| `incidencias_clasificacion_digital.sql` | ✅ aplicado — clasificación técnica Digital |
| `fijacion_externa_vista_v2.sql` | ✅ aplicado — vista actual de órdenes externas |
| `diagnostico_incidencias.sql` | referencia, solo lectura |
| `diagnostico_notificaciones.sql` | referencia, solo lectura |
| `verificar_mis_notificaciones.sql` | referencia, solo lectura |
| `auditar_areas_roles.sql` | referencia, solo lectura — auditoría de alcance por rol |
| `diagnostico_pauta_cobertura.sql` | referencia, solo lectura |
| `pauta_evidencias.sql` | ✅ aplicado |
| `push_suscripciones.sql` | ✅ aplicado — secreto configurado vía Vault |
| `revisiones_schema.sql` | ✅ aplicado — checklist, revisiones, vista y RPC |
| `importar_rutas_capas.sql` | ✅ aplicado |
| `fijacion_limpiar_urls_muertas.sql` | ✅ aplicado (2-sep) — limpió URLs de evidencia muertas en la base de Mario |
| `qtm_pautas_lectura.sql` | ✅ aplicado (17-sep) — lectura de `qtm_pautas` para la campaña por cara |
| `chat_editar_mensajes.sql` | ✅ aplicado (17-sep) — edición de mensajes 15 min con rastro |
| `chat_retencion_30_dias.sql` | ✅ aplicado (17-sep) — archivos del chat viven mínimo 30 días; trae monitor de peso vs 1 GB |
| `nombres_pantallas.sql` | ✅ aplicado (17-sep) — nombres de las 103 pantallas de Ecovallas; upsert re-ejecutable para altas/correcciones |
| `biobox_causas.sql` | ✅ aplicado y verificado (18-sep) — alta de detalles al catálogo, tabla checklist_causas (94 causas), punto "Robot", y recorte del checklist a los puntos del Excel; re-ejecutable |
| `diagnostico_biobox.sql` | referencia, solo lectura — ✅ ya corrido |
| `diagnostico_biobox_2.sql` | referencia, solo lectura — ✅ ya corrido (10-sep; OJO: los números de máquina SÍ se repiten entre claves, la tarjeta enseña la clave completa por eso) |
| `diagnostico_qtm_campanias.sql` | referencia, solo lectura — ✅ ya corrido (columnas y RLS de qtm_pautas/qtm_contratos) |
| `pauta_espec_toma.sql` | ✅ aplicado (21-sep) — expone `espec_toma` en la vista; su verificación lista los textos por homologar |
| `ruta_asignaciones.sql` | ✅ aplicado (21-sep) — tabla ruta+usuario, trigger de notificación (asignar y retirar) y RPC `usuarios_asignables` |
| `pauta_comprobacion_coordinador.sql` | ✅ aplicado (21-sep) — comprobar exige coordinador/manager; RPC `rechazar_toma` con motivo + notificación; vista con rechazo |
| `rol_monitorista.sql` | ✅ aplicado (21-sep) — valor nuevo del enum (correr el PASO 1 SOLO y primero) + políticas aditivas inc/ev del monitorista |
| `coordinador_solo_gestion.sql` | ✅ aplicado (21-sep) — `usuarios_asignables` solo monitoristas + diagnóstico de triggers que notifiquen a coordinador |
| `notificar_toma_por_comprobar.sql` | ✅ aplicado (22-sep) — `registrar_toma` avisa a coordinadores (evento `pauta_revision`) solo en toma NUEVA |
| `sincronizar_rutas_pauta.sql` | ✅ aplicado (22-sep) — RPC `sincronizar_rutas_desde_pauta`; ojo con la firma json/jsonb de `importar_rutas` (PASO 0) |
| `medir_almacenamiento.sql` | referencia, solo lectura — Storage por módulo, pauta POR CATORCENA, foto vs video, top-20 y GB/semana |
| `prelanzamiento_300.sql` | ✅ aplicado y verificado (24-sep) — índices, purgas por pg_cron, `errores_cliente`, anon sin permisos (tablas, vistas y RPC definer), `app_config` cerrada, `pauta_monitoreo` sin escritura directa, `dar_baja_usuario` / `reactivar_usuario`. Re-ejecutable; el PASO 6 es una sola consulta de verificación. Sin cuentas vivas sin ficha |
| `limpiar_indices_duplicados.sql` | ✅ aplicado (24-sep) — quitó 3 duplicados exactos (inc_estatus_idx, evid_record_idx, msg_record_idx); quedan los heredados equivalentes. prelanzamiento_300.sql ya no los recrea |
| `primer_mes.sql` | ✅ aplicado y verificado (24-sep) — RPC `fotos_tarjetas(p_ids)` (SECURITY INVOKER, stable, un jsonb por lote) para las fotos de tarjeta; EXECUTE solo authenticated y service_role (anon no). La prueba con 5 incidencias recientes devolvió sus fotos de reporte y la de reparación |
| `diagnostico_rutas.sql` | referencia, solo lectura (5-oct) — código de las funciones y vistas de rutas que no estaban en el repo + reparto real del inventario (pantallas, Biobox, columnas, pórticos) |
| `supabase/migrations/20261005155712_rutas_armado_visitas.sql` | ✅ aplicada y verificada (5-oct; registrada 6-oct) — dirección elegida por parada, armado desde inventario (`guardar_paradas_ruta`, `siguiente_numero_ruta`), Excel que respeta la elección y no mueve entre segmentos, KML que respeta lo armado en la app, asignar solo con la unidad (trigger + `usuarios_asignables_ruta`), `ruta_visitas` + historial de asignaciones. La primera corrida falló por una tabla temporal (el SQL Editor no garantiza la misma conexión entre sentencias): no usar tablas temporales entre sentencias |

| Archivo (23-sep → 6-oct) | Estado |
|---|---|
| `supabase/migrations/20260925065305_chat_respuestas_lecturas.sql` | ✅ aplicada (25-sep, SQL Editor; registrada 6-oct) — `mensajes.responde_a`, edición protegida, `chat_lecturas` + RPC `marcar_chat_leido`, `chat_adjuntos.ancho/alto` |
| `supabase/migrations/20260925165706_fotos_tarjetas_video.sql` | ✅ aplicada (25-sep, SQL Editor; registrada 6-oct) — `fotos_tarjetas` con el video cuando la etapa no tiene foto |
| `supabase/migrations/20260928001429_area_reportante_mkt.sql` | ✅ aplicada (27-sep, SQL Editor; registrada 6-oct) — solo datos: lo capturado con el formulario de MKT queda con área MKT |
| `diagnostico_catalogo_biobox.sql` | referencia, solo lectura — ✅ corrido (27-sep): 16 nombres en el árbol; 5 Digital de Biobox fuera del árbol (§9.1) |
| `limpiar_todo.sql` + `revisar_tras_limpieza.sql` | ✅ **aplicada el 14-oct-2026, 16:33** (Erik, SQL Editor + `scripts/limpiar-storage.mjs`; verificada) — NO volver a correrla: hoy borraría datos reales (§12.15). `revisar_tras_limpieza.sql` sí, los primeros días |
| `supabase/migrations/20261006195659_lado_adicional_puerta.sql` | ✅ aplicada (6-oct, SQL Editor; registrada 6-oct) — el CHECK de `incidencias.lado` acepta también `Adicional` y `Puerta` (§12.15) |

| Archivo (19-oct → 20-oct) | Estado |
|---|---|
| `supabase/migrations/20261019235423_rutas_combinadas.sql` | ✅ aplicada (19-oct, `apply_migration`) — rutas Combinadas de Biobox: el trigger de segmento, `vw_rutas_con_coords`, `guardar_paradas_ruta` e `importar_rutas_capas` aceptan `tipo_medio = 'Combinada'` (§4.2) |
| `supabase/migrations/20261020015112_rutas_combinadas_seguimiento.sql` | ✅ aplicada y verificada (20-oct, `apply_migration`; revisada antes por el subagente revisor-rls) — seguimiento de la anterior: CHECK `rutas_monitoreo_tipo_medio_chk` (Impreso, Digital o Combinada; Combinada solo en Biobox, la regla que antes solo vivía en la pantalla), `importar_rutas` con el mismo paso 1b que `guardar_paradas_ruta` (un sitio sí se mueve entre una Combinada y una Impreso/Digital de la misma unidad), `search_path` fijo en `ruta_ubic_valida_segmento()` e `importar_rutas_capas` devuelve `gemelas_vacias` (rutas gemelas que quedaron sin paradas y cuántos monitoristas conservan; los modales de KML y Excel de operación de Biobox lo muestran). Re-ejecutable; no toca `vw_rutas_con_coords` |

De la fase anterior (ya aplicados): `rutas_monitoreo_schema.sql`,
`rutas_monitoreo_rls.sql`, `rutas_importar.sql`, `fijacion_externa_vista.sql`,
`fijacion_externa_marcar.sql`.
`rutas_monitoreo_rls_fix.sql` es **OBSOLETO**; la versión final es
`rutas_monitoreo_rls.sql`.

Para notificaciones de chat, la versión vigente de `notificar_chat` es la de
la migración `20261112023045_chat_avisos_area_hasta_que_contesten` (ver
§12.18). Los scripts viejos de chat (`notificar_chat_participantes.sql`,
`notificar_chat_validador.sql`) ya no están en el repo y **no se vuelven a
correr**: regresarían reglas que las migraciones cambiaron después.

---

## 6. FORMATOS DE ARCHIVO

### Rutas (hoja `RUTAS ECOVALLAS`)
`Clave Nueva` (=site_id), `Ruta`, `Secuencia`, `Dirección`, `Estatus`
(ACTIVA/INHABILITADA/RETIRADA), `VALLAS`, `ARRENDADOR`, `OBSERVACIONES`.
Hay columnas basura con `#REF!` que se ignoran.

### Pauta (hoja `CAT nn(nn) DDMMM-DDMMM`)
29 columnas. Las que importan: `CLAVE SITIO` (=site_id),
`Vendor Face ID` (=vendor_face_id), `CARA`, `RUTA`, `SECUENCIA`,
`Contract Number`, `ORDEN DE FIJACIÓN`, `Campaign Version CAT nn (nn)`,
`VERSIÓN`, `ESTATUS`, `CORTE`, `FECHA DE FIJACIÓN`, `FECHA DE TOMA`,
`FECHA COMPROBACIÓN`, `DIRECCIÓN`, `ID ESTADO`, `MEDIO`.

Perfil de la CAT 16 (referencia): 1207 filas, 380 sitios, 1187 caras,
50 campañas, 8 rutas + PLAZA + EDOMEX, 610 NUEVO / 597 REPITE.

**El archivo NO trae coordenadas** en ninguna de sus 19 hojas. La única fuente
es `inventario`.

---

## 7. DEUDA TÉCNICA CONOCIDA

**Archivos sin uso.** `Dashboard.tsx`, `FlujoFotos.tsx` y `Mapa.tsx` ya se
eliminaron del repositorio. No restaurarlos: Indicadores usa `KpiView`, las
subidas usan `SubirArchivos` y Rutas tiene su propio mapa.

**El rol `fijador`** existe en el enum `app_role` pero NO está en `ROLE_LABEL`,
`ROLE_ICON` ni `ROLE_PRIORITY`. Por eso no se puede asignar desde Usuarios, y
si alguien lo tuviera se mostraría como "Viewer". Se dejó así a propósito: no
se usa. Si se retoma, hay que agregarlo a los tres lugares.

**Catálogos de áreas separados.** `AREAS_USUARIOS` representa pertenencia de
Reportante/Validador y `AREAS_REPARACION_POR_UNIDAD` representa acceso técnico.
No añadir a ciegas un área vista en datos al catálogo técnico: primero decidir
si es un equipo que repara o un área de pertenencia/negocio. El catálogo de
incidencias sigue siendo la fuente de `area_responsable` al crear o reclasificar
una incidencia.

**`NuevaInc` conserva el prop `preset`** (abrir el alta con el sitio ya
elegido), que venía de la Bitácora. Como Bitácora se descartó, hoy nadie lo
pasa. Es inofensivo y podría servir.

---

## 8. RESPONSIVE

Verificado en Chromium a 360, 390 y 768px: sin desborde horizontal.

**El bug principal era un menú duplicado:** `.side` se convertía en barra
inferior fija (z-index 900) y `.mobile-nav` también era fija abajo. En el HTML
original `.side` se ocultaba en móvil. Se eliminó `.mobile-nav` por completo.

Otras causas de desborde, ya resueltas: las claves tipo
`MX_EM_EV_EVA_01_0009` y las direcciones no tienen espacios y estiraban su
contenedor (`overflow-wrap:anywhere`, excluyendo pills/tags/botones); faltaba
`min-width:0` en hijos flex; el título del topbar se encimaba con los botones.

En móvil: filtros apilados, tarjetas a 2 columnas, inputs a 16px (para que iOS
no haga zoom al enfocar), modales casi a pantalla completa, y el estatus de la
incidencia debajo del folio.

**Mapas — `relative`, nunca `static`.** Los controles de Leaflet son
`position:absolute` y se anclan al ancestro posicionado más cercano. Al pasar
el mapa a `static` para quitarle el sticky, los controles **se escapaban** y el
zoom y la atribución de OpenStreetMap aterrizaban encima de las tarjetas de
KPIs. Se usa `position:relative` + `isolation:isolate`, y el corte del sticky
está en 900px (donde `.fij-split` se colapsa a una columna).

---

## 9. PENDIENTES

### 9.1. Inmediatos
- **De §12.15 (al 6-oct-2026):**
  - Dar de alta en `arbol_digital` las 5 fallas Digital de Biobox que el
    catálogo tiene y el árbol no (Apagado parcial, Falta arte, Monitor con
    fallas, NUC con fallas, NUC fuera de línea), con causa, diagnóstico y
    solución de SRD; hoy no salen en Nueva incidencia de Biobox. Ojo: el
    árbol es global (también saldrían en Ecovallas digital) y "Falta arte"
    existe en Biobox como Admin Comercial Y Digital: decidir el área antes.
  - Las 5 migraciones de la carpeta quedaron registradas en producción el
    6-oct (`supabase_migrations.schema_migrations`, verificado). Cada
    migración que se corra a mano en el SQL Editor se registra igual, desde
    la raíz del repo en la Mac: `npx supabase login` (una vez),
    `npx supabase link --project-ref qztxpcfbbbmvgmtjnlxg`, `npx supabase
    migration repair <versión> --status applied`, `npx supabase migration
    list` y al final `npx supabase unlink` (la guía de staging pide no dejar
    la carpeta enlazada a producción). No pide la contraseña de la base: el
    CLI entra con la sesión ("Initialising login role"). La línea base
    `20260924000000` de la guía de staging sigue sin sacarse.
  - Con la primera incidencia "Sin máquina", confirmar que el técnico puede
    guardar la máquina al reparar (depende de que la RLS de reparación deje
    actualizar `clave_sitio` y `clave_medio`).
  - ~~Correr `limpiar_todo.sql` la víspera del piloto~~ — hecho el
    14-oct-2026 (§12.15). Falta: correr `revisar_tras_limpieza.sql` los
    primeros días y reasignar las rutas a los monitoristas reales.
- ~~**Habilitar Google** en Supabase → Authentication → Providers~~ — ya
  funciona en producción (confirmado el 21-oct-2026, §12.16).
  - Nota de seguridad: cualquiera con cuenta de Google podrá autenticarse y
    llegar a la pantalla "Falta darte acceso". No ve datos (la RLS lo bloquea
    sin rol), pero sí crea un usuario en auth. Si se quiere restringir a
    `@gpovallas.com`, hay que filtrar por dominio.
- **Probar el módulo Pauta con datos reales**: importar la CAT 16, recorrerla
  desde celular, y confirmar que al reimportar el avance de campo sobrevive.
- Decidir qué hacer con `AREAS_RESP` (§7).
- **Biobox — causas y prioridades por punto (✅ APLICADO y verificado,
  18-sep-2026)**. Las verificaciones del PASO 4 salieron limpias tras dos
  ajustes de la primera corrida: se dio de alta el punto "Robot" (nuevo en el
  Excel) y "Falla en el sensor de mano" para M5; además, el PASO 3b recortó
  el checklist EXACTAMENTE a los puntos del Excel — los sobrantes quedaron
  con `activo=false` (no borrados: el historial de revisiones los sigue
  leyendo; se revive uno con `update … set activo = true`). Falta solo la
  prueba de campo de una revisión real. Historia del build: del Excel
  corregido
  `BIOBOX-CAUSAS-Y-PRIORIDAD.xlsx` salió `biobox_causas.sql`: (1) alta de los
  10 detalles nuevos al catálogo — áreas decididas por Erik: Teltonika dañado
  y revisión remota → TI, Apagado parcial y Falta arte → Digital, el resto →
  Op. Bio Box ("Biotech" no existe como área) — en los CINCO muebles del
  catálogo, no solo los 3 del Excel; (2) tabla `checklist_causas` (94 causas,
  textos ya corregidos, notas de acción unidas); (3) verificaciones de liga.
  En RevisionModal, al marcar anomalía el revisor elige la causa de una LISTA
  CERRADA: prende "Levantar incidencia" con la incidencia del catálogo ya
  puesta, enseña el semáforo de prioridad, y la causa + acción sugerida se
  escriben en la respuesta de la revisión y en las observaciones de la
  incidencia. "Otra (texto libre)" conserva el flujo anterior; un punto sin
  causas se captura como siempre. El empate causa↔punto es POR TEXTO
  (sin acentos): renombrar un punto desliga sus causas y el PASO 4a del SQL
  lo detecta. El ÁREA la sigue decidiendo el catálogo, no la causa. La liga
  vive por SQL re-ejecutable (el ⚙️ del checklist se retiró en fbde3b0).
- **Biobox, resto**:
  0. Revisar una máquina real desde el celular, de punta a punta (la revisión
     y el historial siguen vivos; solo se retiró el ⚙️ de configuración).
  1. Decidir qué hacer con `bitacoras`: ya existe, tiene la misma forma
     (estado + observaciones + una evidencia + liga a incidencia) y viene
     del módulo de Bitácora que se descartó. Si trae historia, conviene
     mostrarla dentro de la hoja de vida en vez de dejarla huérfana.
  2. `diagnostico_biobox_2.sql` ya se corrió (10-sep): los números de máquina
     SÍ se repiten entre claves (el número 1 vive en 7 máquinas) — por eso la
     tarjeta enseña la clave completa. Y los municipios vienen duplicados por
     mayúsculas ("Benito Juárez"/"BENITO JUÁREZ"): ensucia filtros, limpiar
     algún día en inventario.
- Los 4 marcadores de la capa `Biobox` del mapa (`Escato`, `Cov Vallas`,
  `Mas Espacio`, `Placove`) parecen proveedores o bodegas, no máquinas.
  Decidir si se importan como ruta o se dejan fuera.

### 9.2. Despliegue
- GitHub + Vercel, con las variables de entorno del proyecto. Por ahora se
  trabaja en local.
- **Usar Git, no ZIP**, para sincronizar entre la Mac personal y la Windows de
  la empresa. `.gitattributes` ya normaliza CRLF/LF; sin eso, cambiar de
  máquina marca todos los archivos como modificados.
- **Upgrade de Supabase a Pro ANTES del lanzamiento global** (acordado
  22-sep). El plan Free no tiene backups automáticos — esa es la razón #1,
  por encima del espacio: un borrado accidental hoy no tiene vuelta atrás.
  Además: 1 GB de Storage (~3 meses al ritmo de pruebas) y 5 GB/mes de
  egress, que con fotos vistas a diario en campo sería el primer muro.
  Medición del 22-sep (`medir_almacenamiento.sql`): 113 MB usados; el VIDEO
  de reparaciones es el 81% con el 12% de los archivos; las fotos comprimidas
  salen a ~100–190 kB. Con 2–3 catorcenas reales medidas se decide el
  purgador de evidencia de pauta (propuesta: conservar 3 catorcenas) y/o
  capar el video (hoy hasta 50 MB por clip).
- **(2-dic-2026) Mudanza a AWS en curso:** ver §12.28. Mientras no se haga
  el cambio, todo lo de este apartado sigue vigente.
- El CLI de Supabase ya está instalado y logueado en la Mac
  (`brew install supabase/tap/supabase`). Para redesplegar la función de
  push: `supabase functions deploy enviar-push --no-verify-jwt --project-ref
  qztxpcfbbbmvgmtjnlxg`.

### 9.3. Evoluciones del módulo Pauta
- Reporte descargable de avance por catorcena (Excel/PDF).
- ~~Ligar la evidencia fotográfica del monitorista a `pauta_monitoreo`~~ —
  HECHO: `pauta_evidencias` guarda las fotos por cara/catorcena y el mínimo
  lo exige la `espec_toma`.
- Ordenar las paradas desde la posición GPS actual. `nearestRoute` ya está
  escrito en `lib/haversine.ts` y sin usar.
- Si los push "Toma por comprobar" resultan demasiados en campo (es uno por
  toma nueva), convertirlos en resumen (por sitio o por hora) — pendiente del
  veredicto de los coordinadores.
- Cruzar pauta con `vw_fijacion_externa`: hay un campo `campana` en el sistema
  de Mario. Si las dos fuentes nombran distinto la misma campaña, se va a
  contar doble. Conviene detectarlo antes de que crezca.

### 9.4. Fuera de alcance (evaluado y descartado)
- **Rastreo en vivo del monitorista.** El navegador no rastrea con la pantalla
  apagada: iOS y Android suspenden la pestaña. Requiere app nativa, tabla de
  posiciones y una conversación de privacidad laboral.
- **Optimización de ruta con tráfico** (Google Directions/Routes API):
  requiere facturación de Google Cloud.

### 9.5. Datos
- Quedan **2 sitios de 380** de la CAT 16 sin match en inventario:
  `MX_CM_EV_0001` y `MX_CM_EV_3380`. El problema histórico de las 1861 pautas
  de CDMX **ya se resolvió**: el inventario ahora sí trae la plaza CM.
- Extender `catorcenas.py` más allá de 2027 cuando aplique.
- Confirmar con Mario que su sistema Supabase/Vercel lee bien el JSON de fotos en
  `foto_url`/`evidencia_url` (array de URLs).

---

## 10. PRINCIPIOS Y APRENDIZAJES

1. **Las funciones y RLS viven en Supabase y son compartidas.** No migrarlas ni
   duplicarlas. Los módulos nuevos USAN `tiene_rol` y `auth_email`.
2. **Diagnóstico antes de construir.** Correr una query que confirme el
   supuesto. Así se descubrió `operadores_cuadrilla` vs `responsable`,
   `estado` vs `validacion`, que `assigned_area` ya estaba en la RLS, y que el
   90% de la pauta era CDMX.
3. **No tragarse los errores.** El hook de notificaciones descartaba el
   `error` de Supabase, así que un bloqueo de RLS se veía idéntico a un día sin
   novedades. Una lista vacía y un error son cosas distintas y hay que
   mostrarlas distinto.
4. **Que exista la función no significa que el trigger esté conectado.**
   `pg_proc` lista funciones; `pg_trigger` dice si algo las dispara. Son
   consultas distintas.
5. **Un trigger de UPDATE puede tener una condición que nunca se cumple.**
   `notificar_incidencia` solo actúa si cambia `estatus`, así que asignar
   `assigned_area` no notificaba a nadie. El trigger corría y salía.
6. **Supabase API solo expone `public`**: para escribir en `externo` (FDW) se
   usan RPC `security definer`.
7. **Límite de 1000 filas** por consulta: paginar con `.range()`.
8. **Leaflet**: `invalidateSize()` y recrear el mapa si el contenedor cambió.
   Y nunca `position:static` (§8).
9. **`auth_email()` devuelve null en el SQL Editor** porque no hay sesión; en
   la app sí funciona. No es un bug.
10. **Separar lo que viene del archivo de lo que genera la app.** Es lo que
    hace que reimportar sea seguro (§3.4).
11. **Los encabezados que contienen datos cambian.** Las columnas de campaña
    traen la catorcena en el nombre: detectar por patrón, no por texto exacto.
12. **Al entregar un módulo nuevo, mandar el proyecto completo en ZIP.** Los
    archivos sueltos no traen la carpeta, y `src/modules/pauta/` no existía →
    Vite falla al resolver el import y la página queda en blanco. Pasó y costó
    una vuelta.

---

## 11. PERSONAS

- **Erik Mejía** (mejia.erik@gpovallas.com, GitHub `deverik159`): dueño del
  proyecto, rol manager. Trabaja en Windows (empresa) y macOS (personal).
- **Mario Luna Ramírez**: maneja el sistema externo de fijación
  (Supabase + Vercel propio) al que la app se conecta por FDW.
- Usuarios con rol en `usuario_roles`: anaya.marco (coordinador),
  mejia.erik (manager), rojas.luis (coordinador), solicitudes@ (coordinador),
  anaya.ana (validador), alvarez.jonathan.

---

## 12. CAMBIOS OPERATIVOS RECIENTES (agosto–septiembre 2026)

### 12.0. Rediseño visual "Precisión" (publicado el 6-oct-2026)

- Misma app, otra piel: Inter, líneas finas, un solo acento (`#cc4119`, texto
  blanco encima vía `--sobre-acento`), estatus como punto de color, listas
  agrupadas, filtros en píldoras y segmentos, íconos lucide en vez de emojis.
  Tema Automático/Claro/Oscuro con el mismo `lib/tema.ts`. Ninguna función,
  rol ni flujo cambió.
- La piel vive en `src/estilo/precision.css`, cargado DESPUÉS de `index.css`.
  `index.css` (posiciones, safe areas, todo lo del iPhone) casi no se tocó. En
  `precision.css` no va position/transform/filter/backdrop-filter sobre
  `.topbar`, `.side`, `.main` ni `.overlay`.
- Piezas nuevas: `IconoNav`, `MenuMas` (en celular, 4 módulos + "Más"),
  `CerrarModal` (✕ con el mismo manejador que Cancelar), `Ic` (ícono en línea)
  y `lib/toqueFantasma.ts` (ignora clics los primeros 450 ms de una ventana).
- Al agregar una ventana: el overlay NO lleva clases extra (varias cierran
  comparando `className === 'overlay'`); para el pie fijo usar
  `.modal-actions.pie-fijo`.
- Detalle completo, prototipos y decisiones: `rediseno/LEEME-REDISENO.md`.

### 12.1. Móvil y evidencia

- La PWA instalada respeta el notch de iPhone; los modales y la barra superior
  usan safe areas. Tras un cambio de manifest, reinstalar la PWA para probarlo.
- `SubirArchivos` comprime imágenes antes de subir, muestra un spinner mínimo y
  libera previews. En Android, **Tomar foto** abre la cámara directa: su input
  acepta solo imágenes y no usa `multiple`; Galería conserva fotos y videos.
- Los mapas no capturan el scroll de un dedo: requieren dos dedos o desbloquear
  el control táctil. En Fijación, los pines pesados se limitan a la página
  visible y el resto se dibuja ligero.

### 12.2. Push y campana

- Una notificación push abre y enfoca la incidencia tanto con la app abierta
  como cerrada. La campana se refresca de inmediato.
- La suscripción push se renueva si cambia VAPID. Si una activación aparentemente
  funciona pero no llegan avisos, revisar `push_suscripciones` y la Edge
  Function `enviar-push` antes de cambiar el frontend.
- Chat notifica a participantes, a los mencionados directamente, a los
  técnicos del área que atiende (solo hasta que uno de ellos escribe, desde
  el 11-nov-2026; ver §12.18) y al validador cuando le toca. Los managers
  reciben lo que sus triggers les inserten; no asumir que un manager es
  destinatario de todo sin verificar las funciones vigentes.

### 12.3. Incidencias y reparación

- La tabla es ordenable por encabezado; folio se ordena numéricamente y estatus
  sigue el orden del flujo. Sitio, capturó y reparó se mantienen legibles.
- Nivel es el dato visible de clasificación; Origen y Tipo se siguen guardando
  para indicadores, pero no se muestran junto al nivel.
- Reparar exige rol **y** área efectiva. El guardado detecta que la RLS pudo
  rechazar una actualización aun sin devolver error explícito.
- Cada rechazo de reparación conserva su motivo y alimenta el KPI.

### 12.4. Alcance de módulos

- Biobox solo se muestra a personas de esa unidad; Fijación Externa y Pauta se
  tratan como Ecovallas Impreso; Rutas se acota por unidad.
- Desde el 8-oct-2026, Fijación Externa y Pauta leen rol, unidad y medio de la
  MISMA fila de `usuario_roles` (`abreModuloEcovallasImpreso`): Fijación pide
  `reparacion` y Pauta `coordinador`, `monitorista` o `fijador` en una fila de
  Ecovallas (o sin unidad) cuyo medio sea Impreso o vacío; el manager pasa.
  Antes bastaba tener el rol en una fila y Ecovallas en otra, y `medio` ni se
  pedía. Al aplicarlo, solo un usuario real cambió: monitorista de Vía Verde
  con técnico y validador en Ecovallas, que deja de ver Pauta.
- La tarjeta de Biobox muestra el número de máquina y la clave completa en
  renglones separados.
- Fijación Externa usa la vista v2 y opera como lista de órdenes de cuadrilla;
  sus incidencias cruzan por sitio y requieren pertenecer al área.

### 12.5. Actualización del 10-sep-2026: máquinas e indicadores

- Indicadores identifica sus filtros como Unidad, Área y Estatus.
- Aclaración de alcance: solo se retira el botón ⚙️ Checklist de configuración.
  Se conservan ✅ Revisar en cada máquina, captura de respuestas/evidencia,
  creación de incidencias, historial y datos de última revisión. El formato
  basado en el Excel de Biobox sigue en proceso. No se borraron datos de Supabase.
- `vw_revision_ubicaciones` aporta rutas, ubicaciones y última revisión.
- Fuera de línea se calcula exclusivamente con `inventario.face_status =
  'Out of Service'`, cruzado por el `vendor_face_id` que seleccionó la vista.
  Un estado ausente no se interpreta como fuera de línea.
- Indicadores de máquinas: total, nunca revisadas, +30 días, con anomalías,
  con incidencias abiertas, fuera de línea y sin coordenadas. Cada tarjeta abre
  las mismas máquinas contadas, respeta
  ruta/medio/búsqueda y deduplica por sitio. La lista mantiene navegación por
  tramos, pendientes de revisión y orden por urgencia. Permite consultar
  incidencias con `EstadoMaquinaPanel`, revisar y abrir historial.
- Actualizar local y el botón global recargan rutas, estado del inventario y
  resumen de incidencias. Se muestra progreso/hora; un fallo se informa y
  conserva la última carga válida. No hace falta ejecutar SQL para este cambio.
- Verificación del cálculo: `node --test tests/maquinasBiobox.test.mjs`.

### 12.6. Limpieza de datos

- `limpiar_datos_migrados.sql` y `scripts/limpiar-storage.mjs` sirven para
  retirar datos anteriores al corte elegido. Supabase bloquea DELETE directo
  en `storage.objects`: los archivos se eliminan mediante Storage API.
- La limpieza histórica ya se ejecutó dejando agosto de 2026 como datos de
  prueba. No correr scripts de limpieza sin revisar primero sus conteos.
- Para arrancar el piloto con la base limpia, el vigente es
  `limpiar_todo.sql` (rehecho el 27-sep y el 6-oct; ver §12.15): lo de
  arriba es historia.

### 12.7. Actualización del 10–11-sep-2026: catálogo Digital, pauta y despliegue

- Nueva incidencia ya separa el catálogo por `tipo_medio`: Digital usa
  `arbol_digital.incidencia`; Impreso usa `catalogo_incidencias`. En Ecovallas
  y Biobox la decisión se toma por cara seleccionada, no por el nombre de la
  unidad. El técnico de Digital continúa reparando con el árbol técnico.
- La campana de Nueva incidencia se obtiene de `qtm_pautas` por cara y por la
  ventana de catorcenas anterior, actual y siguiente; al cambiar de sección se
  limpia el buscador y al accionar una notificación se marca como atendida.
  `qtm_pautas_lectura.sql` documenta el diagnóstico de esa fuente.
- El técnico puede quitar evidencia de reparación antes de mandar a validar.
- La PWA consulta `version.json` al volver a primer plano y muestra un botón de
  actualización si Vercel publicó una versión nueva. Esto evita abrir una
  notificación con JavaScript obsoleto.
- Al iniciar en Windows o macOS, ejecutar `git fetch origin` y comparar
  `HEAD` con `origin/main`. Al 11-sep-2026 ambos apuntan a `1ceeb7d`, sin
  cambios locales; el repositorio está alineado con GitHub.

### 12.8. Actualización del 14–17-sep-2026: campaña por cara, chat y nombres

Todo salió de las pruebas de campo de Erik (línea Windows, commits
`64d2f49` → `1daa96b`):

- **Campaña POR CARA** (`64d2f49`): refina lo del 11-sep — ya no hay un solo
  desplegable por partida; cada cara marcada se prellena sola con su campaña
  vigente HOY y cada fila guarda la suya. Detalle completo en §4.1
  ("Campaña POR CARA").
- **Chat** (`4563bc7`, `a4779b5`): el autor puede EDITAR su mensaje 15 minutos
  (como WhatsApp) mientras la incidencia siga abierta; la burbuja marca
  "(editado)", el trigger `msg_marca_edicion` guarda `editado_en` y el texto
  ORIGINAL (auditoría — el cliente no puede pisarlos), la edición llega en
  vivo por Realtime de UPDATE y borrar sigue prohibido. Requiere
  `chat_editar_mensajes.sql`. Además: **buscador** del hilo (texto y autor,
  sin acentos) y retención de archivos a **30 días** desde la subida aunque
  la incidencia cierre (antes: 2 días tras el cierre; válvula de 60 días se
  queda) — `chat_retencion_30_dias.sql`, que incluye el monitor de "peso
  vivo" contra el 1 GB del plan gratis: el riesgo son los videos (50 MB
  c/u); si se acerca a ~700 MB, bajar la retención solo de videos.
- **Visor de archivos** (`a4779b5`): las miniaturas de `SubirArchivos` se
  abren a pantalla completa (video reproducible) para revisar la toma ANTES
  de mandarla. Aplica a todos los modales que suben archivos.
- **GPS con instrucciones** (`a4779b5`): `explicarErrorGps()` en
  `plataforma.ts` — el caso Brayan: GPS del teléfono encendido pero permiso
  del NAVEGADOR bloqueado ("User denied"), que no se puede volver a pedir
  desde la app. El mensaje ahora da los pasos exactos por plataforma
  (iPhone: Ajustes → Privacidad → Localización → Safari; Android: candado en
  Chrome → Permisos, o Ajustes → Apps si es la PWA instalada), y distingue
  origen inseguro, sin señal y timeout. Se usa en "Sitios cerca de mí" y en
  la revisión de Biobox.
- **Nombres de pantallas Ecovallas** (`1daa96b`, ✅ verificado en vivo):
  detalle en §4.1 ("Nombres de pantalla") y `nombres_pantallas.sql`.
- **El técnico borra SUS fotos en RepararModal** (`f729911`): 🗑 bajo cada
  miniatura propia antes de mandar a reparar; espeja `ev_del` y verifica la
  negación silenciosa de RLS (0 filas). Vale igual en Fijación Externa (modal
  compartido).
- **Campana y buscador** (`6483e5f`): accionar una incidencia (validar,
  reparar, rechazar, decidir reasignación) marca leídos sus avisos — la
  campana no sigue anunciando lo ya hecho (el chat NO se toca: se marca al
  abrir el chat); y cambiar de sección limpia el buscador (el folio fijado
  por una notificación se quedaba filtrando la otra pestaña).
- **Biobox causas/prioridades por punto**: aplicado y verificado el
  18-sep-2026 (detalle en §9.1 y `biobox_causas.sql`). Sigue en curso la
  conexión INVERSA con Mario (exponerle `incidencias` por FDW para que su
  sistema asigne cuadrilla — diseñar vista/RPC acotada, no tabla completa).
- **Documentación para dirección**: `RESUMEN-DIRECCION.md` (18-sep-2026) —
  el funcionamiento de la app en lenguaje de negocio, para dar contexto sin
  entrar a lo técnico. Publicado también como página para compartir por liga:
  https://claude.ai/artifact/QHahoSKBfuYLvjTf5BJtSn (privada hasta que Erik
  la comparta). Este handoff sigue siendo el documento técnico.
- Al 17-sep-2026, `main` local y `origin/main` apuntan a `1daa96b` más este
  documento; sin cambios locales fuera de él.

### 12.9. Actualización del 21–22-sep-2026: ciclo de campo de Pauta y roles separados

Dos jornadas (Mac, sesiones con Claude) que convirtieron Pauta y Monitoreo de
vista de consulta en el módulo de operación del monitorista, y separaron los
roles por trabajo. Todo desplegado y verificado por Erik en producción.

- **Reporte post-toma** (`da1f45c`): al registrar una toma, un diálogo
  discreto ofrece levantar incidencia del sitio; abre el NuevaInc de siempre
  con el sitio ligado (unidad Ecovallas) sin salir de Pauta. El guardado se
  extrajo a `lib/crearReporte.ts`, COMPARTIDO con IncidenciasView — regla de
  duplicidad, RLS silenciosa y evidencia por grupo idénticas se capture desde
  donde se capture.
- **Espec de toma** (`da1f45c`, homologada en `5ad1b68`): la vista expone
  `espec_toma`, el modal la pinta con color por regla y EXIGE el mínimo de
  fotos (distancia = 9; todo lo demás = 3; texto no reconocido = 3 en ámbar).
  Reglas por patrón en `lib/especToma.ts`.
- **Rutas asignables** (`ff02c75`): `ruta_asignaciones` + panel del
  coordinador; push "Cambio en tu ruta" al asignar y al retirar; la ruta del
  monitorista se pre-filtra con ⭐. El selector lista SOLO monitoristas
  (`fd90930`).
- **Tarjetas-filtro** (`ff02c75`, `9545bda`): Sitios/Caras/Pendientes/
  Tomadas/Comprobadas/Incidencias son botones que filtran; los conteos se
  calculan sin la dimensión propia para no ponerse en cero. La de
  Incidencias usa la RPC `estado_maquina`, y el tag por sitio abre un modal
  mínimo (nombre, área, estatus) para no reportar lo que ya existe
  (`b8bb9a4`).
- **Comprobación del coordinador** (`bb3b6f9`): `registrar_comprobacion`
  exige coordinador/manager; el botón vive DENTRO del visor de evidencia
  ("🔎 Revisar y comprobar") — no se valida sin ver las fotos. `rechazar_toma`
  regresa la toma con motivo obligatorio, notifica al monitorista
  (`pauta_toma`) y la reposición limpia el rechazo sola. La toma NUEVA avisa
  a los coordinadores (`pauta_revision`, `5ad1b68`) — vigilar el volumen.
- **Push que lleva a Pauta** (`b8bb9a4`): sw.js agrega `?ir=pauta`,
  enviar-push manda el `evento`, y App enruta campana/push a Pauta RECARGADA.
- **Rol monitorista** (`25a73e8`): solo ve Pauta, arranca ahí; el técnico ya
  no ve Pauta. **Coordinador gestiona, no repara** (`fd90930`): sin
  reparar/reasignar en Incidencias, sin Fijación Externa; migración de datos
  = quitar roles encimados en Usuarios.
- **Importadores de Rutas contextuales** (`7d23036`) y **sincronizar rutas
  desde la pauta** (`484a1f8`): la catorcena puebla `rutas_monitoreo` vía
  `sincronizar_rutas_desde_pauta` — sin segundo Excel, y los sitios quedan
  asignables.
- **Storage medido** (`8c25bb3`, resultados en §9.2): plan Free, upgrade a
  Pro acordado antes del lanzamiento (backups primero).
- Al 22-sep-2026, `main` local y `origin/main` apuntan a `b8bb9a4` más este
  documento. La Edge Function `enviar-push` está desplegada con los títulos
  `pauta_toma`/`pauta_revision` y el `evento` en el payload.

### 12.10. Bloque "antes de abrir a 300" (24-sep-2026)

Salió de una auditoría de 80 hallazgos (7 dimensiones, verificados contra el
código; ninguno refutado) y pasó DOS revisiones adversariales antes de
subirse. Supabase Pro y respaldos quedaron fuera: los ve dirección. Todo lo
de base de datos vive en `prelanzamiento_300.sql`, que se corre ANTES de
publicar este frontend (la baja de usuarios llama funciones que crea).

- **Campana** (`useNotificaciones.ts`, `versionApp.ts`): no consulta con la
  app oculta y consulta al volver a primer plano; 60 s en lugar de 25; solo
  las columnas que se pintan; no re-renderiza si nada cambió. Con 300
  usuarios eran ~24 consultas/s constantes. Versión nueva cada 15 min.
- **La recarga ya no destruye capturas** (IncidenciasView, PautaView,
  BitacoraVV): solo la PRIMERA carga pone "Cargando…"; antes toda recarga
  (↻ o un aviso nuevo) desmontaba NuevaInc/RegistrarToma con las fotos en
  memoria. Con error de red se conserva la lista y sus fotos. Como ahora se
  puede accionar mientras viaja una recarga: cada carga lleva número (la
  superada se descarta) y lo que el usuario toca en ese lapso conserva su
  versión local al fusionar (`tocadasEnCarga`); en Pauta la respuesta vieja
  se descarta y se pide otra.
- **Concurrencia en estatus** (IncidenciasView, FijacionExternaView): cada
  cambio de estatus exige el estatus que el usuario VE (`.eq('estatus', …)`)
  y, al aprobar o rechazar una reparación, que sea la MISMA (`repaired_at`).
  0 filas se explica releyendo la fila (`explicarSinCambio`): "ya la atendió
  otra persona" vs "sin permiso". Antes ganaba el último que escribía.
- **Errores visibles**: `ErrorBoundary` por módulo (la barra y el menú
  sobreviven; se limpia al cambiar de módulo, tocar un aviso o ↻) y
  `reportarError` → tabla `errores_cliente` (render, `window.error`,
  promesas y subidas fallidas). Tope por sesión, dedupe, cola de 10 que se
  reenvía al volver la red; los rechazos definitivos no se reintentan.
  Consultar como manager: `select * from errores_cliente order by creado_en desc`.
- **Egress de fotos** (`storage.ts`): toda subida lleva caché de 1 año
  (nombres únicos, sin upsert). Las fotos que pintan tarjetas generan una
  miniatura de 640 px en `…/mini/…jpg` (reporte, evidencia, reparación,
  reasignación, revisión Biobox); la tarjeta la pide y cae sola al original
  si no existe (fotos anteriores al 24-sep). La miniatura es de mejor
  esfuerzo con tope de 8 s: nunca frena el guardado.
- **Seguridad**: popups de Leaflet escapados (`escHtml`; datos de Mario y de
  KML ajenos), CSV sin inyección de fórmulas, anon sin ningún permiso en
  public (tablas, vistas y RPC SECURITY DEFINER, también las futuras),
  `app_config` cerrada, `pauta_monitoreo` solo por sus RPC. **Baja real**:
  "Dar de baja" llama `dar_baja_usuario` (roles, ficha, rutas y push fuera;
  cuenta de Auth bloqueada con `banned_until` y sesiones cerradas); volver a
  dar de alta el correo llama `reactivar_usuario`. El PASO 6 del SQL lista
  las cuentas VIVAS sin ficha — las "eliminadas" con el botón anterior, que
  siguen pudiendo usar la API.
- **Quedó para el primer mes** (auditoría): bandeja y KPIs en servidor (hoy
  truncan a 1000 en silencio), captura idempotente con reintento y borrador
  local, migraciones + staging + prueba de carga, `React.lazy` por módulo
  (bundle 1.3 MB), rutas por URL — **hecho el mismo día, ver §12.11**.
  Pendientes chicos: backfill de miniaturas para las fotos viejas (o Image
  Transformations ya en Pro), `enviar-push` con `.ilike` sin escapar
  (redeploy con Verify JWT apagado) y tope de video.

### 12.11. Bloque "primer mes" (24-sep-2026)

Cuatro frentes en paralelo, una revisión adversarial (24 hallazgos
confirmados, 6 refutados) y una segunda vuelta que verificó cada corrección.
Lo único de base es `primer_mes.sql` (fotos de tarjeta; aplicado y
verificado el 24-sep). Si faltara la función, la app cae a la consulta
anterior.

- **Datos completos** (IncidenciasView, IndicadoresView): lo ABIERTO
  (todo menos `cerrada`/`no_reparado`) se trae completo, paginado de 1000 en
  1000 — la bandeja y el globito ya no pierden trabajo viejo. De lo terminal
  se traen las 1000 más recientes; si hay más, un aviso lo dice y el filtro
  «Desde» trae lo anterior del servidor (solo en vistas que muestran
  cerradas: Incidencias, bandeja del reportante, manager/coordinador/viewer;
  la ampliación se suelta sola al quitar «Desde»). Al unir, gana la versión
  terminal. Las tarjetas se pintan de 150 en 150 («Mostrar 150 más»); la
  enfocada desde un aviso siempre se pinta. Fotos por `fotos_tarjetas` en
  lotes de 400. **Indicadores**: selector de periodo (30 / 90 por omisión /
  365 días / todo), paginado, columnas proyectadas (`COLUMNAS_KPI`: si
  KpiView empieza a leer otra columna, agregarla ahí y en k6), nota con las
  abiertas de antes del periodo, recarga sin perder filtros y botón
  Reintentar. Indicadores solo recarga con ↻ (`recargaManual`), no con cada
  aviso: es la pestaña de inicio de casi todos.
- **Captura a prueba de mala señal** (`crearReporte`, `lib/envios.ts`,
  `lib/idb.ts`, `lib/borrador.ts`, `EnviosPendientes`): ver §4.1 «Cola de
  envíos». Contrato de `crearReporte`: filas = creado, `[]` = quedó en la
  cola del teléfono (el modal se cierra), `null` = corregir (el modal sigue).
  Choque de `record_id` ajeno (8 hex) → se regenera antes de insertar. La
  regla de duplicidad corre antes del primer insert; en diferido quita la
  partida duplicada y lo avisa. **Borrador** de NuevaInc en IndexedDB (1 s de
  pausa, y al ocultarse la app): «Tienes un reporte sin terminar — Recuperar
  / Descartar», 48 h. Vive hasta que SU envío termina o se descarta, y nunca
  se ofrece si su envío ya entró (duplicaría). El ciclo completo está en el
  encabezado de `borrador.ts`. Telemetría nueva en `errores_cliente`:
  `envios.*`, `crearReporte.ligar`.
- **Armazón** (App, `lib/cargaDiferida.ts`, ErrorBoundary): 8 módulos se
  bajan al abrirlos (index de 1,304 KB → 557 KB; xlsx 429 KB solo al
  importar/exportar, `lib/xlsxDiferido.ts`; leaflet 150 KB solo en mapas).
  IncidenciasView sigue estático. Si un chunk falla tras un despliegue, se
  reintenta y recarga UNA vez, solo si ese módulo está en pantalla y no hay
  envíos en riesgo; a los 15 s de «Cargando…» sale «Tarda más de lo normal».
  **Rutas por URL**: `/pendientes`, `/incidencias`, `/indicadores`, `/pauta`,
  `/bitacora-vv`, `/fijacion-externa`, `/rutas`, `/biobox`,
  `/disponibilidad`, `/usuarios`; Atrás en Android regresa de pestaña (con el
  alta abierta, no la tira). `?record=` / `?ir=` del SW siguen igual.
- **Staging y carga** (sin correr nada): `GUIA-STAGING-Y-CARGA.md` (candados
  `Confirmar-Staging` / `Confirmar-Produccion` en cada bloque; el dump se
  limpia de secretos antes de versionarse), `tests/carga/k6-300.js` (300
  usuarios con el patrón real; aborta contra producción),
  `scripts/usuarios-carga.mjs` (crear/borrar usuarios de prueba en staging),
  `supabase/migrations/README.md`. `tests/carga/.usuarios.json` está en
  `.gitignore`.
- **Falta de Erik**: decidir con dirección el
  proyecto de staging; subir el límite de logins por IP de Auth (~100–150 /
  5 min) antes del arranque; probar en un iPhone real: capturar sin señal,
  cerrar la app, volver a abrir y ver que el aviso lo mande.
- **Queda abierto** (declarado): Atrás con otros modales (Reparar, Chat…)
  cambia de pestaña; tocar un push con la app abierta recarga la página
  (`sw.js` navigate) y un envío que no cupo en IndexedDB se perdería; un
  envío solo en memoria cuya respuesta se perdió puede volver a ofrecer su
  borrador; paginación por offset puede saltar una fila con >1000 abiertas.

### 12.12. Modo sin señal (24-sep-2026)

Lo pidió Erik tras probar en iPhone: la captura en cola ya funcionaba, pero
sin señal el buscador de sitios no enseñaba inventario, validar y reparar
daban "Load failed" y, si iOS cerraba la PWA, no volvía a abrir. Salió de una
lectura del código en 4 frentes, 5 frentes de implementación, una revisión
adversarial (34 hallazgos confirmados, ninguno alto) y una vuelta de
correcciones con verificador por grupo. **No hay SQL.**

- **Abrir sin señal** (`public/sw.js`, `vite.config.ts`): el SW ahora SÍ
  guarda el armazón. El build inyecta la lista de precarga en `dist/sw.js`
  (`self.__PRECACHE__`); el núcleo se precarga estricto y los módulos en
  "lo que se pueda" (xlsx no). Navegación = **red primero** con tope de 4 s
  (con red siempre abre la versión nueva; la copia es solo respaldo);
  `/assets` caché primero; nunca se guarda un 404; `version.json`, Supabase,
  OSM y Google no pasan por el SW. Se conservan la caché actual y la
  anterior. "Actualizar ahora" navega sin tope. **Interruptor**: variable
  de build `SW_SIN_CACHE=1` en Vercel + redeploy (con commit) deja el SW
  como antes (solo push) y borra sus cachés. Tras cada despliegue, cada
  teléfono debe abrir la app una vez con señal para precargar.
- **Sesión y roles sin red** (`App.tsx`): si `getSession` falla por red y hay
  sesión guardada (`sb-<ref>-auth-token`), entra con ella "sin verificar";
  roles en `localStorage` (`gpovallas_roles:<email>`); franja "📴 Sin
  señal"; Salir funciona sin red (borra la sesión local y la lista guardada;
  la cola se queda y sale al volver a entrar con esa cuenta). La campana no
  sondea sin red.
- **Datos en el teléfono** (`lib/datosLocales.ts`, base IndexedDB
  `gpo-datos`): inventario de las unidades del usuario, catálogo, árbol
  Digital, nombres de pantalla, catorcenas, qtm_pautas (ventana) y la última
  lista de incidencias por usuario. Se refresca con red y sesión real (cada
  12 h; pautas cada 6 h) y NUNCA se reemplaza con datos pedidos sin sesión
  (al volver la señal hay ~60 s en que las peticiones salen como anon).
  `redOLocal`: red con tope corto si hay copia; sin copia espera a la red
  (~20 s). El buscador de NuevaInc responde al instante desde la copia y
  agrega al final lo que llegue de la red. Corrección, Reasignar, Evidencia y
  Editar dicen "Necesitas señal" en vez de errores crudos (no van en cola).
- **Validar y reparar en cola** (`lib/acciones.ts`, base `gpo-acciones`):
  validar, aprobar/rechazar reparación, prevalidar, descartar y reparación con
  fotos. Se guarda en el teléfono ANTES de mandar; precondiciones de estatus,
  `repaired_at` y `validator_at` (si otra persona ya la atendió, NO se pisa:
  se avisa); reconciliación releyendo la fila; fotos con nombre por huella
  del contenido (reintentar no duplica evidencia); guardia de sesión real y
  del DUEÑO antes de cada paso (también en la cola de reportes: antes, una
  subida en la ventana sin sesión se marcaba fallida para siempre). Las
  tarjetas con algo en cola llevan "⏳ En cola" y no regresan a su estado
  viejo al recargar. `EnviosPendientes` muestra y manda las dos colas.
- **Reparar** (`RepararModal`): las fotos ya NO se suben al elegirlas; se
  guardan en el teléfono al momento (`lib/borradorReparacion.ts`, prefijo
  `r:`) y se recuperan si iOS recarga la app al volver de la cámara; 🗑 las
  quita antes de guardar. Se suben al tocar Guardar (con progreso).
- **Regla IndexedDB**: `gpo-capturas` se queda en **v1** y no se le agregan
  almacenes (así, revertir en Vercel a un build anterior no deja sin cola de
  reportes ni borrador). Lo nuevo va en `gpo-datos` y `gpo-acciones`.
- **Resuelto el 8-oct-2026** (Erik: "arregla lo de Fijación Externa y
  Pauta"): `usuario_roles` ya se consulta con `medio`, y el rol del módulo
  tiene que estar en una fila de Ecovallas Impreso
  (`abreModuloEcovallasImpreso` en `lib/helpers.ts`, ver §12.4).
- **Queda abierto**: una acción que termina en segundo plano con Incidencias
  cerrada no actualiza la lista guardada hasta la siguiente carga con red;
  con el árbol Digital en copia pero sin filas para esa incidencia, Guardar
  puede esperar hasta 20 s; falta la prueba en un iPhone real con el SW
  activo (el navegador de pruebas no registra service workers).

**Congelamiento sin señal y blindaje (24-sep, commits `adbc8a2` + siguiente).**
Erik lo cachó en su iPhone: sin señal, "+ Nueva" congelaba la app entera (ni
menú, ni ↻, ni la vuelta de la señal). Causa, reproducida contra un Supabase
falso con toques reales: un ciclo infinito de renders en NuevaInc (un efecto
dependía del OBJETO `deCopia`, que React reconstruía en cada render al
mezclar prioridades del toque y de un efecto, y la lectura local se cumplía
en microtareas dentro del mismo toque). Blindaje:
- **Reglas** para todo código nuevo: ningún efecto depende de un objeto o
  arreglo de estado armado con un updater (usar una clave de texto); todo
  setState tras una lectura local compara antes con un ref; las lecturas de
  `datosLocales` ceden una macrotarea antes de entregar; ningún await sin
  tope en rutas de interfaz; ningún modal sin salida mientras espera (Cancelar
  solo pide confirmar si hay un guardado en curso, y el guardado tardío ya no
  cierra un modal nuevo); las pruebas "sin señal" se hacen con toques reales,
  nunca `el.click()` (así no se reproduce).
- **Vigía** (`lib/vigia.ts`): si un componente vigilado se redibuja sin
  soltar el hilo (>400 renders y >1.5 s, o >60 y >4 s), lanza `AppPasmada`
  y el ErrorBoundary desmonta el módulo con "Recargar la app" en vez de dejar
  todo congelado. Solo en componentes DENTRO del ErrorBoundary.
- **Sesión**: `/auth/v1/token` con tope (15 s; 25 s si el anterior venció),
  el resto de auth sin tope; ↻/online/volver al frente olvidan una falla de
  transporte guardada (a lo más cada 20 s) para renovar en segundos y no en un
  minuto (`tests/authInterno.test.mjs` truena si auth-js cambia ese campo
  interno). **Erik:** subir en Supabase → Auth el "Refresh token reuse
  interval" a 60 s: con red muy lenta, un reintento después de un tope podría
  llegar fuera de los 10 s por omisión y cerrar la sesión.
- IndexedDB: la apertura colgada se rearma a los 30 s y una transacción
  vencida suelta su conexión; candados y SW con tope.

### 12.13. Tema claro y oscuro (24-sep-2026)

Lo pidió Erik para los operadores en exteriores (el tema oscuro se lee mal al
sol). **Automático por omisión** (sigue la apariencia del teléfono; en iPhone
con apariencia automática, claro de día y oscuro de noche) + selector
**Automático / Claro / Oscuro** en el menú del avatar ("Apariencia"),
guardado en el teléfono (`gpovallas_tema`).
- **Mecanismo:** `data-tema` en `<html>` (sin atributo = Automático, manda el
  `@media`), puesto por un script en línea en `index.html` ANTES del primer
  pintado (sin parpadeo) y por `lib/tema.ts`. El tema vive en el CSS, no en
  estado de React: cambiarlo no re-renderiza la app.
- **Paleta clara "para sol"** en `index.css` (las dos copias, `@media` y
  `[data-tema="claro"]`, deben quedar idénticas): texto casi negro sobre
  blanco, bordes marcados, colores de estatus oscurecidos (el ámbar y el verde
  de antes daban 2.1-2.3:1 sobre blanco; ahora todos ≥ 4.5). El oscuro quedó
  igual al de antes (comparado pixel por pixel).
- **Colores de estatus:** se PINTAN con `lib/tonos.ts` (`pintar`,
  `colorTono`, `fondoTono`…) y variables `--st-*`; la LÓGICA sigue comparando
  los hex de siempre (`EST_COLOR`, `slaInfo`). `EST_TONO` se deriva de
  `EST_COLOR`. Nunca uses `var(--…)` donde no es CSS (Leaflet, canvas,
  atributos SVG). Colores nuevos: variable con pareja clara y oscura.
- **iPhone:** la barra de estado sigue `black-translucent`; en claro una
  franja oscura (`--franja-estado`) detrás del reloj lo mantiene legible. El
  arranque (manifest `background_color`) es oscuro fijo: un instante oscuro al
  abrir en claro. La barra de Android sigue naranja en los dos temas.
- **QA:** 67 pantallas por tema contra un Supabase falso, con escaneo de
  contraste texto por texto; en claro, 0 textos bajo el mínimo en lo revisado.
  Quedan en el OSCURO algunos contrastes bajos que ya existían (avatar, botón
  rojo, "No reparado", "Fuera de línea"): cambiarlos altera colores de marca,
  decisión de Erik. Falta verlo en un iPhone real al sol.

### 12.14. Rutas de Monitoreo automatizadas (5-oct-2026)

Lo pidió Erik: armar rutas desde el inventario, elegir la dirección al
importar, asignar monitoristas desde Rutas y que el monitorista registre su
recorrido. Decisiones de Erik que mandan:
- **Ecovallas Impreso:** las rutas salen de la PAUTA (Pauta → Sincronizar
  rutas); ahí no se arman a mano. El armado es para Ecovallas Digital
  (pantallas), Biobox (por medio, como siempre) y Vía Verde (columnas y
  pórticos JUNTOS: todos son Digital).
- **Sitio en otra ruta:** se mueve solo con confirmación (dice de cuál sale);
  nunca entre unidades/medios distintos (eso lo impide la base).
- **Dirección:** nadie la corrige en campo. Al importar el Excel de rutas se
  elige QTM o la del archivo (global + por sitio; al reimportar arranca con
  lo que cada sitio ya tenía). Con QTM la dirección sigue viva. Las
  incidencias llevan la ELEGIDA, salvo Ecovallas Impreso, que lleva la de QTM
  (su "archivo" es la pauta, que cambia cada catorcena).
- **Asignar:** solo monitoristas con la unidad de la ruta (sin unidad =
  todas); lo hace cumplir un trigger, también desde Pauta.
- **Mis rutas** (monitorista; no Ecovallas Impreso, que vive en Pauta):
  paradas en orden con mapa, línea y números, 🧭 Ir, guía de Google Maps,
  "Marcar visita" (foto obligatoria, GPS si se puede, hora del toque) que
  funciona SIN SEÑAL (cola en IndexedDB `gpo-visitas`, `lib/visitas.ts`, llave
  idempotente `cliente_id`) y "Levantar incidencia" con el sitio y la
  dirección puestos. El monitorista NO usa el módulo Biobox: sus rutas Biobox
  salen aquí. Una visita hecha sin señal se acepta si la ruta era suya en ese
  momento, aunque al llegar ya se la hayan quitado (historial de
  asignaciones, `puede_registrar_visita`).
- **Avance:** el coordinador ve visitas por catorcena en el detalle de la
  ruta (cuenta la última visita de cada parada).
- **KML/Excel de operación de Biobox con "quitar faltantes":** no borra lo
  armado en la app (`origen = 'app'`).

Código: `src/modules/rutas/` (ArmarRutaModal, ImportarRutasArchivoModal,
AsignarMonitoristas, AvanceVisitas, rutasComun), `src/modules/mis-rutas/`,
`lib/visitas.ts`, copias nuevas en `datosLocales` (mis rutas y direcciones
elegidas). Fotos de visita en `evidencias/rutas/<site_id>/…` (ojo:
`limpiar_todo.sql` las trataría como fotos de incidencias).
**Para operar:** al 5-oct no había monitoristas con unidad
(`monitoristas_por_unidad` en 0): darles el rol con su unidad en Usuarios
antes de asignar ("Vía Verde" con acento). Falta probar en iPhone real.

**Menú inferior encima del mapa en iPhone (5-oct-2026).** En la app
instalada (iOS 27), al pasar en Rutas de Ecovallas (muchas rutas) a Vía Verde
(una), el menú inferior quedaba ~157 pt arriba del borde, sobre el mapa, y la
barra de arriba desaparecía. Medido sobre la captura: los dos estaban justo
donde estarían con scroll 0 mientras la página estaba ~150 abajo. iOS 26/27
pierde la cuenta del scroll de la página cuando el documento cambia miles de
px de alto (familia WebKit 297779 / 312149, foros de Apple 800154 y 800125;
Apple lo pasó a un componente del sistema). Chrome no lo reproduce.
- NO sirvieron: `1652b24` (mover 1 px y regresar: WebKit junta las dos
  llamadas), `b494e1a` (no desmontar el `<select>` al recargar; queda como
  mejora: Rutas, Pauta y Fijación atenúan lo anterior con `.recargando` en
  vez de "Cargando…"), `ccf90f0` (unidad y medio como botones `.rt-segmento`
  en vez de `<select>`; quedan, pero el select no era el disparador).
- Cuarto intento: cambiar de unidad o medio **sube primero la página** y
  cambia el contenido dos cuadros después (el mismo remedio de `84cfe3f` al
  cambiar de módulo). El botón 🧩 Paradas usa el segmento de cada ruta, así
  las tarjetas viejas no crecen al tocar. En iOS, `overflow-anchor:none`
  (iOS 27 estrena el anclaje de scroll). Leaflet sin manejo de teclado en
  táctil (hacía `window.scrollTo` en cada toque al mapa).
- **Armazón de app** (`lib/armazon.ts` + bloque al final de `index.css`),
  APAGADO para todos: en un teléfono que lo pide, la página ya no se
  desplaza; barra y menú son piezas de una columna y solo `.main` tiene
  scroll (no queda scroll de página que iOS pueda perder). Si el cuarto
  intento no basta y el armazón sí, dejarlo para todos: invertir
  `armazonPedido()` (`!== '0'`), luego quitar la bandera, el parche de
  `window.scrollTo` (cambiar `App.tsx` "arranca arriba" por `.main`) y las
  reglas viejas de `.side` fija / `.main` 116px.
- **Diagnóstico escondido** (`lib/diagPantalla.ts`): 5 toques seguidos al
  logo muestran medidas (ventana, pantalla, ventana de lo fijo, visible,
  desfase, hueco, scroll, qué recibe un toque abajo, foco, armazón) y una
  bitácora; trae el botón para prender/apagar el armazón en ese teléfono.
  Prenderlo ANTES de reproducir; dura 24 h. El comentario del archivo dice
  cómo leer la captura.
- **Confirmado por Erik en su iPhone** (5-oct-2026). El remedio quedó como
  función compartida, `lib/subirAntes.ts`, que solo actúa en iPhone/iPad
  (en Android y computadora la página no se mueve): `subirYLuego(fn, clave)`
  sube y aplica (Pauta: catorcena, ruta, prefiltro de la ruta asignada y la
  llegada de otra catorcena; Fijación: estado y la llegada de otro estado);
  `subirYRegresar(fn)` sube, aplica y regresa a donde estaba (campañas y
  tarjetas de avance de Pauta, que se tocan varias veces seguidas). Erik
  probó Pauta y Fijación en su iPhone el mismo día: funcionan bien.
- **Regla:** antes de cambiar mucho el alto de la página por una acción del
  usuario, usar `subirYLuego` (o hacerlo en un contenedor propio). En
  pantallas con mapa, preferir botones a `<select>` cuando son pocas
  opciones.
- **Menú que se movía con el contenido en TODOS los módulos** (visto el
  5-oct-2026 en un video desde el iPhone de Erik): **resuelto**. Lo arregló
  una sesión de Claude en la Mac pocos días después y Erik lo confirmó el
  8-oct-2026. Esa sesión no dejó nota propia aquí; lo más cercano es el
  rediseño "Precisión" del 6-oct-2026 (§12.0: menú 4 + Más, ventanas
  centradas y `lib/toqueFantasma.ts`). Ya no hace falta provocarlo. El
  diagnóstico escondido sigue disponible. El armazón sigue apagado y se puede
  quitar si no hizo falta (propuesta: hacia el 19-oct-2026).

### 12.15. Incidencias, chat, MKT y Biobox (23-sep → 6-oct-2026)

Trabajo hecho desde la Mac de Erik (con Claude). Todo publicado en `main`
salvo lo que se diga; pendientes en §9.1.

- **Chat estilo WhatsApp** (`ChatModal.tsx`; migración
  `20260925065305_chat_respuestas_lecturas`): abre en el último mensaje y lo
  sigue solo si se está al final (si se sube a leer sale el botón de bajar
  con contador); ↩︎ responder con cita (`mensajes.responde_a`); edición
  DENTRO de la burbuja; ✓/✓✓ y "Visto: X hace N min" (tabla `chat_lecturas`,
  la escribe SOLO la RPC `marcar_chat_leido`; se marca solo con lo último a
  la vista, sin búsqueda, con la app visible); hilo compacto (más de 30
  mensajes abre con 20, "Ver 20 más"); fotos con su proporción
  (`chat_adjuntos.ancho/alto`). Copia sin señal de cada chat ABIERTO
  (`lib/chatLocal.ts`, IndexedDB, 150 mensajes y 60 chats, se borra al
  Salir; no se precargan chats no abiertos). Sin señal dice qué pasó en vez
  de "TypeError: Failed to fetch".
- **Previa de videos** (migración `20260925165706_fotos_tarjetas_video`): al
  subir un video se guarda un cuadro JPEG en `mini/` (`storage.ts
  cuadroDeVideo`, en los 5 flujos de subida); `fotos_tarjetas` devuelve
  `reporte_video`/`reparacion_video` cuando la etapa no tiene foto;
  `components/PreviaVideo`. En el chat no se guardan cuadros (la burbuja usa
  `src#t=0.1`).
- **Catálogo de Biobox** (`lib/catalogo.ts → catalogoBiobox`): en Biobox y
  Biobox Perú la máquina es UN mueble para la cara digital y la impresa, así
  que la lista es la misma en las dos: árbol Digital + catálogo del mueble
  SIN sus filas Digital, una vez por falla (si un nombre del árbol está en
  el catálogo con otra área, sale con el texto y el área del catálogo, que
  es lo que levanta la revisión). Fuera de Biobox la cara digital es SOLO
  árbol (decisión firme de Erik, 23-sep: la unión metía ruido de MKT,
  Implementaciones…). Diagnóstico de solo lectura:
  `diagnostico_catalogo_biobox.sql`.
- **Búsqueda de sitio por nombre** (NuevaInc y EditModal;
  `datosLocales.buscarSitiosEnRed` / `buscarSitiosLocal`): por clave o por el
  nombre de la máquina (Biobox: `site_legacy_id`) o de la pantalla
  (Ecovallas: `nombres_pantallas`), sin acentos, con y sin señal. Sin
  leyendas nuevas a propósito (Erik avisa a la gente). La lista de
  incidencias también busca en `clave_sitio`, `clave_medio` y
  `nombre_biobox`, por fragmentos ("eva 03").
- **Área que reporta** (`helpers.departamentosDelUsuario` → `misDep[0]`):
  la de pertenencia, con MKT primero si la tiene en cualquier fila. Antes era
  "la primera fila de rol" y lo de MKT salía con otra área (no aparecía en
  el filtro "Reporta"). Migración de datos
  `20260928001429_area_reportante_mkt`: las de formulario MKT se reconocen
  porque traen `contacto_correo` o `via_reporte`.
- **Indicadores**: "Usuarios que reportan" (`captured_by`), "Usuarios que
  más reportan (correo, MKT)" (`contacto_correo`, el solicitante) y "Vía de
  reporte (MKT)" (`via_reporte`); las dos de MKT se ocultan sin datos. Toda
  columna que lea `KpiView` va también en `COLUMNAS_KPI` de
  `IndicadoresView` (si falta, sale en 0 sin aviso).
- **MKT al capturar** (solo MKT, `esMKT`): evidencia opcional; en Biobox,
  "Sin máquina" (ícono `MapPinOff`): se guarda con `clave_sitio =
  'SIN-MAQUINA'` (`CLAVE_SIN_MAQUINA`, constants.ts) y SIN `clave_medio`
  (la regla de duplicados no la empata con nada). `RepararModal` obliga a
  elegir la máquina (búsqueda por clave o nombre + cara) y la guarda con la
  reparación (`DatosReparacion.ubicacion` → patch en
  `IncidenciasView.guardarReparacion`).
- **Versión nueva y roles en vivo**: `versionApp.vigilarNuevaVersion`
  revisa al arrancar, al volver a primer plano, al enfocar la ventana, al
  volver la red, con ↻ (`revisarVersionAhora`) y cada 10 min (pausa de 30 s
  que solo cuenta si hubo respuesta; un reintento a los 15 s).
  `App.refrescarRoles(forzar)`: ↻ siempre, foco/primer plano (máx. 1 por
  minuto) y cada 10 min. Antes los roles solo se re-pedían al renovarse el
  token. Al cambiar un rol en Usuarios: agregar el nuevo ANTES de quitar el
  viejo.
- **Limpieza para el piloto** (`limpiar_todo.sql`,
  `revisar_tras_limpieza.sql`, `scripts/limpiar-storage.mjs`): vacía 20
  tablas operativas (incidencias y sus hijas, chat y lecturas, revisiones,
  avance de pauta, bitácora VV, asignaciones de ruta, visitas e historial,
  errores) con un TRUNCATE sin cascade (no dispara pushes ni historiales),
  regresa los folios a 00001 (`folio_counters`), y deja para el script todo
  el bucket menos `fijacion-externa/` (base de Mario). Candado `BORRAR
  AAAA-MM-DD` que caduca al día siguiente; cada paso que escribe es UN
  bloque `do` (el SQL Editor no garantiza la misma conexión entre
  sentencias). La hora queda en `app_config.limpieza_piloto` y
  `revisar_tras_limpieza.sql` caza reportes de prueba que revivan de la cola
  de un teléfono. **NO correrlo hasta la víspera del piloto**, siguiendo el
  protocolo de su encabezado (vaciar las colas de envíos en cada equipo y
  cuenta, cerrar pestañas).
- **Limpieza para el piloto APLICADA el 14-oct-2026 a las 16:33** (Erik
  confirmó que todo era de prueba). Se vaciaron 88 incidencias con su chat
  y avisos, 4 revisiones de Biobox, 3 tomas de pauta, la bitácora VV
  (5 campañas, 64 pautas, 3 artes), 1 asignación y 1 visita de ruta, y 256
  archivos del bucket; todos los folios quedaron en 1. Se conservó intacto lo
  de la lista "no se toca" (inventario 3,861, roles 49, paradas 611, pauta
  1,196, push 30, catálogo 680). **Ya no se vuelve a correr**: desde ese día
  los datos son reales. Lecciones:
  - Cada paso va SOLO en el SQL Editor. Correr el archivo completo lo hace
    una sola transacción: el PASO 5 truena (aún no corre el script de
    Storage) y deshace también el PASO 2. Pasó así la primera vez; no se
    perdió nada y se repitió el PASO 2 solo.
  - `scripts/limpiar-storage.mjs` se corre en una ventana de PowerShell
    normal, con `$env:SUPABASE_SERVICE_ROLE_KEY = Read-Host "…"` para que la
    llave no quede en el historial; tras mostrar cuántos archivos van, se
    queda esperando que se escriba BORRAR.
- **Contador de la lista** (Incidencias y Mis pendientes, 6-oct): arriba de
  las tarjetas dice "74 incidencias" y, con filtros o búsqueda, "12 de 74".
  La línea del historial dice "se cargaron" (es lo cargado, no lo filtrado).
  La tabla ya traía su propio conteo. El número del menú sigue siendo el de
  pendientes, sin filtros.
- **Adicional y Puerta** (6-oct; migración
  `20261006195659_lado_adicional_puerta`): si la incidencia elegida dice
  "Adicional" o "Puerta" (`catalogo.elementoDeIncidencia`, sin acentos), en
  "Medios afectados" las caras quedan en gris y sale marcada la opción
  Adicional/Puerta. Se guarda UNA fila con `lado = 'Adicional'|'Puerta'`
  (es la "cara afectada"; no pide Norte/Sur). En sitio de UNA cara (todos
  los Biobox) conserva su `clave_medio`, para que la regla de duplicados la
  cruce con lo que levanta la revisión de Biobox; en sitio de varias va sin
  `clave_medio` y medio/mueble salen de las caras del mueble de la entrada
  elegida (`catalogo.ubicacionSinCara`: en los 75 sitios mixtos de Ecovallas
  el mueble separa Digital de Fijas, y de él sale el folio EVD/EV).
  Duplicados (`duplicados.esDeElemento`): mismo sitio + incidencia + unidad
  (+ medio si ambas lo traen), con o sin cara; "Sin máquina" no se compara.
  EditModal no pide cara para estas; CorreccionModal y la reasignación
  aprobada mueven el `lado` al entrar o salir de Adicional/Puerta
  (`catalogo.ladoAlReclasificar`; al salir queda vacío).
- **Pruebas**: `node --test tests/*.test.mjs` (32 en verde al 6-oct):
  `catalogoBiobox`, `duplicadosElemento`, `departamentos`, `versionApp`,
  `maquinasBiobox`, `authInterno`.
- **Rediseño Precisión (6-oct)**: verificado sobre lo anterior (compila, 24
  pruebas, y en pantalla NuevaInc de Biobox como MKT, Reparar "Sin máquina"
  en oscuro e Indicadores). El emoji ❔ de "Sin máquina" que quedaba se
  cambió por el ícono `MapPinOff`. Una revisión del rediseño encontró 5
  detalles y se corrigieron: textos de alert/confirm que perdieron el ↻ y
  el ✏️ al quitar emojis (en texto plano no hay ícono: van escritos, "↻
  (Recargar)"); el ✕ tapaba el aviso de borrador que va antes del título en
  NuevaInc (regla `.modal-cerrar+.banner` en precision.css); BotonPush e
  IrAqui leían `className.includes('overlay')`, que truena si el toque cae
  en un `<svg>` (ahora `e.target === e.currentTarget`); y en Fijación el
  ícono de Campaña quedaba en otro renglón (`.inc .meta` es columna: el
  contenido va en un `<span>`). Si al bajar `main` falla el build por
  `lucide-react`, correr `npm install` (es dependencia nueva del rediseño).

### 12.16. Acceso, alta de usuarios y correo (21-oct-2026)

Commits `66d9139` y `a92ea52`.

- **Pantalla de inicio** (`Login` en App.tsx): la línea "O continúa con" y
  los botones pasaron de estilos en línea a clases (`.login-separador`,
  `.login-google`, `.login-olvide`, `.login-card .btn` en index.css). Debajo
  de la tarjeta va "© <año> GPO VALLAS. Todos los derechos reservados."
  (`.login-legal`; el año sale de `new Date()`). `.login` ahora es columna.
- **Errores de Auth en español** (`src/lib/erroresAcceso.ts`, prueba en
  `tests/erroresAcceso.test.mjs`):
  - `errorAccesoEnEspanol` traduce por `error.code` (invalid_credentials,
    email_not_confirmed, user_banned, over_email_send_rate_limit,
    same_password, weak_password…) y, si no viene, por el texto. Lo que no
    reconoce sale como llegó, para no esconder la causa. Se usa en el login,
    Google, «Olvidé mi contraseña» y `UpdatePassword`.
  - `errorEnlaceCorreo`: un enlace de correo vencido o ya usado regresa con
    el error en el hash (`#error_code=otp_expired…`); el login lo explica y
    limpia la URL con `history.replaceState`.
  - **Ojo con auth-js ≥ 2.10x:** un 500 de Auth llega como
    `AuthRetryableFetchError`, igual que la falta de red, y `pareceSinRed`
    lo tomaba como "Necesitas señal" (pasó cuando el SMTP rechazaba el
    correo). En el login se usa `sinSenalAlEntrar` = `pareceSinRed` y no
    `respondioElServidor` (status 500/501). El resto de la app no cambió.
- **Alta de usuarios sin la invitación de Supabase.** "Send invitation"
  llegaba en inglés, con un enlace de Supabase en vez del de la app, y la app
  no tiene pantalla para crear contraseña al llegar por invitación (solo
  `PASSWORD_RECOVERY` lleva a `UpdatePassword`). Ahora:
  1. La cuenta se crea en Authentication → Users → Add user → **Create new
     user** con «Auto Confirm User» (no manda correo).
  2. En Usuarios se agrega y se le asigna rol.
  3. En su tarjeta, **Mensaje de bienvenida** (`mensajeBienvenida` en
     `modules/usuarios/UsuariosView.tsx`) copia al portapapeles un texto con
     el link de la app (`window.location.origin`), "Continuar con Google"
     con su correo, «Olvidé mi contraseña» como alternativa y cómo
     agregarla a inicio en iPhone. Si no tiene roles, lo avisa junto al
     botón. Si `navigator.clipboard` falla, copia con un textarea oculto.
- **Correos de Auth por SMTP propio.** Supabase no deja cambiar plantillas
  ni asunto sin SMTP propio, y su correo de fábrica tiene un tope muy bajo.
  Se configuró en Authentication → Emails → SMTP Settings con un buzón de
  Google Workspace de la empresa y una **contraseña de aplicación** (requiere
  verificación en dos pasos en ese buzón), `smtp.gmail.com`, puerto 587.
  Gmail permite ~2,000 correos al día por cuenta. Un `535 Username and
  Password not accepted` en los registros de Auth significa usuario o
  contraseña de aplicación equivocados.
  - Plantilla de "Reset password" en
    `supabase/plantillas-correo/restablecer-contrasena.html` (el asunto va
    en su comentario). Se pega a mano en Templates; también en staging.
  - Al pasar a SMTP propio, el límite de correos de Auth quedó en 30 por
    hora: subirlo (Authentication → Rate Limits) antes del arranque.
- **Diagnóstico:** el error real de un inicio de sesión o de un correo está
  en los registros de Auth de Supabase (Logs → Auth), no en lo que muestra
  la app.

### 12.17. Menciones en el chat y limpieza de Supabase (4–11-nov-2026)

Commits `83adcba`, `d081a4d`, `852ca89` y `843a04c`.

- **Menciones con @ en el chat de incidencias** (pedido de los usuarios):
  - Al escribir `@` en `ChatModal` sale una lista para elegir.
    - La lista viene de la RPC `chat_mencionables(record_id)`: personas con
      algún rol en la unidad del folio (menos Consulta) y áreas con técnicos.
    - Es `security definer`, porque `usuario_roles` solo se deja leer a uno
      mismo.
    - Solo la pide quien tiene rol en esa unidad (o sin unidad), quien
      capturó el folio o quien ya fue mencionado.
  - La lógica del texto vive en `src/lib/menciones.ts`, con prueba en
    `tests/menciones.test.mjs`: detectar el @, filtrar, insertar el nombre y
    resaltarlo en la burbuja.
  - La app manda `mensajes.menciones` (jsonb), solo cuando hay menciones.
  - **La base decide quién queda mencionado** en `notificar_chat`:
    - valida cada mención (misma unidad con `lower() = lower()`, área por
      igualdad, máximo 20; un folio sin unidad no admite menciones);
    - guarda a los mencionados en `chat_menciones`, uno por folio;
    - les manda un aviso `chat` "📣 Te mencionaron" (o "Mencionaron a
      <área>") en vez del aviso normal de ese mensaje.
  - **El mencionado ve el folio y escribe hasta que se cierre:** se
    ampliaron `inc_sel_participante_chat` y `msg_ins`. También recibe los
    mensajes que sigan (desde el 11-nov-2026, solo la mención directa; un
    @área avisa en ese mensaje y ya no deja a sus técnicos en el hilo, ver
    §12.18). Al editar un mensaje no cambian sus menciones
    (`msg_marca_edicion`).
  - Migraciones `20261104162839_chat_menciones` y
    `20261104173854_chat_menciones_unidad_exacta`. La segunda cambió el
    `ilike` por igualdad: con un folio de unidad "%" se podía mencionar a
    cualquiera.
  - `chat_menciones` la lee cualquier usuario con sesión, igual que
    `mensajes`. Amarrarla a `incidencias` haría un ciclo de RLS con
    `inc_sel_participante_chat`.
- **Funciones de Supabase (10-nov-2026):** en producción solo quedan las dos
  del repo, `enviar-push` y `limpiar-chat`.
  - Se quitó WhatsApp: el webhook (ver §3.4), la Edge Function
    `dynamic-worker` y los secretos `TWILIO_*`.
  - Se borró `smart-handler`, la función de ejemplo de Supabase.
  - Las funciones y los secretos se borran desde el Dashboard (función →
    Settings → Delete edge function); el conector de Claude no puede.
  - Borrar un secreto sube la versión de todas las funciones.
- **`supabase/migrations/README.md`** ya no habla de una "línea base" (nunca
  se hizo) ni de staging obligatorio. Hoy cada migración la revisa
  `revisor-rls` y se aplica en producción con el sí de Erik.

### 12.18. Chat: participantes, avisos por área y celular (30-oct → 11-nov-2026)

Commits `d880a9f`, `0c73b5c`, `0f8c2c3`, `897f0c3` y `3ef506c`.

- **Quien escribió en el chat de un folio lo sigue hasta el cierre**
  (30-oct-2026, migración `20261030212308_chat_participantes_siguen`):
  - Política `inc_sel_participante_chat` (SELECT en `incidencias`): quien
    escribió un mensaje en el folio lo ve mientras no esté `cerrada` ni
    `no_reparado` y conserve algún rol. Caso que lo motivó: al reasignarse,
    el técnico del área anterior recibía el push del chat (`notificar_chat`
    avisa a los autores) pero al tocarlo la app decía que ya no estaba
    disponible.
  - `msg_ins` (rehecha): escribe además quien ya escribió en el folio y el
    técnico del área dirigida (`assigned_area`); **nadie escribe en un folio
    cerrado**, tampoco por la API. Índice `idx_msg_record_autor`.
  - `IncCard`: «Reasignar» solo para quien puede reparar esa incidencia
    (`puedeReparar`, rol y área), igual que «Registrar reparación».
- **Avisos del chat a los técnicos del área: "hasta que uno conteste"**
  (11-nov-2026, migración `20261112023045_chat_avisos_area_hasta_que_contesten`):
  - En `notificar_chat`, los técnicos del área efectiva reciben cada mensaje
    solo mientras ningún técnico de esa área haya escrito en el folio (el
    mensaje recién insertado cuenta). Después, solo los que escriben. Si la
    incidencia cambia de área, el área nueva recibe hasta que uno de sus
    técnicos escribe.
  - Un @área avisa a sus técnicos en ese mensaje, pero en la lista de
    destinatarios solo cuentan las menciones directas
    (`chat_menciones.por_area is null`). Una mención directa posterior a un
    @área pasa la fila a directa (`on conflict … do update`).
  - Motivo: en 14 días, 684 mensajes generaron 7,486 avisos; 59% para
    técnicos del área que nunca escribieron. Se estima −58%.
  - Efecto a saber: el primer mensaje de un técnico del área ya calla al resto
    del área; para volver a llamarla, @área.
- **Chat en el celular:**
  - La lista del @ elige con el dedo al levantarlo y solo si casi no se movió
    (`pointerup` con 10 px de tolerancia; `pointercancel` si el navegador lo
    toma como desplazamiento). Con mouse sigue al presionar. `overscroll-behavior:
    contain` y `touch-action: pan-y` en `.mencion-lista`.
  - La lista ya no se aplasta con el teclado abierto: `flex-shrink: 0` y tope
    `min(220px, 34dvh)`; con la lista abierta la caja de mensajes cede hasta
    48 px y se oculta la leyenda.
- **Textos del chat:** la leyenda dice la regla real de borrado de archivos
  (30 días tras cerrar o No reparado; 60 desde la subida si sigue abierta;
  vista `vw_chat_adjuntos_purgables`), y un rechazo por permisos (RLS / 42501)
  se muestra en palabras de campo en vez del error de Postgres.

### 12.19. Aviso NUC (29-oct → 18-nov-2026)

Módulo «Aviso NUC» (menú Campo): Digital marca a distancia que el NUC (equipo
de la máquina o pantalla) está fuera de línea, que el sitio está apagado o que
ya está en línea, con foto en cada paso; la gente de la unidad recibe el push.
Va aparte de Incidencias: sin folio ni validación.

- **Alcance:** todas las máquinas de Biobox y Biobox Perú (digitales e
  impresas), las pantallas digitales de Ecovallas y las columnas y pórticos de
  Vía Verde. **Un aviso abierto por sitio** (`site_id`), no por cara: Ecovallas
  tiene 107 pantallas en 95 sitios, y la tarjeta de un sitio con varias dice
  «N pantallas» (`sitiosConPantallas`, 18-nov-2026, `d64d72b`).
- **Tablas:** `nuc_avisos` (estado `fuera_linea` · `apagado` · `en_linea`, fotos
  `foto_abierto`, `foto_apagado` y `foto_cierre` en el bucket `evidencias`
  bajo `nuc/`) y `nuc_avisos_eventos` (historial). Solo lectura por RLS; todo
  cambio va por funciones SECURITY DEFINER:
  - `nuc_aviso_abrir(p_site_id, p_nota, p_foto)`;
  - `nuc_aviso_apagado(p_id, p_nota, p_foto)`, solo desde fuera de línea;
  - `nuc_aviso_en_linea(p_id, p_respuesta, p_foto)`, con una respuesta
    obligatoria (Se reinició el NUC · Se restableció la red · VPN apagada · Se
    encendió el sitio, esta última solo desde apagado).
  - Las tres exigen una imagen subida por quien llama; `nuc_foto_en_uso`
    impide borrar una foto que ya es de un aviso.
- **Quién marca («Digital», `nuc_es_digital()` y `esDigitalNuc`):** el manager
  y quien tenga área Digital con rol técnico (`reparacion`) o, desde el
  10-nov-2026, **coordinador** (`6a9a704`, migración
  `20261110234051_aviso_nuc_coordinador_digital`). De cualquier unidad, marca
  en todas.
- **Quién ve y recibe:** `nuc_puede_ver` y `nuc_avisar_tecnicos` en la base;
  `unidadesAvisoNuc`, `esTecnicoNuc`, `recibeNucOtra`, `esValidadorNuc` y
  `pendientesNuc` en `src/lib/avisoNuc.ts`. **Las dos copias se cambian
  juntas.**
  - Biobox: técnicos de Op. Bio Box de la unidad, coordinadores de la unidad
    (sin área o de Op. Bio Box) y el validador de la unidad.
  - Ecovallas y Vía Verde: coordinadores de la unidad (sin área o de Digital),
    validador de Digital o de todos los medios, y Digital.
  - Consulta (viewer) solo ve el tablero, y desde el 10-nov-2026 solo el de su
    unidad (`652f45b`).
  - «Quién más recibe»: el manager agrega personas por unidad desde la app
    (tabla `nuc_avisos_extra`, funciones `nuc_extra_agregar` /
    `nuc_extra_quitar`), para que sus correos no queden en el repo.
- **Pantalla:** `src/modules/aviso-nuc/AvisoNucView.tsx` (tablero con contadores
  por estado y desglose por unidad), `GraficoNuc.tsx` (historial: horas fuera
  de línea y apagado por día, rango elegible, días de CDMX) y
  `DestinatariosNuc.tsx`. El estatus del NUC también se ve en Máquinas Biobox.
  Títulos de los push (`nuc_fuera_linea`, `nuc_apagado`, `nuc_en_linea`) en
  `supabase/functions/enviar-push` (desde la v23).
- **Migraciones:** de `20261029234311_aviso_nuc` a
  `20261110234051_aviso_nuc_coordinador_digital` (las que llevan `aviso_nuc`
  en el nombre). Pruebas en `tests/avisoNuc.test.mjs`.

### 12.20. Nueva incidencia: guardar sin esperar las fotos (20-nov-2026)

Al hacer varios reportes seguidos, «Guardando…» tardaba (Erik, 20-nov-2026):
el modal esperaba a que subiera cada foto, una por una, y cada una son tres
viajes (archivo, miniatura y registro en `evidencias`).

- **Cuándo se suelta el modal** (`2d426fe`):
  - La regla de duplicados y el insert de las filas siguen con el modal
    abierto: son lo único que puede pedir corregir algo.
  - En cuanto las filas existen y faltan archivos, `procesarEnvio` llama
    `alInsertar(creadas)` (`OpcionesEnvio` en `src/lib/envios.ts`).
    `crearReporte` corre ese aviso contra el resultado completo
    (`Promise.race`), devuelve las incidencias creadas y el modal se cierra.
  - El mismo `procesarEnvio` sigue con los archivos. Vale para Incidencias,
    Pauta y Mis rutas, porque comparten `crearReporte`.
- **En segundo plano:** el envío se anota en `enSegundoPlano`. Sigue en
  `interactivos`, así que el aviso de pendientes no lo pinta como atorado.
  Lo que antes era `alert` va a `tomarAvisosEnvio`. Al terminar deja un logro
  (`tomarLogrosEnvio`). Si se queda sin red, sale de ahí y pasa al aviso
  normal de pendientes con «Reintentar», como antes.
- **3 archivos a la vez:** `pasoArchivos` reparte `unArchivo` en
  `SUBIDAS_A_LA_VEZ` trabajadores. Cada archivo sigue siendo repetible; si uno
  lanza `SinRed`, no se empiezan más, se espera a los que van y se lanza ese
  error.
- **Leyendas:**
  - «Subiendo fotos de BBMM00012 · 3 de 6» (`src/components/SubidasEnCurso.tsx`):
    flotando abajo (`.aviso-subida`, una fila arriba de `.aviso-breve`) y en
    línea dentro de Nueva incidencia;
  - «✓ BBMM00012 guardado con sus 6 fotos», con `AvisoBreve` desde
    `EnviosPendientes`, más una recarga diferida para que la tarjeta pinte su
    foto.

  Los textos están en `src/lib/subidaEnvios.ts` (`tests/subidaEnvios.test.mjs`).
- **Menú** (`a503b26`): «Nueva» pasó a «Nueva incidencia». En la barra del
  celular, donde no cabe (90 px contra ~71 por botón a 375 px), dice
  «Reportar» (`CORTOS.nueva` en `src/components/IconoNav.tsx`).
- **Sin probar con un reporte real** al 20-nov-2026: solo `tsc`, las pruebas y
  la vista de las leyendas en el navegador.

### 12.21. Fallas de SIM en BioBox: catálogo, checklist y app (20-nov-2026)

Erik pidió dos fallas nuevas de TI para BioBox México: «SIM sin datos» y
«SIM desactivado». Biobox Perú queda fuera.

- **Catálogo** (migración `20261120201121_catalogo_biobox_sim`):
  - una fila por mueble (M4, M4 URBANA, M4-R2, M5 y M5 OXXO), ids 681–690;
  - origen Interno · tipo Imponderable · afectación Cliente · impacto Alto ·
    área TI (`area_resp_code` TI, sin SLA);
  - unidad escrita «BioBox», como las demás fallas de TI de esa unidad (la
    app busca la unidad con `ilike`);
  - `catalogo_incidencias.id` no tiene secuencia: se numera desde `max(id)`.
  - En la tabla de Erik las columnas se llaman distinto: su «tipo» es
    `origen`, su «categoría» es `tipo`, su «origen» es `afectacion` y su
    «nivel» es `impacto`.
- **Checklist de la revisión** (migración
  `20261120213251_biobox_sim_palabras_checklist`): las dos son causas del
  punto «El Teltonika está en línea» (grupo «Energía y conexión», medio
  Ambas, M4, M4-R2 y M5; la app cuenta M4 URBANA como M4 y M5 OXXO como M5).
  Levantan la incidencia de TI. La plantilla de Perú usa «El módem está en
  línea», así que no las ve.
- **Reportes «Otro» de la app BioBox** (misma migración, `biobox_app_palabras`,
  solo Biobox México):
  - «sim»/«sims» → SIM sin datos (prioridad 15);
  - sim/sims/chip con desactivado, suspendido o «de baja», en cualquier orden
    → SIM desactivado (prioridad 14);
  - «chip» a secas no cuenta: sería el chip de la tarjeta o del celular del
    usuario. Tampoco «chips» («bolsa de chips»);
  - ganan a «Puntos o aplicación» (20) y pierden con «Máquina llena» (10).
    Van directo a TI y Atendido lo marca el técnico.
- **Sin máquina, por la validadora:** `biobox_app_auto` se reemplazó solo en
  la condición que ya mandaba a la validadora el reciclaje sin máquina
  (17-nov-2026); ahora incluye las dos fallas de SIM. Hoy todos los reportes
  «Otro» llegan sin máquina. Candado por md5 de la función.
- **Pendiente** (Erik, «ahora no»): al clasificar, la máquina solo es
  obligatoria para reciclaje (`clasificar_reporte_biobox_app` y
  `pideMaquinaAlClasificar` en `src/lib/reportesAppBiobox.ts`). La validadora
  todavía puede mandar una SIM a TI sin máquina.
- Las dos migraciones se revisaron con `revisor-rls` y se aplicaron con el sí
  de Erik (commit `6adeca6`). Se verificaron con consultas (filas, patrones
  con textos de ejemplo y md5 de la función), no en pantalla.

### 12.22. Duplicadas, fotos por cara y catálogo de Biobox (23-nov-2026)

- **Catálogo de BioBox México** (las 5 filas de cada falla: M4, M4 URBANA,
  M4-R2, M5 y M5 OXXO):
  - «Chapa dañada» pasa de Op. Bio Box a **TI** (migración
    `20261123193021_chapa_danada_a_ti`). También la levanta en TI el checklist
    («Llave frontal inferior» y «Llave de gabinete»). La que estaba abierta se
    quedó en Op. Bio Box.
  - Falla nueva **«Falla en mecanismo»** de TI: Externo · Imponderable ·
    Usuario · Alto (`20261123193058_catalogo_biobox_falla_mecanismo`).
  - Falla nueva **«Falla física en proceso de reciclaje»** de Op. Bio Box
    (OPB), mismos valores (`20261123200644_catalogo_biobox_falla_fisica_reciclaje`).
    Convive con «Falla en el proceso de reciclaje» (Digital). No tiene la regla
    de «sin máquina pasa por la validadora» (Erik la descartó).
  - Las tres solo se eligen a mano: no tienen palabras de la app BioBox ni
    causa del checklist.
- **Corrección del validador con regla de duplicados** (commit `184b960`):
  si con la falla corregida ya hay otra igual en proceso en la misma cara
  (`duplicadasEnProceso`, lib/duplicados.ts), no guarda. Caso EVD00040/EVD00041.
- **Borrado de EVD00041 y EV00010** con su chat, avisos, evidencias e
  historial (migración `20261123221110_borrar_evd00041_ev00010`, con candado).
  Los contadores no se regresaron (EVD 42, EV 44). Los archivos de Storage se
  borran aparte: `storage.protect_delete` no deja hacerlo con SQL.
- **Estatus `duplicada`** (commit `e9af0fa`; migraciones
  `20261123230003_estatus_duplicada`, solo el valor del enum, y
  `20261123230145_descartar_duplicada`):
  - `inc_descartar_duplicada(record_id, folio_original, falla)`, security
    definer:
    - permisos: validador de la unidad y medio, o manager;
    - qué descarta: una por validar, en proceso o devuelta contra otra EN
      PROCESO, con la misma regla de `lib/duplicados.ts`;
    - con la falla, corrige y descarta en un paso;
    - guarda `duplicada_de`, `duplicada_folio`, `duplicada_por` y
      `duplicada_en`;
    - los reportes de la app BioBox pasan a la original cambiando solo
      `record_id`;
    - avisa solo al reportante (evento `duplicada`; título propio en
      `enviar-push` v29).
  - Guardián `inc_guarda_duplicada`: solo se entra a `duplicada` con la bandera
    `app.descarte_duplicada`, que pone la función, y solo un manager la saca.
  - Terminal como cerrada: `estado_maquina(s)`, `puede_escribir_chat`,
    `msg_upd_autor`, `chat_adj_ins`, `inc_sel_participante_chat`,
    `datos_usuario_app_incidencia` y `ligar_reporte_biobox_app`. El historial
    registra el evento `duplicada` con el folio. La purga de adjuntos del chat
    es a 30 días de `duplicada_en`.
    `notificar_incidencia` no tiene rama para `duplicada`, así que no avisa.
  - En pantalla:
    - `ESTATUS_TERMINALES`, `TERMINALES_LISTA` y `esTerminal` en
      lib/constants.ts;
    - Indicadores (y con ellos KPI) y Técnicos excluyen `duplicada`;
    - tarjeta «Duplicada de <folio>»;
    - botón «Duplicada…» en la tarjeta por validar (`DuplicadaModal.tsx`) y
      «Descartar como duplicada de <folio>» en `CorreccionModal.tsx`;
    - chat y evidencia en solo lectura.
  - Se eligió estatus propio y no «cerrada + marca» porque `cerrada` significa
    «reparación aprobada» en el historial, los avisos, la pauta, el KPI y el
    Webadmin.
- **Elegir la cara de cada foto** (commit `e9af0fa`): en Nueva incidencia, con
  varias caras y un número de fotos distinto al de caras, quien captura toca
  debajo de cada foto sus caras.
  - `Linea.fotoCaras` se convierte en `GrupoReporte.paraFilas`, y `armarEnvio`
    la vuelve `ArchivoEnvio.para` (lib/fotoPorCara.ts: `pideCaraPorFoto`,
    `ajustarCarasDeFotos`, `faltaCaraDeFoto`, `indicesDeFotos`).
  - Caso EV00038–EV00043: 6 caras con 4 fotos.
- Todo se revisó con `revisor-rls` y se aplicó con el sí de Erik. Duplicada se
  probó en la base con rollback y las fotos en la vista previa sin guardar.
  El botón de la tarjeta no se vio en pantalla: no había ninguna por validar.

### 12.23. Incidencias a Google Sheets: base general y botón «Actualizar» (24-nov-2026)

Cada folio de Ecovallas y Vía Verde llega a la hoja de trabajo de su equipo en
dos pasos (commit `adf40f4`; migración
`20261124171724_incidencias_sheets_sincronizacion`):

1. **La app escribe sola**, cada 5 min, en la pestaña «App» de la base general
   de su unidad: «Incidencias EV Gral» (Ecovallas, impresas y digitales) e
   «Incidencias VV Gral». Biobox todavía no tiene destino.
2. **Cada equipo trae sus folios** a su hoja con el botón «Incidencias app →
   Actualizar» (Apps Script): «1ER TRIMESTRE 2026» (Vía Verde), «Ecovallas
   Fijas 2026» y «Ecovallas Digitales 2026».

- **Base de datos:**
  - `sheets_cola`: un renglón por folio y unidad, con `version` (solo se quita
    lo que no volvió a cambiar) y arriendo `tomado_hasta` de 10 min.
    - La llenan los triggers `trg_sheets_encolar` y `trg_sheets_encolar_upd`
      de `incidencias`: alta, borrado, cambio de unidad y cambio, este último
      con `to_jsonb(old) is distinct from to_jsonb(new)`, porque `old.*` falla
      con columnas sin igualdad.
    - También la llenan los de `biobox_app_reportes` y `biobox_app_contactos`
      (Correo y Teléfono).
    - Ningún trigger frena la operación: si fallan, dejan un aviso en el log.
  - `vw_incidencias_sheets`, con `security_invoker` y solo para
    `service_role`:
    - por folio, `texto` y `dato`, cuyas llaves son los encabezados
      normalizados (sin acentos, espacios ni signos);
    - la afectación sale del catálogo;
    - el estatus va con las palabras de las hojas Gral;
    - fechas y horas en CDMX.
  - Funciones, solo para `service_role`:
    - `sheets_tomar_lote`;
    - `sheets_confirmar`, por versión;
    - `sheets_fallo`, con espera de 5 a 60 min;
    - `sheets_recargar(unidad)`.
  - `disparar_sync_sheets()` sigue el patrón de la limpieza del chat: usa el
    secreto `push_secret` del Vault y la URL de `app_config.sheets_url`, que
    sale de `push_url`. Cron:
    - `sync-sheets`, cada 5 min;
    - `sync-sheets-semanal`, los domingos a las 3:00 UTC, para conciliar;
    - `purgar-historial-sync-sheets`, que guarda su historial 7 días.
- **Función `sync-sheets`** (`supabase/functions/sync-sheets/`, `index.ts` y
  `logica.ts`; `verify_jwt` igual que `limpiar-chat`):
  - Secretos:
    - `GOOGLE_SA_JSON`: la llave de una cuenta de servicio de Google con
      permiso de Editor en los archivos base;
    - `SHEETS_DESTINOS`: `{"Ecovallas":"<id>","Vía Verde":"<id>"}`; una unidad
      que no esté ahí se descarta de la cola;
    - `PUSH_SECRET`.
  - En cada archivo hace:
    - una lectura, de los encabezados y la columna Folio;
    - un `values:batchUpdate` para las filas que ya estaban;
    - un `append` para las nuevas;
    - un `deleteDimension` para las borradas.
  - Escribe por NOMBRE de encabezado (`ENCABEZADOS_BASE`, que incluye
    «Actualizado (UTC)»), con `USER_ENTERED` y el texto con apóstrofo al
    frente. Si falta la pestaña «App», la crea, protegida solo con aviso.
- **Botón** (`scripts/sheets/ActualizarIncidenciasApp.gs`): se pega en
  Extensiones → Apps Script de cada archivo de trabajo, con `BASE_ID` = el
  enlace del archivo Gral de su unidad, nunca el del mismo archivo.
  - `CONFIGS` por pestaña: qué encabezado de la hoja sale de qué llave de la
    base, los valores fijos y los mapas de palabras (`null` = no tocar).
  - El folio del equipo va en FOLIO (el consecutivo o el de una fila
    preparada) y el de la app, en la columna «Folio App».
  - Liga lo que el equipo ya copió a mano: por el folio de la app escrito en
    la fila (con la misma clave o la misma falla) o, si no lo escribió, por
    la misma falla con la misma valla, pantalla o sitio y la fecha a un día o
    menos. Lo dudoso sale en «Revisar a mano».
  - No toca fórmulas (las copia a las filas nuevas) ni las columnas
    manuales, y respeta las listas desplegables.
  - Escribe fecha y hora como número, con el formato de su columna, porque
    con una fecha de 1899 Apps Script recorre las horas 36 min en la zona de
    México. Llena la semana ISO y hace `flush()` después de cada tramo.
  - «Actualizar» trae solo lo que cambió (por «Actualizado (UTC)»);
    «Actualizar todo» revisa todo.
- **Operación:**
  - recargar una unidad: `select sheets_recargar('Biobox');`;
  - ver errores: `sheets_cola.ultimo_error`;
  - agregar Biobox: su destino en `SHEETS_DESTINOS`, su hoja en `CONFIGS` y
    `sheets_recargar('Biobox')`.
- **Pruebas:**
  - `tests/syncSheets.test.mjs`: la lógica de la función y que cada
    encabezado tenga su llave en la vista;
  - `tests/botonSheets.test.mjs`: la lógica del botón con los encabezados
    reales de las tres hojas.
- **Estreno (24-nov-2026):**
  - Ecovallas Digital: 8 nuevas y 31 ligadas;
  - Ecovallas Fijas: 34 nuevas y 23 ligadas, después de quitar 56 filas de
    una primera corrida que duplicó lo copiado a mano sin el folio de la app;
  - Vía Verde: 6 nuevas y 2 ligadas.

### 12.24. Zonas Metro y Foránea, campaña al corregir e Intro del chat (24 y 25-nov-2026)

- **Zonas Metro y Foránea** (commit `dfc3c2a`; migración
  `20261124164247_zonas_metro_foranea`, pasó por revisor-rls). Lo pidió Erik:
  lo que se reporta fuera de CDMX y Edomex va a un validador y técnicos
  propios, sin mezclarse con la ciudad, pero viéndose todo junto.
  - Metro = claves `MX_CM_…` y `MX_EM_…`; Foránea = cualquier otra plaza.
    Solo Ecovallas y Biobox (Vía Verde es solo CDMX; Biobox Perú es otra
    unidad). Dos zonas, no plaza por plaza.
  - `incidencias.zona` (`metro` | `foranea`): la calcula el trigger
    `inc_set_zona` en cada alta y cambio con `zona_de_clave(unidad, clave,
    plaza)` (sin clave, la plaza; sin las dos, metro). Espejo en
    `src/lib/zona.ts` (`zonaDeClave`, `zonaDe`, `zonaCubre`).
  - `usuario_roles.zona` (null = las dos, como `medio`). En Usuarios, campo
    «Zona» dentro de «Asignar rol» para validador y técnico de Ecovallas o
    Biobox. Para cambiar la zona de un rol hay que quitarlo y darlo de nuevo.
  - La zona del rol filtra:
    - RLS `inc_sel/upd_validador` (en la misma fila que unidad y medio) e
      `inc_sel/upd_reparacion` (con `mi_zona_cubre`: por persona y unidad,
      no por área);
    - avisos: `destinatarios_notif` recibe `p_zona`; si nadie cubre la zona,
      la cascada de siempre (coordinadores → managers);
    - chat (`notificar_chat`: técnicos del área, validador y @área;
      `puede_escribir_chat`), `inc_descartar_duplicada` e
      `inc_pasar_a_op_biobox`;
    - bandeja de la app Biobox: `biobox_app_ve_bandeja` y
      `biobox_app_exige_validador` pasan a 2 argumentos con la zona de la
      máquina del reporte (`clave_inventario`; sin máquina = metro).
  - De paso (hallazgo de revisor-rls): `reasign_upd_manager` ya solo deja a
    un validador resolver reasignaciones de incidencias que puede ver; antes,
    cualquier validador resolvía las de cualquier unidad.
  - Manager, coordinador, viewer y reportante no cambian.
  - Pantalla: `validaEn` y `reparaEn` respetan la zona; filtro «Zona» en
    Indicadores (KpiView); la tarjeta dice «Foránea (plaza)»; la carga de
    roles en App.tsx trae `zona`.
  - La migración parcha las funciones vivas por texto (`pg_get_functiondef`
    con fragmentos y conteo exacto) y aborta completa si algo cambió.
- **Campaña al corregir** (commit `ef75eb5`): el reportante en ✏️ Editar
  (`EditModal.tsx`) y el validador en Corrección (`CorreccionModal.tsx`)
  cambian la campaña con el campo compartido `CampoCampania.tsx`: texto
  libre, precargado; en Ecovallas sugiere las campañas de `qtm_pautas` de la
  cara dos semanas antes y después del reporte. Sin cambio de base.
- **Chat: en computadora Intro envía** (commit `a2ce63e`, 25-nov-2026): en
  computadora o navegador con mouse, Intro envía y Shift+Intro salta de
  renglón, como WhatsApp Web; también al corregir un mensaje propio. En
  teléfono o tableta sigue lo del 13-nov-2026: Intro salta de renglón y se
  envía con el botón. Ctrl/⌘+Intro envía en los dos. Con la lista del @
  abierta, Intro elige a la primera persona. Lógica en `lib/teclaEnviar.ts`
  (`enviaConTecla`, `esComputadora`, `teclaDe`) con su prueba.

### 12.25. Permisos por unidad, rendimiento de la RLS, red colgada y sesión (12 → 25-nov-2026)

- **Auditoría de funciones SECURITY DEFINER** (asesor de Supabase: 122 que
  cualquiera con sesión podía llamar). Cuatro paquetes, cada uno con
  revisor-rls y el sí de Erik:
  - **A** (`20261112220553`): sin EXECUTE para `authenticated` en 30 funciones
    que la app no llama (23 triggers, auxiliares, sincronizaciones de Biobox
    que corre la tarea con service_role). Comprobaciones: una campaña sin
    analista ya no deja pasar a cualquier analista (`coalesce(…, false)`).
  - **B** (`20261119010031`), decisiones de Erik del 18-nov:
    - ayudantes invoker `rol_en_unidad(roles[], unidad)` (rol sin unidad =
      todas, manager siempre), `unidades_que_veo()` y `nombre_de_sesion()`;
    - tomas y fotos de pauta (`registrar_toma`, `pev_ins`): solo monitorista,
      fijador o coordinador de Ecovallas (o sin unidad), o manager, y solo
      caras de la pauta de esa catorcena;
    - importar la pauta y sincronizar rutas: coordinador de Ecovallas;
      importar rutas (Excel y KML) y paradas: coordinador de esa unidad;
      `origen='pauta'` solo con la marca `app.sync_pauta`;
    - incidencias por sitio (`estado_maquina(s)`, `incidencias_de_sitios`,
      duplicados): solo de las unidades de quien consulta;
    - `guardar_revision` toma unidad, nombre y dirección del inventario;
    - chat y lista de usuarios se quedan legibles con sesión (decisión).
  - **B2** (`20261119013616`): el nombre del chat sale de la identidad de
    Google (`auth.identities`), porque `user_metadata` lo cambia el propio
    usuario; `rutas_monitoreo` (insert, update y delete), `guardar_paradas_ruta`
    y `eliminar_ruta` exigen la unidad; las paradas, además, el dueño; la
    unidad de una ruta solo acepta Ecovallas, Biobox o Vía Verde.
  - **B3** (`20261119022851`): asignar o quitar monitoristas, cualquier
    coordinador de la unidad de la ruta (no hace falta ser el dueño).
  - En la app (`8f6a19d`): Rutas, Asignar monitoristas y Pauta dicen en
    español qué permiso falta cuando la base lo niega.
  - Las funciones largas se reescribieron desde su texto de producción
    (md5 de `prosrc`) con cabecera de `pg_get_functiondef` y anclas exactas;
    después de aplicar se comparó por md5 contra el archivo.
- **Rendimiento de la RLS** (`9d13f17`; `20261123154915` y `20261123155117`):
  `qtm_pautas` sin tres políticas de lectura que sobraban; en `incidencias`,
  `mis_areas_por_unidad()` y `mis_unidades_viewer()` se calculan una vez por
  consulta (un técnico de Digital/SRD pasó de ~255 ms a 33 ms por lista).
  No cambia quién ve qué (prueba en PGlite con 9,600 incidencias).
- **Red colgada en Indicadores** (`bb16f0a`): sus consultas no tenían tope y,
  con señal que se ve pero no pasa datos, «Cargando indicadores…» se quedaba
  fijo. Ahora 20 s por consulta (15 s la carga de nombres en `lib/nombres.ts`)
  y error con «Reintentar».
- **Avisos que no se activan** (`bb16f0a`, `1db9c15`): «Registration failed -
  push service error» lo da el navegador cuando su servicio de avisos no
  responde (FCM en Android, WNS en Edge/Windows). `lib/erroresPush.ts` lo
  traduce con pasos propios de Android o de Windows y `push.ts` lo registra
  en `errores_cliente` como `push.suscribir`. Edge sí funciona (otros 4
  usuarios lo usan); cuando falla es esa computadora.
- **Consultas sin sesión** (`a6b6f70`): si la renovación de la sesión falla,
  las consultas de segundo plano salían como `anon` y dejaban «permission
  denied for table …» (42501) en los registros de Postgres. El `fetch`
  global de `lib/supabase.ts` ahora retiene toda petición a `/rest/v1/`
  cuyo `Authorization` sea la llave pública y contesta el mismo 401 sin
  mandarla (`lib/sinSesion.ts`, con prueba). No toca `/auth/v1/`, Storage,
  funciones ni realtime. `anon` no tiene GRANT en ninguna tabla: si algún
  día se abre algo a `anon` por PostgREST, hay que ajustar esta retención.

### 12.26. Fotos en la app, validador y sitio, duplicados al validar y sub-departamentos de Digital (25 → 30-nov-2026)

- **Fotos dentro de la app instalada** (commit `57b09a4`, 25-nov-2026): en la
  app instalada en computadora (`display-mode: standalone` y mouse), las fotos
  de Evidencia, chat, Reparar y Reasignar se abren en un visor encima de la
  app (`components/EnlaceFoto.tsx`: flechas, Esc y «Abrir aparte») en vez de
  una pestaña del navegador. En el navegador y en el teléfono siguen abriendo
  pestaña. Decisión en `lib/plataforma.ts` (`esComputadora`, `enAppInstalada`,
  `fotosDentroDeLaApp`).
- **El validador cambia sitio o cara** (commit `09e7aaf`; migración
  `20261125223141_adicional_grafiti_digital_a_mantenimiento`):
  - botón «Sitio o cara» en la tarjeta para el validador, en por validar y en
    proceso (no en «Sin máquina»). Es `EditModal` con `modo='validador'`:
    solo sitio, cara y lado; no toca estatus ni falla, y respeta la regla de
    duplicados (`excluirFolio` para no chocar consigo misma).
  - «Adicional con grafiti» de Ecovallas Digital pasó del área Digital a
    Mantenimiento en el catálogo (EVD00045 y EVD00047 incluidas).
- **Duplicados también al validar** (commit `9cffefa`; migración
  `20261130161005_guarda_validar_duplicada`). Caso EV00203/EV00204: las dos
  estaban por validar y se validaron las dos.
  - En la app, `cambiarEstatus` busca una igual en proceso antes de validar y,
    si la hay, abre «Duplicada…» (que ahora también sale en las en proceso).
  - En la base, el trigger `inc_guarda_validar_duplicada` bloquea
    por_validar → en_proceso si ya hay una igual en proceso (advisory lock;
    lanza P0001, no 23505, porque la app lee 23505 como «ya entró»). El
    mensaje dice si choca el sitio o la cara.
  - Las parejas que ya estaban en proceso (EV00203→EV00204, EV00060→EV00025)
    las descarta el validador desde la app.
- **Catálogo** (commit `444dc6e`; migración `20261130161500`): «Archivo con
  información incorrecta» (Monitoreo) también para Vía Verde Columna y
  Pórticos (filas 702 y 703).
- **Sub-departamentos de Digital: PPD, SRD y OPC** (commit `2e70def`;
  migraciones `20261130191620_subareas_digital` y
  `20261130192307_aviso_nuc_subareas`). PPD = Programación Pauta Digital,
  SRD = Soporte Remoto Digital, OPC = Operación de Campo. Revisión del
  catálogo de Digital hecha por Erik en Excel.
  - `catalogo_incidencias.subarea` (CHECK: toda fila de Digital tiene una;
    25 PPD, 45 SRD, 11 OPC; se borraron 42 filas; «Falta arte» para Ecovallas
    Digital, id 704, área Administración Comercial).
  - `incidencias.subarea` la calcula el trigger `inc_set_subarea` con
    `subarea_digital(area, unidad, mueble, falla)`: catálogo, y para fallas
    que solo están en el árbol, «pantalla en negro» → SRD y «estructura con
    publicidad» → OPC.
  - `usuario_roles.subarea` (null = todo Digital; CHECK: solo técnico o
    coordinador con departamento Digital). En Usuarios, campo
    «Sub-departamento de Digital». Para cambiarlo, quitar el rol y darlo de
    nuevo.
  - Filtra RLS de reparación (`mi_subarea_cubre`), avisos
    (`destinatarios_notif` pasa a 6 parámetros con `p_subarea`, solo
    service_role) y `reparaEn` en la app. Un sub-departamento equivocado se
    arregla en la misma Corrección (que lo muestra junto al área). Filtro
    «Digital: PPD/SRD/OPC» en Indicadores y columna en la exportación.
  - `reasign_ins`: el técnico solo pide reasignar lo que puede ver.
  - Aviso NUC: operan SRD y quien no tiene sub-departamento
    (`nuc_es_digital`); el aviso llega a SRD, OPC y sin sub-departamento
    (`nuc_avisar_tecnicos`); OPC lo ve también fuera de Biobox
    (`nuc_puede_ver`); PPD queda fuera. Espejo en `lib/avisoNuc.ts`.
- **Coordinadores de Digital por sub-departamento** (commit `5b61036`;
  migración `20261130200030_coordinadores_digital_subarea`):
  `inc_sel_coordinador` se evalúa por fila de rol (unidad, área y
  sub-departamento en la misma fila). El coordinador de Digital ve solo
  Digital (antes, sin unidad, veía todas las áreas); con sub-departamento,
  solo el suyo. El Aviso NUC de coordinadores no cambia.
- **Árbol de Digital** (commit `b38c042`; migración
  `20261130200904_arbol_digital_grafiti_pinta_lamina`): «Estructura con
  grafiti» › Vandalismo / Graffiti › Acabados dañados por ácido › «Se pinta
  la lámina» (#537, SLA 24/28/32, Digital / OPC).
- **Adicional o Puerta en sitio mixto** (commit `69e9885`; migración
  `20261130202315_evd00057_adicional_a_impreso`). Caso EVD00057: un
  «Adicional con grafiti» sin cara en un sitio con caras impresas y digitales
  se guardó como Digital. `colapsar` junta filas del catálogo con el mismo
  detalle y área y se queda con la de id menor, cuyo mueble (Digital) decidía
  el medio. Ahora `ubicacionSinCara(mueble, base, area)` manda a Impreso
  (folio EV) lo que no es del área Digital cuando el sitio tiene caras
  impresas; NuevaInc y EditModal le pasan el área. Biobox no cambia.
  EVD00057 se corrigió a Impreso / Ecovallas Fijas (conserva el folio).
  Antes de cambiar el área de una fila del catálogo, revisar si hay otra con
  el mismo nombre en otro mueble.
- **Búsqueda y filtros en Usuarios** (commit `d88e213`; sin migración).
  Buscador por nombre, correo o teléfono (sin acentos, palabras en cualquier
  orden) y filtros en píldora por rol, unidad, área, sub-departamento y zona,
  con «Limpiar» y el contador «N de M usuarios».
  - Los filtros se cumplen en UNA misma fila de rol, como los permisos; el
    chip del rol que cumple lleva contorno.
  - «Sin …» pide el campo vacío sin expandirlo a «todas»: «Sin roles», «Sin
    unidad (todas)», «Sin área», «Digital sin sub-depto.» (técnico o
    coordinador de Digital) y «Sin zona» (validador o técnico de Ecovallas,
    Biobox o sin unidad). Con «Digital sin sub-depto.» se ve a quién falta
    ponerle PPD, SRD u OPC.
  - Lógica en `lib/filtrosUsuarios.ts` (sin imports, para que la prueba lo
    cargue transpilado; sus `llevaSubarea`/`llevaZona` son espejo de los de
    `UsuariosView`), prueba en `tests/filtrosUsuarios.test.mjs`.

### 12.27. Menciones por sub-departamento, catálogo de Biobox y el validador marca fotos (30-nov → 2-dic-2026)

- **@Digital SRD / OPC / PPD en el chat** (commit `cfe3c44`; migración
  `20261130225604_chat_menciones_subareas`):
  - `chat_mencionables(text)` devuelve también `subarea`. Además de
    «@Digital» y las personas, salen filas «Digital SRD/OPC/PPD» con su
    número de técnicos; la persona muestra «Digital · SRD».
  - En `notificar_chat`, una mención de área con `subarea` avisa solo a los
    técnicos de Digital con exactamente ese sub-departamento (los de «Todo
    Digital» no entran), sin importar el del folio; `por_area` = «Digital
    SRD». «@Digital» sigue avisando a los que cubren el sub-departamento del
    folio.
  - App: `lib/menciones.ts` (`claveDe` con sub-departamento;
    `mencionesVigentes` busca primero los nombres largos para no confundir
    «@Digital» con «@Digital SRD»), `ChatModal`; prueba `menciones`.
- **Catálogo de Biobox** (migraciones
  `20261201001822_catalogo_backlight_biobox_tira_negra` y
  `20261201230107_catalogo_modulos_fallas_biobox_opc`; commits `6e37d4b` y
  `1ab722c`):
  - «Backlight apagado» (filas 589–593, una por mueble: M4, M4 URBANA,
    M4-R2, M5, M5 OXXO): Interno · Desviaciones de Procedimiento · Presencia
    del Medio · Op. Bio Box · Alto. `catalogo_incidencias.id` no tiene
    secuencia: las filas nuevas llevan id explícito.
  - #226 «Tira negra con grafiti» (Ecovallas Fijas) pasó de Fijación a
    Mantenimiento.
  - «Módulos con fallas» (filas 82, 306, 359, 412, 507, 562) pasó de Op. Bio
    Box a Digital / OPC, con su rama en `arbol_digital` (#538–#541, copia de
    «Pantalla con fallas»: Hardware › Módulo LED Dañado › Cambio de Módulo
    LED, SLA 24/28/32, equipo Módulo LED).
  - **Ojo:** en Biobox, Nueva incidencia (`catalogoBiobox`) arma la lista de
    Digital con los nombres del árbol, no con el catálogo. Pasar una falla de
    Biobox a Digital sin rama en el árbol la hace desaparecer de la lista (y
    al repararla queda «Sin clasificar»).
  - Las incidencias abiertas guardan la falla en `nombre_incidencia` y no
    cambian con el catálogo (EV00151, EV00195 y BBMM00138 conservan su área).
- **El validador marca la falla en una foto ya subida** (commit `be41555`;
  sin migración): en Evidencia, cada foto trae un lápiz para el validador.
  Baja la foto (Storage con sesión; si no, la URL pública sin caché), la abre
  en `components/MarcarFoto` y sube la marcada como evidencia nueva de la
  misma etapa, con la referencia «Marcada por el validador»
  (`referenciaMarcada` en `lib/marcarFoto.ts`). La original se conserva. Las
  políticas `ev_ins` y `ev_obj_upload` ya lo permitían.

### 12.28. Mudanza a AWS con Infraestructura (1 → 2-dic-2026)

- **Qué se decidió:** la app deja Supabase y Vercel y se muda a un entorno
  AWS que administra Infraestructura de la empresa. Meta de Infra: cambio
  antes del 23-dic-2026, sin fecha comprometida. Hasta que la app corra
  allá, producción sigue en Supabase y Vercel sin cambios.
- **Cómo es el destino** (dicho por Infra, falta verificarlo con acceso de
  lectura):
  - Servidor EC2 con Amazon Linux 2023 y PostgreSQL 17, compartido. **No** es
    Supabase self-hosted: Infra hizo su propia capa de compatibilidad
    (PostgREST para la API de datos y un backend en Go que reemplaza login,
    archivos, tiempo real, push y tareas programadas).
  - Archivos en S3 privado, servidos por su API con cookie de sesión en la
    misma ruta `/storage/v1/object/public/evidencias/<ruta>`, para que las
    URLs guardadas sigan sirviendo.
  - Se conservan los hashes bcrypt y los UUID de los usuarios. Login con
    Google para los dominios de la empresa. Cada usuario tendrá que volver a
    iniciar sesión y reactivar las notificaciones (las suscripciones push no
    se migran). El correo saliente (SMTP) sigue pendiente.
- **Proceso acordado con Infra:**
  - Infra aplica las migraciones de `supabase/migrations/`; el repo sigue
    siendo la fuente de la estructura.
  - Entregas semanales: corte el lunes a las 12:00, armado el lunes en la
    tarde, validación el martes y producción el miércoles. Lo crítico, el
    mismo día hábil.
  - La importación de datos la hace Erik con DBeaver a tablas de paso, y se
    comprueba con un usuario aparte de solo lectura.
- **Migraciones congeladas** (2-dic-2026) mientras dura la mudanza: la
  referencia es `be41555`, con 138 migraciones (la última,
  `20261201230107_catalogo_modulos_fallas_biobox_opc`). No se aplica ninguna
  migración nueva sin que Erik la autorice como urgente y se le mande el
  archivo a Infra. Los cambios solo de frontend sí siguen. Se levanta cuando
  la app ya corra en AWS.
- **Entregado a Infra el 2-dic-2026:** la estructura de `public` sin datos
  (`pg_dump --schema-only`, con `CREATE SCHEMA IF NOT EXISTS public`) y el
  historial `supabase_migrations.schema_migrations` sin la columna de autor.
  Ambos los genera pg_dump 17.6 o más nuevo (traen `estrict`). También se
  le documentaron los procesos externos que escriben en la base: inventario y
  contratos de QTM (GitHub Actions), Biobox Perú, reportes de la app Biobox y
  la cola hacia Google Sheets (`sheets_cola` → `sync-sheets`).
- **Cómo se va a comprobar:** con el acceso de solo lectura se compara una
  huella por objeto (tablas, columnas, restricciones, índices, funciones,
  permisos, políticas, disparadores) y el historial de migraciones contra
  producción. Las herramientas viven fuera de este repo.
- **Lección:** el sitio de prueba de Infra estaba 54 commits atrás (sin las
  pestañas nuevas de Indicadores ni los filtros de Usuarios, y todavía con
  Fijación Externa). Nada de lo que diga Infra cuenta como verificado hasta
  compararlo.
- **Supabase Pro sigue como respaldo:** si la mudanza no está lista antes del
  23-dic, hay que pagar Pro (2.7 GB de archivos contra 1 GB del plan
  gratuito). El 2-dic-2026 se pidió la autorización a dirección.
- **Después del cambio** hay que actualizar este documento (§1, §9.2),
  `CLAUDE.md` y `AGENTS.md`: las rutas del conector de Supabase, el CLI y
  Vercel dejan de aplicar.

### 12.29. Fotos solo con URL http(s), Evidencia con todas las fotos y Técnicos por Día (3-dic-2026)

Todo es solo frontend, sin migraciones (siguen congeladas, §12.28).

- **Evidencia con todas las fotos del folio** (commits `40b4947` y
  `d1631eb`): además de `evidencias`, `EvidenciaModal` muestra en solo
  lectura, con su origen, la foto de cada solicitud de reasignación
  (`reasignaciones.evidencia`) y las fotos y videos del chat
  (`chat_adjuntos`; las purgadas no se piden). Son lecturas aparte y de
  mejor esfuerzo.
- **Las URL de fotos solo se pintan si son http(s)** (commit `cb8f669`):
  `reasignaciones.evidencia`, `chat_adjuntos.url` y `evidencias.url` las
  escribe el cliente, y un `javascript:` guardado a mano se volvería un
  enlace que ejecuta código al tocar la foto.
  - Helper `src/lib/urlSegura.ts` (prueba `urlSegura`): `urlSegura` acepta
    solo http(s) absolutas; `urlSeguraOLocal` además `blob:` y
    `data:image/…` de mapa de bits (SVG no).
  - `components/EnlaceFoto`: con otro esquema no pinta el `<a>` ni abre el
    visor; la galería del visor salta las malas y recorre la posición.
  - Tarjeta (`IncidenciasView` `fotoDe`), chat (`ChatModal`
    `agruparAdjuntos`), `ReasignModal`, `EvidenciaModal` (también las de
    `evidencias`) y `RepararModal` (`Miniatura` deja un recuadro «—» que
    sigue contando para el requisito de evidencia).
  - `biobox_app_reportes.evidencia_url` no se pinta: el enlace al Webadmin lo
    arma `enlaceWebadmin` con el número de reporte.
  - Falta la misma regla en otros módulos que enlazan fotos guardadas por el
    cliente: `biobox/HistorialModal`, `comprobaciones/TarjetaFotoComp`,
    `pauta/AnalistaPauta`, `pauta/RegistrarTomaModal` y el visor de
    `rutas/AvanceVisitas`.
  - **Ojo con la mudanza a AWS:** las URL relativas no pasan. Si al importar
    los datos las URL guardadas se reescriben como ruta relativa
    (`/storage/v1/object/public/evidencias/…`), estas fotos dejarían de verse
    en Incidencias. Deben quedar absolutas (`https://<host>/…`), o hay que
    ajustar `urlSegura` para aceptar rutas del mismo sitio.
- **Indicadores › Técnicos también por Día** (commit `b2a75f3`): el selector
  queda «Día · Semana · Mes»; Día abre en hoy y deja elegir uno de los 30
  anteriores, de 00:00 a 24:00 en la hora del teléfono
  (`lib/indicadoresTecnicos.ts` `periodosDe('dia')` y `CUANTOS_PERIODOS`;
  prueba `indicadoresTecnicos`).

### 12.30. Filtros por persona, catálogo, permisos de tabla y Módulo LED (13-nov → 3-dic-2026)

Commits `ef33f25`, `ddbf526`, `b4bd106` y `15d39fd` (desde la Mac).

- **Filtros «Mías» y «Persona» en la pestaña Incidencias** (13-nov-2026,
  `IncidenciasView.tsx`; solo en el modo `todas`):
  - «Mías»: Las que reporté (`captured_by`), validé (`validator_email`),
    reparé (`repaired_by_email`) o Donde escribí en el chat. Esta última pide
    a `mensajes` los `record_id` del usuario una sola vez, al elegirla, con el
    correo escapado para `ilike`; sin señal lo avisa y reintenta al volver a
    elegirla.
  - «Persona»: quien reportó, validó, reparó o apoyó
    (`apoyo_reparacion_email`) en lo cargado, mostrado como en la tarjeta
    (antes de la @).
  - Entran al contador, a la clave del pintado por tandas y se limpian al
    abrir una incidencia desde un aviso.
- **Catálogo: «Archivo con información incorrecta» para Ecovallas Digital**
  (27-nov-2026, migración
  `20261127154955_catalogo_archivo_info_incorrecta_ecovallas_digital`): fila
  701, copia de la 270 (Monitoreo) con `tipo_mueble = 'Ecovallas Digital'`.
  `catalogo_incidencias.id` no tiene secuencia: se usa `max(id) + 1`.
- **Permisos de tabla además de la RLS** (27-nov-2026, migración
  `20261127165031_permisos_sin_truncate_trigger_references`):
  - anon y authenticated perdieron TRUNCATE, TRIGGER, REFERENCES y MAINTAIN
    en las tablas y vistas de `public` (46 tablas tenían TRUNCATE para
    authenticated). La RLS no frena un TRUNCATE; la API no lo ofrecía, así que
    fue un candado de más.
  - La regla por omisión de postgres en `public` deja a authenticated solo con
    `arwd` en tablas nuevas. Las reglas de supabase_admin no se pueden tocar,
    pero las tablas de la app las crea postgres.
  - Las funciones que hacen TRUNCATE, LOCK o DDL (`reemplazar_inventario`,
    `comp_aplicar_planes`, `sincronizar_biobox_app_reportes`) son SECURITY
    DEFINER y no se afectan.
- **Historial de equipos de Digital y Módulo LED** (3-dic-2026, migración
  `20261204005724_arbol_digital_modulo_led_sin_historial`):
  - Cómo funciona (desde el 15-oct-2026): si la solución elegida en Reparar
    trae `arbol_digital.equipo`, `RepararModal` pide el equipo que sale, el
    que entra y la serie, y lo guarda en `incidencias.cambio_equipo` (jsonb)
    con la reparación. La entrada «Equipos» (`EquiposView`, `lib/equipos.ts`)
    arma la historia con lo capturado, no con el árbol. La base no exige el
    historial: `inc_blindaje_reparacion` solo protege la columna.
  - Se quitó la marca `equipo = 'Módulo LED'` de las 13 soluciones «Cambio de
    Módulo LED»: los técnicos dicen que no aplica. Siguen con historial
    Tarjeta receptora, NUC, Equipo de red, UPS y POE. Los 2 registros ya
    capturados (EVD00048 y BBMM00145) se quedan.
  - Prender o apagar el historial de una solución es una migración de datos
    sobre `arbol_digital.equipo`, sin cambio en la app.
