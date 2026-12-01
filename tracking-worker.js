// La configuracion sale de .env, igual que la del resto del sistema.
//
// Hasta ahora este proceso NO lo leia: su entorno era el del shell desde el que se lo
// arranco a mano, capturado por pm2 y guardado ahi para siempre. Eso convertia cualquier
// ajuste en .env en una ilusion -- se editaba el archivo, se reiniciaba, y no pasaba nada,
// porque el valor efectivo estaba congelado en el volcado de pm2. Llego a haber dos
// verdades distintas sobre el mismo parametro y ninguna forma de saber cual corria.
require("dotenv").config();

/**
 * Pasarela de camaras comunes -> Omni-LPR -> avistamientos.
 *
 * Una camara comun no sabe leer matriculas, pero sirve como sensor. Esta pasarela
 * la convierte en lector apoyandose en el contenedor de Omni-LPR, y todo corre por
 * fuera del camino de la barrera: si esto se cae, el control de acceso sigue igual.
 *
 * Tres decisiones que valen la pena explicar, porque son las que hacen la diferencia
 * entre "lee a veces" y "lee siempre que pasa un auto":
 *
 * 1. RECORTAR ANTES DE ESCALAR. El canal principal de estas camaras entrega
 *    2688x1520. Si se achica el cuadro entero a 1280 antes de leerlo, la chapa
 *    pierde mas de la mitad de sus pixeles justo cuando mas se necesitan. Aca se
 *    recorta primero la zona de interes a resolucion nativa y recien despues se
 *    limita el lado largo. La imagen que ve el lector es mas chica Y tiene mas
 *    detalle donde importa: sube el acierto y baja el consumo al mismo tiempo.
 *
 * 2. QUE DISPARE LA CAMARA. El modo "escena" mira el cambio global de imagen, asi
 *    que se despierta con una sombra o una rama y se pierde un auto rapido entre
 *    dos muestras. Estas Hikvision clasifican persona/vehiculo en el propio equipo:
 *    en modo "camara" la pasarela escucha su flujo de eventos y solo lee cuadros
 *    cuando el equipo dice que paso un vehiculo. La GPU queda en reposo el resto
 *    del tiempo.
 *
 * 3. RAFAGA Y VOTACION. Una lectura suelta es una apuesta. Cada disparo toma varios
 *    cuadros -- incluidos los de justo ANTES del aviso, que suelen ser los mejores,
 *    gracias a un buffer circular -- los lee todos y los consolida: gana la matricula
 *    en la que coinciden, caracter por caracter. Asi se resuelven los 0/O y 8/B por
 *    acuerdo entre cuadros, y lo que aparece una sola vez se descarta por sospechoso.
 *    Se guarda UN avistamiento por paso, no una fila por cuadro.
 *
 * Configuracion: dispositivos de tipo LPR_INTERIOR (Dispositivos LPR) con su URL
 * RTSP, zona de interes y modo de disparo. Se mantiene el Setting TRACK_CAMERAS
 * como respaldo de instalaciones viejas.
 */
const { spawn, execFile } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { normalizarChapa } = require("./lib-chapa");
const geometriaLpr = require("./lib-geometria-lpr");
const { claseDeLectura, resultadoDeRafaga, VACIA } = require("./lib-rafaga-resultado");
const { uploadToS3 } = require("./lib-s3");
const sharp = require("sharp");
const { PrismaClient } = require("@prisma/client");

// Claves de los equipos cifradas en la base: se leen descifradas (lib-cifrado-datos, punto 5).
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());
const LPR_URL = process.env.OMNI_LPR_URL || "http://127.0.0.1:8000";
const APP_URL = process.env.INTERNAL_BASE_URL || "http://127.0.0.1:10001";
const MIN_CONF = Number(process.env.TRACKING_MIN_CONFIDENCE || 0.6);
const DIR_SHOTS = process.env.TRACKING_SHOTS_DIR || "/datos/track";
/**
 * Cuantas inferencias van al lector a la vez. UNA.
 *
 * El lector se cayo tres veces en dos dias, siempre igual y siempre despues de horas
 * leyendo bien:
 *
 *     [E:onnxruntime CudaCall] CUDA failure 700: an illegal memory access
 *       gpu_data_transfer.cc line=91  cudaMemcpyAsync(... HostToDevice ...)
 *     terminate called ... device free failed: cudaErrorIllegalAddress
 *
 * No es falta de memoria (479 de 6144 MiB) ni un cuadro en particular: es una copia hacia
 * la GPU que encuentra el contexto en mal estado. Y en el log del lector, justo antes de
 * cada caida, hay DIEZ conexiones simultaneas.
 *
 * onnxruntime con el proveedor CUDA **no es seguro de usar concurrentemente sobre la misma
 * sesion**. Es la unica explicacion que da cuenta de las tres caracteristicas juntas: que
 * pase despues de horas, que no dependa del cuadro, y que deje el contexto envenenado.
 *
 * El precio es latencia por rafaga, no lecturas: las baldosas se leen todas igual, una
 * despues de la otra. Y una rafaga mas lenta que termina vale infinitamente mas que una
 * rapida que tumba el lector por horas.
 *
 * Si algun dia se sube, que sea MIDIENDO: subir a 2 y esperar una semana sin caidas antes
 * de pensar en 3. Estaba en 6.
 */
const MAX_EN_VUELO = Number(process.env.TRACKING_MAX_INFLIGHT || 1);

// Ancho maximo que se le manda al lector DESPUES del recorte. No se agranda nunca:
// si el recorte ya es mas chico, va tal cual (ampliar no inventa detalle, solo gasta).
const ANCHO_MAX = Number(process.env.TRACKING_MAX_WIDTH || 1600);
// Buffer circular: cuantos cuadros recientes se guardan para poder mirar hacia atras.
const MEMORIA_CUADROS = Number(process.env.TRACKING_RING || 12);
// Ventana de la rafaga alrededor del disparo.
const RAFAGA_ANTES_MS = Number(process.env.TRACKING_BURST_BEFORE_MS || 800);
const RAFAGA_DESPUES_MS = Number(process.env.TRACKING_BURST_AFTER_MS || 1200);
const RAFAGA_MAX_CUADROS = Number(process.env.TRACKING_BURST_FRAMES || 8);
// Tiempo mudo tras resolver una rafaga, para no leer el mismo auto tres veces.
const MUDO_MS = Number(process.env.TRACKING_QUIET_MS || 4000);
/** Disparo por OmniVision: cada cuánto se pregunta por pistas nuevas, y la ráfaga. */
const OMNI_CADA_MS = Number(process.env.TRACKING_OMNI_POLL_MS || 1000);
/** OmniVision mira cada ~2-3 s: la pista se abre con el auto ya en cuadro, así que se mira más atrás. */
const OMNI_ANTES_MS = Number(process.env.TRACKING_OMNI_BEFORE_MS || 2500);
const OMNI_DESPUES_MS = Number(process.env.TRACKING_OMNI_AFTER_MS || 2500);
/** Cuadros de antes y en total por ráfaga: cada cuadro son ~6 baldosas contra el presupuesto por minuto. */
const OMNI_PREVIOS = Number(process.env.TRACKING_OMNI_PREV_FRAMES || 4);
const OMNI_CUADROS = Number(process.env.TRACKING_OMNI_FRAMES || 8);
const OMNI_FPS = Number(process.env.TRACKING_OMNI_FPS || 3);
/**
 * Un vehículo QUIETO no dispara: el seguimiento renumera a un auto estacionado y cada número nuevo
 * es una pista nueva (la camioneta de la casa de la LPR Interior). Quieto = una pista de los
 * últimos OMNI_QUIETO_VENTANA_MS que duró más de OMNI_QUIETO_MIN_MS y cuyo pie se movió menos de
 * OMNI_QUIETO_MOV (fracción del cuadro). Una pista nueva que se le superpone (IoU) no dispara.
 */
const OMNI_QUIETO_VENTANA_MS = 30 * 60_000;
const OMNI_QUIETO_MIN_MS = 60_000;
const OMNI_QUIETO_MOV = 0.04;
const OMNI_QUIETO_IOU = 0.5;
/** Microsegundos sin datos del RTSP antes de que ffmpeg corte y se reenganche (ver engancharCamara). */
const RTSP_SIN_DATOS_US = Number(process.env.TRACKING_RTSP_TIMEOUT_US || 15_000_000);
// Cuantos cuadros tienen que coincidir para dar una lectura por buena...
const COINCIDENCIAS_MIN = Number(process.env.TRACKING_MIN_AGREE || 2);
// ...salvo que una sola lectura venga muy segura.
const CONF_ALTA = Number(process.env.TRACKING_HIGH_CONF || 0.85);
/**
 * Cuadros rotos: no mandarselos al lector.
 *
 * El 20 de setiembre el contenedor del lector murio, y segundos antes habia tirado esto:
 *
 *     cv2.error: (-215:Assertion failed) !_src.empty() in function 'cvtColor'
 *
 * Le llego una imagen vacia. Es el mismo cuadro roto que aparecio calibrando la franja: en
 * Calle 22, que transmite HEVC, cada varias capturas el decodificador arranca sin
 * referencia ("Could not find ref with POC 0") y entrega una imagen gris de 94 KB donde
 * las buenas pesan un megabyte.
 *
 * No esta probado que ese cuadro cause el fallo de GPU que mato al contenedor. Lo que si
 * esta claro es que es basura que le estamos dando de comer, que cuesta una inferencia, y
 * que el lector contesta 500 — asi que la rafaga se pierde igual.
 *
 * El filtro no tiene un tamano fijo posible: cuanto pesa un cuadro depende de la camara, de
 * la escena y de la hora. La referencia sale de la propia camara, igual que el area tipica
 * de las chapas (src/lib/recuadros.ts), y el unico parametro es cuanto se tolera bajar. Sin
 * muestras suficientes no se filtra: preferible mandar un cuadro dudoso que tirar los
 * buenos por una referencia inventada.
 */
const CUADRO_MIN_BYTES = Number(process.env.TRACKING_CUADRO_MIN_BYTES || 4096);
const CUADRO_FACTOR = Number(process.env.TRACKING_CUADRO_FACTOR || 4);
const CUADRO_MUESTRAS = Number(process.env.TRACKING_CUADRO_MUESTRAS || 12);

/** Cuantas chapas se atienden por recorte: mas que esto en una baldosa es ruido. */
const CHAPAS_POR_BALDOSA = Number(process.env.TRACKING_PLATES_PER_TILE || 3);
/**
 * Piso para releer. La segunda lectura cuesta dos inferencias y sirve para decidir
 * entre B y 8, no para rescatar un recorte de pasto que el detector creyo chapa: por
 * debajo de esto la lectura se va a descartar igual, y releerla es GPU tirada.
 */
const RELEER_MIN = Number(process.env.TRACKING_RECHECK_MIN || 0.35);
// Si la camara dejo de avisar por este tiempo, la pasarela vuelve sola al disparo
// por escena. Vale para una regla mal dibujada, un firmware que dejo de clasificar
// o un cambio en la camara hecho desde su propia web: el seguimiento sigue dando
// algo en vez de quedarse mudo sin que nadie se entere.
const RESPALDO_MS = Number(process.env.TRACKING_FALLBACK_MS || 15 * 60 * 1000);
// El lector reescala la imagen por dentro antes de buscar la matricula, asi que lo
// que decide si la ve no son los pixeles de la foto sino QUE FRACCION del encuadre
// ocupa la chapa. Mandar un cuadro panoramico es peor que mandar tres pedazos: la
// misma calle entera devuelve nada, y partida en baldosas devuelve la matricula con
// 0,9 de confianza. De ahi que el cuadro se corte antes de leerlo.
const BALDOSA_PX = Number(process.env.TRACKING_TILE_PX || 800);
const BALDOSA_SOLAPE = Number(process.env.TRACKING_TILE_OVERLAP || 0.18);
// Techo de inferencias por rafaga, para que una calle con movimiento no acapare la GPU.
const INFERENCIAS_MAX = Number(process.env.TRACKING_BURST_INFER || 24);

/**
 * Techo de inferencias por minuto y por camara. El presupuesto.
 *
 * INFERENCIAS_MAX acota cada rafaga, pero no cuantas rafagas por minuto, y ahi estaba el
 * agujero: en respaldo por escena, con el mudo en cuatro segundos, una camara puede abrir
 * quince rafagas por minuto y pedir trescientas sesenta inferencias. Multiplicado por las
 * camaras, eso es la GPU al 100%.
 *
 * Y el detonante puede ser una linea de cruce mal dibujada. Eso estaba mal de raiz: una
 * analitica mal puesta tiene que dar POCAS LECTURAS, no saturar el hardware. El costo de
 * un error de calibracion lo tiene que pagar la calibracion, no la maquina.
 *
 * Con el presupuesto, lo peor que puede hacer una camara mal apuntada es gastar su propia
 * cuota y quedarse sin turno hasta el minuto siguiente. El techo es por camara y no
 * global a proposito: una camara desbocada no le puede comer el turno a las que andan
 * bien.
 */
const PRESUPUESTO_POR_MIN = Number(process.env.TRACKING_INFER_PER_MIN || 90);

/**
 * El respaldo por escena se gana seguir.
 *
 * Cuando la camara deja de avisar se cae al disparo por escena, y hasta ahora se quedaba
 * ahi para siempre y al mismo ritmo, sin que nadie midiera si servia de algo. Calle 21
 * estuvo asi moliendo cuadros donde no habia ninguna chapa.
 *
 * Es el mismo principio del barrendero de estadias: la ausencia solo es evidencia si uno
 * estaba mirando. Aca al reves — mirar solo vale la pena si algo se ve. Rafagas seguidas
 * sin sacar una matricula son la prueba de que ese respaldo no esta rindiendo, y entonces
 * se espacia. En cuanto saca una, recupera el ritmo de una vez: no se castiga a una calle
 * tranquila por estar tranquila.
 */
const RESPALDO_PACIENCIA = Number(process.env.TRACKING_FALLBACK_PATIENCE || 4);
/**
 * Cuantas ventanas de silencio hay que aguantar, con el flujo vivo, antes de sospechar de
 * la regla. Cuatro por quince minutos es una hora: mas que cualquier bache de transito
 * razonable de madrugada, y bastante menos que una noche entera.
 */
const RESPALDO_TOLERANCIA = Number(process.env.TRACKING_FALLBACK_TOLERANCE || 4);
const RESPALDO_MUDO_MAX_MS = Number(process.env.TRACKING_FALLBACK_MAX_QUIET_MS || 4 * 60 * 1000);

/**
 * Cuadros por segundo del respaldo.
 *
 * Antes salia de `cam.fps`, que es el ritmo pensado para el modo por aviso: ahi la rafaga
 * dura un segundo y lo que se quiere son varios cuadros del auto pasando. El respaldo
 * mira continuo, asi que heredar ese numero era pedir seis cuadros por segundo las
 * veinticuatro horas. Tiene su propio ritmo, y es bajo.
 */
const RESPALDO_FPS = Number(process.env.TRACKING_FALLBACK_FPS || 2);

/**
 * Vigia del motor: cuando el lector esta vivo pero no lee.
 *
 * El 19 de setiembre el contenedor quedo en un estado en el que contestaba /api/health en
 * dos milisegundos, aceptaba cada pedido con 200 y no devolvia una sola matricula. Nadie
 * se entero durante casi tres horas: el panel decia "en marcha", el lector respondia, y lo
 * unico raro era la GPU al 100%, que ademas era mentira.
 *
 * Esa es la firma, y es muy especifica:
 *
 *     uso 100%   potencia 37,5 de 70 W   57 grados   cero lecturas
 *
 * Con trabajo de verdad esos dos numeros van juntos: si la placa calcula, consume. Uso
 * alto con la placa a media maquina significa que hay un hilo de CUDA girando en vacio, no
 * que haya cola de trabajo. Y si ademas no salio ninguna lectura, no es que este ocupada:
 * esta trabada.
 *
 * Un reinicio programado de madrugada no alcanza para esto --lo de hoy empezo a las 16:24
 * y habria dejado el barrio ciego hasta la noche-- y encima lo esconderia: cada mañana
 * amaneceria sano y nadie sabria cuantas veces se cayo. Asi que el vigia actua cuando
 * pasa, y el reinicio nocturno queda como red, no como cura.
 */
const MOTOR_VIGIA = (process.env.TRACKING_ENGINE_WATCH || "true") !== "false";
/** Minutos seguidos con la firma antes de dar el motor por trabado. */
const MOTOR_MINUTOS = Number(process.env.TRACKING_ENGINE_STALL_MIN || 8);
const MOTOR_USO_MIN = Number(process.env.TRACKING_ENGINE_STALL_USE || 95);
/** Fraccion del limite de potencia por debajo de la cual el uso alto es espera, no trabajo. */
const MOTOR_POTENCIA_FRAC = Number(process.env.TRACKING_ENGINE_STALL_POWER || 0.7);
/**
 * Tope de reinicios por dia.
 *
 * Si reiniciar no lo arregla, el problema es otro y seguir reiniciando solo agrega un
 * corte cada ocho minutos encima de lo que ya esta mal.
 */
const MOTOR_REINICIOS_DIA = Number(process.env.TRACKING_ENGINE_MAX_RESTARTS || 4);
/** Hora local del reinicio de red. Vacio lo desactiva. */
const MOTOR_HORA_NOCTURNA = process.env.TRACKING_ENGINE_NIGHTLY ?? "4";
const MOTOR_CONTENEDOR = process.env.TRACKING_ENGINE_CONTAINER || "omni-lpr";
/**
 * Cuantos minutos seguidos sin que el lector conteste antes de reiniciarlo.
 *
 * Esto faltaba, y era el agujero mas grande del vigia: sabia detectar al lector VIVO PERO
 * TRABADO --GPU girando sin leer-- y era ciego al caso mas simple, que el lector no este.
 * La deteccion de trabado exige uso alto de GPU; con el contenedor muerto el uso cae a
 * cero, asi que no se cumplia y no se reiniciaba nada.
 *
 * Paso de verdad: el 20 de setiembre a las 13:35 el contenedor murio con un
 * cudaErrorIllegalAddress (senal 11) y se quedo abajo. La politica de Docker era
 * unless-stopped y tampoco lo levanto, porque el demonio habia perdido contacto con el
 * shim. Media hora sin leer una sola matricula, y lo unico que lo decia era un punto rojo
 * en una pantalla que nadie estaba mirando.
 *
 * Dos minutos porque un reinicio del propio contenedor tarda menos que eso en contestar:
 * con uno solo se reiniciaria a si mismo en el medio del arranque.
 */
/** Minutos contestando y fallando todo antes de reiniciar. Ver la tercera regla. */
const MOTOR_ROTO_MIN = Number(process.env.TRACKING_MOTOR_ROTO_MIN || 3);
const MOTOR_MUDO_MIN = Number(process.env.TRACKING_ENGINE_DEAD_MIN || 2);
const LECTOR_URL = (process.env.OMNI_LPR_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

/** La misma pregunta que hace la pantalla de configuracion, para que no discrepen. */
async function lectorContesta() {
    try {
        const r = await fetch(`${LECTOR_URL}/api/health`, { signal: AbortSignal.timeout(4000) });
        return r.ok;
    } catch {
        return false;
    }
}

const motor = { sospecha: 0, mudo: 0, roto: 0, reinicios: [], nocturnaHecha: null, potenciaMax: null };

// Modelos del lector. El detector por defecto del contenedor es el de 384 px, el mas
// chico de los seis: achica cualquier imagen a eso antes de buscar nada, y por eso un
// cuadro panoramico no devolvia ninguna matricula. Medido sobre el mismo cuadro:
//   384 -> nada · 512 -> 0,41 · 640 -> 0,68 · s-608 -> 0,64
// y en caliente la diferencia es de 15 a 24 ms, asi que no hay motivo para el chico.
const DETECTOR = process.env.TRACKING_DETECTOR || "yolo-v9-t-640-license-plate-end2end";
const OCR = process.env.TRACKING_OCR || "cct-xs-v1-global-model";
// Segunda lectura sobre el recorte de la chapa, con el modelo grande. Es barata porque
// la imagen es diminuta, y es donde se juegan las confusiones de un solo caracter.
const OCR_FINO = process.env.TRACKING_OCR_FINE || "cct-s-v1-global-model";
const RELEER = (process.env.TRACKING_SECOND_PASS || "true") !== "false";

let token = process.env.TRACKING_TOKEN || "";
const camarasVivas = new Map();   // nombre -> estado de esa camara

const log = (...a) => console.log(new Date().toISOString(), "[track]", ...a);

/** Modos en los que es la camara la que avisa: por zona de intrusion o por cruce de linea. */
const porAviso = (m) => m === "camara" || m === "zona" || m === "linea";
/**
 * Disparo por OmniVision (19/10, Nico: «la LPR Interior, que es RTSP y no ANPR, detecta poco»).
 * Una cámara sin analítica propia no avisa cuándo pasa un auto, y el respaldo por cambio de
 * imagen se despierta con viento, sombras y luz: medido en el lab, la LPR Interior hizo 9, 7 y 2
 * lecturas por día y se espaciaba sola por ráfagas secas, mientras OmniVision veía en la misma
 * cámara 1141 pistas de vehículos en 24 h. En este modo el aviso lo da OmniVision: cuando el
 * registro abre la pista de un vehículo (ObjetoVisto) en esta cámara, se abre una ráfaga con los
 * cuadros de antes y de después, como cuando avisa la cámara. ffmpeg muestrea continuo (sin el
 * filtro de escena) para tener esos cuadros en memoria.
 */
const porOmni = (m) => m === "omnivision";

// Contadores del minuto en curso. Se vuelcan a la muestra y se ponen en cero.
const contadores = { disparos: 0, lecturas: 0, descartes: 0, fueraDeLinea: 0, frenados: 0, fallos: 0 };

/**
 * Los mismos contadores, pero por cámara.
 *
 * Existe porque el panel de "tasa de lectura" no podía decir nada del seguimiento. Ese
 * panel mide AccessEvent con accessType = 'PLATE', o sea los eventos de barrera: la
 * cámara Hikvision dispara siempre y escribe NO_LEIDA cuando no reconoce, así que el
 * denominador viene solo.
 *
 * Acá no hay nada de eso. Cuando el lector no reconoce nada no se escribe ninguna fila:
 * una ráfaga seca no deja rastro en PlateSighting. Contar avistamientos daría un número
 * sin denominador — "Calle 21 leyó 40 chapas" no dice si leyó el 90% o el 9%.
 *
 * El denominador verdadero es la RÁFAGA: cuántas veces se miró y cuántas de esas dieron
 * una lectura aceptada. Eso ya se contaba, pero global, y global no sirve para decidir:
 * si el total baja, no dice qué cámara hay que ir a mirar.
 *
 * Sólo entran las cámaras que tuvieron actividad en el minuto. Un minuto con cero
 * disparos aporta 0/0 a cualquier promedio, así que una fila de ceros sería peso muerto.
 */
const porCamara = new Map();

/** Para avisar UNA vez si una cámara llega sin identificador, y no en cada disparo. */
let avisoSinId = false;

function cuenta(cam, campo) {
    /*
     * `deviceId`, no `id`.
     *
     * Esto salió mal la primera vez y vale escribir por qué. El objeto de cámara lo arma
     * `camaras()` a mano y ahí el identificador se llama `deviceId`; yo escribí `cam?.id`,
     * que es `undefined` siempre. El `return` mudo que seguía descartaba TODAS las cuentas,
     * la tabla quedó vacía, y como los contadores globales seguían funcionando la pantalla
     * no mostraba nada raro. Un guard que descarta el valor bueno y no dice nada es el peor
     * error posible: anda, está mal, y no hay una sola línea en ningún log.
     *
     * Por eso ahora el caso imposible AVISA en vez de callarse, y se leen las dos claves:
     * si mañana el objeto cambia de forma, sigue contando.
     */
    const id = cam?.deviceId || cam?.id;
    if (!id) {
        if (!avisoSinId) {
            avisoSinId = true;
            log(`una camara llego sin identificador (${cam?.name || "sin nombre"}); `
                + "no se pueden contar sus muestras por camara");
        }
        return;
    }
    let c = porCamara.get(id);
    if (!c) {
        c = { nombre: cam.name || null, disparos: 0, lecturas: 0, descartes: 0, fueraDeLinea: 0, frenados: 0, reconexiones: 0,
            // En qué terminó cada ráfaga, una clase por ráfaga (lib-rafaga-resultado, 1/12).
            vacias: 0, releidas: 0, utiles: 0, fallidas: 0 };
        porCamara.set(id, c);
    }
    // El nombre se refresca cada vez: si lo renombraron en el alta, la muestra vieja ya
    // está escrita y la nueva tiene que salir con el nombre nuevo.
    if (cam.name) c.nombre = cam.name;
    c[campo]++;
}

// Ancho de la banda de la linea de pasada, medido en alturas de la chapa leida.
// Se mide asi y no en fracciones fijas porque la chapa se ve mas chica cuanto mas
// lejos esta: en alturas de chapa, la banda se adapta sola a la distancia.
const BANDA_ALTURAS = Number(process.env.TRACKING_LINE_BAND_HEIGHTS || 6);
const BANDA_MIN = Number(process.env.TRACKING_LINE_BAND_MIN || 0.06);
const BANDA_MAX = Number(process.env.TRACKING_LINE_BAND_MAX || 0.35);

async function ajuste(clave, porDefecto = null) {
    try { const r = await prisma.setting.findUnique({ where: { key: clave } }); return r?.value ?? porDefecto; }
    catch { return porDefecto; }
}

/** La ubicacion sale del mapa del barrio, asi no hay que escribir coordenadas a mano. */
async function ubicacionesDelMapa() {
    try {
        const r = await prisma.setting.findUnique({ where: { key: "BARRIO_MAP" } });
        const d = JSON.parse(r?.value || "{}");
        const m = {};
        for (const c of d?.cameras || []) if (c?.deviceId) m[c.deviceId] = { lat: c.lat, lng: c.lng };
        return m;
    } catch { return {}; }
}

async function camaras() {
    // Funcion opcional: con el interruptor de Modos > LPR apagado no corre nada.
    if ((await ajuste("OMNI_LPR_ENABLED", "false")) !== "true") return [];

    const lista = [];
    try {
        const ubic = await ubicacionesDelMapa();
        const devs = await prisma.device.findMany({
            // Y los porteros a los que se les prendió «Leer matrículas» en su ficha (13/11): su cámara
            // suele mirar un portón de servicio. Entran por el mismo camino que una LPR interior.
            where: { deviceType: { in: ["LPR_INTERIOR", "DOOR_INTERCOM", "ACCESS_CONTROL"] }, trackEnabled: true, NOT: { rtspUrl: null } },
            select: {
                id: true, name: true, rtspUrl: true, ip: true, username: true, password: true,
                trackScene: true, trackRoi: true, trackMinConf: true, trackFps: true, trackTrigger: true,
                trackLine: true, trackAcceso: true, direction: true, lprGeometria: true,
            },
        });
        // Los de un área apagada (Dispositivos, lib/apagado.ts) no se leen.
        let apagados = new Set();
        try { apagados = new Set(JSON.parse(await ajuste("EQUIPOS_APAGADOS", "[]") || "[]").map(String)); } catch { }
        for (const d of devs) {
            if (!d.rtspUrl || !d.rtspUrl.trim()) continue;
            if (apagados.has(d.id)) continue;
            let roi = null;
            try { roi = d.trackRoi ? JSON.parse(d.trackRoi) : null; } catch { }
            let linea = null;
            try { linea = d.trackLine ? JSON.parse(d.trackLine) : null; } catch { }
            if (linea && !(Number.isFinite(linea.x1) && Number.isFinite(linea.y1)
                && Number.isFinite(linea.x2) && Number.isFinite(linea.y2))) linea = null;
            lista.push({
                name: d.name,
                rtsp: d.rtspUrl.trim(),
                deviceId: d.id,
                ip: d.ip || null,
                usuario: d.username || null,
                clave: d.password || null,
                lat: ubic[d.id]?.lat ?? null,
                lng: ubic[d.id]?.lng ?? null,
                escena: d.trackScene ?? undefined,
                roi,
                linea,
                confianza: d.trackMinConf ?? undefined,
                fps: d.trackFps ?? undefined,
                disparo: d.trackTrigger || "escena",
                // Carriles, zonas de captura y lineas de cruce (lib-geometria-lpr, 26/11). null =
                // sin geometria o apagada: decide la compuerta de siempre.
                geo: geometriaLpr.leerGeometria(d.lprGeometria),
                // Una interior que mira un acceso reporta sus lecturas como ENTRY/EXIT, no
                // como INTERNAL: es lo que las distingue de un auto pasando por una calle.
                tipoEvento: d.trackAcceso && (d.direction === "ENTRY" || d.direction === "EXIT") ? d.direction : "INTERNAL",
            });
        }
    } catch (e) { log("no se pudieron leer los dispositivos interiores:", e.message); }

    if (lista.length === 0) {
        const raw = await ajuste("TRACK_CAMERAS", "[]");
        try {
            const arr = JSON.parse(raw || "[]");
            if (Array.isArray(arr)) lista.push(...arr.filter((c) => c && c.rtsp && c.name && c.activa !== false));
        } catch { }
    }
    return lista;
}

// ─────────────────────────── Lectura ───────────────────────────

/**
 * Parte un cuadro en baldosas con solape. El solape importa: una matricula justo en
 * la union se perderia en las dos mitades, y con 18% siempre cae entera en alguna.
 */
async function baldosas(jpeg) {
    try {
        const meta = await sharp(jpeg).metadata();
        const an = meta.width || 0, al = meta.height || 0;
        if (!an || !al) return [{ jpeg, dx: 0, dy: 0, AN: 0, AL: 0 }];
        const cols = Math.max(1, Math.ceil(an / BALDOSA_PX));
        const filas = Math.max(1, Math.ceil(al / BALDOSA_PX));
        if (cols === 1 && filas === 1) return [{ jpeg, dx: 0, dy: 0, AN: an, AL: al }];

        const anchoUtil = an / cols, altoUtil = al / filas;
        const margenX = anchoUtil * BALDOSA_SOLAPE, margenY = altoUtil * BALDOSA_SOLAPE;
        const trozos = [];
        for (let f = 0; f < filas; f++) {
            for (let c = 0; c < cols; c++) {
                const x = Math.max(0, Math.round(c * anchoUtil - margenX));
                const y = Math.max(0, Math.round(f * altoUtil - margenY));
                const w = Math.min(an - x, Math.round(anchoUtil + 2 * margenX));
                const h = Math.min(al - y, Math.round(altoUtil + 2 * margenY));
                if (w < 60 || h < 40) continue;
                trozos.push({
                    jpeg: await sharp(jpeg).extract({ left: x, top: y, width: w, height: h }).jpeg({ quality: 88 }).toBuffer(),
                    dx: x, dy: y, AN: an, AL: al,
                });
            }
        }
        return trozos.length ? trozos : [{ jpeg, dx: 0, dy: 0, AN: an, AL: al }];
    } catch {
        return [{ jpeg, dx: 0, dy: 0, AN: 0, AL: 0 }];
    }
}

/**
 * Donde cayo la chapa dentro del CUADRO ENTERO, en fracciones {x,y,w,h}.
 *
 * El detector trabaja sobre la baldosa, asi que devuelve pixeles relativos a ella.
 * Sin esta traduccion el recuadro no sirve para nada: ni para saber si el auto se
 * movio, ni para saber si paso por la linea.
 */
function recuadroEnCuadro(caja, t) {
    if (!caja || !t || !t.AN || !t.AL) return null;
    const x1 = (t.dx + caja.x1) / t.AN, x2 = (t.dx + caja.x2) / t.AN;
    const y1 = (t.dy + caja.y1) / t.AL, y2 = (t.dy + caja.y2) / t.AL;
    const x = Math.min(x1, x2), y = Math.min(y1, y2);
    const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
    if (!(w > 0 && h > 0) || x < -0.05 || y < -0.05 || x > 1.05 || y > 1.05) return null;
    return { x: +x.toFixed(4), y: +y.toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4), ar: t.AN / t.AL };
}

/**
 * La linea de pasada, aplicada como COMPUERTA y no como alambre.
 *
 * Un alambre de verdad (cruzar de un lado al otro) necesita dos lecturas del mismo
 * auto en lados opuestos. Aca los autos no van despacio y no hay barrera que los
 * frene, asi que muchas pasadas dejan una sola lectura buena: pedir el cruce
 * perderia justo los autos que mas interesan.
 *
 * Entonces la linea define una banda: cuenta lo que pasa CERCA de ella y se descarta
 * lo demas. Un auto estacionado en otra parte del cuadro no entra nunca. Uno parado
 * justo sobre la linea si entra, y de ese se ocupa la deteccion de quieto, que lo
 * agrupa en una sola estadia en vez de repetirlo.
 *
 * Las distancias van en alturas de cuadro (la x se corrige por la relacion de
 * aspecto), que es lo que se ve derecho en la imagen.
 */
function cercaDeLaLinea(recuadro, linea) {
    const ar = recuadro.ar || 1;
    const px = (recuadro.x + recuadro.w / 2) * ar, py = recuadro.y + recuadro.h / 2;
    const x1 = linea.x1 * ar, y1 = linea.y1, x2 = linea.x2 * ar, y2 = linea.y2;
    const vx = x2 - x1, vy = y2 - y1;
    const largo2 = vx * vx + vy * vy;
    if (largo2 < 1e-9) return { pasa: true, motivo: "linea degenerada" };
    const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / largo2));
    const cx = x1 + t * vx, cy = y1 + t * vy;
    const d = Math.hypot(px - cx, py - cy);
    const banda = Math.min(BANDA_MAX, Math.max(BANDA_MIN, recuadro.h * BANDA_ALTURAS));
    const lado = Math.sign(vx * (py - y1) - vy * (px - x1));
    return {
        pasa: d <= banda, lado,
        detalle: `${d.toFixed(3)} de la linea, banda ${banda.toFixed(3)}`,
    };
}

/**
 * La zona de interes, aplicada a la chapa y no al cuadro.
 *
 * Que el recorte ya venga acotado no alcanza: la zona suele abarcar media imagen, y
 * adentro entran igual los autos estacionados contra el cordon. Se pide que el centro
 * de la chapa caiga adentro, con un poco de aire por el borde.
 */
function dentroDeLaZona(recuadro, roi) {
    const px = recuadro.x + recuadro.w / 2, py = recuadro.y + recuadro.h / 2;
    const aire = 0.02;
    const dentro = px >= roi.x - aire && px <= roi.x + roi.w + aire
        && py >= roi.y - aire && py <= roi.y + roi.h + aire;
    return { pasa: dentro, detalle: `chapa en ${px.toFixed(2)},${py.toFixed(2)}` };
}

/**
 * La compuerta, segun lo que el calibrador tenga elegido para esa camara.
 *
 * El calibrador permite cambiar entre zona y linea, asi que las dos tienen que hacer
 * algo de verdad: la que esta activa es la que filtra. Sin recuadro no se filtra nada
 * -- mejor una lectura de mas que una camara que se calla sola por un cambio del lector.
 */
/** El rebote de la geometria de lectura: chapa|elemento -> cuando se acepto, por camara. */
const REBOTES = new Map();
function memoriaRebote(cam) {
    const k = cam.deviceId || cam.name;
    if (!REBOTES.has(k)) REBOTES.set(k, new Map());
    return REBOTES.get(k);
}

function compuerta(recuadro, cam) {
    if (!recuadro) return { pasa: true, motivo: "sin recuadro" };
    if (cam.disparo === "linea" && cam.linea) {
        return { ...cercaDeLaLinea(recuadro, cam.linea), motivo: "linea" };
    }
    if (cam.roi && Number.isFinite(cam.roi.w) && Number.isFinite(cam.roi.h) && cam.roi.w > 0 && cam.roi.h > 0) {
        return { ...dentroDeLaZona(recuadro, cam.roi), motivo: "zona" };
    }
    return { pasa: true, motivo: "sin geometria" };
}

/**
 * Cuantas llamadas al lector lleva la rafaga en curso, y cuanto costaron.
 *
 * Sin esto, "la rafaga tarda 3,5 s" no se puede atacar: no hay forma de saber si se va en
 * partir el cuadro, en detectar o en la segunda lectura. Se estimo a ojo una vez y la
 * conclusion fue equivocada.
 */
const medidor = { llamadas: 0, ms: 0 };

async function invocar(herramienta, cuerpo, ms = 20000) {
    const t0 = Date.now();
    try {
        return await invocarReal(herramienta, cuerpo, ms);
    } catch (e) {
        /*
         * Contar los fallos del lector, que es el dato que faltaba.
         *
         * Cero lecturas no dice nada por si solo: puede ser que no paso ningun auto. Cero
         * lecturas CON fallos es otra cosa completamente: el lector esta contestando, y
         * esta contestando mal. Sin este contador las dos se ven iguales desde afuera, y
         * por eso el vigia no podia distinguir una calle tranquila de un lector roto.
         */
        contadores.fallos++;
        throw e;
    } finally {
        medidor.llamadas++;
        medidor.ms += Date.now() - t0;
    }
}

async function invocarReal(herramienta, cuerpo, ms = 20000) {
    const r = await fetch(`${LPR_URL}/api/v1/tools/${herramienta}/invoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(ms),
    });
    if (!r.ok) throw new Error(`Omni-LPR ${r.status}`);
    const d = await r.json();
    return d?.content?.[0]?.data || [];
}

/** Promedio de la confianza por caracter que devuelve el OCR. */
const promedio = (c) => (Array.isArray(c) ? (c.length ? c.reduce((a, b) => a + b, 0) / c.length : 0) : (c ?? 0));

/**
 * Lee una imagen y devuelve { plate, confidence, chars } o null.
 *
 * Son dos pasos a proposito. El primero encuentra donde esta la chapa; el segundo la
 * relee sola, ya recortada, con el modelo de OCR grande. Leer una imagen de 50x25 con
 * el modelo bueno cuesta casi nada, y es justo donde se decide si dice B o D.
 */
async function leerMatriculas(jpeg) {
    const items = await invocar("detect_and_recognize_plate", {
        image_base64: jpeg.toString("base64"),
        detector_model: DETECTOR,
        ocr_model: OCR,
    });

    // Todas las chapas del recorte, no la mejor.
    //
    // Antes se devolvia una sola y eso rompia la escena tipica de una calle de barrio:
    // un auto pasando y dos estacionados contra el cordon. El quieto se lee mejor que
    // el que se mueve -- esta enfocado y no arrastra -- asi que ganaba siempre, y el
    // auto que de verdad paso se perdia. Comprobado en un cuadro real de Calle 22: el
    // Corsa estacionado quedo registrado con 0,90 y el Tiida que salia no quedo.
    const crudas = [];
    for (const it of items) {
        // Forma de chapa del Mercosur, corregida por posición (lib-chapa.js); si no, es ruido.
        const norm = normalizarChapa(it?.ocr?.text);
        if (!norm) continue;
        const texto = norm.plate;
        const conf = Math.min(promedio(it?.ocr?.confidence) || 0, it?.detection?.confidence ?? 1);
        // `molde`: lo que dijo el lector antes de corregir por posición, sólo si se corrigió algo. No
        // interviene en el voto: es para que la ficha del evento diga qué carácter se corrigió (30/11).
        const crudo = norm.cambios > 0 ? String(it?.ocr?.text || "").toUpperCase().replace(/[^A-Z0-9]/g, "") : null;
        crudas.push({ plate: texto, confidence: conf, chars: it?.ocr?.confidence, caja: it?.detection?.bounding_box || null, molde: crudo && crudo.length === texto.length ? crudo : null });
    }
    if (!crudas.length) return [];

    // Tope por recorte: mas de esto en una baldosa es ruido del detector, y cada una
    // cuesta dos inferencias mas en la segunda lectura.
    crudas.sort((a, b) => b.confidence - a.confidence);
    const elegidas = crudas.slice(0, CHAPAS_POR_BALDOSA);

    if (!RELEER) return elegidas.map((m) => ({ ...m, chars: Array.isArray(m.chars) ? m.chars : null }));

    let meta = null;
    try { meta = await sharp(jpeg).metadata(); } catch { }

    const salida = [];
    for (const m of elegidas) {
        let fin = m;
        if (meta && m.caja && m.confidence >= RELEER_MIN) {
            try {
                // Un poco de aire alrededor: el recorte justo suele comerse el borde del ultimo caracter.
                const aire = 0.12;
                const an = m.caja.x2 - m.caja.x1, al = m.caja.y2 - m.caja.y1;
                const x = Math.max(0, Math.round(m.caja.x1 - an * aire));
                const y = Math.max(0, Math.round(m.caja.y1 - al * aire));
                const w = Math.min((meta.width || 0) - x, Math.round(an * (1 + 2 * aire)));
                const h = Math.min((meta.height || 0) - y, Math.round(al * (1 + 2 * aire)));
                if (w > 20 && h > 10) {
                    const recorte = await sharp(jpeg).extract({ left: x, top: y, width: w, height: h }).jpeg({ quality: 95 }).toBuffer();
                    const [a, b] = await Promise.all([releer(recorte, OCR), releer(recorte, OCR_FINO)]);
                    // Los dos modelos sobre la chapa recortada son una SEGUNDA OPINION, no un
                    // reemplazo. Cuando coinciden, esa lectura vale mas que la del cuadro entero
                    // y se toma. Cuando no coinciden, el caracter dudoso existe de verdad: se
                    // deja la primera pero con menos confianza, para que decida la votacion de
                    // la rafaga en vez de darla por buena.
                    //
                    // No es teorico: sobre una chapa real el cuadro entero decia SBW3369 con
                    // 0,98 y el recorte decia SBV3369, que es lo que dice la chapa. La confianza
                    // alta no garantiza que este bien; el acuerdo entre dos modelos ayuda mas.
                    if (a && b && a === b) {
                        fin = { plate: a, confidence: Math.max(m.confidence, 0.9), chars: null, caja: m.caja };
                    } else if (a && b) {
                        fin = { ...m, confidence: m.confidence * 0.8 };
                    } else if (a || b) {
                        const uno = a || b;
                        fin = uno !== m.plate ? { ...m, confidence: m.confidence * 0.9 } : m;
                    }
                }
            } catch { /* si la segunda lectura falla, vale la primera */ }
        }
        salida.push({ plate: fin.plate, confidence: fin.confidence, chars: Array.isArray(fin.chars) ? fin.chars : null, caja: fin.caja || null, molde: fin.plate === m.plate ? m.molde || null : null });
    }
    return salida;
}

/**
 * Dos lecturas del mismo auto o de autos distintos.
 *
 * El OCR no devuelve siempre lo mismo para la misma chapa -- ese es justamente el
 * motivo por el que despues se vota -- asi que agrupar por texto exacto separaria en
 * dos al mismo auto. Se agrupa por parecido: mismo largo y pocos caracteres de
 * diferencia. Dos autos distintos no se parecen en seis o siete posiciones.
 */
function mismaChapa(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length === b.length) {
        const tolera = a.length >= 6 ? 2 : 1;
        let d = 0;
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) { d++; if (d > tolera) return false; }
        return true;
    }
    // Chapa cortada. El baldoseado parte la chapa cuando cae en el borde de una baldosa,
    // y la lectura vuelve con un pedazo: AAU90 donde dice AAU9032. Cambia el largo, asi
    // que la comparacion por parecido no lo agarra nunca, y el mismo auto estacionado
    // llego a abrir dos estadias el mismo segundo en Calle 22 por este motivo.
    const corta = a.length < b.length ? a : b;
    const larga = a.length < b.length ? b : a;
    if (corta.length < 5 || larga.length - corta.length > 3) return false;
    return larga.startsWith(corta) || larga.endsWith(corta);
}

/**
 * Tiene forma de matricula, o es un invento del lector?
 *
 * El OCR devuelve texto aunque no haya chapa: un cartel, el numero de una casa. Entraron
 * asi 1111 y CWA111 como si fueran vehiculos. No se exige el molde uruguayo exacto (hay
 * chapas viejas, de moto y extranjeras); se exige lo minimo que toda chapa cumple y el
 * ruido no: largo razonable, y letras Y numeros a la vez.
 * Esto tambien lo controla la API; aca ahorra el viaje.
 */
function pareceMatricula(p) {
    // Desde el 15/10: formato Mercosur (más moto y vieja uruguaya), ver lib-chapa.js.
    return !!normalizarChapa(p);
}

/** Parte las lecturas de la rafaga en un grupo por vehiculo. */
function agruparPorVehiculo(lecturas) {
    const grupos = [];
    for (const l of lecturas) {
        let g = grupos.find((x) => mismaChapa(x.patron, l.plate));
        if (!g) { g = { patron: l.plate, mejorConf: -1, lecturas: [] }; grupos.push(g); }
        g.lecturas.push(l);
        // El patron del grupo es la lectura mas segura vista hasta ahora: si la primera
        // fue mala, el grupo no queda anclado a ella.
        if (l.confidence > g.mejorConf) { g.patron = l.plate; g.mejorConf = l.confidence; }
    }
    return grupos;
}

/**
 * Relee una chapa ya recortada. Ojo: esta herramienta devuelve otra forma que la de
 * deteccion -- { plate } en vez de { ocr: { text } } -- y no trae confianza por caracter.
 * Leer mal esa forma fue lo que hizo que la segunda lectura no hiciera nada durante un rato.
 */
async function releer(recorte, modelo) {
    try {
        const d = await invocar("recognize_plate", { image_base64: recorte.toString("base64"), ocr_model: modelo }, 15000);
        const bruto = d?.[0]?.plate ?? d?.[0]?.ocr?.text ?? "";
        return normalizarChapa(bruto)?.plate || null;
    } catch { return null; }
}

/**
 * Consolida las lecturas de una rafaga.
 *
 * Primero vota el largo: las matriculas del pais tienen largo fijo, asi que una
 * lectura de otro largo casi siempre es un recorte mal hecho. Despues vota caracter
 * por caracter, pesando cada voto por la confianza de esa lectura: si tres cuadros
 * dicen "SCV4478" y uno dice "SCV447B", gana el 8 sin necesidad de descartar el
 * cuadro entero. Es lo que arregla los 0/O y 8/B, que es donde falla el OCR.
 */
function votar(lecturas) {
    if (!lecturas.length) return null;

    const porLargo = new Map();
    for (const l of lecturas) {
        const k = l.plate.length;
        porLargo.set(k, (porLargo.get(k) || 0) + l.confidence);
    }
    let largo = null, mejorPeso = -1;
    for (const [k, peso] of porLargo) if (peso > mejorPeso) { mejorPeso = peso; largo = k; }

    const utiles = lecturas.filter((l) => l.plate.length === largo);
    const texto = [];
    // Los caracteres en los que los cuadros no coincidieron: cuál ganó y contra cuáles. Sólo se
    // anota (para la ficha del evento); el voto es el de siempre.
    const dudas = [];
    for (let i = 0; i < largo; i++) {
        const votos = new Map();
        for (const l of utiles) {
            const c = l.plate[i];
            // El OCR da una confianza POR CARACTER. Usar el promedio de la lectura
            // desperdicia eso: si un cuadro esta segurisimo de seis letras y flojo de la
            // septima, conviene que pese mucho en las seis y poco en la septima.
            const peso = (Array.isArray(l.chars) && l.chars.length === l.plate.length ? l.chars[i] : l.confidence) || 0.01;
            votos.set(c, (votos.get(c) || 0) + peso);
        }
        let ganador = null, peso = -1;
        for (const [c, p] of votos) if (p > peso) { peso = p; ganador = c; }
        texto.push(ganador);
        if (votos.size > 1 && dudas.length < 4) dudas.push({ i, gano: ganador, contra: [...votos.keys()].filter((c) => c !== ganador).join("").slice(0, 4) });
    }
    const plate = texto.join("");

    // Cuantas lecturas respaldan exactamente el resultado, y con que confianza.
    const iguales = utiles.filter((l) => l.plate === plate);
    const apoyo = iguales.length || utiles.length;
    const confianza = (iguales.length ? iguales : utiles)
        .reduce((a, l) => a + l.confidence, 0) / (iguales.length || utiles.length);
    const maxima = Math.max(...utiles.map((l) => l.confidence));

    // Y lo que se corrigió por la forma de la matrícula en una lectura que respalda el resultado.
    const conMolde = iguales.find((l) => l.molde && l.molde.length === plate.length);
    const molde = conMolde ? [...plate].map((c, i) => (conMolde.molde[i] !== c ? { i, de: conMolde.molde[i], a: c } : null)).filter(Boolean).slice(0, 3) : [];

    return { plate, confidence: confianza, reads: apoyo, maxima, cuadros: lecturas.length, dudas, molde };
}

/**
 * La captura de un avistamiento va al almacén (MinIO), no al disco del servidor (25/11).
 *
 * Nico: «las capturas del seguimiento no llegan a MinIO: la pasarela las escribe en el disco del
 * servidor… esto debe cambiar ya, sino el server llenará su espacio». En /datos/track se juntaban sin
 * ningún límite (3,6 GB y creciendo el 25/11). Ahora van al bucket de LPR bajo `track/`, donde las
 * borra la regla de retención del bucket como al resto de las fotos de lecturas. Si el almacén no
 * contesta, se guarda en el disco como antes —una foto perdida es peor que una foto en el lugar
 * equivocado— y lo dice el log; /api/tracking/shot sirve las dos.
 */
async function guardarCuadro(jpeg, patente) {
    const nombre = `${patente}-${Date.now()}.jpg`;
    try {
        return await uploadToS3(jpeg, `track/${nombre}`, "image/jpeg", "lpr");
    } catch (e) {
        console.warn(`[track] la captura no subió al almacén (${e?.message || e}): queda en el disco`);
    }
    try {
        fs.mkdirSync(DIR_SHOTS, { recursive: true });
        fs.writeFileSync(path.join(DIR_SHOTS, nombre), jpeg);
        return `/api/tracking/shot/${nombre}`;
    } catch { return null; }
}

/** Una lectura que no se guarda (rebote) pero que el calibrador en vivo tiene que ver. */
async function avisarSoloVista(cam, v, trayectoria, veredicto) {
    try {
        await fetch(`${APP_URL}/api/tracking/sighting`, {
            method: "POST", headers: { "Content-Type": "application/json", "x-tracking-token": token },
            body: JSON.stringify({ soloVista: true, plate: v.plate, confidence: v.confidence, deviceId: cam.deviceId || null, trayectoria, veredicto, timestamp: new Date().toISOString() }),
            signal: AbortSignal.timeout(5000),
        });
    } catch { }
}

async function avisarAvistamiento(cam, lectura, url) {
    const r = await fetch(`${APP_URL}/api/tracking/sighting`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-tracking-token": token },
        body: JSON.stringify({
            plate: lectura.plate,
            confidence: lectura.confidence,
            reads: lectura.reads,
            // Cómo salió la lectura de la ráfaga, para el porqué del evento: no cambia qué se guarda.
            voto: { cuadros: lectura.cuadros ?? null, dudas: lectura.dudas || [], molde: lectura.molde || [] },
            bbox: lectura.recuadro || null,
            enPuerta: lectura.enPuerta !== false,
            trayectoria: lectura.trayectoria || null,
            veredicto: lectura.veredicto || null,
            puerta: lectura.puerta || null,
            deviceId: cam.deviceId || null,
            cameraName: cam.name,
            lat: cam.lat ?? null,
            lng: cam.lng ?? null,
            // Un carril «entra» o «sale» dice el sentido de ESA lectura (una camara que mira las dos manos).
            eventType: lectura.tipoEvento || cam.tipoEvento || "INTERNAL",
            snapshotUrl: url,
            timestamp: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(10000),
    });
    const d = await r.json().catch(() => ({}));
    // `repetido` y `quieto` dicen si es el mismo vehículo visto otra vez: los usa la cuenta de la tasa.
    return { status: r.status, estado: d?.estado || null, id: d?.id || null, nuevo: !!d?.nuevo, ignorado: d?.ignorado || null, repetido: !!d?.repetido, quieto: !!d?.quieto };
}

/**
 * Cierra las estadias vencidas: los vehiculos que se fueron.
 *
 * Es el unico aviso del seguimiento que no nace de algo que la camara vio, sino de algo
 * que dejo de ver. Un auto que arranca y se va no genera ninguna lectura, asi que sin
 * este barrido su estadia quedaria abierta para siempre.
 */
async function barrerEstadias() {
    try {
        const r = await fetch(`${APP_URL}/api/tracking/stays/sweep`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-tracking-token": token },
            signal: AbortSignal.timeout(15000),
        });
        const d = await r.json().catch(() => ({}));
        for (const c of d?.cerradas || []) {
            log(`se fue: ${c.plate} de ${c.camara || "una camara"} despues de ${c.minutos} min`);
        }
    } catch (e) {
        log(`no se pudieron cerrar las estadias: ${e.message}`);
    }
}

// ─────────────────────────── Presupuesto ───────────────────────────

/**
 * Lo que le queda a esta camara este minuto.
 *
 * Una ventana por minuto de reloj, no deslizante: mas barata y mas facil de explicar en
 * el log. Lo que importa es que exista el techo, no que sea suave.
 */
function presupuesto(est) {
    const minuto = Math.floor(Date.now() / 60000);
    if (est.gasto?.minuto !== minuto) est.gasto = { minuto, inferencias: 0 };
    return Math.max(0, PRESUPUESTO_POR_MIN - est.gasto.inferencias);
}

function gastar(est, inferencias) {
    presupuesto(est);
    est.gasto.inferencias += inferencias;
}

/**
 * Cuanto silencio le toca al respaldo despues de una rafaga.
 *
 * Con el disparo por aviso es siempre el mismo: la camara avisa cuando hay algo, y si
 * avisa dos veces seguidas es porque pasaron dos autos. Con el respaldo se duplica por
 * cada rafaga seca, hasta el techo.
 */
function mudoQueCorresponde(est) {
    if (porAviso(est.modoEfectivo) || porOmni(est.modoEfectivo)) return MUDO_MS;

    /*
     * Espaciar SOLO si el respaldo es el modo elegido, no si es una degradacion.
     *
     * Duplicar el silencio tras cada rafaga seca tiene sentido en una camara configurada
     * para mirar por escena en una calle tranquila: no hay nada, no vale la pena gastar.
     *
     * No lo tiene cuando la camara DEBERIA estar avisando y no avisa. Ahi el respaldo es
     * lo unico que queda, y espaciarlo es apagarle la luz a alguien que ya esta a oscuras:
     * menos miradas -> menos chances de leer -> mas rafagas secas -> todavia menos
     * miradas. Medido sobre cinco dias, las dos camaras pasaron 48,5 h en este modo (el
     * 20% del tiempo) y produjeron 19 de las 975 lecturas: el 2%. Parte de eso es que el
     * modo lee peor, y parte es que encima se estaba frenando solo.
     */
    if (porAviso(est.cam.disparo)) return MUDO_MS;

    const secas = Math.max(0, (est.secas || 0) - RESPALDO_PACIENCIA + 1);
    if (secas <= 0) return MUDO_MS;
    return Math.min(RESPALDO_MUDO_MAX_MS, MUDO_MS * 2 ** secas);
}

// ─────────────────────────── Rafagas ───────────────────────────

/** Abre una rafaga: junta los cuadros de antes y de despues, los lee y consolida. */
function disparar(est, motivo) {
    const ahora = Date.now();
    if (est.rafaga) return;                 // ya hay una abierta
    if (ahora < est.mudoHasta) return;      // acabamos de resolver una

    // El presupuesto se mira ANTES de juntar los cuadros: sin esto, una camara sin cuota
    // igual baldosea y descarta, que es casi todo el gasto de una rafaga.
    if (presupuesto(est) <= 0) {
        contadores.frenados++;
        cuenta(est.cam, "frenados");
        if (!est.avisoFreno || ahora - est.avisoFreno > 60000) {
            est.avisoFreno = ahora;
            log(`${est.cam.name}: sin cuota este minuto (${PRESUPUESTO_POR_MIN} inferencias); `
                + `se saltean disparos hasta el minuto que viene. Revisar la zona y la regla en el calibrador.`);
        }
        return;
    }

    // Los cuadros de justo antes del aviso suelen ser los mejores: el vehiculo
    // todavia esta entrando en cuadro y la chapa no se fue de foco.
    const omni = motivo === "omnivision";
    const previos = est.memoria.filter((c) => ahora - c.t <= (omni ? OMNI_ANTES_MS : RAFAGA_ANTES_MS)).map((c) => c.jpeg);
    contadores.disparos++;
    cuenta(est.cam, "disparos");
    // Por OmniVision, los de antes espaciados (el auto ya venía en cuadro) y el resto después.
    const antes = omni ? previos.filter((_, i, a) => a.length <= OMNI_PREVIOS || i % Math.ceil(a.length / OMNI_PREVIOS) === 0).slice(-OMNI_PREVIOS) : previos.slice(-RAFAGA_MAX_CUADROS);
    est.rafaga = { motivo, cuadros: antes, max: omni ? OMNI_CUADROS : RAFAGA_MAX_CUADROS };
    if (motivo !== "escena") log(`${est.cam.name}: rafaga abierta por ${motivo} (${previos.length} cuadros previos)`);
    est.temporizador = setTimeout(() => resolverRafaga(est), omni ? OMNI_DESPUES_MS : RAFAGA_DESPUES_MS);
}

/**
 * El peso tipico de un cuadro de ESTA camara. `null` mientras no haya con que comparar.
 *
 * Mediana y no promedio: un solo cuadro roto ya metido corre el promedio hacia abajo lo
 * suficiente como para dejar entrar al siguiente, y al siguiente.
 */
function pesoTipico(est) {
    const v = (est.pesos || []).slice().sort((a, b) => a - b);
    if (v.length < CUADRO_MUESTRAS) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Saca los cuadros que no pueden ser una imagen buena. Ver CUADRO_FACTOR. */
function sinCuadrosRotos(est, cuadros) {
    const ref = pesoTipico(est);
    const buenos = [];
    let tirados = 0;
    for (const c of cuadros) {
        const roto = c.length < CUADRO_MIN_BYTES || (ref != null && c.length * CUADRO_FACTOR < ref);
        if (roto) { tirados++; continue; }
        buenos.push(c);
        // La referencia ya no se alimenta aca sino en recibirCuadro, con el flujo entero:
        // ver la nota ahi (la camara quedaba ciega toda la noche).
    }
    if (tirados) {
        log(`${est.cam.name}: ${tirados} cuadro(s) roto(s) descartado(s) antes del lector`
            + (ref != null ? ` (tipico ${Math.round(ref / 1024)} KB)` : ""));
    }
    return buenos;
}

async function resolverRafaga(est) {
    const r = est.rafaga;
    est.rafaga = null;
    est.temporizador = null;
    if (!r || !r.cuadros.length) return;

    est.mudoHasta = Date.now() + mudoQueCorresponde(est);
    const cam = est.cam;
    const cuadros = sinCuadrosRotos(est, r.cuadros.slice(0, RAFAGA_MAX_CUADROS));
    if (!cuadros.length) {
        // Todos rotos: no es "no habia matricula", es "no hubo imagen". Se dice, porque
        // las dos cosas se ven igual desde el panel y son problemas distintos.
        log(`${cam.name}: la rafaga entera llego rota, no se lee nada`);
        return;
    }

    try {
        // Concurrencia acotada: el lector es uno solo y encima esta compartido.
        // Cada cuadro se parte en baldosas y cada baldosa es una inferencia. La lectura
        // recuerda de que CUADRO salio (no de que baldosa), que es lo que se guarda como
        // foto: al operador le sirve ver la escena, no el recorte.
        const tArranque = Date.now();
        medidor.llamadas = 0; medidor.ms = 0;
        const trabajo = [];
        for (let i = 0; i < cuadros.length; i++) {
            for (const trozo of await baldosas(cuadros[i])) trabajo.push({ ...trozo, cuadro: i });
        }
        // Si hay demasiado, se reparte parejo en el tiempo en vez de cortar por la mitad:
        // el final de la rafaga suele ser mejor que el principio.
        // Dos techos: el de la rafaga y lo que le quede a la camara este minuto. Manda el
        // menor. Ralear no es lo mismo que cortar: se reparte parejo en el tiempo porque
        // el final de la rafaga suele ser mejor que el principio.
        const techo = Math.max(1, Math.min(INFERENCIAS_MAX, presupuesto(est)));
        let cola = trabajo;
        if (trabajo.length > techo) {
            const paso = trabajo.length / techo;
            cola = Array.from({ length: techo }, (_, k) => trabajo[Math.floor(k * paso)]);
        }
        gastar(est, cola.length);

        const tBaldosas = Date.now();
        const lecturas = [];
        for (let i = 0; i < cola.length; i += MAX_EN_VUELO) {
            const tanda = cola.slice(i, i + MAX_EN_VUELO);
            const res = await Promise.all(tanda.map((t) => leerMatriculas(t.jpeg).catch(() => [])));
            res.forEach((lista, k) => {
                for (const x of lista || []) {
                    lecturas.push({ ...x, cuadro: tanda[k].cuadro, t: HORA_CUADRO.get(cuadros[tanda[k].cuadro]) || null, recuadro: recuadroEnCuadro(x.caja, tanda[k]) });
                }
            });
        }
        if (!lecturas.length) {
            contadores.descartes++;
            cuenta(cam, "descartes");
            // Ninguna chapa a la vista en ningún cuadro: no hubo qué leer. No va al divisor de la tasa.
            cuenta(cam, VACIA);
            // Una rafaga seca en respaldo es la prueba de que ese respaldo no esta
            // rindiendo. La siguiente espera el doble.
            est.secas = (est.secas || 0) + 1;
            /* El mensaje tiene que decir lo que de verdad va a pasar, y eso depende de
               si el respaldo es el modo elegido o una degradacion — ver
               `mudoQueCorresponde`. Decir "se empieza a espaciar" en una camara que ya
               NO se espacia seria mandar a revisar el calibrador por un sintoma que no
               existe. */
            if (est.modoEfectivo === "escena" && est.secas === RESPALDO_PACIENCIA) {
                if (porAviso(est.cam.disparo)) {
                    log(`${cam.name}: ${est.secas} rafagas por escena sin una sola matricula. `
                        + `Esta camara DEBERIA disparar por aviso y no lo esta haciendo: el respaldo `
                        + `sigue a ritmo completo, pero lo que hay que arreglar es el flujo de eventos.`);
                } else {
                    log(`${cam.name}: ${est.secas} rafagas por escena sin una sola matricula; `
                        + `se empieza a espaciar el respaldo hasta ${Math.round(RESPALDO_MUDO_MAX_MS / 60000)} min. `
                        + `Hay que revisar la regla y la zona en el calibrador.`);
                }
            }
            if (r.motivo !== "escena") log(`${cam.name}: rafaga sin matricula (${cuadros.length} cuadros, ${cola.length} baldosas)`);
            // Se guarda un cuadro del ultimo intento fallido, siempre el mismo archivo por
            // camara. Cuando alguien pregunta "por que no lee", esto contesta en un vistazo
            // si el problema es la zona, el angulo o la distancia; sin esto hay que adivinar.
            try {
                fs.mkdirSync(DIR_SHOTS, { recursive: true });
                const medio = cuadros[Math.floor(cuadros.length / 2)];
                if (medio) fs.writeFileSync(path.join(DIR_SHOTS, `ultimo-fallo-${cam.deviceId || cam.name}.jpg`), medio);
            } catch { }
            return;
        }

        // Salio algo: el respaldo recupera el ritmo de una vez. No se castiga a una calle
        // tranquila por estar tranquila.
        if (est.secas) {
            if (est.modoEfectivo === "escena" && est.secas >= RESPALDO_PACIENCIA) {
                log(`${cam.name}: el respaldo por escena volvio a leer; se recupera el ritmo`);
            }
            est.secas = 0;
        }

        const tLectura = Date.now();
        log(`${cam.name}: rafaga en ${tLectura - tArranque} ms `
            + `(baldosear ${tBaldosas - tArranque} ms de ${cuadros.length} cuadros -> ${trabajo.length} baldosas, `
            + `leer ${tLectura - tBaldosas} ms en ${medidor.llamadas} llamadas de ${medidor.ms} ms)`);

        // Cada vehiculo del cuadro se resuelve por separado.
        //
        // Una calle de barrio casi nunca tiene un solo auto: hay uno pasando y dos
        // estacionados. Votar una sola chapa para toda la rafaga hacia que ganara el que
        // se lee mejor, que es el quieto, y el que pasaba se perdia. Ahora las lecturas
        // se agrupan por vehiculo y cada grupo vota su propia chapa.
        const grupos = agruparPorVehiculo(lecturas);
        const minima = cam.confianza ?? MIN_CONF;
        const yaVistas = new Set();
        const rozaron = [];
        let ruido = 0;
        // Para la clase de la ráfaga (lib-rafaga-resultado): cuántas lecturas fueron de un vehículo
        // nuevo, cuántas del mismo de antes, y si la aplicación falló (entonces no se cuenta).
        let nuevas = 0, relecturas = 0, fallo = false;

        for (const g of grupos) {
            const v = votar(g.lecturas);
            if (!v || !v.plate || yaVistas.has(v.plate)) continue;

            // Dos caminos para aceptar: varios cuadros que coinciden, o uno muy seguro.
            const respaldada = v.reads >= COINCIDENCIAS_MIN || v.maxima >= CONF_ALTA;
            if (!respaldada) {
                contadores.descartes++;
                cuenta(cam, "descartes");
                // Solo se nombra la que estuvo cerca. Con varias matriculas por rafaga, el
                // detector propone veinte recortes por cuadro y casi todos son ruido:
                // escribir un renglon por cada uno tapaba el unico que importa.
                if (v.maxima >= CONF_ALTA - 0.15) rozaron.push(`${v.plate} ${v.maxima.toFixed(2)}`);
                else ruido++;
                continue;
            }
            if (v.confidence < minima) {
                rozaron.push(`${v.plate} ${v.confidence.toFixed(2)}<${minima}`);
                continue;
            }

            // Se guarda el cuadro de la lectura mas segura que coincide con lo votado.
            const candidatas = g.lecturas.filter((l) => l.plate === v.plate);
            const mejor = (candidatas.length ? candidatas : g.lecturas).reduce((a, b) => (b.confidence > a.confidence ? b : a));

            // Zona o linea, la que el calibrador tenga elegida. Se mira donde cayo la chapa
            // de este vehiculo, no el cuadro entero.
            //
            // Con geometria de lectura (carriles, zonas de captura, lineas de cruce; 26/11) decide
            // esa, con el movimiento del vehiculo en la rafaga. Sin geometria, la de siempre.
            let puerta, tipoCarril = null, recuadroEnvio = mejor.recuadro || null;
            // El recorrido de la chapa en la rafaga, en el cuadro entero: el calibrador lo dibuja en
            // vivo (la caja siguiendo a la chapa) y se ve con que movimiento se decidio el sentido.
            const trayectoria = candidatas.filter((l) => l.recuadro).sort((a, b) => a.cuadro - b.cuadro).slice(-12)
                .map((l) => geometriaLpr.aCuadroEntero(l.recuadro, cam.roi)).filter(Boolean);
            // La velocidad aproximada, con la chapa como regla (sin calibrar): se muestra y se mide.
            const kmh = geometriaLpr.velocidad(candidatas.map((l) => ({ t: l.t, recuadro: geometriaLpr.aCuadroEntero(l.recuadro, cam.roi) })));
            if (cam.geo) {
                const enteras = candidatas.map((l) => ({ ...l, recuadro: geometriaLpr.aCuadroEntero(l.recuadro, cam.roi) }));
                recuadroEnvio = geometriaLpr.aCuadroEntero(mejor.recuadro, cam.roi) || null;
                puerta = geometriaLpr.evaluarGeometria(cam.geo, recuadroEnvio, geometriaLpr.movimiento(enteras));
                if (puerta.pasa && geometriaLpr.esRebote(memoriaRebote(cam), cam.geo, v.plate, puerta.elemento)) {
                    yaVistas.add(v.plate);
                    log(`${cam.name}: ${v.plate} rebote en ${puerta.nombre || puerta.motivo} (ya leida hace menos de ${cam.geo.rebote} s)`);
                    // No se guarda, pero el calibrador en vivo lo muestra: si no, un rebote parece una chapa que no se leyo.
                    void avisarSoloVista(cam, v, trayectoria, { pasa: false, motivo: "rebote", nombre: puerta.nombre || null, sentido: puerta.sentido || null });
                    relecturas++;
                    continue;
                }
                if (puerta.sentido && (cam.tipoEvento === "ENTRY" || cam.tipoEvento === "EXIT")) tipoCarril = geometriaLpr.tipoPorSentido(puerta.sentido);
                if (puerta.nombre) puerta = { ...puerta, motivo: `${puerta.motivo} ${puerta.nombre}` };
            } else puerta = compuerta(mejor.recuadro, cam);

            const url = await guardarCuadro(cuadros[mejor.cuadro] || cuadros[0], v.plate);
            const resp = await avisarAvistamiento(cam, {
                ...v,
                // El recuadro en el cuadro LEÍDO (el que se guarda como foto, ya recortado), no en el
                // cuadro entero: la ficha lo dibuja sobre esa foto (27/11). La geometría usa el entero.
                recuadro: mejor.recuadro || null,
                enPuerta: puerta.pasa,
                puerta: puerta.motivo,
                tipoEvento: tipoCarril,
                trayectoria,
                veredicto: { pasa: puerta.pasa, motivo: String(puerta.motivo || "").split(" ")[0], nombre: puerta.nombre || null, sentido: puerta.sentido || null, geometria: !!cam.geo, kmh },
            }, url);

            const clase = claseDeLectura(resp);
            if (clase === "nueva") nuevas++;
            else if (clase === "relectura" || clase === "fuera") relecturas++;
            else if (clase === "error") fallo = true;

            if (resp.ignorado === "fuera de la zona") {
                contadores.fueraDeLinea++;
                cuenta(cam, "fueraDeLinea");
                log(`${cam.name}: ${v.plate} fuera de ${puerta.motivo} y en movimiento (${puerta.detalle || "-"})`);
                continue;
            }

            yaVistas.add(v.plate);
            // Un auto quieto que se vuelve a leer no es una lectura nueva: no se cuenta como
            // tal, o la efectividad mediria el estacionamiento en vez del trabajo del lector.
            if (resp.estado !== "ESTACIONADO") { contadores.lecturas++; cuenta(cam, "lecturas"); }
            const nota = resp.estado === "ESTACIONADO"
                ? (resp.nuevo ? " · estaciono" : " · estacionado")
                : (puerta.pasa ? "" : ` · fuera de ${puerta.motivo}`);
            log(`${cam.name}: ${v.plate} (${v.confidence.toFixed(2)} · ${v.reads}/${v.cuadros} lecturas de ${cola.length} baldosas · ${r.motivo}${kmh != null ? ` · ~${kmh} km/h` : ""}${nota}) -> ${resp.status}`);
        }

        if (rozaron.length || (!yaVistas.size && ruido)) {
            const detalle = rozaron.length ? ` · cerca: ${rozaron.slice(0, 4).join(", ")}` : "";
            log(`${cam.name}: ${yaVistas.size} matricula(s) de ${grupos.length} candidatas (${ruido} ruido)${detalle}`);
        }
        // Una clase por ráfaga. Si la aplicación no contestó bien no se sabe qué fue: no se cuenta.
        if (!fallo) cuenta(cam, resultadoDeRafaga({ detecciones: lecturas.length, nuevas, relecturas, cerca: rozaron.length }));
    } catch (e) {
        log(`${cam.name}: error resolviendo la rafaga: ${e.message}`);
    }
}

// ─────────────────────── Flujo de cuadros ───────────────────────

function engancharCamara(est) {
    const cam = est.cam;
    if (est.ffmpeg) return;

    const escena = cam.escena ?? 0.08;
    // "camara" quedo de la primera version; ahora el modo dice ademas COMO avisa.
    // Por OmniVision se muestrea continuo, como por aviso: la ráfaga necesita los cuadros de antes.
    const porCamara = porAviso(est.modoEfectivo) || porOmni(est.modoEfectivo);
    // En modo camara conviene un ritmo mas alto: el disparo ya es preciso, y lo que
    // se quiere es tener varios cuadros del auto pasando. En modo escena se muestrea
    // bajo y es ffmpeg el que decide cual vale.
    // El fps configurado es el del modo por aviso, donde la rafaga dura un segundo y se
    // quieren varios cuadros del auto pasando. El respaldo mira continuo: heredar ese
    // numero era pedir seis cuadros por segundo las veinticuatro horas.
    const fps = porOmni(est.modoEfectivo) ? (cam.fps ?? OMNI_FPS) : porCamara ? (cam.fps ?? 6) : RESPALDO_FPS;

    const r = cam.roi;
    const recorte = r && r.w > 0 && r.h > 0 && (r.w < 1 || r.h < 1 || r.x > 0 || r.y > 0)
        ? `crop=iw*${r.w}:ih*${r.h}:iw*${r.x}:ih*${r.y},`
        : "";
    const filtro = porCamara
        ? `${recorte}fps=${fps},scale=w='min(${ANCHO_MAX}\\,iw)':h=-2`
        : `${recorte}fps=${fps},select='gt(scene\\,${escena})',scale=w='min(${ANCHO_MAX}\\,iw)':h=-2`;

    const args = [
        "-hide_banner", "-loglevel", "error",
        // Decodificar en la placa: son 2688x1520 H.265 a 25 cuadros por segundo y por
        // camara. En CPU eso compite con el transcodificado que go2rtc hace para la
        // vista en vivo; en la GPU practicamente no se nota.
        "-hwaccel", "cuda",
        "-rtsp_transport", "tcp",
        /*
         * Cortar si la cámara deja de mandar (19/10, medido en el lab): el ffmpeg de la LPR
         * Interior quedó TRES DÍAS colgado, conectado y sin recibir nada (0,2 % de CPU, el
         * socket con timeout=0), sin salir y sin errores. En modo escena eso no se distingue
         * de una calle tranquila: cero cuadros, cero ráfagas, cero lecturas, y el reintento
         * («cámara caída») nunca llegaba porque el proceso no terminaba. Con 15 s sin datos
         * el socket falla, ffmpeg sale y se reengancha solo.
         */
        "-timeout", String(RTSP_SIN_DATOS_US),
        "-i", cam.rtsp,
        "-vf", filtro,
        "-vsync", "vfr", "-q:v", "3", "-f", "image2pipe", "-vcodec", "mjpeg", "-",
    ];
    const ch = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    est.ffmpeg = ch;
    log(`camara enganchada: ${cam.name} (disparo: ${porOmni(est.modoEfectivo) ? "omnivision" : porCamara ? "camara" : "escena por respaldo"}, ${fps} c/s${recorte ? ", con zona de interes" : ""})`);

    let buffer = Buffer.alloc(0);
    ch.stdout.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        let ini = buffer.indexOf(Buffer.from([0xff, 0xd8]));
        let fin = buffer.indexOf(Buffer.from([0xff, 0xd9]), ini + 2);
        while (ini >= 0 && fin > ini) {
            const jpeg = buffer.subarray(ini, fin + 2);
            buffer = buffer.subarray(fin + 2);
            recibirCuadro(est, Buffer.from(jpeg));
            ini = buffer.indexOf(Buffer.from([0xff, 0xd8]));
            fin = buffer.indexOf(Buffer.from([0xff, 0xd9]), ini + 2);
        }
        if (buffer.length > 8 * 1024 * 1024) buffer = Buffer.alloc(0); // guarda de seguridad
    });
    ch.stderr.on("data", (d) => {
        // Sin la clave: ffmpeg repite la URL entera (rtsp://usuario:clave@…) en sus errores, y
        // el log la dejaba escrita en claro.
        const t = String(d).trim().replace(/(rtsps?:\/\/)[^@\s/]+@/gi, "$1***@");
        if (t) log(`ffmpeg ${cam.name}: ${t.slice(0, 160)}`);
    });
    const reintentar = () => {
        if (est.ffmpeg !== ch) return;
        est.ffmpeg = null;
        if (est.retirada) return;
        log(`camara caida: ${cam.name}, reintento en 15s`);
        setTimeout(() => { if (!est.retirada) engancharCamara(est); }, 15000);
    };
    ch.on("exit", reintentar);
    ch.on("error", reintentar);
}

/**
 * Cuantos pesos de cuadros recientes forman la referencia. Con el flujo a ~2-5 cuadros por
 * segundo son unos 20-60 s: alcanza para que un cuadro roto suelto no la mueva (la mediana
 * lo ignora) y para que la referencia siga al dia cuando la escena cambia de golpe.
 */
const CUADRO_PESOS_FLUJO = 120;

/** El instante en que llegó cada cuadro, para la velocidad aproximada (lib-geometria-lpr: velocidad). */
const HORA_CUADRO = new WeakMap();

function recibirCuadro(est, jpeg) {
    const ahora = Date.now();
    HORA_CUADRO.set(jpeg, ahora);
    // La referencia de "peso tipico" sale del FLUJO entero, no de los cuadros que pasaron
    // el filtro. Antes solo los aceptados la alimentaban, y eso la congelaba: al caer la
    // noche la camara pasa a infrarrojo blanco y negro, cada cuadro pesa cuatro veces menos
    // (483 KB de dia, ~125 KB de noche medido en la LPR Interior el 8/10), y TODOS quedaban
    // por debajo de la referencia de dia. Ninguno entraba, asi que la referencia no bajaba
    // nunca: la camara quedaba ciega desde las 19 hasta que amanecia, con el log diciendo
    // "la rafaga entera llego rota". Un HEVC partido de verdad es un cuadro suelto entre
    // muchos sanos; la mediana del flujo no se mueve por el, y por eso sigue sirviendo.
    est.pesos = (est.pesos || []).concat(jpeg.length);
    if (est.pesos.length > CUADRO_PESOS_FLUJO) est.pesos.splice(0, est.pesos.length - CUADRO_PESOS_FLUJO);
    est.memoria.push({ t: ahora, jpeg });
    while (est.memoria.length > MEMORIA_CUADROS) est.memoria.shift();

    if (est.rafaga) {
        if (est.rafaga.cuadros.length < (est.rafaga.max || RAFAGA_MAX_CUADROS)) est.rafaga.cuadros.push(jpeg);
        return;
    }
    // En modo escena, que ffmpeg emita un cuadro YA significa que algo cambio.
    // (Sólo en escena: por OmniVision los cuadros llegan continuos y el aviso viene de afuera.)
    if (est.modoEfectivo === "escena") disparar(est, "escena");
}

// ──────────────── Aviso de la propia camara (AcuSense) ────────────────

/** Arma la cabecera Authorization de una autenticacion digest. */
const INICIO_AVISO = Buffer.from("<EventNotificationAlert");
const FIN_AVISO = Buffer.from("</EventNotificationAlert>");

function cabeceraDigest(desafio, metodo, uri, usuario, clave) {
    const campos = {};
    for (const m of desafio.replace(/^Digest\s+/i, "").matchAll(/(\w+)="?([^",]*)"?/g)) campos[m[1]] = m[2];
    if (!campos.realm || !campos.nonce) return null;
    const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
    const ha1 = md5(`${usuario}:${campos.realm}:${clave}`);
    const ha2 = md5(`${metodo}:${uri}`);
    const cnonce = crypto.randomBytes(8).toString("hex");
    const nc = "00000001";
    const qop = (campos.qop || "").split(",")[0].trim();
    const respuesta = qop
        ? md5(`${ha1}:${campos.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
        : md5(`${ha1}:${campos.nonce}:${ha2}`);
    let c = `Digest username="${usuario}", realm="${campos.realm}", nonce="${campos.nonce}", uri="${uri}", response="${respuesta}"`;
    if (qop) c += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
    if (campos.opaque) c += `, opaque="${campos.opaque}"`;
    return c;
}

/**
 * Se queda colgado del flujo de eventos de la camara y avisa cuando cruza un
 * vehiculo. Es un pedido HTTP que no termina nunca: la camara va empujando bloques
 * XML a medida que pasan cosas. Si se corta, se reintenta.
 */
/**
 * Escucha el flujo de avisos de la camara.
 *
 * ── QUE ESTABA MAL: UNA CADENA DE REINTENTOS POR REENGANCHE ─────────────────────────
 *
 * El reintento vivia en un `let reintentando` DENTRO de esta funcion. O sea: una guarda
 * por cada llamada a `escucharCamara`, no por camara. Y `vigilarDisparo` la vuelve a
 * llamar cada vez que reengancha el flujo, destruyendo el `req` anterior pero **sin
 * detener su temporizador de reintento**. Esa cadena vieja seguia viva para siempre
 * (`est.retirada` solo se marca al apagar el proceso) y abria su propia conexion cada
 * diez segundos, en paralelo con la nueva.
 *
 * Medido sobre cinco dias de log: **160 reenganches**, **53.675 `socket hang up`** —el
 * 79% de las lineas del log— y un tramo de TRECE HORAS el 23 de setiembre con 1.080
 * cortes por hora y **cero** reconexiones exitosas. 1.080/h son 18 por minuto; con dos
 * camaras y una espera de 10 s deberian ser 12. Los 6 de mas son las cadenas huerfanas.
 *
 * Y se retroalimenta: las Hikvision limitan las conexiones simultaneas de `alertStream`,
 * asi que mas cadenas -> mas rechazos -> `vigilarDisparo` reengancha -> una cadena mas.
 * Por eso no se recuperaba solo y por eso un reinicio lo arreglaba: el reinicio no
 * arreglaba la camara, mataba las cadenas.
 *
 * ── COMO QUEDA ──────────────────────────────────────────────────────────────────────
 *
 * El estado del reintento vive en `est`, no en la clausura, asi que hay UNO por camara.
 * Cada intento se sella con un numero de generacion: al empezar uno nuevo, el anterior
 * queda invalidado y sus callbacks tardios no hacen nada, aunque lleguen. Es la unica
 * forma de que un `close` que llega tarde no dispare una cadena paralela.
 *
 * La espera crece (5 s, 10, 20, 40, hasta 60) y se reinicia al conectar. Martillar una
 * camara que esta rechazando conexiones cada 10 s es exactamente lo que la hace rechazar
 * mas.
 *
 * Y se deja de escribir la misma linea 53.675 veces: se dice el primer fallo, y despues
 * solo cuando cambia el escalon de espera o cada tanto con el total acumulado. Un log
 * donde el 79% es un mismo mensaje no es un log, es ruido que tapa todo lo demas.
 */
const ESCUCHA_ESPERA_MIN_MS = Number(process.env.TRACKING_STREAM_RETRY_MS || 5000);
const ESCUCHA_ESPERA_MAX_MS = Number(process.env.TRACKING_STREAM_RETRY_MAX_MS || 60000);

function escucharCamara(est) {
    const cam = est.cam;
    if (!cam.ip || !cam.usuario || !cam.clave) {
        log(`${cam.name}: sin IP o credenciales, no se puede escuchar el aviso de la camara`);
        return;
    }
    const uri = "/ISAPI/Event/notification/alertStream";
    const host = String(cam.ip).replace(/^https?:\/\//, "").split("/")[0].split(":")[0];

    /* Cancela la cadena anterior de ESTA camara, si habia una. Lo que faltaba. */
    detenerEscucha(est);

    est.generacionEscucha = (est.generacionEscucha || 0) + 1;
    const mia = est.generacionEscucha;
    /** ¿Sigo siendo la cadena vigente? Si no, callarse y morir. */
    const vigente = () => !est.retirada && est.generacionEscucha === mia;

    if (est.esperaEscucha == null) est.esperaEscucha = ESCUCHA_ESPERA_MIN_MS;

    const reintentar = (motivo) => {
        if (!vigente() || est.timerEscucha) return;

        est.fallosEscucha = (est.fallosEscucha || 0) + 1;
        const espera = est.esperaEscucha;
        /* Se habla cuando hay algo nuevo que decir: el primer fallo, y cada vez que la
           espera sube de escalon. En el medio, un recuento cada 50 para que no se pierda
           del todo que la camara sigue sin conectar. */
        if (est.fallosEscucha === 1 || est.ultimaEspera !== espera) {
            log(`${cam.name}: no se pudo abrir el flujo de eventos (${motivo}); `
                + `se reintenta en ${Math.round(espera / 1000)} s`);
        } else if (est.fallosEscucha % 50 === 0) {
            log(`${cam.name}: ${est.fallosEscucha} intentos seguidos sin poder escuchar avisos `
                + `(ultimo: ${motivo}). La camara no esta disparando nada.`);
        }
        est.ultimaEspera = espera;
        est.esperaEscucha = Math.min(ESCUCHA_ESPERA_MAX_MS, espera * 2);

        est.timerEscucha = setTimeout(() => {
            est.timerEscucha = null;
            if (vigente()) abrir(null);
        }, espera);
    };

    const abrir = (autorizacion) => {
        if (!vigente()) return;
        const req = http.request(
            { host, port: 80, path: uri, method: "GET", headers: autorizacion ? { Authorization: autorizacion } : {} },
            (res) => {
                if (!vigente()) { res.resume(); try { req.destroy(); } catch { } return; }

                if (res.statusCode === 401 && !autorizacion) {
                    const desafio = res.headers["www-authenticate"] || "";
                    res.resume();
                    const cab = cabeceraDigest(desafio, "GET", uri, cam.usuario, cam.clave);
                    if (!cab) { log(`${cam.name}: la camara no ofrece digest`); return; }
                    return abrir(cab);
                }
                if (res.statusCode !== 200) {
                    res.resume();
                    return reintentar(`HTTP ${res.statusCode}`);
                }

                /* Conecto: se dice solo si venia fallando, y se reinicia la espera. */
                if (est.fallosEscucha) {
                    log(`${cam.name}: escuchando avisos de la camara otra vez, despues de ${est.fallosEscucha} intentos`);
                } else {
                    log(`${cam.name}: escuchando avisos de la camara`);
                }
                est.fallosEscucha = 0;
                est.ultimaEspera = null;
                est.esperaEscucha = ESCUCHA_ESPERA_MIN_MS;
                cuenta(cam, "reconexiones");
                est.escucha = req;
                est.escuchaDesde = Date.now();

                // El flujo viene en multipart y cada aviso puede traer su JPEG adjunto, asi
                // que se trabaja sobre bytes: interpretarlo como texto rompe la imagen y,
                // con ella, el limite del siguiente bloque.
                let cola = Buffer.alloc(0);
                res.on("data", (t) => {
                    if (!vigente()) return;
                    cola = Buffer.concat([cola, t]);
                    for (;;) {
                        const ini = cola.indexOf(INICIO_AVISO);
                        if (ini < 0) break;
                        const fin = cola.indexOf(FIN_AVISO, ini);
                        if (fin < 0) break;
                        const bloque = cola.subarray(ini, fin + FIN_AVISO.length).toString("latin1");
                        cola = cola.subarray(fin + FIN_AVISO.length);
                        procesarAviso(est, bloque);
                    }
                    // Si se acumulo mucho sin cerrar un aviso, casi seguro es la imagen de
                    // uno que ya procesamos: se descarta todo menos la cola reciente.
                    if (cola.length > 4 * 1024 * 1024) cola = cola.subarray(cola.length - 64 * 1024);
                });
                /* `end` y `close` llegan los dos por el mismo cierre. La guarda de
                   `est.timerEscucha` en `reintentar` hace que el segundo no programe una
                   cadena aparte — que era la otra mitad de la multiplicacion. */
                res.on("end", () => reintentar("el flujo se cerro"));
                res.on("close", () => reintentar("el flujo se cerro"));
            }
        );
        req.on("error", (e) => reintentar(e.message));
        req.end();
    };

    abrir(null);
}

/** Corta la escucha de una camara y su reintento. Lo que faltaba al reenganchar. */
function detenerEscucha(est) {
    if (est.timerEscucha) { clearTimeout(est.timerEscucha); est.timerEscucha = null; }
    /* Bumpear la generacion invalida a la cadena vieja aunque tenga callbacks en vuelo. */
    est.generacionEscucha = (est.generacionEscucha || 0) + 1;
    try { est.escucha && est.escucha.destroy(); } catch { }
    est.escucha = null;
}

/**
 * Del aviso solo interesan los de analitica con objetivo vehiculo. La camara tambien
 * manda deteccion de movimiento a cada rato: si se hiciera caso a eso, estariamos de
 * vuelta en el problema que este modo vino a resolver.
 */
function procesarAviso(est, xml) {
    const tipo = (/<eventType>([^<]+)<\/eventType>/i.exec(xml) || [])[1] || "";
    // Se lleva la cuenta de TODO lo que manda la camara, no solo de lo que se usa:
    // sin esto, "no llego ningun aviso" y "llegaron y los descarte" se parecen
    // demasiado, y son problemas distintos.
    est.recuento[tipo] = (est.recuento[tipo] || 0) + 1;
    // Aparte del recuento que se vacia al reportarlo: esto dice si el flujo esta vivo,
    // y hay que poder preguntarselo mucho despues del ultimo reporte.
    est.ultimoBloque = Date.now();
    if (!/linedetection|fielddetection|regionEntrance|regionExiting/i.test(tipo)) return;
    // "duration" y "VMD" son el latido y el movimiento crudo: justo lo que este modo vino a evitar.
    const estado = (/<eventState>([^<]+)<\/eventState>/i.exec(xml) || [])[1] || "active";
    if (estado !== "active") return;
    // Si el aviso trae clasificacion y dice que es una persona, no es lo nuestro.
    if (/<detectionTarget>human<\/detectionTarget>/i.test(xml) && !/vehicle/i.test(xml)) return;
    est.ultimoAviso = Date.now();
    /*
     * `ultimoUtil` es lo mismo que `ultimoAviso` pero el vigia NO lo pisa.
     *
     * `ultimoAviso` se reinicia cada vez que el vigia decide algo, asi que no sirve para
     * medir cuanto hace que NO pasa un vehiculo de verdad: cada quince minutos vuelve a
     * cero solo. Para decidir si una regla esta mal puesta hace falta el silencio real, y
     * ese es este.
     */
    est.ultimoUtil = Date.now();
    est.avisoCalleVacia = 0;
    if (!porAviso(est.modoEfectivo) && porAviso(est.cam.disparo)) {
        log(`${est.cam.name}: la camara volvio a avisar, se deja el respaldo por escena`);
        est.modoEfectivo = est.cam.disparo;
        est.secas = 0;
        est.reenganches = 0;
        rearmar(est);
    }
    disparar(est, `camara:${tipo}`);
    // La intrusion en zona es, justamente, algo que entro donde se estaciona: se adelanta
    // la mirada de la franja en vez de esperar al barrido del minuto.
    if (/fielddetection|regionEntrance/i.test(tipo)) mirarFranja(est);
}

/** Cada cuanto, como mucho, se le hace caso a la camara para mirar la franja. */
const FRANJA_MIN_MS = Number(process.env.TRACKING_FRANJA_MIN_MS || 20000);

/**
 * Mirar la franja fuera de turno.
 *
 * Con freno, y no por prolijidad: cada mirada es un ffmpeg contra la camara, y una calle con
 * transito manda avisos de intrusion en rafaga. Sin el freno, la mejora de latencia se
 * pagaria con la camara ocupada todo el tiempo sacando cuadros que dicen lo mismo.
 */
async function mirarFranja(est) {
    const ahora = Date.now();
    if (est.franjaAl && ahora - est.franjaAl < FRANJA_MIN_MS) return;
    est.franjaAl = ahora;
    try {
        await fetch(`${APP_URL}/api/tracking/franja/mirar`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-tracking-token": token },
            body: JSON.stringify({ deviceId: est.cam.deviceId }),
        });
    } catch (e) {
        // Que no se pueda mirar ahora no es un problema: el barrido del minuto igual pasa.
        log(`${est.cam.name}: no se pudo mirar la franja: ${e.message}`);
    }
}

/** Rearma el ffmpeg de una camara (cambio de modo o de calibracion). */
function rearmar(est) {
    const viejo = est.ffmpeg;
    est.ffmpeg = null;
    if (viejo) { try { viejo.kill("SIGKILL"); } catch { } }
    est.memoria = [];
    engancharCamara(est);
}

/**
 * Vigia del disparo por camara. Que el flujo de avisos este abierto no garantiza que
 * la regla este bien puesta: la camara puede estar mandando solo movimiento y ninguna
 * analitica. Si pasa demasiado tiempo sin un aviso util, se vuelve al disparo por
 * escena y queda dicho en el log por que.
 */
function vigilarDisparo() {
    for (const [, est] of camarasVivas) {
        if (!porAviso(est.cam.disparo) || !porAviso(est.modoEfectivo)) continue;
        if (Date.now() - est.ultimoAviso < RESPALDO_MS) continue;

        const min = Math.round(RESPALDO_MS / 60000);
        // El flujo puede estar vivo entregando basura. Lo sabemos porque procesarAviso
        // marca CADA bloque que llega, sirva o no.
        const flujoVivo = est.ultimoBloque && Date.now() - est.ultimoBloque < RESPALDO_MS;

        /**
         * Antes de rendirse, reenganchar una vez.
         *
         * El 19 de setiembre Calle 21 estuvo horas con el flujo abierto entregando VMD y
         * sin una sola analitica: la conexion viva, la regla bien dibujada, y aun asi
         * nada. La pasarela lo leyo como "la regla esta mal" y se fue al respaldo por
         * escena, donde se quedo. Reabrir el alertStream lo resolvio en el acto.
         *
         * "Llega movimiento pero no llega analitica" y "no llega nada" NO son el mismo
         * problema, y el recuento ya los distinguia desde hace rato --solo que nadie lo
         * usaba para decidir. El primero se parece a una conexion que se canso; el
         * segundo, a una camara apagada. En los dos casos reconectar es barato, y mirar
         * todo a ciegas no lo es.
         *
         * Un solo reenganche por ciclo: si despues de reabrir sigue sin analitica, ahi si
         * el problema es la regla y el respaldo es lo unico que queda.
         */
        if ((est.reenganches || 0) < 1) {
            est.reenganches = (est.reenganches || 0) + 1;
            est.ultimoAviso = Date.now();
            log(`${est.cam.name}: ${min} min sin un aviso util`
                + (flujoVivo ? " (pero el flujo sigue entregando otros: parece una conexion cansada)" : " ni de ningun otro tipo")
                + ". Se reengancha el flujo de eventos antes de dar la regla por mal puesta.");
            /* `escucharCamara` ya corta la cadena anterior. Antes acá se destruía el
               `req` a mano y el TEMPORIZADOR de reintento de esa cadena quedaba vivo:
               ésa es la línea exacta por la que se multiplicaban los bucles. */
            escucharCamara(est);
            continue;
        }

        /*
         * ── UNA CALLE VACIA NO ES UNA REGLA MAL PUESTA ──────────────────────────────
         *
         * Acá se degradaba a escena apenas el reenganche no traía analítica. Medido sobre
         * cinco días de log: **80 degradaciones, y en las 57 que dejaron rastro del estado
         * del flujo, el flujo estaba VIVO entregando movimiento. Cero veces estaba callado
         * de verdad.** Y el pico de degradaciones es a las 23, 02, 05, 06 y 07 — o sea de
         * madrugada.
         *
         * O sea que la pasarela leía "quince minutos sin un auto" como "la regla está mal"
         * y castigaba a la cámara por mirar una calle vacía. El castigo no es barato: en
         * respaldo por escena las dos cámaras produjeron 19 de 975 lecturas (el 2%) en el
         * 20% del tiempo. Se degradaba de noche y podía quedarse así entrada la mañana.
         *
         * `flujoVivo` YA se calculaba acá — y se usaba sólo para redactar el log, no para
         * decidir. El dato correcto estaba a la vista y no gobernaba nada.
         *
         * Ahora: si el flujo está vivo, la cámara está hablando y no se la degrada por
         * falta de autos. La escotilla para el caso real —una regla de analítica mal
         * dibujada— sigue abierta, pero pide MUCHO más silencio (`RESPALDO_TOLERANCIA`
         * veces la ventana) antes de dar por mala una configuración, y lo dice como
         * sospecha y no como diagnóstico.
         */
        const callado = Date.now() - (est.ultimoUtil || est.arranque || 0);
        if (flujoVivo && callado < RESPALDO_MS * RESPALDO_TOLERANCIA) {
            est.ultimoAviso = Date.now();
            est.reenganches = 0;   // que pueda volver a reenganchar la próxima vez
            if (!est.avisoCalleVacia || Date.now() - est.avisoCalleVacia > 60 * 60 * 1000) {
                est.avisoCalleVacia = Date.now();
                log(`${est.cam.name}: ${min} min sin un vehiculo, pero el flujo de la camara `
                    + `sigue entregando avisos. Se queda en disparo por camara: una calle vacia `
                    + `no es una regla mal puesta.`);
            }
            continue;
        }

        log(`${est.cam.name}: ${Math.round(callado / 60000)} min sin una sola analitica de vehiculo`
            + (flujoVivo ? " con el flujo abierto y entregando otros avisos" : " y sin nada llegando")
            + `; se pasa al disparo por escena. Puede ser la zona o el objetivo de la regla: `
            + `revisar en el calibrador.`);
        est.modoEfectivo = "escena";
        est.ultimoAviso = Date.now();
        rearmar(est);
    }
}

// ───────────────────────── Muestreo ─────────────────────────

function ejecutar(cmd, args) {
    return new Promise((res) => {
        execFile(cmd, args, { timeout: 12000, maxBuffer: 256 * 1024 }, (e, out) => res(e ? "" : String(out).trim()));
    });
}

/**
 * Una muestra por minuto de como viene trabajando el seguimiento.
 *
 * El panel mostraba solo el instante, y el instante no alcanza para decidir nada: que la
 * GPU este al 10% ahora no dice si estuvo al 90% hace media hora, ni si el lector viene
 * leyendo o hace rato que no ve un auto. Con la serie se puede mirar el dia.
 */
/**
 * Reinicia el contenedor del lector y lo deja dicho.
 *
 * Despues de levantarlo se limpia la memoria de cuadros de todas las camaras: los cuadros
 * guardados son de antes del corte y resolverlos contra un lector recien arrancado solo
 * gasta la primera inferencia, que ademas es la lenta --hoy la primera rafaga tardo 4752
 * ms y las siguientes 614.
 */
async function reiniciarMotor(motivo) {
    const hoy = new Date().toDateString();
    motor.reinicios = motor.reinicios.filter((r) => r.dia === hoy);
    if (motor.reinicios.length >= MOTOR_REINICIOS_DIA) {
        log(`motor: ${motivo}, pero ya van ${motor.reinicios.length} reinicios hoy; no se reinicia mas. `
            + `Si reiniciar no lo arregla, el problema es otro y cortar cada rato solo lo empeora.`);
        return false;
    }
    log(`motor: ${motivo}. Reiniciando ${MOTOR_CONTENEDOR}.`);
    await ejecutar("docker", ["restart", MOTOR_CONTENEDOR]);
    motor.reinicios.push({ dia: hoy, cuando: new Date().toISOString(), motivo });
    motor.sospecha = 0;
    for (const [, est] of camarasVivas) { est.memoria = []; est.secas = 0; }
    log(`motor: ${MOTOR_CONTENEDOR} reiniciado (${motor.reinicios.length} de ${MOTOR_REINICIOS_DIA} hoy)`);
    return true;
}

/**
 * ¿El lector esta trabado?
 *
 * Se corre una vez por minuto, con los numeros de esa muestra. La sospecha se acumula y se
 * borra entera al primer minuto sano: no se reinicia por un pico, se reinicia por una
 * racha.
 */
async function vigilarMotor({ gpuUso, gpuWatts, lecturas, disparos, fallos }) {
    if (!MOTOR_VIGIA) return;

    // Red de seguridad: un reinicio a la hora sin transito, una vez por dia.
    const ahora = new Date();
    const hoy = ahora.toDateString();
    if (MOTOR_HORA_NOCTURNA !== "" && ahora.getHours() === Number(MOTOR_HORA_NOCTURNA)
        && ahora.getMinutes() < 2 && motor.nocturnaHecha !== hoy) {
        motor.nocturnaHecha = hoy;
        await reiniciarMotor("reinicio de red de cada noche");
        return;
    }

    /*
     * Antes que nada: esta el lector?
     *
     * Va primero porque todo lo de abajo razona sobre GPU y lecturas, y con el lector
     * caido esos numeros no dicen nada -- parecen los de una calle tranquila.
     */
    if (await lectorContesta()) {
        if (motor.mudo) {
            log(`motor: el lector volvio a contestar (estuvo ${motor.mudo} min sin hacerlo)`);
            motor.mudo = 0;
        }
    } else {
        motor.mudo++;
        if (motor.mudo === 1) {
            log(`motor: el lector no contesta en ${LECTOR_URL}. Si sigue asi ${MOTOR_MUDO_MIN} min se reinicia.`);
        }
        if (motor.mudo >= MOTOR_MUDO_MIN) {
            await reiniciarMotor(`${motor.mudo} min sin que el lector conteste`);
            motor.mudo = 0;
        }
        return;
    }

    /*
     * La tercera forma de romperse, que es la que faltaba.
     *
     * El vigia sabia detectar dos: el lector CAIDO (no contesta) y el lector TRABADO
     * girando en la GPU (uso alto con potencia baja, la firma de una espera activa). Hay
     * una tercera que no entraba en ninguna: **el lector contesta y falla todo**.
     *
     * Asi se ve desde el panel, y es lo que reporto el operador: 98 disparos, 0 lecturas,
     * GPU tranquila, la API contestando OK. Con la GPU en reposo `espera` es falsa, asi
     * que la heuristica de abajo no dispara nunca — y el sistema parece sano mientras no
     * lee una sola matricula.
     *
     * Hay al menos dos causas conocidas para ese estado, y las dos terminan igual:
     *
     *   - Un cuadro roto del decodificador HEVC: el lector tira
     *     `cv2.error: !_src.empty()` y contesta 500. (Eso ahora se filtra antes de
     *     mandarlo, ver `sinCuadrosRotos`.)
     *   - El contexto de CUDA envenenado despues de un `cudaErrorIllegalAddress`: el
     *     contenedor arranca, `/api/health` contesta, y toda inferencia falla contra una
     *     GPU que quedo en mal estado. Es lo que paso el 20 y el 21 de setiembre.
     *
     * El discriminador es el contador de FALLOS, no las lecturas. Cero lecturas sin fallos
     * es una calle sin autos y no se toca. Cero lecturas CON fallos es un lector que esta
     * contestando mal, y eso si se reinicia.
     */
    if (fallos > 0 && lecturas === 0) {
        motor.roto++;
        if (motor.roto === 1) {
            log(`motor: el lector contesta pero fallo ${fallos} veces sin leer nada. `
                + `Si sigue asi ${MOTOR_ROTO_MIN} min se reinicia.`);
        }
        if (motor.roto >= MOTOR_ROTO_MIN) {
            const pudo = await reiniciarMotor(`${motor.roto} min contestando y fallando todo (${fallos} fallos, 0 lecturas)`);
            motor.roto = 0;
            /* Si el tope diario ya no deja reiniciar, se dice con todas las letras: un
               reinicio que no arregla suele significar que la GPU quedo mal desde afuera
               del contenedor, y eso se resuelve en el host, no acá. */
            if (!pudo) {
                log("motor: reiniciar no lo esta arreglando. Si el lector sigue fallando toda inferencia, "
                    + "mirar en el host si quedaron procesos de CUDA colgados (nvidia-smi los muestra como [Not Found]).");
            }
        }
        return;
    }
    if (motor.roto) {
        log(`motor: el lector volvio a leer, se borra la sospecha de roto (iban ${motor.roto} min)`);
        motor.roto = 0;
    }

    const max = motor.potenciaMax;
    // Sin limite de potencia no se puede distinguir espera de trabajo, y sin esa distincion
    // el uso alto solo, que tambien lo da una calle con movimiento, reiniciaria de gusto.
    if (max == null || gpuUso == null || gpuWatts == null) return;

    const espera = gpuUso >= MOTOR_USO_MIN && gpuWatts < max * MOTOR_POTENCIA_FRAC;
    // Se exige que ADEMAS haya habido disparos: sin un solo disparo en el minuto no hay
    // prueba de que el lector no lea, solo de que no paso nadie.
    const trabado = espera && lecturas === 0 && disparos > 0;

    if (!trabado) {
        if (motor.sospecha) log(`motor: vuelve a leer, se borra la sospecha (iban ${motor.sospecha} min)`);
        motor.sospecha = 0;
        return;
    }

    motor.sospecha++;
    if (motor.sospecha === 1) {
        log(`motor: uso ${gpuUso}% con ${gpuWatts} de ${Math.round(max)} W y ninguna lectura en ${disparos} disparos. `
            + `Si sigue asi ${MOTOR_MINUTOS} min se reinicia el lector.`);
    }
    if (motor.sospecha >= MOTOR_MINUTOS) {
        await reiniciarMotor(`${motor.sospecha} min con el lector vivo pero sin leer `
            + `(uso ${gpuUso}%, ${gpuWatts} de ${Math.round(max)} W)`);
    }
}

async function muestrear() {
    try {
        const [stats, gpu, proveedor] = await Promise.all([
            ejecutar("docker", ["stats", "omni-lpr", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}"]),
            ejecutar("nvidia-smi", ["--query-gpu=utilization.gpu,memory.used,temperature.gpu,power.draw,power.limit", "--format=csv,noheader,nounits"]),
            ejecutar("bash", ["-lc", "docker logs omni-lpr 2>&1 | grep -i ExecutionProvider | tail -1"]),
        ]);

        let cpuCont = null, memCont = null;
        if (stats) {
            const [cpu, mem] = stats.split("|");
            cpuCont = parseFloat(cpu) || 0;
            const usada = (mem || "").split("/")[0].trim();
            const n = parseFloat(usada);
            if (!isNaN(n)) memCont = Math.round(/GiB|GB/i.test(usada) ? n * 1024 : /KiB|KB/i.test(usada) ? n / 1024 : n);
        }

        let gpuUso = null, gpuMem = null, gpuTemp = null, gpuWatts = null;
        if (gpu) {
            const p = gpu.split(",").map((x) => parseFloat(x.trim()));
            [gpuUso, gpuMem, gpuTemp, gpuWatts] = p.slice(0, 4).map((x) => (isNaN(x) ? null : Math.round(x)));
            if (!isNaN(p[4])) motor.potenciaMax = p[4];
        }

        // Si el lector cae a CPU no lo dice en ninguna metrica: hay que preguntarselo al log.
        // Dos intentos fallidos antes de dar con esto: mirar solo las ultimas lineas no sirve
        // (el aviso queda atras al poco de arrancar) y cruzar los PID del contenedor con los
        // que reporta la placa tampoco, porque no viven en el mismo espacio de nombres.
        const enGpu = /CUDAExecutionProvider/.test(proveedor) && !/Failed to create/i.test(proveedor);

        await prisma.trackingSample.create({
            data: {
                gpuUso, gpuMem, gpuTemp, gpuWatts, cpuCont, memCont,
                camaras: camarasVivas.size,
                disparos: contadores.disparos,
                lecturas: contadores.lecturas,
                descartes: contadores.descartes,
                enGpu,
            },
        });
        // Los frenados no van a la muestra (seria una columna nueva) pero si al log: es el
        // dato que contesta "por que la GPU esta tranquila y aun asi no leo nada".
        if (contadores.frenados) {
            log(`presupuesto: ${contadores.frenados} disparos salteados este minuto por falta de cuota `
                + `(${PRESUPUESTO_POR_MIN} inferencias por camara y por minuto)`);
        }
        await vigilarMotor({
            gpuUso, gpuWatts,
            lecturas: contadores.lecturas,
            disparos: contadores.disparos,
            fallos: contadores.fallos,
        });

        // Las muestras por camara, en un solo viaje. createMany y no una insercion por
        // camara porque esto corre cada minuto para siempre: con veinte camaras serian
        // veinte idas y vueltas por minuto para escribir seis numeros cada una.
        /*
         * Se escribe si hay algo que decir: actividad, o una camara degradada.
         *
         * Acá había `if (porCamara.size)` a secas, y cuando agregué la columna `modo` lo
         * dejé puesto — así que seguía sin escribirse nada en los minutos sin actividad,
         * que son EXACTAMENTE los que hacía falta ver. Medido: 7,5 horas corridas y sólo
         * 105 minutos de filas. Cambié el contenido del bloque y me olvidé de la
         * condición que decide si el bloque corre.
         *
         * Tampoco se escribe una fila por camara por minuto para siempre: con treinta
         * camaras eso son 43.000 filas por dia para decir treinta veces "no paso nada".
         * Entra lo que tuvo actividad, y lo que está en respaldo aunque no la haya tenido
         * — una camara degradada y quieta es el dato, no el ruido.
         */
        const degradada = (est) => est.modoEfectivo === "escena";
        if (porCamara.size || [...camarasVivas.values()].some(degradada)) {
            try {
                /*
                 * Ahora entran TODAS las camaras vivas, no solo las que tuvieron actividad.
                 *
                 * Antes se salteaban las de cero disparos porque "un minuto con cero
                 * disparos aporta 0/0 a cualquier promedio, asi que una fila de ceros seria
                 * peso muerto". Con la columna `modo` eso deja de ser cierto: una fila con
                 * cero disparos y modo "escena" no es peso muerto, es EXACTAMENTE el dato
                 * que faltaba — una camara que se ve en linea y no esta mirando.
                 *
                 * El promedio de la tasa sigue sano porque se calcula sobre `disparos`, que
                 * en esas filas es cero y no suma al denominador.
                 */
                const filas = new Map();
                for (const [, est] of camarasVivas) {
                    const id = est.cam?.deviceId || est.cam?.id;
                    if (!id) continue;
                    filas.set(id, {
                        deviceId: id,
                        nombre: est.cam.name || null,
                        disparos: 0, lecturas: 0, descartes: 0, fueraDeLinea: 0, frenados: 0,
                        vacias: 0, releidas: 0, utiles: 0, fallidas: 0,
                        reconexiones: 0,
                        modo: porOmni(est.modoEfectivo) ? "omnivision" : porAviso(est.modoEfectivo) ? "camara" : "escena",
                    });
                }
                for (const [deviceId, c] of porCamara.entries()) {
                    const f = filas.get(deviceId) || { deviceId, modo: null };
                    filas.set(deviceId, {
                        ...f,
                        nombre: c.nombre ?? f.nombre ?? null,
                        disparos: c.disparos,
                        lecturas: c.lecturas,
                        descartes: c.descartes,
                        fueraDeLinea: c.fueraDeLinea,
                        frenados: c.frenados,
                        vacias: c.vacias || 0, releidas: c.releidas || 0, utiles: c.utiles || 0, fallidas: c.fallidas || 0,
                        reconexiones: c.reconexiones || 0,
                    });
                }
                /* Sólo las que tienen algo que contar: actividad o degradación. */
                const utiles = [...filas.values()].filter((f) =>
                    porCamara.has(f.deviceId) || f.modo === "escena");
                if (utiles.length) await prisma.trackingCamaraMuestra.createMany({ data: utiles });
            } catch (e) {
                // No se tira la vuelta por esto: la muestra es una estadistica, y perder
                // un minuto de estadistica no justifica dejar de leer matriculas.
                log(`no se pudo guardar la muestra por camara: ${e.message}`);
            }
        }
        porCamara.clear();

        contadores.disparos = 0; contadores.lecturas = 0; contadores.descartes = 0; contadores.frenados = 0;
        contadores.fallos = 0;

        // Limpieza barata: una vez por hora, y solo lo que ya no se muestra.
        if (new Date().getMinutes() === 7) {
            const viejo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
            await prisma.trackingSample.deleteMany({ where: { momento: { lt: viejo } } });
            // La muestra por camara se borra con la misma regla y en la misma pasada: son
            // el mismo dato mirado con distinto detalle, y dos politicas de retencion
            // distintas para lo mismo terminan en un panel que se contradice consigo mismo.
            await prisma.trackingCamaraMuestra.deleteMany({ where: { momento: { lt: viejo } } });
        }
    } catch (e) {
        log("no se pudo guardar la muestra:", e.message);
    }
}

// ─────────────────────────── Ciclo ───────────────────────────

async function sincronizar() {
    token = process.env.TRACKING_TOKEN || (await ajuste("TRACKING_TOKEN", "")) || "";
    if (!token) { log("falta TRACKING_TOKEN: la pasarela queda en pausa"); return; }

    const lista = await camaras();
    const nombres = new Set(lista.map((c) => c.name));

    for (const [nombre, est] of camarasVivas) {
        if (!nombres.has(nombre)) {
            est.retirada = true;
            try { est.ffmpeg && est.ffmpeg.kill("SIGKILL"); } catch { }
            detenerEscucha(est);
            camarasVivas.delete(nombre);
            log(`camara quitada: ${nombre}`);
        }
    }

    for (const cam of lista) {
        const previa = camarasVivas.get(cam.name);
        // Si cambio la calibracion o el modo de disparo, hay que rearmar el ffmpeg.
        const huella = JSON.stringify([cam.rtsp, cam.roi, cam.fps, cam.escena, cam.disparo]);
        if (previa && previa.huella !== huella) {
            previa.retirada = true;
            try { previa.ffmpeg && previa.ffmpeg.kill("SIGKILL"); } catch { }
            try { previa.escucha && previa.escucha.destroy(); } catch { }
            camarasVivas.delete(cam.name);
            log(`camara recalibrada: ${cam.name}`);
        }
        if (camarasVivas.has(cam.name)) { camarasVivas.get(cam.name).cam = cam; continue; }

        const est = { cam, huella, modoEfectivo: cam.disparo, ultimoAviso: Date.now(), ultimoUtil: Date.now(), arranque: Date.now(), avisoCalleVacia: 0, memoria: [], recuento: {}, rafaga: null, temporizador: null, mudoHasta: 0, ffmpeg: null, escucha: null, retirada: false, gasto: null, secas: 0, avisoFreno: 0, ultimoBloque: 0, reenganches: 0 };
        camarasVivas.set(cam.name, est);
        engancharCamara(est);
        if (porAviso(cam.disparo)) escucharCamara(est);
    }

    if (!lista.length) log("sin camaras de seguimiento configuradas");
}

/** Que esta recibiendo cada camara, en una linea por vez. */
function resumenAvisos() {
    for (const [nombre, est] of camarasVivas) {
        const partes = Object.entries(est.recuento)
            .filter(([t]) => t !== "videoloss" && t !== "duration")
            .map(([t, n]) => `${t}=${n}`);
        est.recuento = {};
        if (partes.length) log(`${nombre}: avisos ${partes.join(" ")}`);
    }
}

// ───────────────────── Disparo por OmniVision ─────────────────────

/** Desde cuándo se miran pistas nuevas (createdAt del registro). Arranca ahora: lo viejo no dispara. */
let omniDesde = new Date();
let omniOcupado = false;
/** Por cámara: las cajas de los vehículos quietos, y cuándo se armó la lista. */
const omniQuietos = new Map();

function iou(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return 0;
    const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const i = ix * iy, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
    return u > 0 ? i / u : 0;
}

async function quietosDe(deviceId) {
    const c = omniQuietos.get(deviceId);
    if (c && Date.now() - c.t < 60_000) return c.cajas;
    const filas = await prisma.objetoVisto.findMany({
        /*
         * Lo que estuvo a la VISTA en la ventana (ultimaVez), no lo que EMPEZÓ en ella. Con
         * primeraVez, una camioneta estacionada desde hacía 47 min ya no contaba como quieta y su
         * pista nueva disparó (19/10 10:50, LPR Interior). primeraVez acota por el índice.
         */
        where: { deviceId, grupo: "vehiculo", primeraVez: { gte: new Date(Date.now() - 24 * 3_600_000) }, ultimaVez: { gte: new Date(Date.now() - OMNI_QUIETO_VENTANA_MS) } },
        select: { caja: true, primeraVez: true, ultimaVez: true, recorrido: true }, take: 500,
    }).catch(() => []);
    const cajas = [];
    for (const f of filas) {
        if (+f.ultimaVez - +f.primeraVez < OMNI_QUIETO_MIN_MS || !Array.isArray(f.caja)) continue;
        const r = Array.isArray(f.recorrido) ? f.recorrido : [];
        const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
        const mov = r.length ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 0;
        if (mov < OMNI_QUIETO_MOV) cajas.push(f.caja);
    }
    omniQuietos.set(deviceId, { t: Date.now(), cajas });
    return cajas;
}

/** Pregunta por las pistas de vehículos que abrió OmniVision en las cámaras con disparo por OmniVision. */
async function vigilarOmni() {
    const porId = new Map();
    for (const [, est] of camarasVivas) if (porOmni(est.modoEfectivo) && est.cam.deviceId) porId.set(est.cam.deviceId, est);
    if (!porId.size) { omniDesde = new Date(); return; }
    if (omniOcupado) return;
    omniOcupado = true;
    try {
        const filas = await prisma.objetoVisto.findMany({
            // primeraVez acota por el índice (deviceId, primeraVez); createdAt dice qué es nuevo.
            where: { deviceId: { in: [...porId.keys()] }, grupo: "vehiculo", primeraVez: { gte: new Date(Date.now() - 5 * 60_000) }, createdAt: { gt: omniDesde } },
            orderBy: { createdAt: "asc" }, take: 50,
            select: { deviceId: true, clase: true, caja: true, createdAt: true },
        });
        for (const f of filas) {
            if (+f.createdAt > +omniDesde) omniDesde = f.createdAt;
            const est = porId.get(f.deviceId);
            if (!est) continue;
            const quietos = await quietosDe(f.deviceId);
            if (quietos.some((q) => iou(q, f.caja) >= OMNI_QUIETO_IOU)) {
                est.omniQuietos = (est.omniQuietos || 0) + 1;
                continue;
            }
            disparar(est, "omnivision");
        }
    } catch (e) {
        log(`disparo por omnivision: ${e.message}`);
    } finally {
        omniOcupado = false;
    }
}

(async () => {
    log(`pasarela iniciada · Omni-LPR en ${LPR_URL}`);
    /**
     * La configuracion efectiva, en el arranque.
     *
     * No es adorno: este proceso corrio meses con valores que no eran los del .env, y no
     * habia forma de saberlo sin abrir /proc. Un renglon en el log al arrancar convierte
     * "cual valor esta corriendo" en una pregunta de diez segundos.
     */
    log(`config · detector=${DETECTOR} ocr=${OCR} baldosa=${BALDOSA_PX}px inferencias<=${INFERENCIAS_MAX} `
        + `enVuelo=${MAX_EN_VUELO} minConf=${MIN_CONF} coincidencias>=${COINCIDENCIAS_MIN} `
        + `confAlta=${CONF_ALTA} releerDesde=${RELEER_MIN} chapasPorBaldosa=${CHAPAS_POR_BALDOSA} `
        + `presupuesto=${PRESUPUESTO_POR_MIN}/min/camara respaldo=${RESPALDO_FPS}c/s `
        + `vigia=${MOTOR_VIGIA ? `${MOTOR_MINUTOS}min` : "no"} `
        + `reinicioNocturno=${MOTOR_HORA_NOCTURNA === "" ? "no" : `${MOTOR_HORA_NOCTURNA}h`}`);
    await sincronizar();
    setInterval(sincronizar, 60000);   // toma cambios de configuracion sin reiniciar
    setInterval(resumenAvisos, 120000);
    setInterval(vigilarDisparo, 60000);
    setInterval(vigilarOmni, OMNI_CADA_MS);
    setInterval(barrerEstadias, 60000);
    muestrear();
    setInterval(muestrear, 60000);
})();

process.on("SIGTERM", () => {
    for (const [, est] of camarasVivas) {
        est.retirada = true;
        try { est.ffmpeg && est.ffmpeg.kill("SIGKILL"); } catch { }
        detenerEscucha(est);
    }
    process.exit(0);
});
