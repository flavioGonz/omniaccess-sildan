/**
 * Qué sabe hacer de verdad OmniAccess con cada marca.
 *
 * Esto existe porque el formulario de alta ofrecía diez fabricantes como si los diez
 * funcionaran igual, y no es así. Los drivers están todos escritos, pero siete de ellos
 * tienen los métodos VACÍOS —no lanzan un error, no avisan nada: devuelven sin hacer nada:
 *
 *     async upsertCredential(credential, device) {
 *     }
 *
 * El resultado es el peor de todos: dar de alta una cámara Dahua, mandarle una matrícula,
 * ver que "salió bien", y descubrir el lunes que la barrera no abre. No falla: MIENTE que
 * funcionó. Un error habría sido mejor.
 *
 * Así que este catálogo no describe lo que cada driver promete implementar, sino lo que
 * de verdad hace, leído uno por uno. La interfaz lo usa para decirlo ANTES de que alguien
 * cargue un equipo, y no después.
 *
 * **Cómo mantenerlo.** Cuando un driver se complete de verdad, se actualiza acá — y se
 * actualiza acá porque es el único lugar que la interfaz mira. Si alguien implementa
 * DahuaDriver y se olvida de esta tabla, el alta va a seguir avisando que no anda, que es
 * el lado seguro del olvido.
 */

/** Las cosas que un equipo puede hacer por OmniAccess. */
import CAMBIOS from "./cambios.json";

export type Capacidad = "lpr" | "rostro" | "rfid" | "bitacora" | "relé" | "conteo" | "video" | "usuarios" | "sesiones" | "alarmas" | "analiticas" | "posicion" | "comandos" | "altavoz";

export const QUE_ES: Record<Capacidad, string> = {
    lpr: "Cargarle matrículas y que abra por patente",
    rostro: "Cargarle rostros y que abra por cara",
    rfid: "Cargarle tarjetas y llaveros",
    bitacora: "Leerle el registro de quién pasó",
    "relé": "Abrirle la puerta a distancia",
    conteo: "Leerle el aforo y los cruces de una zona",
    video: "Ver su video y sacarle cuadros",
    usuarios: "Leerle las cuentas locales (y, más adelante, crearlas y borrarlas)",
    sesiones: "Ver quién está conectado y desde qué IP",
    alarmas: "Recibir sus alarmas y traducirlas",
    analiticas: "Recibir sus analíticas (cruces, zonas, conteos) sin mirarle el video",
    posicion: "Saber dónde está, por dónde anduvo y cómo está el vehículo que lo lleva",
    comandos: "Preguntarle y mandarle órdenes por la conexión que él mismo abre, sin gastar un SMS",
    altavoz: "Hacer sonar un mensaje en el sitio (disuasión)",
};

export type EstadoDriver = "andando" | "parcial" | "sin hacer";

export type Soporte = {
    marca: string;
    rotulo: string;
    estado: EstadoDriver;
    /** Lo que se probó y funciona contra equipos reales. */
    hace: Capacidad[];
    /** Una línea honesta sobre en qué punto está. */
    nota: string;
    /**
     * Por dónde avisa el equipo.
     *
     * 18/11, Nico: «el driver debe indicar el endpoint hook que expone para cada fabricante». No
     * es un detalle de programador: es el dato que hay que poner EN EL EQUIPO para que sus
     * eventos lleguen, y cada marca tiene el suyo. `null` cuando la marca no avisa sola y somos
     * nosotros los que le preguntamos (Dahua), o cuando no hay integración de eventos.
     */
    hook: { ruta: string; como: string } | null;
    /**
     * El documento del driver: qué se puede y qué no, cómo se conecta, cómo se da de alta.
     * 1/12, Mauricio: «vamos a subir uno para cada driver así tenemos claro qué podemos hacer, y
     * desde ahí mismo poder leerlo». El PDF vive en public/drivers/docs/. Sin documento, el cajón
     * lo dice en vez de esconder la sección.
     */
    documento?: { titulo: string; archivo: string; fecha: string; paginas: number };
    /**
     * Lo que se puede hacer por cada vía, cuando el driver tiene más de una (Dahua: OmniAccess va al
     * grabador, o el grabador llama al centro). Es lo medido contra el equipo real, no lo que promete
     * el protocolo. `nota`: el dato que lo respalda o lo que falta.
     */
    porVia?: { que: string; directa: Alcance; p2p: Alcance; nota?: string }[];
};
export type Alcance = "si" | "parcial" | "no" | "sin probar";

export const SOPORTE: Soporte[] = [
    {
        marca: "HIKVISION", rotulo: "Hikvision", estado: "andando",
        documento: { titulo: "Driver Hikvision y registro P2P por ISUP", archivo: "/drivers/docs/hikvision.pdf", fecha: "29/12/2026", paginas: 10 },
        hace: ["lpr", "rostro", "rfid", "bitacora", "relé", "video", "usuarios", "sesiones"],
        // «p2p» acá es ISUP 5.0 (hik-registro), medido el 7 y 8/12 contra un DS-7732NXI-K4.
        porVia: [
            { que: "Eventos de cruce de línea e intrusión", directa: "si", p2p: "si", nota: "Por ISUP: cruce de línea, intrusión, entrada y salida de región. El movimiento básico se descarta." },
            { que: "Foto del evento", directa: "si", p2p: "si", nota: "Por ISUP: primero una del vivo y después el cuadro del instante sacado de la grabación (8/12). El grabador rechaza la foto a pedido por el túnel." },
            { que: "Línea o zona dibujada sobre el evento", directa: "si", p2p: "si" },
            { que: "Recuadro de la persona o el vehículo", directa: "parcial", p2p: "no", nota: "Por ISUP el evento no trae la posición del objeto." },
            { que: "Video en vivo", directa: "si", p2p: "si", nota: "Por ISUP: primer cuadro en 2 a 4 s; 12 canales a la vez probados." },
            { que: "Reproducción de lo grabado y clip del evento", directa: "si", p2p: "si", nota: "Por ISUP desde el 8/12, por su propio puerto (7663): 30 s de grabación en menos de 5 s." },
            { que: "Leer canales, discos y salud del grabador", directa: "si", p2p: "si" },
            { que: "Leer las reglas de la cámara (calibrador)", directa: "si", p2p: "si", nota: "Por ISUP el pedido se reescribe al canal de la cámara." },
            { que: "Cambiar líneas y zonas desde el calibrador", directa: "si", p2p: "parcial", nota: "Por ISUP el grabador acepta la escritura por el túnel (8/12: línea y zona de un canal reescritas sin cambios). Falta un guardado hecho desde la pantalla." },
            { que: "Adoptar sin usuario ni clave", directa: "no", p2p: "si", nota: "Entra con su ID y la clave ISUP del centro, la misma para todos los equipos." },
            { que: "Matrículas, rostros, tarjetas y abrir puertas", directa: "si", p2p: "no", nota: "Por ISUP sólo se hizo lo de intrusión y video." },
        ],
        hook: { ruta: "POST /api/webhooks/hikvision", como: "En el equipo: Red › Servicios avanzados › HTTP listening (o Event › Notificación por HTTP). Es lo que hay que apuntar a OmniAccess para que sus pasadas lleguen solas." },
        nota: "Es la marca sobre la que se construyó el sistema y la que más cosas tiene probadas. Hoy es la única que sabe cargarle matrículas a un equipo. Sus controles de acceso y porteros (medidos el 18/11 contra un DS-K1T343MFWX y un DS-KV9503-WBE1) manejan tarjetas y rostros por ISAPI, y la bitácora del terminal se trae al historial. El portero NO tiene bitácora para consultar: avisa en el momento y hay que escucharlo.",
    },
    {
        marca: "AKUVOX", rotulo: "Akuvox", estado: "andando",
        documento: { titulo: "Driver Akuvox", archivo: "/drivers/docs/akuvox.pdf", fecha: "1/12/2026", paginas: 4 },
        hace: ["rostro", "rfid", "bitacora", "relé"],
        hook: { ruta: "POST /api/webhooks/akuvox", como: "En el portero: Intercom › Action URL / HTTP Event." },
        nota: "Porteros y terminales de rostro andando. No lee matrículas.",
    },
    {
        marca: "GRANDSTREAM", rotulo: "Grandstream (portero GDS)", estado: "parcial",
        documento: { titulo: "Driver Grandstream (portero GDS)", archivo: "/drivers/docs/grandstream.pdf", fecha: "1/12/2026", paginas: 4 },
        hace: ["video"],
        hook: { ruta: "POST /api/webhooks/grandstream", como: "En el portero: Alarm Action › HTTP." },
        nota: "Portero IP GDS (GDS3710/37xx). Hoy anda su video por RTSP, y el reconocimiento facial lo hace OmniVision+CompreFace sobre ese stream (modo face). El driver tiene la autenticación challenge/response VERIFICADA contra el equipo real (login con credenciales: ResCode 0) y lee su configuración. El manejo de tarjetas usa /goform/config según la API; falta una tarjeta cargada para confirmar el formato de la lista. Falta probar: abrir la puerta (hay que habilitar «HTTP API Remote Open Door» en el equipo y hacer una prueba controlada), su base de rostros nativa y la bitácora. No simula lo que no probó: esas acciones avisan en vez de hacer de cuenta que funcionaron.",
    },
    {
        marca: "BOSCH", rotulo: "Bosch", estado: "parcial",
        documento: { titulo: "Driver Bosch", archivo: "/drivers/docs/bosch.pdf", fecha: "1/12/2026", paginas: 4 },
        hace: ["conteo", "video", "analiticas"],
        hook: { ruta: "POST /api/webhooks/bosch", como: "En la cámara: Alarm Task Script / HTTP, o el envío de eventos ONVIF." },
        nota: "Cuenta gente de verdad: el aforo y los cruces salen de SUS analíticas por ONVIF (perfil M, el de metadatos/analítica), no de mirarle el video. Eso es lo que la hace distinta de una cámara genérica: la cámara ya hizo la cuenta y nosotros la leemos. No maneja credenciales ni abre nada.",
    },
    {
        /*
         * La cámara sin marca.
         *
         * Faltaba, y su ausencia obligaba a mentir: quien instalaba una cámara que no está
         * en la lista tenía que elegir una marca cualquiera para poder cargarla, y a partir
         * de ahí el sistema creía que podía hablarle por el driver de esa otra marca.
         *
         * Y sobre todo: para una cámara interior de seguimiento la marca no importa. No se
         * le manda nada — se le PIDE video, y eso se hace por RTSP con ffmpeg, que habla
         * con cualquiera. Lo que decide si sirve no es el fabricante sino el flujo:
         * resolución, códec y cuadros por segundo. Eso lo mide la prueba del canal.
         */
        marca: "GENERICA", rotulo: "Genérica · RTSP", estado: "parcial",
        documento: { titulo: "Driver Genérica · RTSP", archivo: "/drivers/docs/generica.pdf", fecha: "1/12/2026", paginas: 3 },
        hace: ["video"],
        hook: null,
        nota: "No tiene driver: OmniAccess no le manda nada ni le abre nada, y sólo le lee el video por RTSP — que es todo lo que necesita una cámara interior de seguimiento. (18/11: se llamaba «Genérica / ONVIF», y eso confundía. ONVIF no es una sola cosa: el perfil S es video, y el M es analítica. De una cámara acá no se usa ONVIF para nada; donde sí se usa es en Bosch, para leerle sus analíticas.) Probá el canal antes de darla de alta: lo que decide si sirve es la resolución y no la marca.",
    },
    {
        marca: "AXIS", rotulo: "Axis", estado: "sin hacer", hace: [], hook: null,
        documento: { titulo: "Driver Axis", archivo: "/drivers/docs/axis.pdf", fecha: "1/12/2026", paginas: 3 },
        nota: "No tiene driver escrito. Si sólo hace falta su video, cargála como genérica.",
    },
    {
        marca: "AVICAM", rotulo: "Avicam", estado: "sin hacer",
        documento: { titulo: "Driver Avicam", archivo: "/drivers/docs/avicam.pdf", fecha: "1/12/2026", paginas: 4 },
        hace: [],
        hook: { ruta: "POST /api/webhooks/avicam", como: "La ruta existe y recibe; el driver no le manda nada al equipo." },
        nota: "El driver está empezado pero sus funciones están vacías: no le va a llegar nada al equipo.",
    },
    {
        marca: "DAHUA", rotulo: "Dahua", estado: "parcial",
        // «altavoz» desde el 3/12: el DH-VCS-SH30 por su API web (lib/altavoz-terminal), medido en SST.
        hace: ["video", "analiticas", "altavoz"],
        hook: null,
        documento: { titulo: "Driver Dahua, registro P2P, altavoces y cámaras por P2P", archivo: "/drivers/docs/dahua.pdf", fecha: "29/12/2026", paginas: 13 },
        porVia: [
            { que: "Eventos de cruce de línea e intrusión", directa: "si", p2p: "si", nota: "Si llegan por las dos vías queda una sola detección." },
            { que: "Persona o vehículo, y qué regla disparó", directa: "si", p2p: "si" },
            { que: "Video en vivo", directa: "si", p2p: "si", nota: "Por P2P: principal y secundario, primer dato en menos de un segundo con el canal abierto." },
            { que: "Reproducción de lo grabado", directa: "si", p2p: "si", nota: "Por P2P se lee del disco del grabador: 60 s de 1440p en 3,6 s." },
            { que: "Clip y foto del evento en calidad de cámara", directa: "si", p2p: "si", nota: "Salen de la grabación. Un canal que no grabó ese instante queda con la foto chica." },
            { que: "Foto que sube el propio grabador", directa: "no", p2p: "parcial", nota: "Llega en una parte de los eventos y a veces tarde." },
            { que: "Línea de tiempo de lo grabado", directa: "no", p2p: "si" },
            { que: "Cámara suelta (sin grabador): eventos, foto y vivo", directa: "sin probar", p2p: "si", nota: "Adoptada por P2P el 7/12 (DH-P3D-3F-PV, dos lentes: una cámara por lente)." },
            { que: "Cámara suelta: grabación de su tarjeta microSD", directa: "sin probar", p2p: "si", nota: "Buscar, reproducir, clip y foto del instante (8/12). Llega a ritmo de reproducción: 46 s tardan 46 s." },
            { que: "Canales, discos y salud cuando la dirección del grabador no contesta", directa: "no", p2p: "si", nota: "Desde el 8/12 caen al canal P2P. «Usuarios del equipo» y «Comprobar» siguen yendo directo." },
            { que: "Leer las reglas de la cámara (líneas y zonas)", directa: "parcial", p2p: "si", nota: "Por la vía directa sólo se ven las reglas del grabador, no las de la cámara." },
            { que: "Cambiar líneas y zonas desde el calibrador", directa: "parcial", p2p: "sin probar", nota: "Escrito el 1/12 contra las reglas de la cámara; falta probar un guardado." },
            { que: "Leer y escribir la configuración del equipo", directa: "si", p2p: "si" },
            { que: "Audio del video", directa: "no", p2p: "no", nota: "Llega pero se descarta." },
            { que: "Altavoz IP: mensaje grabado y voceo (DH-VCS-SH30)", directa: "si", p2p: "no", nota: "Por la API web del altavoz, que tiene que estar en una red a la que llegue el servidor. No pasa por el grabador." },
            { que: "Altavoz IP: volumen y grabar mensajes desde el panel", directa: "sin probar", p2p: "no", nota: "Escrito el 3/12; falta confirmarlo en uso." },
            { que: "Horarios por analítica, salidas de alarma, sirenas", directa: "no", p2p: "no" },
            { que: "Cargar usuarios o abrir puertas", directa: "no", p2p: "no", nota: "El driver no lo hace: avisa en vez de simular." },
            { que: "Lectura de matrículas con cámara Dahua", directa: "no", p2p: "no" },
        ],
        nota: "Los eventos de intrusión de un grabador Dahua llegan por dos vías. La de siempre: OmniAccess le deja una conexión HTTP abierta y él manda por ahí (dahua-events.js), que necesita llegar al grabador. Y la nueva (1/12): el registro automático, donde es el grabador el que llama al centro y por esa conexión llegan los eventos y se le lee y escribe la configuración, sin abrir puertos en el sitio (dahua-registro.js; se prende y se le cambia el puerto acá abajo). Si las dos están activas queda una sola detección. Con «Video por P2P» prendido, el vivo y la grabación viajan por ahí también (1/12): el vivo por las conexiones de más que el grabador abre al entrar, y la grabación leída de su disco, más rápido que en tiempo real. Lo que NO hace el driver: cargarle credenciales ni abrirle la puerta; esas funciones siguen vacías y avisan en vez de simular. Altavoces (3/12): el altavoz IP DH-VCS-SH30 se da de alta como «Altavoz IP» y se maneja por su propia API web —no por el CGI de Dahua, que no tiene—: mensajes grabados, voceo y volumen.",
    },
    {
        marca: "INTELBRAS", rotulo: "Intelbras", estado: "sin hacer", hace: [], hook: null,
        documento: { titulo: "Driver Intelbras", archivo: "/drivers/docs/intelbras.pdf", fecha: "1/12/2026", paginas: 4 },
        nota: "El driver existe pero sus funciones están vacías: no le va a llegar nada al equipo.",
    },
    {
        marca: "MILESIGHT", rotulo: "Milesight", estado: "sin hacer", hace: [], hook: null,
        documento: { titulo: "Driver Milesight", archivo: "/drivers/docs/milesight.pdf", fecha: "1/12/2026", paginas: 4 },
        nota: "El driver existe pero sus funciones están vacías: no le va a llegar nada al equipo.",
    },
    {
        marca: "UNIFI", rotulo: "Ubiquiti UniFi", estado: "sin hacer", hace: [], hook: null,
        documento: { titulo: "Driver Ubiquiti UniFi", archivo: "/drivers/docs/unifi.pdf", fecha: "1/12/2026", paginas: 4 },
        nota: "El driver existe pero sus funciones están vacías: no le va a llegar nada al equipo.",
    },
    {
        marca: "UNIVIEW", rotulo: "Uniview", estado: "sin hacer", hace: [], hook: null,
        documento: { titulo: "Driver Uniview", archivo: "/drivers/docs/uniview.pdf", fecha: "1/12/2026", paginas: 4 },
        nota: "El driver existe pero sus funciones están vacías: no le va a llegar nada al equipo.",
    },
    {
        marca: "ZKTECO", rotulo: "ZKTeco", estado: "sin hacer", hace: [], hook: null,
        documento: { titulo: "Driver ZKTeco", archivo: "/drivers/docs/zkteco.pdf", fecha: "1/12/2026", paginas: 4 },
        nota: "El driver existe pero sus funciones están vacías: no le va a llegar nada al equipo.",
    },
    {
        /*
         * Paradox faltaba en esta tabla y ya estaba integrado (18/11, Nico: «creo que te faltó la
         * Paradox alarm hub que ya integramos»). Su integración no se parece a las demás porque
         * no hay un equipo al que hablarle: es un RECEPTOR que nos habla a nosotros.
         */
        marca: "PARADOX", rotulo: "Paradox (central de alarma)", estado: "andando",
        documento: { titulo: "Driver Paradox (central de alarma)", archivo: "/drivers/docs/paradox.pdf", fecha: "1/12/2026", paginas: 3 },
        hace: ["alarmas"],
        hook: { ruta: "TCP :10011 (ALARMAS_PUERTO_CMS)", como: "En el receptor IPC10: salida a automatización / CMS, apuntada a la IP de OmniAccess. También escucha SIA DC-09 en TCP y UDP :10010 para las centrales que lo hablan." },
        nota: "Las centrales Paradox con comunicador PCS/IP no hablan SIA DC-09: reportan a su receptor IPC10, y ese receptor le pasa los eventos al software de monitoreo. OmniAccess hace de software de monitoreo: escucha el puerto, contesta ACK a cada trama y traduce el Contact ID (lib-cms-salida). Entiende los tres formatos que saca el IPC10 —Sur-Gard MLR2-DG, Ademco CID-TCP y Ademco 685— y el lector es tolerante a propósito: Paradox no publica la trama exacta, así que se busca el bloque de cuenta, calificador, evento, grupo y zona esté donde esté, y cada trama cruda queda anotada para ajustarlo con la primera real. A la central NO se le manda nada: esto es de una sola mano.",
    },
    {
        /*
         * Los rastreadores GPS (20/11). Como Paradox, no es una marca del enum sino un PROTOCOLO:
         * GT06 lo hablan Concox, Jimi y una cantidad de clones sin nombre, y lo que importa para
         * integrarlos no es quién los fabricó sino qué idioma hablan. Y como Paradox, no hay un
         * equipo al que ir a buscar: es el rastreador el que se conecta a nosotros.
         */
        marca: "GT06", rotulo: "Rastreadores GPS · GT06 (Concox y clones)", estado: "parcial",
        documento: { titulo: "Driver Rastreadores GPS · GT06 (Concox y clones)", archivo: "/drivers/docs/gt06.pdf", fecha: "1/12/2026", paginas: 3 },
        hace: ["posicion", "comandos", "relé"],
        hook: {
            ruta: "TCP :1341 (GPS_PUERTO) — no es HTTP",
            como: "Por SMS al rastreador: SERVER,0,<IP pública de OmniAccess>,1341,0# y el APN de la SIM con APN,<apn>#. Se verifica con GPRSSET# (qué servidor tiene) y STATUS# (tiene que decir «GPRS:Link Up»). En el router hay que reenviar el TCP 1341 al servidor. El rastreador aparece solo en Dispositivos › GPS la primera vez que se conecta, y ahí se lo da de alta.",
        },
        nota: "Probado contra un clon con firmware W16_NP: login, latido (motor, batería, señal), posición con satélites y en movimiento, voltaje del vehículo, sus alarmas (corte de alimentación y vibración llegaron de verdad; SOS todavía no se vio una real), y comandos por GPRS (estado, posición, consulta y accionamiento del relé). El equipo NO pasa del login si el servidor no le contesta el acuse: por SMS dice «GPRS:Link Down» con señal fuerte, y parece roto cuando sólo está esperando. Encima de lo que manda el equipo, OmniAccess detecta que DEJÓ DE REPORTAR (que el equipo no puede avisar), cruza geocercas, marca lo que llegó atrasado y abre un caso en Gestión de alarmas. Medido con 1.000 rastreadores simulados reportando cada 10 s (scripts/carga-gps.js): ninguna posición perdida y acuses en menos de 2 ms. Parcial porque falta: configurar el rastreador a distancia y la posición por antenas cuando no hay satélites. El relé no se acciona con el vehículo andando (lib/gps-rele).",
    },
    {
        /*
         * El segundo protocolo (21/11). Entra por el mismo puerto que GT06: el receptor los
         * distingue por los primeros bytes. El rótulo dice «sin probar con un equipo» a propósito
         * (los estados son tres y ninguno es ése): está escrito contra la documentación del
         * fabricante y pasa sus tramas de ejemplo, pero un protocolo no está integrado hasta que
         * un equipo de verdad lo habló.
         */
        marca: "TELTONIKA", rotulo: "Rastreadores GPS · Teltonika (Codec 8 y 8E) — sin probar con un equipo", estado: "parcial",
        documento: { titulo: "Driver Rastreadores GPS · Teltonika (Codec 8 y 8E)", archivo: "/drivers/docs/teltonika.pdf", fecha: "1/12/2026", paginas: 3 },
        hace: ["posicion"],
        hook: {
            ruta: "TCP :1341 (GPS_PUERTO) — el mismo que GT06",
            como: "En el configurador de Teltonika (o por SMS): GPRS › Server Settings con el dominio o la IP pública de OmniAccess, puerto 1341, protocolo TCP, y Data Protocol en Codec 8 o Codec 8 Extended. El rastreador aparece solo en Dispositivos › GPS la primera vez que se conecta.",
        },
        nota: "Posición, motor (E/S 239), voltaje del vehículo (66), señal (21) y la salida 1 como relé (179, sólo lectura). Avisa lo que un GT06 no sabe: INHIBIDOR de señal (249), desenchufado (252), remolque (246), choque (247), exceso de velocidad (255) y pánico (prioridad 2 o la E/S 236). Todo lo demás —dejó de reportar, geocercas, consola— es lo mismo que en GT06. NO PROBADO CON UN EQUIPO REAL: escrito contra la documentación pública y verificado con las tramas de ejemplo del fabricante. Falta: comandos (Codec 12), para accionar la salida desde OmniAccess.",
    },
    {
        /*
         * El tercer protocolo (23/11), y el primero con datos del motor: TOPFLYtech, familia OBD
         * (cabecera 26 26). A diferencia de Teltonika, éste SÍ pasó por un equipo: un TorchX 110 de
         * Nico, que el receptor venía cortando por «no habla el protocolo». Lo que dice la nota como
         * visto, se vio en sus tramas; lo demás está marcado.
         */
        marca: "TOPFLY", rotulo: "Rastreadores GPS · TOPFLYtech OBD (TorchX, TLD)", estado: "parcial",
        documento: { titulo: "Driver Rastreadores GPS · TOPFLYtech OBD (TorchX, TLD)", archivo: "/drivers/docs/topfly.pdf", fecha: "1/12/2026", paginas: 3 },
        hace: ["posicion"],
        hook: {
            ruta: "TCP :1341 (GPS_PUERTO) — el mismo que GT06",
            como: "En el configurador de TOPFLYtech (por USB o Bluetooth): Network › IP1 con la IP pública o el dominio de OmniAccess y el puerto 1341; IP2 queda en 0.0.0.0. Se verifica en Status: IP1 tiene que decir «Connected». El rastreador aparece solo en Dispositivos › GPS la primera vez que se conecta.",
        },
        nota: "Probado con un TorchX 110: presentación, posición, hora, motor encendido, voltaje del vehículo, batería interna, corte de alimentación (abre un caso) y los datos de la SIM. Por el conector OBD lee TODO lo que el equipo trae del motor: vueltas, temperatura del refrigerante y del aire, carga, acelerador, presión de admisión, caudal de aire, nivel de combustible (en % o en litros), consumo instantáneo y combustible consumido, cuentakilómetros del equipo, número de chasis y códigos de falla. Se guardan con cada posición y se ven en la ficha del vehículo. Avisa temperatura alta (110 °C), código de falla nuevo, frenada, aceleración y giro bruscos, y choque. VISTO en tramas reales: vueltas, temperatura, carga, acelerador, presión, consumo y chasis. El consumo va en décimas de mililitro (deducido de las tramas: las fuentes dicen mililitros y daba 33 l/h regulando). SIN VER todavía, leído como el códec del fabricante: códigos de falla, conducción brusca, choque, caudal y nivel de combustible (el auto de la prueba no los manda), y las alarmas de pánico, velocidad, remolque, vibración e inhibidor. Informa 5 a 7 satélites andando bien: trae su mínimo (4). Los códigos de alarma van en hexadecimal (0x15 y 0x16 son «arrancó» y «se apagó»). La señal se lee como porcentaje. NO se lee: un mensaje del vehículo que ninguna fuente documenta (se anota en crudo), etiquetas Bluetooth y WiFi. Sin comandos. Las otras familias de la marca (25 25, 27 27) no se leen.",
    },
];

export const soporteDe = (marca: string) => SOPORTE.find((s) => s.marca === marca);

/**
 * El registro de cambios de cada driver, versionado (29/12, Mauricio: «con cada cambio y aprendizaje de la marca,
 * changelog del driver y su doc actualizada»). Vive en cambios.json porque lo leen dos: el cajón del driver y
 * scripts/docs-drivers/cambios.js, que arma con él la última página del PDF. Lo más nuevo va primero.
 * Con cada cambio de un driver: una entrada nueva ahí, `sh scripts/docs-drivers/anexos.sh` y las páginas acá.
 */
export type CambioDriver = { version: string; fecha: string; que: string[] };
export const cambiosDe = (marca: string): CambioDriver[] => (CAMBIOS as Record<string, CambioDriver[]>)[marca] || [];
export const versionDe = (marca: string): string | null => cambiosDe(marca)[0]?.version || null;

/**
 * Qué necesita cada clase de equipo para servir de algo.
 *
 * No es lo mismo "esta marca no está implementada" que "esta marca no sirve PARA ESTO".
 * Una Bosch anda perfecto contando gente y no sirve para una barrera; decir sólo "parcial"
 * no ayuda a decidir. Lo que hay que contestar es: el equipo que estoy por cargar, ¿va a
 * hacer lo que vine a que haga?
 */
export const NECESITA: Record<string, Capacidad[]> = {
    LPR_CAMERA: ["lpr"],
    LPR_INTERIOR: ["video"],
    NVR: ["video"],
    FACE_TERMINAL: ["rostro"],
    ACCESS_CONTROL: ["rfid"],
    DOOR_INTERCOM: ["relé"],
    QUEUE_COUNTER: ["conteo"],
    GPS: ["posicion"],
    SPEAKER: ["altavoz"],
};

export type Veredicto = {
    sirve: boolean;
    /** Lo que hace falta y el driver no hace. */
    faltan: Capacidad[];
    soporte?: Soporte;
};

/** ¿Esta marca sirve para esta clase de equipo? */
export function evaluar(marca: string, tipo: string): Veredicto {
    const soporte = soporteDe(marca);
    const necesita = NECESITA[tipo] || [];
    if (!soporte) return { sirve: false, faltan: necesita };
    const faltan = necesita.filter((c) => !soporte.hace.includes(c));
    return { sirve: faltan.length === 0, faltan, soporte };
}

/** ¿Se pueden leer las cuentas locales de esta marca? (openspec usuarios-de-equipos) */
export const leeUsuarios = (marca: string) => !!soporteDe(marca)?.hace.includes("usuarios");
