/**
 * go2rtc robusto: cómo se le piden cuadros y cómo se sabe que se degradó (8/12).
 *
 * MEDIDO ANTES DE ESCRIBIRLO (lab, 6 al 8/12, con el barrio de San Nicolás sin conexión dos días):
 *
 *  · go2rtc registró 23.888 «dial tcp … i/o timeout» repartidos en 83 streams (unos 200 cada uno:
 *    entre 3 y 7 por hora por cámara, con picos de 31 cuando alguien abría una grilla).
 *  · Cinco streams juntaron entre 162 y 181 consumidores cada uno (848 en total), todos del propio
 *    servidor (user_agent «node»): pedidos de frame.jpeg cuyo cliente ya se había ido. go2rtc sólo
 *    se entera de que el cliente cortó cuando le escribe un cuadro; con la cámara muda no escribe
 *    nunca, así que el consumidor queda para siempre.
 *  · Al volver la conexión los consumidores se fueron solos, pero el proceso quedó con 636 MB y
 *    865 hilos. Recién reiniciado ocupa 24 MB y 12 hilos, y vuelve a atender en menos de 6 s con
 *    los 221 streams. Había estado siete días sin reiniciarse: systemd lo levanta si se cae, pero
 *    nadie lo mira si se cuelga o se hincha.
 *  · En el código había nueve copias del mismo pedido de cuadro, cada una con su tiempo de espera
 *    y ninguna con memoria de que la cámara no contesta. La foto de las Hikvision (casi todo el
 *    parque) recorría cámara → grabador → go2rtc → go2rtc otra vez en cada pedido de cada baldosa.
 *
 * De ahí salen las dos piezas de este archivo:
 *
 *   EL PORTERO   un solo camino para pedirle un cuadro a go2rtc: un pedido por stream a la vez
 *                (los que llegan mientras tanto comparten la respuesta), pocos a la vez en total, y
 *                un freno por stream que deja de preguntar por un rato cuando no contesta.
 *
 *   LA SALUD     leer /api/streams y decidir si go2rtc está degradado (consumidores colgados,
 *                memoria, hilos) y si conviene reiniciarlo ahora. Lo usa el vigía.
 *
 * Todo lo de acá es lógica sin red ni reloj propios (se le pasan), para poder probarlo.
 */
"use strict";

// ── El freno ────────────────────────────────────────────────────────────────────

/**
 * Cuánto se espera antes de volver a pedirle un cuadro a un stream que no lo dio.
 *
 * El primer fallo casi siempre es el arranque en frío (go2rtc levanta el stream a pedido), así que
 * se reintenta enseguida. El tope son cinco minutos y no más: es lo que tarda en volver la foto de
 * una baldosa cuando la cámara vuelve, y alguien la está mirando. (El espaciado largo, de horas,
 * es el de OmniVision —lib-espera-fallo.js—, que no tiene a nadie esperando.)
 */
const ESPERAS_MS = [3_000, 8_000, 20_000, 60_000, 120_000, 300_000];
function esperaDeCuadro(fallosSeguidos) {
    const n = Math.max(1, Math.floor(Number(fallosSeguidos)) || 1);
    return ESPERAS_MS[Math.min(n, ESPERAS_MS.length) - 1];
}

/**
 * Un freno por clave: después de un fallo no deja pasar hasta que venza la espera.
 * `tope`: con más claves que esto se barren las vencidas (no crece sin fin).
 */
function crearFreno({ ahora = () => Date.now(), espera = esperaDeCuadro, tope = 2000 } = {}) {
    const m = new Map(); // clave -> { fallos, hasta }
    return {
        puede(k) { const e = m.get(k); return !e || ahora() >= e.hasta; },
        fallo(k) {
            const e = m.get(k) || { fallos: 0, hasta: 0 };
            e.fallos++; e.hasta = ahora() + espera(e.fallos);
            m.set(k, e);
            if (m.size > tope) { const t = ahora(); for (const [c, v] of m) if (v.hasta <= t) m.delete(c); }
            return e;
        },
        ok(k) { m.delete(k); },
        estado(k) { return m.get(k) || null; },
        /** Cuántas claves están frenadas en este momento. */
        abiertos() { const t = ahora(); let n = 0; for (const v of m.values()) if (v.hasta > t) n++; return n; },
    };
}

// ── El portero ──────────────────────────────────────────────────────────────────

/**
 * `pedir(src, timeoutMs)` trae el cuadro (Buffer) o null/tira. El portero decide si se lo llama.
 *
 * `cuadro(src, { timeoutMs, forzar })`:
 *  · si ya hay un pedido de ese stream en curso, devuelve ese mismo (no abre otro consumidor);
 *  · si el stream está frenado, devuelve null al instante sin tocar go2rtc;
 *  · `forzar` saltea el freno: para el pedido que hace una persona a propósito («probar la
 *    cámara»), que no puede contestar «sin cuadro» sin haber preguntado.
 */
function crearPortero({ pedir, freno = crearFreno(), maxALaVez = 6 } = {}) {
    if (typeof pedir !== "function") throw new Error("crearPortero: falta pedir()");
    const enCurso = new Map();
    const cola = [];
    let enUso = 0;
    const cuenta = { pedidos: 0, compartidos: 0, frenados: 0, fallos: 0, ok: 0 };
    const turno = () => { if (enUso < maxALaVez) { enUso++; return Promise.resolve(); } return new Promise((r) => cola.push(() => { enUso++; r(); })); };
    const soltar = () => { enUso = Math.max(0, enUso - 1); const sig = cola.shift(); if (sig) sig(); };

    function cuadro(src, { timeoutMs = 8000, forzar = false } = {}) {
        cuenta.pedidos++;
        const ya = enCurso.get(src);
        if (ya) { cuenta.compartidos++; return ya; }
        if (!forzar && !freno.puede(src)) { cuenta.frenados++; return Promise.resolve(null); }
        const p = (async () => {
            await turno();
            try {
                let b = null;
                try { b = await pedir(src, timeoutMs); } catch { b = null; }
                if (b) { freno.ok(src); cuenta.ok++; } else { freno.fallo(src); cuenta.fallos++; }
                return b || null;
            } finally { soltar(); }
        })().finally(() => enCurso.delete(src));
        enCurso.set(src, p);
        return p;
    }
    return { cuadro, freno, estado: () => ({ ...cuenta, enUso, enCola: cola.length, frenadosAhora: freno.abiertos() }) };
}

/** Menos que esto no es una foto: go2rtc devuelve unos bytes de error cuando el stream no arranca. */
const CUADRO_MIN_BYTES = 1000;
/** El pedido de siempre a go2rtc (`/api/frame.jpeg`), con su corte por tiempo. */
function pedirPorHttp(base) {
    const raiz = String(base || "http://127.0.0.1:1984").replace(/\/$/, "");
    return async (src, timeoutMs) => {
        const r = await fetch(`${raiz}/api/frame.jpeg?src=${encodeURIComponent(src)}`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
        if (!r.ok) return null;
        const b = Buffer.from(await r.arrayBuffer());
        return b.length > CUADRO_MIN_BYTES ? b : null;
    };
}

// ── La salud ────────────────────────────────────────────────────────────────────

/** Un espectador de verdad: un navegador, o cualquier pedido de vivo que entró por el panel (lleva la etiqueta OmniVivo, ver src/lib/vivo-etiqueta.ts). */
const ES_NAVEGADOR = /omnivivo|mozilla|chrome|safari|firefox|edg/i;

/**
 * Lee /api/streams (el JSON entero) y lo compara con la vuelta anterior.
 *
 * Un consumidor está COLGADO cuando su stream tenía consumidores en la vuelta anterior, los sigue
 * teniendo, y en el medio no entró ni un byte de la cámara. Se cuenta el menor de los dos números:
 * los que llegaron recién pueden estar esperando el arranque. `minSeparacionMs`: con vueltas más
 * pegadas que eso no se juzga (un stream sano puede no haber recibido nada en dos segundos).
 *
 * Devuelve la medición y `siguiente`, que es lo que hay que guardar para la próxima vuelta.
 */
function saludDeStreams(streams, previo, ahoraMs, { minSeparacionMs = 20_000 } = {}) {
    const bytes = {}, cons = {};
    let consumidores = 0, navegadores = 0, productores = 0, colgados = 0, streamsColgados = 0;
    const juzgar = !!previo && ahoraMs - previo.al >= minSeparacionMs;
    for (const [nombre, s] of Object.entries(streams || {})) {
        const cs = Array.isArray(s && s.consumers) ? s.consumers : [];
        const ps = Array.isArray(s && s.producers) ? s.producers : [];
        const b = ps.reduce((a, p) => a + (Number(p && p.bytes_recv) || 0), 0);
        if (ps.some((p) => p && p.bytes_recv != null)) productores++;
        if (!cs.length) continue;
        consumidores += cs.length;
        for (const c of cs) if (ES_NAVEGADOR.test(String((c && c.user_agent) || ""))) navegadores++;
        bytes[nombre] = b; cons[nombre] = cs.length;
        if (juzgar && previo.cons[nombre] > 0 && (previo.bytes[nombre] || 0) === b) {
            colgados += Math.min(cs.length, previo.cons[nombre]);
            streamsColgados++;
        }
    }
    return { consumidores, navegadores, productores, colgados, streamsColgados, juzgado: juzgar, siguiente: { al: ahoraMs, bytes, cons } };
}

/**
 * Los límites, con lo medido al lado. Recién arrancado go2rtc usa 24 MB y 12 hilos; degradado
 * después de dos días sin cámaras, 636 MB y 865 hilos.
 *
 *  · leve:   se reinicia sólo si no hay nadie mirando video (no se le corta el vivo a un operador
 *            para ordenar la casa).
 *  · severo: se reinicia igual; el corte es de unos segundos y los reproductores reintentan solos.
 */
const LIMITES = {
    colgados: 40, colgadosSevero: 400,
    rssMB: 400, rssSeveroMB: 900,
    hilos: 400, hilosSevero: 1200,
    /** Entre un reinicio por higiene y el siguiente. */
    enfriamientoMs: 30 * 60_000,
};

/**
 * ¿Hay que reiniciar go2rtc ahora? `salud` viene de saludDeStreams; `proceso` = { rssMB, hilos }
 * (null si no se pudo medir). Devuelve { degradado, reiniciar, motivo }.
 */
function decidirReinicio({ salud, proceso, ultimoReinicioMs = 0, ahoraMs, limites = LIMITES }) {
    const L = { ...LIMITES, ...limites };
    const rss = (proceso && proceso.rssMB) || 0, hilos = (proceso && proceso.hilos) || 0;
    const col = (salud && salud.colgados) || 0;
    const motivos = [];
    if (col >= L.colgados) motivos.push(`${col} pedidos colgados`);
    if (rss >= L.rssMB) motivos.push(`${rss} MB de memoria`);
    if (hilos >= L.hilos) motivos.push(`${hilos} hilos`);
    if (!motivos.length) return { degradado: false, reiniciar: false, motivo: "" };
    const motivo = motivos.join(", ");
    if (ahoraMs - ultimoReinicioMs < L.enfriamientoMs) return { degradado: true, reiniciar: false, motivo: `${motivo}; se reinició hace poco` };
    const severo = col >= L.colgadosSevero || rss >= L.rssSeveroMB || hilos >= L.hilosSevero;
    const mirando = (salud && salud.navegadores) || 0;
    if (!severo && mirando > 0) return { degradado: true, reiniciar: false, motivo: `${motivo}; hay ${mirando} mirando video, se espera` };
    return { degradado: true, reiniciar: true, motivo };
}

// ── El archivo de configuración ─────────────────────────────────────────────────

/**
 * Guardar go2rtc.yaml sin poder romperlo (8/12).
 *
 * Lo que había: copiar un respaldo con la hora en el nombre y escribir encima. Dos problemas, los
 * dos medidos en el lab:
 *  · los respaldos no se borraban nunca: 512 archivos, cada uno con las claves de todas las cámaras;
 *  · `writeFileSync` sobre el archivo vivo no es atómico: si el proceso se corta en el medio (o
 *    alguien lee justo ahí) queda un yaml por la mitad, y go2rtc no arranca con un yaml roto, o
 *    peor, el siguiente guardado lee «vacío» y escribe un archivo con UN stream donde había 221.
 *
 * Ahora: se escribe a un archivo al lado y se renombra (el cambio de nombre es atómico: quien lee ve
 * el viejo o el nuevo, nunca la mitad), con los mismos permisos que tenía, y se guardan sólo los
 * últimos `mantener` respaldos.
 */
const RESPALDOS = 10;
function guardarConfig(fs, ruta, texto, { mantener = RESPALDOS, ahora = Date.now() } = {}) {
    const path = require("path");
    if (typeof texto !== "string" || !texto.trim()) throw new Error("guardarConfig: no se guarda una configuración vacía");
    let modo = 0o600; // lleva claves: si es nuevo, sólo el dueño
    if (fs.existsSync(ruta)) {
        try { modo = fs.statSync(ruta).mode & 0o777; } catch { }
        try { fs.copyFileSync(ruta, `${ruta}.bak.auto.${ahora}`); } catch { }
    }
    const tmp = `${ruta}.tmp.${process.pid}`;
    try {
        fs.writeFileSync(tmp, texto, { encoding: "utf8", mode: modo });
        fs.renameSync(tmp, ruta);
    } catch (e) { try { fs.unlinkSync(tmp); } catch { } throw e; }
    return { borrados: podarRespaldos(fs, ruta, mantener) };
}

/** Deja los `mantener` respaldos automáticos más nuevos de `ruta` y borra el resto. Devuelve cuántos borró. */
function podarRespaldos(fs, ruta, mantener = RESPALDOS) {
    const path = require("path");
    const dir = path.dirname(ruta), prefijo = `${path.basename(ruta)}.bak.auto.`;
    let borrados = 0;
    try {
        const viejos = fs.readdirSync(dir)
            .filter((n) => n.startsWith(prefijo) && /^\d+$/.test(n.slice(prefijo.length)))
            .sort((a, b) => Number(b.slice(prefijo.length)) - Number(a.slice(prefijo.length)))
            .slice(Math.max(0, mantener));
        for (const n of viejos) { try { fs.unlinkSync(path.join(dir, n)); borrados++; } catch { } }
    } catch { }
    return borrados;
}

/**
 * ¿Lo leído sirve para modificarlo y volver a guardarlo? Un archivo que existe y no está vacío
 * tiene que dar un objeto: si dio otra cosa se leyó mal, y guardar encima borraría todo.
 */
function configLegible(textoLeido, doc) {
    if (!String(textoLeido || "").trim()) return true; // no había nada: se empieza de cero
    return !!doc && typeof doc === "object" && !Array.isArray(doc);
}

module.exports = { guardarConfig, podarRespaldos, configLegible, RESPALDOS, esperaDeCuadro, ESPERAS_MS, crearFreno, crearPortero, pedirPorHttp, CUADRO_MIN_BYTES, saludDeStreams, decidirReinicio, LIMITES };
