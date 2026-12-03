/**
 * Un tope de conexiones a la base por proceso (3/12).
 *
 * Medido en el lab: 77 a 82 conexiones abiertas de las 100 que aceptaba la base, la aplicación web
 * sola con 49, y ningún proceso con un límite propio. Prisma abre, por cada cliente, hasta
 * (núcleos × 2 + 1) conexiones y no las devuelve; varios procesos tienen más de un cliente
 * (server.js llega a cinco, por las librerías que arman el suyo). Con 20 núcleos eran 41 por
 * cliente; al darle más núcleos al servidor el número sube solo. Si dos procesos crecían a la vez
 * —un pico de avisos de las cámaras— la base rechazaba conexiones y se perdían eventos.
 *
 * Esto se carga ANTES que todo lo demás en cada proceso (`-r ./lib-db-limite.js`, en
 * ecosystem.config.json) y le agrega a DATABASE_URL el tope de ese proceso, así vale para todos
 * los clientes que se armen después, estén donde estén. El número sale de OMNI_DB_CONEXIONES
 * (por proceso, en el mismo archivo), y es POR CLIENTE.
 *
 * Con el tope lleno, Prisma no falla: pone el pedido en fila. `pool_timeout` es cuánto espera en
 * esa fila antes de dar error; se sube de 10 a 30 s porque un pico de avisos tiene que esperar,
 * no perderse.
 *
 * Si DATABASE_URL ya trae `connection_limit` (alguien lo puso a mano en el .env), se respeta.
 */
"use strict";
const path = require("path");

const POR_DEFECTO = 3;
const ESPERA_EN_FILA_S = 30;

/** La dirección de la base con el tope puesto. Sin dirección, o si ya lo trae, vuelve igual. */
function conLimite(url, conexiones, espera = ESPERA_EN_FILA_S) {
    if (!url || /[?&]connection_limit=/.test(url)) return url;
    const pedido = Math.floor(Number(conexiones));
    const n = pedido >= 1 ? pedido : POR_DEFECTO;
    const extra = `connection_limit=${n}${/[?&]pool_timeout=/.test(url) ? "" : `&pool_timeout=${espera}`}`;
    return url + (url.includes("?") ? "&" : "?") + extra;
}

// El .env todavía no se leyó cuando esto corre (cada proceso lo lee después, y no pisa lo que ya está).
try { require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true }); } catch { /* sin dotenv: queda lo que haya en el entorno */ }
if (process.env.DATABASE_URL) process.env.DATABASE_URL = conLimite(process.env.DATABASE_URL, process.env.OMNI_DB_CONEXIONES);

module.exports = { conLimite, POR_DEFECTO, ESPERA_EN_FILA_S };
