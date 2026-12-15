/**
 * Qué pide cada acción de servidor cuando la invoca una sesión del panel (openspec roles-y-permisos,
 * «permisos-aplicacion»).
 *
 * Hasta el 23/10 el middleware sólo cerraba las acciones SIN sesión (lib/acciones-publicas): con
 * cualquier sesión pasaba todo. Un rol con sólo «Monitor» podía invocar `updateSetting`,
 * `restoreBackup` o `deleteAllUsers` desde la consola del navegador. Ahora cada acción tiene su
 * clase, y la puerta del middleware la exige:
 *
 *  · `"sesion"`: alcanza con la sesión del panel (lecturas, y lo que se valida solo).
 *  · `"secreto"`: una lectura que puede devolver un secreto; la acción se revisa sola por dentro
 *    (getSetting con una clave secreta pide Ajustes). Para la puerta vale como `"sesion"`.
 *  · una lista de permisos: alcanza con tener uno.
 *
 * Por archivo: `defecto` es la clase de lo que cambia algo; las funciones cuyo nombre empieza como
 * una lectura (LECTURA) son `"sesion"`; `por` corrige una función puntual. Lo que no esté en la
 * tabla no corre con la sesión del panel: tests/permisos-acciones.test.ts recorre src/app/actions
 * y falla si una acción queda sin clase o con un permiso que no existe.
 */
export type ClaseAccion = "sesion" | "secreto" | readonly string[];
type Archivo = { defecto: ClaseAccion; por?: Record<string, ClaseAccion>; sinLecturas?: boolean };

/** Los nombres de las lecturas: get…, listar…, leer…, estado…, ficha… (ver el porqué de cada excepción en `por`). */
export const LECTURA = /^(get|list|leer|buscar|contar|obtener|estado|datos|ficha|resumen|opciones|search|is[A-Z]|has[A-Z]|cobertura|preview|queSe|donde|retencion|capacidades|celdas|medir|vivo|logs|corridas|conversaciones|mensajes|actividad|eventos|relecturas|visitas|avisos|canales|calcular|tomarCuadro|rolesDe|logosPor|nombreDel|resolveHost|resolveBy|puede|grabaciones)/;

import { PUEDE_GPS } from "@/lib/gps-permisos";

const S = "sesion" as const;
const P = (...claves: string[]) => claves as readonly string[];

export const ACCIONES: Record<string, Archivo> = {
    accesos: { defecto: P("accesos"), por: { getRolesApp: P("accesos"), getUsuariosSistema: P("accesos"), asegurarRolesDeSistema: P("accesos") } },
    acuseek: { defecto: P("acuseek") },
    alertas: { defecto: S },
    areas: { defecto: P("ajustes", "dispositivos.editar") },
    avisos: { defecto: P("dispositivos.editar") },
    auth: { defecto: S },
    barriomap: { defecto: P("mapa.editar") },
    // Los rótulos de texto sobre la escena: los escribe quien edita el seguimiento visual de esa cámara.
    "rotulos-escena": { defecto: P("intrusion.reglas", "ajustes") },
    bitacora: { defecto: P("guardia") },
    "bot-historial": { defecto: P("notificaciones") },
    // El censo da de alta residentes y matrículas: el mismo permiso que editar el padrón. La
    // cuenta de pendientes es lectura y la resuelve LECTURA (`contar…`).
    censo: { defecto: P("usuarios.editar") },
    // Las administraciones del complejo: verlas es ver el padrón; cargar sus contactos y servicios, editarlo.
    // Corregir un lote a mano desde su cajón (25/11): todo es editar el padrón, también buscar a quién sumar.
    "lote-edicion": { defecto: P("usuarios.editar"), por: { serviciosDeLote: P("usuarios") } },
    // El portal del residente valida su propio token (lib/acciones-publicas): con sesión del panel no hace falta nada más.
    "portal-residente": { defecto: S },
    // Los pedidos del portal (sumar/sacar matrícula): verlos es ver el padrón; resolverlos, editarlo.
    "pedidos-residente": { defecto: P("usuarios.editar"), por: { pedidosPendientes: P("usuarios") } },
    // Los espacios comunes (SUM, piscina, canchas): verlos es ver el padrón; cargar, reservar y anotar tareas, editarlo.
    espacios: { defecto: P("usuarios.editar"), por: { espaciosDe: P("usuarios"), reservasDe: P("usuarios"), proximasReservas: P("usuarios"), lotesParaReservar: P("usuarios"), tareasDe: P("usuarios") } },
    administraciones: { defecto: P("usuarios"), por: { guardarAdministracion: P("usuarios.editar"), borrarAdministracion: P("usuarios.editar"), guardarContactoAdm: P("usuarios.editar"), borrarContactoAdm: P("usuarios.editar"), guardarServicioAdm: P("usuarios.editar"), borrarServicioAdm: P("usuarios.editar"), cambiarCodigoCenso: P("usuarios.editar") } },
    "clips-telegram": { defecto: P("grabaciones") },
    clips: { defecto: P("grabaciones") },
    compartir: { defecto: P("grabaciones") },
    "contador-fila": { defecto: P("filas.config", "dispositivos.editar") },
    credentials: { defecto: P("vehiculos.editar") },
    descubrir: { defecto: P("dispositivos.editar") },
    // La regla única de decisión LPR (30/11): ver la medición y prender o apagar el interruptor
    // cambia a quién se le permite el paso, así que es de quien configura el sistema.
    "decision-lpr": { defecto: P("ajustes") },
    "destino-eventos": { defecto: P("ajustes") },
    detections: {
        // Atender una detección lo hace quien atiende alarmas o quien atiende intrusiones.
        defecto: P("alarmas.atender", "intrusion.atender"),
        por: { setVisualTrackLinks: P("intrusion.reglas", "ajustes") },
    },
    deviceMemory: {
        defecto: P("dispositivos.editar"),
        // La consola y la ficha de una persona cargan su cara o su matrícula en los equipos.
        por: { syncUserToDevice: P("usuarios.editar", "vehiculos.editar", "dispositivos.editar"), syncIdentityAction: P("usuarios.editar", "dispositivos.editar") },
    },
    devices: {
        defecto: P("dispositivos.editar"),
        por: {
            getCredencialesDispositivo: P("dispositivos.editar"),
            // 15/12: reiniciar un equipo corta su video y su grabación: es de quien edita equipos.
            reiniciarEquipo: P("dispositivos.editar"),
            // Registrar una matrícula desde la captura del monitor, o desde la ficha del vehículo.
            addDevicePlate: P("lpr.operar", "vehiculos.editar", "dispositivos.editar"),
            importPlateBatch: P("vehiculos.editar", "dispositivos.editar"),
            importFaceBatch: P("usuarios.editar", "dispositivos.editar"),
            syncPlatesToDevice: P("vehiculos.editar", "dispositivos.editar"),
            syncPlatesToAllDevices: P("vehiculos.editar", "dispositivos.editar"),
            triggerDeviceRelay: P("lpr.operar", "dispositivos.editar"),
            updateDevicePosition: P("mapa.editar", "dispositivos.editar"),
            deleteDevicePosition: P("mapa.editar", "dispositivos.editar"),
            testDeviceConnection: P("dispositivos.editar"),
            probeDeviceInfo: P("dispositivos.editar"),
        },
    },
    "driver-models": { defecto: P("dispositivos.editar") },
    // Las identidades por rostro: nombrarlas, unirlas y olvidarlas (mirarlas es una lectura, se revisa por dentro).
    // Crear a la persona desde su cara escribe el padrón: además hace falta poder editar usuarios (se revisa por dentro también).
    rostros: { defecto: P("vision.config", "rostros.listas"), por: { crearPersonaDesdeRostro: P("usuarios.editar"), usoCamarasRostros: S } },
    // Las dos opiniones sobre una misma pasada (el equipo y nosotros): es una lectura, con el
    // mismo permiso que mirar los rostros.
    "rostros-doble": { defecto: P("vision.config", "rostros.listas") },
    // La distancia de captura de un portero facial: leerla es mirar la ficha; guardarla cambia el
    // equipo (se revisa por dentro, con el permiso de dispositivos).
    caras: { defecto: P("dispositivos.editar"), por: { leerCaraMin: S } },
    // La bitácora de los equipos de acceso: es el historial de esos equipos, con su permiso.
    "monitor-face": { defecto: P("historial") },
    // El comportamiento de una cara: la misma lectura que el de una matrícula.
    "rostro-comportamiento": { defecto: P("historial", "rostros", "vision") },
    // La base local de un lector (sus personas, tarjetas y rostros): leerla es mirar el equipo.
    "base-equipo": { defecto: P("dispositivos") },
    // Los rastreadores GPS. Tienen su módulo (Gestión GPS) desde el 23/11; el permiso de Dispositivos
    // sigue valiendo para lo mismo que antes. Qué alcanza para cada cosa está en lib/gps-permisos, y
    // cada acción lo vuelve a exigir por dentro: los comandos, según lo que el comando haga.
    gps: { defecto: P(...PUEDE_GPS.ver), por: {
        darDeAltaGps: P(...PUEDE_GPS.equipo), cambiarPuertaGps: P(...PUEDE_GPS.equipo), descartarGps: P(...PUEDE_GPS.equipo),
        renombrarGps: P(...PUEDE_GPS.config), atarVehiculoGps: P(...PUEDE_GPS.config), cambiarIconoGps: P(...PUEDE_GPS.config),
        guardarGeocercaGps: P(...PUEDE_GPS.config), borrarGeocercaGps: P(...PUEDE_GPS.config), guardarLimiteVelocidadGps: P(...PUEDE_GPS.config),
        guardarHorarioLaboralGps: P(...PUEDE_GPS.config), guardarServicioDireccionesGps: P(...PUEDE_GPS.config), levantarDireccionesGps: P(...PUEDE_GPS.config),
        compartirGps: P(...PUEDE_GPS.compartir), compartidosGps: P(...PUEDE_GPS.compartir), cortarCompartidoGps: P(...PUEDE_GPS.compartir),
        // Un comando puede ser una pregunta o un corte de motor: la puerta deja pasar a quien puede lo menos, y la acción decide.
        comandoGps: P(...PUEDE_GPS.operar), mandarComandoGps: P(...PUEDE_GPS.operar), valoresActualesGps: P(...PUEDE_GPS.operar),
        // El menú la pregunta con cualquier sesión, para saber si mostrar la entrada: contesta «no» a quien no puede ver.
        hayRastreadoresGps: S,
    } },
    // Abrir una puerta desde la ficha del portero: quien opera el acceso o quien administra equipos.
    // Comparar un rostro con un cuadro del portero no cambia nada: alcanza con ver dispositivos (se revisa por dentro).
    portero: { defecto: P("dispositivos.editar"), por: { abrirPuertaPortero: P("lpr.operar", "dispositivos.editar"), compararCaraPortero: S } },
    empresas: { defecto: P("ajustes") },
    estacionamiento: { defecto: P("ajustes") },
    "face-admin": { defecto: P("rostros.listas") },
    "face-resolve": { defecto: P("rostros.listas", "alarmas.atender", "guardia"), por: { resolveFaceEventAction: P("rostros.listas", "alarmas.atender", "guardia") } },
    "face-sync": { defecto: P("rostros.listas") },
    "face-verify": {
        defecto: P("rostros.listas"),
        // Verificar y buscar una cara son consultas.
        por: { verifyFaceAction: S, verifyIdentityAction: S, detectFaceAction: S, searchByPhotoAction: S },
    },
    floorplans: { defecto: P("mapa.editar") },
    // 14/12: infraestructura de CCTV. La red (cajas, equipos, tramos) pide su permiso propio; puntos y
    // cámaras, el de editar mapas. Cada acción lo vuelve a preguntar por dentro (lib/infraestructura-acceso).
    infraestructura: {
        defecto: P("mapa.infraestructura"),
        por: {
            crearPunto: P("mapa.editar"), moverPunto: P("mapa.editar"), editarPunto: P("mapa.editar"), borrarPunto: P("mapa.editar"),
            queSePierdeConPunto: P("mapa.editar"),
            crearCamara: P("mapa.editar"), editarCamara: P("mapa.editar"), enlazarEquipoCamara: P("mapa.editar"), borrarCamara: P("mapa.editar"),
        },
    },
    franja: { defecto: P("ajustes") },
    funciones: { defecto: P("ajustes"), por: { funcionActiva: S } },
    grabaciones: { defecto: P("dispositivos.editar") },
    groups: { defecto: P("grupos") },
    help: { defecto: P("ajustes") },
    history: { defecto: P("historial.exportar", "lpr.operar"), por: { visionParaExportar: S } },
    invitations: { defecto: P("invitados.gestionar", "guardia"), por: { setWaAllowlist: P("invitados.gestionar", "ajustes"), expireStaleInvitations: P("invitados.gestionar") } },
    "lpr-sync": { defecto: P("dispositivos.editar", "vehiculos.editar", "usuarios.editar") },
    "lpr-interiores": { defecto: P("lpr", "lpr.operar") },
    // Las últimas capturas de una cámara, para la pila del calibrador: quien calibra o quien opera LPR.
    calibrador: { defecto: P("dispositivos.editar", "lpr", "lpr.operar") },
    maps: { defecto: P("mapa.editar") },
    "modo-camara": { defecto: P("dispositivos.editar") },
    modules: { defecto: P("ajustes") },
    monitores: { defecto: P("monitores.config"), por: { listarEnlacesPantalla: P("monitores"), listarFuentesWeb: P("monitores") } },
    notifications: { defecto: P("notificaciones") },
    nvr: { defecto: P("dispositivos.editar") },
    padron: { defecto: P("vigilancia"), por: { guardarComportamientoPadron: P("vigilancia", "usuarios.editar") } },
    // El seguimiento de la Lista Amarilla: anotar y renovar piden lo mismo que editar la ficha
    // (vigilancia); leer la bitácora, la sesión, como leer la lista. `resumenSeguimiento` ya es lectura por nombre.
    "lista-amarilla": { defecto: P("vigilancia"), por: { bitacoraDe: S } },
    parking: { defecto: P("plazas.config") },
    plazas: { defecto: P("plazas.config") },
    procesos: { defecto: P("mantenimiento"), por: { auditoriaProcesos: P("mantenimiento") } },
    // La lista reunida de Usuarios › Proveedores (28/11) es lectura del padrón: quien lo ve, la ve.
    proveedores: { defecto: P("visitas", "usuarios.editar"), por: { serviciosReunidos: P("usuarios") } },
    // Prefijos observados y corrección en sombra (28/11): verlos es ver el historial; anotar el
    // veredicto de una corrección pide lo mismo que corregir la matrícula de un evento.
    prefijos: { defecto: P("historial"), por: { veredictoSombra: P("historial.exportar", "lpr.operar") } },
    provision: { defecto: P("dispositivos.editar") },
    // La salud de lectura de las lectoras (30/11): es mirar cómo leen las cámaras, lo mismo que el historial.
    "salud-lectura": { defecto: P("historial") },
    "pwa-subs": { defecto: P("notificaciones") },
    "queue-schedules": { defecto: P("filas.config") },
    queue: { defecto: P("filas.config"), por: { retryDispatchJob: P("filas", "filas.config"), enqueueReportDispatch: P("filas", "filas.config") } },
    registrations: { defecto: P("usuarios.editar"), por: { submitRegistrationSuggestion: S } },
    registro: { defecto: S },
    "roles-camaras": { defecto: S },
    search: { defecto: S },
    settings: {
        defecto: P("ajustes"),
        por: {
            // getSetting revisa por dentro: una clave secreta (token, clave, conexión) pide Ajustes.
            getSetting: "secreto",
            getAppBranding: S, getReportBranding: S, getSplashConfig: S, getLearnedPlates: S,
            // Las que tocan la base o el almacenamiento entero, o borran en masa.
            purgeAccessEvents: P("mantenimiento"), updateDatabaseUrl: P("mantenimiento"), runDatabaseMigrations: P("mantenimiento"),
            downloadBackup: P("mantenimiento"), restoreBackup: P("mantenimiento"), populateDatabase: P("mantenimiento"),
            clearLearnedPlates: P("mantenimiento"), getS3InternalClient: P("mantenimiento"), listBucketObjects: P("mantenimiento"),
            testExternalDbConnection: P("mantenimiento"), testDbConnection: P("mantenimiento"),
            // Lecturas de la infraestructura: sólo las pantallas de Ajustes.
            getDbStats: P("ajustes"), getStorageCapacity: P("ajustes"), listBuckets: P("ajustes"), getBucketStats: P("ajustes"),
            getBucketLifecycle: P("ajustes"), estadoCapturasLocales: P("ajustes"), getWahaSessions: P("ajustes"), getWahaHistory: P("ajustes"),
        },
    },
    structure: { defecto: P("ajustes") },
    tags: { defecto: P("vehiculos.editar") },
    units: { defecto: P("unidades.editar"), por: { assignUserToUnit: P("unidades.editar", "usuarios.editar"), unassignUserFromUnit: P("unidades.editar", "usuarios.editar") } },
    users: {
        defecto: P("usuarios.editar"),
        por: {
            getAdminsList: P("accesos"), saveAdmin: P("accesos"), deleteAdmin: P("accesos"),
            deleteAllUsers: P("mantenimiento"),
            saveGuard: P("guardia.puestos", "usuarios.editar"), deleteGuard: P("guardia.puestos", "usuarios.editar"), forceGuardLogout: P("guardia.puestos"),
            toggleBlacklist: P("vigilancia", "usuarios.editar"),
            registerFace: P("usuarios.editar", "rostros.listas"),
            quickRegisterPlate: P("lpr.operar", "vehiculos.editar", "usuarios.editar"),
            verifyGuardCredential: S, guardiaVigente: S,
        },
    },
    "matriculas-parecidas": { defecto: P("lpr", "historial", "vehiculos") },
    // El pedido del Monitor LPR: una lectura, alcanza con la sesión (como getAccessEvents).
    // Mirar el monitor lo puede quien ve LPR; sacar una chapa de la bandeja de frecuentes cambia lo
    // que ven todos los operadores, así que es de quien opera (2/12).
    "monitor-lpr": { defecto: P("lpr", "lpr.operar"), por: { ignorarFrecuente: P("lpr.operar") } },
    vehicles: { defecto: P("vehiculos.editar") },
    visitas: { defecto: P("visitas", "guardia"), por: { guardarAjustesVisitas: P("ajustes") } },
    watchlist: {
        defecto: P("vigilancia"),
        // Al registrar a alguien se hereda su marca de lista negra: lo dispara la ficha de la persona o del vehículo.
        por: { heredarListaNegraSiCorresponde: P("vigilancia", "usuarios.editar", "vehiculos.editar") },
    },
    "whatsapp-avisos": { defecto: P("notificaciones") },
};

/** `src/app/actions/<archivo>.ts#<función>` → su clase. `null`: no está en la tabla (no corre). */
export function claseDeAccion(nombre: string): ClaseAccion | null {
    const m = /^src\/app\/actions\/([\w-]+)\.ts#(\w+)$/.exec(nombre);
    if (!m) return null;
    const a = ACCIONES[m[1]];
    if (!a) return null;
    if (a.por && m[2] in a.por) return a.por[m[2]];
    if (!a.sinLecturas && LECTURA.test(m[2])) return "sesion";
    return a.defecto;
}
