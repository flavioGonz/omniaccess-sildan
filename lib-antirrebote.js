/**
 * El estado del antirrebote de las lectoras, que sobrevive al reinicio (30/11).
 *
 * El servidor de avisos recuerda en memoria la última lectura de cada matrícula en cada cámara:
 * con eso reconoce el segundo aviso de la misma pasada (20 s) y al auto quieto frente a la cámara
 * (lib-chapa-quieta.js). Al reiniciar el proceso esa memoria se perdía, y la primera lectura de un
 * vehículo que seguía ahí abría un evento nuevo.
 *
 * MEDIDO ANTES DE ESCRIBIRLO (lab, 5 días, 63 reinicios, 8.210 lecturas con matrícula): 12
 * repeticiones cayeron pegadas a un reinicio; 12 de los 63 reinicios dejaron alguna. Es poco —el
 * lab se reinicia con cada despliegue, producción casi nunca—, pero es justo el evento duplicado
 * que aparece después de actualizar, cuando alguien está mirando si quedó bien.
 *
 * CÓMO: la memoria sigue siendo la que decide. Cada cambio se copia a Redis con vencimiento, y al
 * arrancar se trae lo que haya. Nada del camino de una lectura espera a Redis:
 *   · leer es de memoria, siempre;
 *   · escribir en Redis va al costado y, si falla, se dice una vez y se sigue;
 *   · al arrancar, las primeras lecturas esperan la carga a lo sumo `ESPERA_CARGA_MS`.
 * Sin Redis se comporta exactamente como antes de este archivo.
 *
 * No es una caché compartida entre procesos: hay UN servidor de avisos. Si algún día hay dos,
 * esto no alcanza (dos procesos decidirían con memorias distintas) y hay que decidir en Redis.
 */
"use strict";

const PREFIJO = "omni:antirrebote:";
/** Cuánto esperan las primeras lecturas, al arrancar, a que llegue lo guardado. */
const ESPERA_CARGA_MS = 1500;
/** Con más claves que esto en memoria se barren las vencidas (un día normal no llega). */
const TOPE = 5000;

/**
 * Un mapa en memoria con copia en Redis.
 *
 * `ttlMs`: cuánto vale una entrada. Es el vencimiento en Redis y también el de memoria: una
 * entrada más vieja que eso no se devuelve, venga de donde venga.
 * `redis`: un cliente de ioredis, o null (sólo memoria).
 */
function mapaQuePersiste(nombre, ttlMs, redis, { ahora = () => Date.now(), log = console.warn } = {}) {
    const mem = new Map(); // clave -> { v, vence }
    let avisado = false;
    const fallo = (e) => { if (!avisado) { avisado = true; log(`[antirrebote] Redis no responde (${e && e.message}): sigue en memoria, como antes.`); } };
    const k = (clave) => `${PREFIJO}${nombre}:${clave}`;
    const copiar = (clave, entrada) => {
        if (!redis) return;
        const resta = entrada.vence - ahora();
        if (resta <= 0) return;
        Promise.resolve().then(() => redis.set(k(clave), JSON.stringify(entrada.v), "PX", Math.ceil(resta))).then(() => { avisado = false; }, fallo);
    };
    const barrer = () => { if (mem.size <= TOPE) return; const t = ahora(); for (const [c, e] of mem) if (e.vence <= t) mem.delete(c); };

    return {
        get(clave) {
            const e = mem.get(clave);
            if (!e) return undefined;
            if (e.vence <= ahora()) { mem.delete(clave); return undefined; }
            return e.v;
        },
        set(clave, v) {
            const e = { v, vence: ahora() + ttlMs };
            mem.set(clave, e); barrer(); copiar(clave, e);
            return this;
        },
        /** Después de cambiarle algo a un valor que ya estaba (es un objeto): que la copia lo tenga. */
        guardar(clave) { const e = mem.get(clave); if (e) copiar(clave, e); },
        delete(clave) { if (redis) Promise.resolve().then(() => redis.del(k(clave))).catch(fallo); return mem.delete(clave); },
        get size() { return mem.size; },
        /**
         * Trae de Redis lo que haya quedado de antes del reinicio. Lo que ya está en memoria manda
         * (llegó una lectura mientras se cargaba). Devuelve cuántas entradas trajo; no tira.
         */
        async cargar() {
            if (!redis) return 0;
            let traidas = 0;
            try {
                let cursor = "0";
                do {
                    const [sig, claves] = await redis.scan(cursor, "MATCH", `${k("")}*`, "COUNT", 500);
                    cursor = sig;
                    if (!claves.length) continue;
                    const [valores, restos] = await Promise.all([redis.mget(claves), Promise.all(claves.map((c) => redis.pttl(c)))]);
                    claves.forEach((c, i) => {
                        const clave = c.slice(k("").length);
                        if (mem.has(clave) || valores[i] == null || !(restos[i] > 0)) return;
                        try { mem.set(clave, { v: JSON.parse(valores[i]), vence: ahora() + Math.min(restos[i], ttlMs) }); traidas++; } catch { /* una entrada rota no se usa */ }
                    });
                } while (cursor !== "0");
            } catch (e) { fallo(e); }
            return traidas;
        },
    };
}

/** Espera a que termine la carga, pero no más que `ms`: una lectura no se queda esperando a Redis. */
function esperarCarga(promesa, ms = ESPERA_CARGA_MS) {
    let reloj;
    return Promise.race([promesa, new Promise((r) => { reloj = setTimeout(r, ms); })]).finally(() => clearTimeout(reloj));
}

module.exports = { mapaQuePersiste, esperarCarga, PREFIJO, ESPERA_CARGA_MS };
