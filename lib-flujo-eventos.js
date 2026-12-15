/**
 * Leer el flujo de eventos de una camara Hikvision (alertStream) sin perder las fotos (15/12).
 *
 * El flujo es un multipart que no termina nunca: un XML por evento y, detras, las fotos de ese
 * evento (una lectura de matricula trae el recorte de la chapa y el cuadro del vehiculo).
 * escucha-eventos.js lo leia asi: una parte se daba por terminada cuando llegaba el separador de la
 * SIGUIENTE, y el evento se mandaba al receptor 800 ms despues de su XML.
 *
 * El 15/12, con las tres lectoras de San Nicolas por la escucha, Nico: «mira las capturas ahora,
 * antes traias el auto y el recorte de la matricula». Medido en el registro del lab: de 409
 * lecturas de LPR Salida, 376 se reenviaron con UNA foto; de 100 de LPR Entrada, 31. La que llegaba
 * era el recorte (viene primero y pesa poco); el cuadro del vehiculo (cientos de KB por un enlace
 * lento) seguia bajando cuando vencian los 800 ms, o estaba entero pero «sin cerrar» porque la
 * camara no mando nada mas detras. El receptor guardaba el recorte como si fuera la escena.
 *
 * Tres cambios, los tres aca para poder probarlos sin camara:
 *
 *  · UNA PARTE TERMINA CUANDO LLEGARON SUS BYTES. Cada parte dice cuanto pesa (Content-Length):
 *    no hace falta esperar a la siguiente. Si no lo dice, o lo que llego no cierra como JPEG o
 *    como XML, se vuelve a lo de antes (esperar el separador).
 *  · SE ESPERA MIENTRAS SIGAN LLEGANDO BYTES. El reloj del evento se reinicia con cada pedazo que
 *    entra; vence cuando el flujo se queda quieto, no a un plazo fijo desde el XML.
 *  · SI EL XML DICE CUANTAS FOTOS TRAE, se manda apenas estan todas (sin esperar el reloj).
 *
 * Y un tope: ningun evento espera mas que TOPE_MS, para que una foto que nunca llega no frene la
 * lectura (mejor una lectura con una foto que una lectura que no entra).
 */

/** Sin fotos anunciadas: lo que se espera con el flujo quieto antes de mandar el evento. */
const QUIETO_MS = 800;
/** Con fotos anunciadas y todavia sin llegar: se espera mas, el cuadro pesa y el enlace puede ser lento. */
const QUIETO_CON_FOTOS_MS = 2500;
/**
 * Lo maximo que espera un evento, pase lo que pase. Medido el 15/12 en LPR Salida por el enlace del
 * lab: el cuadro del vehiculo pesa 1,5 MB y tarda 8,5 s en bajar. Con el primer tope (6 s) seguia
 * saliendo sin el: diez de trece lecturas con una sola foto. Mientras bajen bytes se espera hasta
 * aca; con el flujo quieto el evento sale mucho antes (QUIETO_*).
 */
const TOPE_MS = 20000;
const FOTOS_MAX = 4;
/** Una parte que nunca cierra no puede crecer sin fin. */
const COLA_MAX = 8 * 1024 * 1024;

const cierraComoJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
const pareceXml = (b) => b.length > 0 && b[b.length - 1] === 0x3e; // «>»

/**
 * Corta el flujo en partes. `alParte({ cab, cuerpo })`: cabeceras en texto y cuerpo en bytes.
 * @param {Buffer} sep el separador con sus guiones («--boundary»)
 */
function crearLector(sep, alParte) {
    let cola = Buffer.alloc(0);
    return function dato(trozo) {
        cola = cola.length ? Buffer.concat([cola, trozo]) : trozo;
        for (;;) {
            const i = cola.indexOf(sep);
            if (i < 0) break;
            const finCab = cola.indexOf("\r\n\r\n", i + sep.length);
            if (finCab < 0) break;
            const cab = cola.subarray(i + sep.length, finCab).toString("latin1");
            const ini = finCab + 4;
            const m = /content-length:\s*(\d+)/i.exec(cab);
            if (m) {
                const largo = Number(m[1]);
                if (cola.length < ini + largo) break; // todavia bajando: se espera, sin perder lo que hay
                const cuerpo = cola.subarray(ini, ini + largo);
                // Un largo que miente dejaria una foto cortada: solo se le cree si lo que hay cierra bien.
                if (/image/i.test(cab) ? cierraComoJpeg(cuerpo) : pareceXml(recortar(cuerpo))) {
                    alParte({ cab, cuerpo: Buffer.from(cuerpo) });
                    cola = cola.subarray(ini + largo);
                    continue;
                }
            }
            const j = cola.indexOf(sep, ini);
            if (j < 0) break;
            alParte({ cab, cuerpo: Buffer.from(recortar(cola.subarray(ini, j))) });
            cola = cola.subarray(j);
        }
        if (cola.length > COLA_MAX) cola = cola.subarray(cola.length - 64 * 1024);
    };
}
/** Sin el salto de linea que separa una parte de la siguiente. */
function recortar(b) {
    return b.length >= 2 && b[b.length - 2] === 13 && b[b.length - 1] === 10 ? b.subarray(0, b.length - 2) : b;
}

/**
 * Que es cada foto. En el flujo las fotos NO vienen con su nombre: vienen con un identificador
 * («2026121515195296700mPRK….jpg») y es el XML el que dice cual es cual (pictureInfo: fileName + pId).
 * El receptor distingue el recorte de la chapa por el nombre (licensePlatePicture), asi que sin
 * traducirlo no podia saber que la unica foto que le habia llegado era el recorte.
 * @returns {Map<string, string>} identificador → nombre (licensePlatePicture.jpg, detectionPicture.jpg…)
 */
function nombresDeFotos(xml) {
    const m = new Map();
    for (const b of String(xml).match(/<pictureInfo[\s>][\s\S]*?<\/pictureInfo>/g) || []) {
        const nombre = (b.match(/<fileName>([^<]+)</) || [])[1];
        const id = (b.match(/<pId>([^<]+)</) || [])[1];
        if (nombre && id) m.set(id, nombre);
    }
    return m;
}

/** Cuantas fotos anuncia el XML de un evento (0: no dice). */
function fotosAnunciadas(xml) {
    const n = (String(xml).match(/<pictureInfo[\s>]/g) || []).length;
    return Math.min(FOTOS_MAX, n);
}

/**
 * Junta cada XML con sus fotos y avisa con `alEvento(xml, imagenes)` cuando el evento esta completo.
 * Devuelve { parte, actividad, soltar }: `parte` recibe lo del lector; `actividad` se llama con cada
 * pedazo que entra del flujo (el reloj se reinicia: se sigue esperando mientras bajen bytes).
 * `reloj` se puede reemplazar en las pruebas.
 */
function crearArmador(alEvento, reloj = { ahora: () => Date.now(), poner: setTimeout, sacar: clearTimeout }) {
    let pendiente = null;
    const soltar = () => {
        if (!pendiente) return;
        const p = pendiente; pendiente = null;
        reloj.sacar(p.t);
        alEvento(p.xml, p.imgs);
    };
    const armarReloj = () => {
        if (!pendiente) return;
        reloj.sacar(pendiente.t);
        const faltan = pendiente.esperadas > pendiente.imgs.length;
        const quieto = faltan ? QUIETO_CON_FOTOS_MS : QUIETO_MS;
        const queda = pendiente.desde + TOPE_MS - reloj.ahora();
        pendiente.t = reloj.poner(soltar, Math.max(0, Math.min(quieto, queda)));
    };
    return {
        soltar,
        actividad: armarReloj,
        parte({ cab, cuerpo }) {
            const ct = (cab.match(/content-type:\s*([^\r\n;]+)/i) || [])[1] || "";
            if (/xml/i.test(ct) || cuerpo.subarray(0, 64).toString("latin1").includes("<EventNotificationAlert")) {
                soltar();
                const xml = cuerpo.toString("utf8");
                pendiente = { xml, imgs: [], esperadas: fotosAnunciadas(xml), nombres: nombresDeFotos(xml), desde: reloj.ahora(), t: null };
                armarReloj();
            } else if (/image/i.test(ct) && pendiente && pendiente.imgs.length < FOTOS_MAX) {
                const crudo = (cab.match(/filename="?([^"\r\n;]+)"?/i) || cab.match(/name="?([^"\r\n;]+)"?/i) || [])[1] || null;
                // El identificador se cambia por el nombre que el XML le da (ver nombresDeFotos).
                const nombre = (crudo && pendiente.nombres.get(crudo.replace(/\.[A-Za-z0-9]+$/, ""))) || crudo;
                pendiente.imgs.push({ nombre, tipo: ct.trim(), buf: cuerpo });
                if (pendiente.esperadas && pendiente.imgs.length >= pendiente.esperadas) soltar(); else armarReloj();
            }
        },
    };
}

module.exports = { crearLector, crearArmador, fotosAnunciadas, nombresDeFotos, QUIETO_MS, QUIETO_CON_FOTOS_MS, TOPE_MS };
