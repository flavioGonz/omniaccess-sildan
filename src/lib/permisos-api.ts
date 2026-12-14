/**
 * Qué permiso pide cada ruta de /api que CAMBIA algo (POST, PUT, PATCH, DELETE) cuando la llama
 * una sesión del panel (openspec roles-y-permisos, «La API pide su permiso»). Las lecturas (GET)
 * siguen bastando con la sesión.
 *
 * Hasta el 23/10 el middleware dejaba pasar cualquier sesión válida: 136 de las 196 rutas no
 * preguntaban el rol. Las clases:
 *  · una lista de permisos: alcanza con uno;
 *  · `"sesion"`: alcanza con la sesión (una consulta que viaja por POST, como el OCR);
 *  · `"propio"`: la ruta tiene su propia regla y el middleware no se mete — las públicas y las de
 *    los equipos (webhooks, ticks con token), las de los enlaces de pantalla (/api/monitor) y las
 *    que deciden el permiso según lo que se pide (armar o desarmar una central).
 * La primera que calza gana: las específicas van antes. tests/permisos-api.test.ts falla si una
 * ruta que cambia algo no calza con ninguna.
 */
export type ClaseApi = "sesion" | "propio" | readonly string[];
const P = (...claves: string[]) => claves as readonly string[];

export const RUTAS_API: [RegExp, ClaseApi][] = [
    // ── Con su propia regla ──
    [/^\/api\/webhooks\//, "propio"],
    // La web de un equipo dentro de OmniAccess: abrirla y el intermediario miran ellos la sesión, el permiso y el pase.
    [/^\/api\/equipo-web\//, "propio"],
    [/^\/api\/monitor\//, "propio"],
    // La foto del celular para la pared: pública, la autoriza el token del QR (lib/monitor/subida).
    [/^\/api\/subida\//, "propio"],
    // La app OmniAccess Guard: verifica el servidor y al guardia con usuario y PIN (con su propio tope de intentos).
    [/^\/api\/guardia\/(servidor|entrar)$/, "propio"],
    [/^\/api\/(health|version|subscribe|queue-report|notifications\/event|visitas\/tick|vigilancia\/bot)$/, "propio"],
    [/^\/api\/(apk|push\/dispatch|topology|chatbot|onvif\/notify|invitado|branding|min-interior|devices\/health\/tick|devices\/usuarios\/tick)(\/|$)/, "propio"],
    // El censo del barrio: público a propósito (la ruta se defiende sola, ver /api/registro).
    [/^\/api\/registro$/, "propio"],
    [/^\/api\/queue\/(poll|vca-config|report\/send|reset|schedule\/tick|report\/tick)(\/|$)/, "propio"],
    // El motor de seguimiento con su token (x-tracking-token): lo llama el worker, no una persona.
    [/^\/api\/tracking\/(sighting|franja\/vision|franja\/mirar|calibracion|stays\/sweep)$/, "propio"],
    // Armar y desarmar pide «Control de centrales»; vincular y probar, «Configurar centrales»: lo decide la ruta.
    [/^\/api\/centrales\/[^/]+\/accion$/, "propio"],

    // ── Operación ──
    [/^\/api\/alarmas$/, P("alarmas.atender", "intrusion.atender")],
    [/^\/api\/avisos\/activas$/, P("alarmas.atender", "intrusion.atender", "guardia")],
    [/^\/api\/presencia$/, P("alarmas.atender", "visitas", "guardia")],
    [/^\/api\/barriomap$/, P("mapa.editar")],
    // 14/12: la red de cámaras. Leer lo decide la ruta (puntos y cámaras con ver el mapa; la red
    // con su permiso); importar sólo con el permiso de la red.
    [/^\/api\/infraestructura\/(red|importar|exportar)(\/|$)/, P("mapa.infraestructura")],
    // La galería de las garitas y las cámaras (9/12). Leer lo decide la ruta (pide ver el mapa o los equipos).
    [/^\/api\/galeria(\/|$)/, P("mapa.galeria", "mapa.editar")],
    [/^\/api\/history\/import$/, P("mantenimiento")],
    [/^\/api\/history\//, "sesion"],
    [/^\/api\/(matriculas\/en-base|ocr|modes\/pin)$/, "sesion"],
    // ── Video ──
    [/^\/api\/acuseek\//, P("acuseek")],
    [/^\/api\/clip\//, P("grabaciones")],
    [/^\/api\/evidencias$/, P("grabaciones")],
    [/^\/api\/playback\//, P("grabaciones", "ajustes")],
    [/^\/api\/grabador\/buscar$/, P("grabaciones")],
    [/^\/api\/grabador\//, P("dispositivos.editar")],
    [/^\/api\/nvr\/canal-vivo$/, P("video", "dispositivos.editar")],
    // La grilla de Dispositivos pregunta de cuándo es la foto guardada de cada equipo: una lectura que viaja por POST.
    [/^\/api\/devices\/fotos$/, "sesion"],
    [/^\/api\/devices\/(ptz|stream)$/, P("video", "dispositivos.editar")],
    // Exportar el inventario es LEER: lo baja quien ve Dispositivos. Las claves y los usuarios los decide
    // la ruta, que para eso pide «Editar dispositivos» (3/12: antes caía en la regla general y el botón
    // se le ofrecía a un rol al que el servidor le contestaba 403).
    [/^\/api\/devices\/exportar$/, P("dispositivos", "dispositivos.editar")],
    // ── Intrusión ──
    [/^\/api\/intrusion\//, P("intrusion.reglas")],
    // ── Alarm Hub ──
    [/^\/api\/centrales\/eventos(\/|$)/, P("hub.tratar")],
    [/^\/api\/centrales(\/|$)/, P("hub.config")],
    // ── OmniVision ──
    // La vuelta de las capturas programadas: la llama vision-worker con el token interno, no una persona.
    [/^\/api\/vision\/objetos\/capturas\/vuelta$/, "propio"],
    // La lista negra que leyó OmniVision y la cámara no: la llama vision-worker con el token interno.
    [/^\/api\/vision\/relectura\/lista-negra$/, "propio"],
    [/^\/api\/vision\/(buscar|parecidos\/|vocabulario\/historial)/, P("vision")],
    [/^\/api\/vision\//, P("vision.config")],
    // ── Equipos, seguimiento ──
    [/^\/api\/tracking\/(probe|frame|camera-rule|service|calibration|enabled|stays\/verify)$/, P("dispositivos.editar", "ajustes")],
    // Las cuentas locales de los equipos (openspec usuarios-de-equipos): su propio permiso, delicado.
    [/^\/api\/devices\/(usuarios\/|[^/]+\/usuarios(\/|$))/, P("dispositivos.usuarios")],
    [/^\/api\/devices\//, P("dispositivos.editar")],
    [/^\/api\/queue\/onvif-topics$/, P("filas.config")],
    // ── Padrón ──
    [/^\/api\/users\/[^/]+\/face$/, P("usuarios.editar")],
    // La bandeja del censo: aprobar una carga da de alta un residente y sus matrículas.
    [/^\/api\/censo$/, P("usuarios.editar")],
    // La planilla del padrón: crea lotes, personas y códigos del censo.
    [/^\/api\/administraciones\/padron$/, P("usuarios.editar")],
    // Las invitaciones: cargar la planilla y mandar los correos con la clave de cada lote.
    [/^\/api\/censo\/invitaciones$/, P("usuarios.editar")],
    // La planilla en blanco para que la administración complete: mismo permiso que importarla.
    [/^\/api\/censo\/invitaciones\/plantilla$/, P("usuarios.editar")],
    // Traer la bitácora de un control de acceso al historial: lee el equipo y escribe acá.
    [/^\/api\/devices\/bitacora$/, P("dispositivos.editar")],
    // Reiniciar la tasa de lectura (30/11): cambia desde cuándo se mide cada cámara; es de quien las configura.
    [/^\/api\/lpr\/read-rate$/, P("dispositivos.editar")],
    // Las personas de un control de acceso: altas, bajas y cambios adentro del equipo.
    [/^\/api\/devices\/personas-equipo$/, P("dispositivos.editar")],
    // ── Administración ──
    [/^\/api\/(notifications\/test|push\/test|wa\/session)$/, P("notificaciones")],
    [/^\/api\/manuals$/, P("ajustes")],
    [/^\/api\/test$/, P("mantenimiento")],
];

/** La clase de una ruta de /api, o null si no está en la tabla. */
export function claseDeApi(pathname: string): ClaseApi | null {
    for (const [re, c] of RUTAS_API) if (re.test(pathname)) return c;
    return null;
}

export const METODOS_DE_ESCRITURA = new Set(["POST", "PUT", "PATCH", "DELETE"]);
