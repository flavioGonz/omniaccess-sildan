/**
 * El guardian de configuracion (15/12): que un archivo roto no deje el sistema abajo.
 *
 * Sale de la radiografia de DSS Pro (doc del proyecto, 15/12): lo mejor que tiene ese VMS es que
 * valida sus archivos de configuracion al arrancar, guarda la ultima copia buena de cada uno y,
 * si encuentra uno danado, vuelve a ella. Aca ya se hacia para go2rtc.yaml al guardarlo
 * (lib-go2rtc.js); faltaba mirarlos EN REPOSO — un corte de luz a mitad de una escritura deja un
 * archivo vacio o por la mitad sin que nadie lo haya «guardado mal» — y faltaba el .env, que es
 * el que deja a todos los procesos sin base de datos.
 *
 * Tres decisiones:
 *
 *  · DANADO ES ROTO, NO DISTINTO. Se restaura solo cuando el archivo no puede funcionar: vacio,
 *    con bytes nulos, ilegible, o sin lo imprescindible (DATABASE_URL, JWT_SECRET). Que haya
 *    cambiado, o que tenga menos cosas, es una decision de alguien y no se toca: el 6/10 se
 *    borraron 36 de 48 streams de go2rtc A PROPOSITO, y un guardian que «arreglara» eso seria peor
 *    que no tenerlo.
 *
 *  · DOS VUELTAS ANTES DE RESTAURAR. Quien edita el .env a mano puede dejarlo un momento a medias.
 *    Se espera a verlo danado dos vueltas seguidas (un minuto).
 *
 *  · NUNCA SE PIERDE NADA. El archivo danado se aparta con su fecha (`.danado-…`), no se pisa.
 *    Y siempre se avisa: una restauracion callada esconderia que algo esta rompiendo archivos.
 *
 * Tambien guarda versiones de los ajustes que viven en la base (el mapa, los canales de los NVR,
 * las areas): no para restaurarlos solo —un ajuste cambiado es una decision—, sino para poder
 * volver atras con `scripts/restaurar-ajuste.js` cuando un guardado deja el mapa vacio.
 *
 * Los valores no se registran nunca: ni en el log ni en los avisos. Solo nombres de variables.
 * Las copias quedan con permiso 600, en la misma carpeta de respaldos donde ya esta el volcado de
 * la base (que contiene lo mismo).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const COPIAS_MAX = 10;
const VERSIONES_MAX = 20;
const DANADOS_MAX = 3;
const VUELTAS_PARA_RESTAURAR = 2;
/** Sin esto ningun proceso arranca. Solo lo imprescindible: una lista larga restauraria por una variable opcional. */
const ENV_OBLIGATORIAS = {
    DATABASE_URL: (v) => (/^postgres(ql)?:\/\/.+/.test(v) ? null : "no es una dirección de PostgreSQL"),
    JWT_SECRET: (v) => (v.length >= 16 ? null : "es demasiado corto"),
};
/** Ajustes que cambian solos todo el tiempo (estado de procesos) o que son copias: no se versionan. */
const AJUSTE_VOLATIL = /_ESTADO$|_BAK_|^PREFIJOS_OBSERVADOS$|_TOKENS$|_CURSOR$/;
/** Un ajuste que cambio en tantas miradas seguidas es estado, no configuracion: se deja de versionar. */
const CAMBIOS_SEGUIDOS_VOLATIL = 3;
/** Un JSON de mas de esto que pierde mas de la mitad de su tamano de un guardado al otro merece un aviso. */
const ACHIQUE_MIN_BYTES = 2000;

const huella = (texto) => crypto.createHash("sha256").update(texto).digest("hex").slice(0, 8);
const sello = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

// ── Revisar (sin disco: se prueban solas) ─────────────────────────────────────────

/** Las variables de un .env: NOMBRE=valor por renglon, sin comentarios. Solo para contar y validar. */
function leerEnv(texto) {
    const out = new Map();
    for (const linea of String(texto).split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linea);
        if (!m) continue;
        out.set(m[1], m[2].trim().replace(/^(['"])(.*)\1$/, "$2"));
    }
    return out;
}

function roto(texto) {
    if (!String(texto).trim()) return "está vacío";
    if (String(texto).includes("\u0000")) return "tiene bytes nulos (una escritura cortada)";
    return null;
}

/** @returns {{ok: boolean, motivo?: string, faltan: string[]}} `faltan`: variables que la copia buena tenia y este no (aviso, no dano). */
function revisarEnv(texto, anterior) {
    const r = roto(texto);
    if (r) return { ok: false, motivo: r, faltan: [] };
    const ahora = leerEnv(texto);
    for (const [k, valida] of Object.entries(ENV_OBLIGATORIAS)) {
        if (!ahora.has(k) || !ahora.get(k)) return { ok: false, motivo: `falta ${k}`, faltan: [] };
        const malo = valida(ahora.get(k));
        if (malo) return { ok: false, motivo: `${k} ${malo}`, faltan: [] };
    }
    const antes = anterior ? leerEnv(anterior) : null;
    const faltan = antes ? [...antes.keys()].filter((k) => !ahora.has(k)) : [];
    // Perder mas de la mitad de las variables de un saque no es una edicion: es un archivo cortado.
    if (antes && antes.size >= 6 && ahora.size < antes.size / 2) return { ok: false, motivo: `quedó con ${ahora.size} de ${antes.size} variables`, faltan };
    return { ok: true, faltan };
}

function revisarJson(texto, comprobar) {
    const r = roto(texto);
    if (r) return { ok: false, motivo: r, faltan: [] };
    let doc;
    try { doc = JSON.parse(texto); } catch { return { ok: false, motivo: "no es JSON válido", faltan: [] }; }
    const malo = comprobar ? comprobar(doc) : null;
    return malo ? { ok: false, motivo: malo, faltan: [] } : { ok: true, faltan: [] };
}

function revisarYaml(texto) {
    const r = roto(texto);
    if (r) return { ok: false, motivo: r, faltan: [] };
    let yaml;
    try { yaml = require("js-yaml"); } catch { return { ok: true, faltan: [] }; } // sin la libreria no se opina
    try {
        const doc = yaml.load(texto);
        if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, motivo: "no se puede leer como YAML", faltan: [] };
    } catch { return { ok: false, motivo: "no se puede leer como YAML", faltan: [] }; }
    return { ok: true, faltan: [] };
}

/** Los archivos que se cuidan en una instalacion. `opcional`: si no existe, no se dice nada. */
function archivosCuidados(dir, env = process.env) {
    return [
        { nombre: "env", rotulo: "Variables de entorno (.env)", ruta: path.join(dir, ".env"), revisar: revisarEnv },
        { nombre: "go2rtc", rotulo: "Video en vivo (go2rtc.yaml)", ruta: env.GO2RTC_CONFIG || path.join(dir, "go2rtc.yaml"), revisar: (t) => revisarYaml(t), opcional: true },
        {
            nombre: "ecosystem", rotulo: "Manifiesto de procesos (ecosystem.config.json)", ruta: path.join(dir, "ecosystem.config.json"),
            revisar: (t) => revisarJson(t, (o) => (Array.isArray(o && o.apps) && o.apps.length ? null : "no declara ningún proceso")),
        },
    ];
}

// ── Las copias ────────────────────────────────────────────────────────────────────

function carpeta(base, ...partes) {
    const d = path.join(base, ...partes);
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    return d;
}
/** Las copias de un archivo, de la mas nueva a la mas vieja. */
function copiasDe(base, nombre) {
    const d = path.join(base, nombre);
    let nombres = [];
    try { nombres = fs.readdirSync(d).filter((f) => /^\d{8}T\d{6}Z-[0-9a-f]{8}$/.test(f)); } catch { return []; }
    return nombres.sort().reverse().map((f) => ({ archivo: path.join(d, f), al: f.slice(0, 16), huella: f.slice(17) }));
}
/** Guarda el texto como copia nueva si es distinto de la ultima. @returns true si guardo. */
function guardarCopia(base, nombre, texto, max = COPIAS_MAX) {
    const copias = copiasDe(base, nombre);
    const h = huella(texto);
    if (copias[0] && copias[0].huella === h) return false;
    const d = carpeta(base, nombre);
    const destino = path.join(d, `${sello()}-${h}`);
    fs.writeFileSync(`${destino}.parcial`, texto, { mode: 0o600 });
    fs.renameSync(`${destino}.parcial`, destino);
    for (const vieja of copiasDe(base, nombre).slice(max)) { try { fs.unlinkSync(vieja.archivo); } catch { /* otra vuelta la saca */ } }
    return true;
}

/** Aparta el archivo danado con su fecha y pone la copia buena en su lugar, con los mismos permisos. */
function restaurar(ruta, textoBueno) {
    let modo = 0o600, uid = null, gid = null;
    try { const s = fs.statSync(ruta); modo = s.mode & 0o777; uid = s.uid; gid = s.gid; fs.renameSync(ruta, `${ruta}.danado-${sello()}`); } catch { /* no existia */ }
    const tmp = `${ruta}.restaurando`;
    fs.writeFileSync(tmp, textoBueno, { mode: modo });
    if (uid != null) { try { fs.chownSync(tmp, uid, gid); } catch { /* sin permiso para cambiar dueno: queda el del vigia */ } }
    fs.renameSync(tmp, ruta);
    // Los apartados tampoco crecen sin fin.
    const dir = path.dirname(ruta), pre = `${path.basename(ruta)}.danado-`;
    const viejos = fs.readdirSync(dir).filter((f) => f.startsWith(pre)).sort().reverse().slice(DANADOS_MAX);
    for (const f of viejos) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* idem */ } }
}

/**
 * Una vuelta sobre los archivos. `memoria` es un Map que quien llama conserva entre vueltas.
 * @returns {{archivos: object[], eventos: string[]}} el estado para la pantalla y lo que hay que avisar.
 */
function revisarArchivos({ dir, base, memoria, archivos = archivosCuidados(dir) }) {
    const estado = [], eventos = [];
    for (const a of archivos) {
        const m = memoria.get(a.nombre) || { malas: 0, firma: null, ultimo: null, avisado: null, restauradoAl: null };
        memoria.set(a.nombre, m);
        let texto = null, firma = null;
        try { const s = fs.statSync(a.ruta); firma = `${s.mtimeMs}:${s.size}`; } catch { /* no existe */ }
        const copias = copiasDe(base, a.nombre);
        if (firma == null && a.opcional && !copias.length) continue;
        // Sin cambios desde la ultima vuelta buena: no se vuelve a leer.
        if (firma != null && firma === m.firma && m.ultimo && m.ultimo.estado === "bien") { estado.push({ ...m.ultimo, copias: copias.length }); continue; }
        if (firma != null) { try { texto = fs.readFileSync(a.ruta, "utf8"); } catch { texto = null; } }
        const anterior = copias[0] ? leer(copias[0].archivo) : null;
        const r = texto == null ? { ok: false, motivo: firma == null ? "no existe" : "no se puede leer", faltan: [] } : a.revisar(texto, anterior);

        if (r.ok) {
            let guardo = false;
            try { guardo = guardarCopia(base, a.nombre, texto); } catch (e) { eventos.push(`No se pudo guardar la copia de ${a.rotulo}: ${e.message}`); }
            m.malas = 0; m.firma = firma; m.avisado = null;
            const cs = guardo ? copiasDe(base, a.nombre) : copias;
            m.ultimo = { nombre: a.nombre, rotulo: a.rotulo, estado: "bien", motivo: null, faltan: r.faltan, copias: cs.length, ultimaCopia: cs[0] ? cs[0].al : null, restauradoAl: m.restauradoAl || null };
            estado.push(m.ultimo);
            continue;
        }

        m.malas++; m.firma = null;
        let fila = { nombre: a.nombre, rotulo: a.rotulo, estado: "dañado", motivo: r.motivo, faltan: r.faltan, copias: copias.length, ultimaCopia: copias[0] ? copias[0].al : null };
        if (m.malas >= VUELTAS_PARA_RESTAURAR && anterior != null) {
            try {
                restaurar(a.ruta, anterior);
                fila = { ...fila, estado: "restaurado", restauradoAl: new Date().toISOString() };
                m.restauradoAl = fila.restauradoAl;
                eventos.push(`${a.rotulo} estaba dañado (${r.motivo}) y se restauró la última copia buena. El archivo dañado quedó apartado al lado, con «.danado» en el nombre. Los procesos que arrancaron con el archivo malo hay que reiniciarlos.`);
                m.malas = 0;
            } catch (e) {
                eventos.push(`${a.rotulo} está dañado (${r.motivo}) y NO se pudo restaurar: ${e.message}`);
            }
        } else if (m.malas >= VUELTAS_PARA_RESTAURAR && m.avisado !== r.motivo) {
            m.avisado = r.motivo;
            eventos.push(`${a.rotulo} está dañado (${r.motivo}) y no hay una copia buena guardada para restaurar.`);
        }
        m.ultimo = fila;
        estado.push(fila);
    }
    return { archivos: estado, eventos };
}
function leer(archivo) { try { return fs.readFileSync(archivo, "utf8"); } catch { return null; } }

// ── Versiones de los ajustes de la base ───────────────────────────────────────────

const nombreSeguro = (clave) => String(clave).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);
const esVolatil = (clave) => AJUSTE_VOLATIL.test(clave);

/**
 * Guarda una version de cada ajuste que cambio. `filas`: [{ key, value }] de los ajustes cambiados
 * desde la ultima mirada. `memoria`: Map que se conserva entre miradas.
 * @returns {{guardadas: number, eventos: string[]}}
 */
function versionarAjustes({ base, filas, memoria }) {
    const eventos = [];
    let guardadas = 0;
    const cambiaron = new Set(filas.map((f) => f.key));
    for (const [k, m] of memoria) if (!cambiaron.has(k)) m.seguidos = 0;
    for (const f of filas) {
        if (esVolatil(f.key) || typeof f.value !== "string") continue;
        const m = memoria.get(f.key) || { seguidos: 0, volatil: false };
        memoria.set(f.key, m);
        if (m.volatil) continue;
        if (++m.seguidos >= CAMBIOS_SEGUIDOS_VOLATIL) { m.volatil = true; continue; }
        const dirAjuste = path.join("ajustes", nombreSeguro(f.key));
        const anterior = copiasDe(base, dirAjuste)[0];
        const antes = anterior ? leer(anterior.archivo) : null;
        if (!guardarCopia(base, dirAjuste, f.value, VERSIONES_MAX)) continue;
        guardadas++;
        if (antes != null && antes.length >= ACHIQUE_MIN_BYTES && f.value.length < antes.length / 2) {
            eventos.push(`El ajuste ${f.key} se achicó de ${Math.round(antes.length / 1024)} KB a ${Math.round(f.value.length / 1024)} KB en un guardado. Si no fue a propósito, la versión anterior está guardada: node scripts/restaurar-ajuste.js ${f.key}`);
        }
    }
    return { guardadas, eventos };
}

/** Donde van las copias: junto a los respaldos de la base si existen; si no, dentro de la instalacion. */
function carpetaBase(dir, env = process.env) {
    if (env.GUARDIAN_DIR) return env.GUARDIAN_DIR;
    return fs.existsSync("/datos/respaldos") ? "/datos/respaldos/config" : path.join(dir, ".guardian");
}

module.exports = {
    leerEnv, revisarEnv, revisarJson, revisarYaml, archivosCuidados, copiasDe, guardarCopia, restaurar, revisarArchivos,
    versionarAjustes, esVolatil, carpetaBase, nombreSeguro, huella,
    COPIAS_MAX, VERSIONES_MAX, VUELTAS_PARA_RESTAURAR, ENV_OBLIGATORIAS,
};
