/**
 * Quién está del otro lado, para los procesos que no son Next (10/12).
 *
 * `server.js` (el tiempo real, puerto 10000) y `next-server.js` (las conexiones WebSocket) atendían
 * a cualquiera: la revisión del 10/12 midió, desde internet y sin usuario, que el socket entregaba
 * los últimos 500 avisos de las cámaras con matrículas y nombres. Next tiene su middleware; estos
 * dos procesos no pasan por él, así que la misma pregunta —¿trae una credencial válida?— se
 * contesta acá, con las mismas cookies y la misma clave.
 *
 * Tres credenciales, cada una en SU cookie y con SU forma. Una no vale por otra:
 *   · `session`  → la sesión del panel: trae `sub` y no trae `tipo` (o trae `tipo: "panel"`).
 *   · `guardia`  → el guardia identificado con su PIN: `tipo: "guardia"`.
 *   · `pantalla` → un enlace de pantalla (la pared): `tipo: "pantalla"`.
 *
 * Esa regla es la de `src/lib/sesion-panel.ts`: si se toca una, se toca la otra (hay una prueba
 * que las compara). Sale de otro hallazgo de la misma revisión: las tres se firman con la misma
 * clave y la sesión del panel se daba por buena con sólo tener firma, así que la cookie de un
 * guardia puesta en `session` entraba al panel como operador.
 *
 * Sin dependencias a propósito: lo cargan procesos que arrancan antes que todo lo demás.
 */
"use strict";
const crypto = require("crypto");

let delArchivo;
function secreto() {
    if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
    if (delArchivo === undefined) {
        delArchivo = "";
        try {
            const linea = require("fs").readFileSync(require("path").join(__dirname, ".env"), "utf8").split(/\r?\n/).find((l) => /^\s*JWT_SECRET\s*=/.test(l));
            if (linea) delArchivo = linea.slice(linea.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
        } catch { /* sin .env: sin clave, y sin clave nadie pasa */ }
    }
    return delArchivo;
}

const deBase64Url = (s) => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");

/** El contenido de un JWT HS256 si la firma vale y no venció; si no, null. Nunca tira. */
function leerJwt(token, clave = secreto()) {
    try {
        if (!clave || typeof token !== "string" || token.length > 8192) return null;
        const partes = token.split(".");
        if (partes.length !== 3) return null;
        const cabecera = JSON.parse(deBase64Url(partes[0]).toString("utf8"));
        // Sólo HS256: aceptar lo que diga la cabecera es la puerta clásica («alg: none»).
        if (!cabecera || cabecera.alg !== "HS256") return null;
        const esperada = crypto.createHmac("sha256", clave).update(`${partes[0]}.${partes[1]}`).digest();
        const traida = deBase64Url(partes[2]);
        if (traida.length !== esperada.length || !crypto.timingSafeEqual(traida, esperada)) return null;
        const carga = JSON.parse(deBase64Url(partes[1]).toString("utf8"));
        if (!carga || typeof carga !== "object") return null;
        const ahora = Math.floor(Date.now() / 1000);
        if (typeof carga.exp !== "number" || carga.exp <= ahora) return null;
        if (typeof carga.nbf === "number" && carga.nbf > ahora) return null;
        return carga;
    } catch { return null; }
}

/** ¿Es una sesión del panel? La misma regla que src/lib/sesion-panel.ts. */
const esSesionDePanel = (p) =>
    !!p && typeof p === "object" && typeof p.sub === "string" && p.sub !== "" && (p.tipo === undefined || p.tipo === "panel");

function cookiesDe(cabecera) {
    const out = {};
    for (const par of String(cabecera || "").split(";")) {
        const i = par.indexOf("=");
        if (i < 1) continue;
        const k = par.slice(0, i).trim();
        if (!(k in out)) { try { out[k] = decodeURIComponent(par.slice(i + 1).trim()); } catch { out[k] = par.slice(i + 1).trim(); } }
    }
    return out;
}

/**
 * La credencial que trae un pedido en sus cookies, o null. Gana la del panel si hay más de una.
 * `nombre` es para el registro y para decir quién está conectado; no decide nada.
 */
function credencialDeCookies(cabecera, clave = secreto()) {
    const c = cookiesDe(cabecera);
    const s = c.session ? leerJwt(c.session, clave) : null;
    if (esSesionDePanel(s)) return { tipo: "panel", nombre: String(s.name || s.sub), rol: String(s.rolApp || s.role || "") };
    const g = c.guardia ? leerJwt(c.guardia, clave) : null;
    if (g && g.tipo === "guardia" && typeof g.nombre === "string") return { tipo: "guardia", nombre: g.nombre, rol: "Guardia" };
    const p = c.pantalla ? leerJwt(c.pantalla, clave) : null;
    if (p && p.tipo === "pantalla" && typeof p.enlace === "string") return { tipo: "pantalla", nombre: "Enlace de pantalla", rol: "Pantalla" };
    return null;
}

/** ¿El pedido viene del propio equipo, directo? Lo que pasó por un proxy trae `x-forwarded-*` y no cuenta. */
function esDelPropioEquipo(req) {
    const de = (req && req.socket && req.socket.remoteAddress) || "";
    const local = de === "127.0.0.1" || de === "::1" || de === "::ffff:127.0.0.1";
    const h = (req && req.headers) || {};
    return local && !h["x-forwarded-for"] && !h["x-forwarded-host"] && !h["x-real-ip"];
}

module.exports = { leerJwt, esSesionDePanel, cookiesDe, credencialDeCookies, esDelPropioEquipo };
