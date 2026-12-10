/**
 * Quién escucha y quién habla por el tiempo real (10/12).
 *
 * El socket atendía a cualquiera. Medido en la revisión del 10/12, desde internet y sin usuario: al
 * conectarse llegaban los últimos 500 avisos de las cámaras —con matrículas y nombres— y después
 * todo lo que pasaba en vivo; y por el mismo canal un desconocido podía emitir el pánico de la
 * guardia o cerrarle la consola a un guardia.
 *
 * Qué hace esto, sin cambiar una línea en las pantallas:
 *
 *  · CONECTARSE SIGUE SIENDO LIBRE; ESCUCHAR Y HABLAR, NO. No se rechaza la conexión, porque la
 *    consola de la garita abre el socket ANTES de que el guardia ponga su PIN, y un cliente de
 *    socket.io al que se le rechaza la conexión no vuelve a intentar solo. En cambio, quien no
 *    trae credencial no entra a ninguna sala: no recibe nada de lo que se emite «a todos», y lo
 *    que mande no llega a ningún manejador.
 *
 *  · SE PUEDE IDENTIFICAR DESPUÉS. Todas las pantallas usan el transporte de sondeo (polling), así
 *    que cada pedido del socket es un pedido HTTP con las cookies del momento. Cuando el guardia
 *    se identifica, el pedido siguiente ya trae su cookie y el socket pasa a estar identificado,
 *    antes de procesar lo que ese mismo pedido manda.
 *
 *  · «A TODOS» ES «A TODOS LOS IDENTIFICADOS». Se cambia `io.emit` en un solo lugar en vez de
 *    tocar cada una de las llamadas del servidor (y las que se agreguen después): olvidarse una
 *    sería volver a publicar ese evento.
 *
 *  · LO DE DEPURAR ES SÓLO DEL PANEL. Los avisos crudos de las cámaras (`webhook_debug`, y el
 *    historial al conectarse) no van a la guardia ni a un enlace de pantalla.
 */
"use strict";
const { credencialDeCookies } = require("./lib-credenciales");

const SALA = "identificados", SALA_PANEL = "panel";
const SOLO_PANEL = new Set(["webhook_debug", "webhook_history"]);

function protegerSocket(io, { credencialDe = credencialDeCookies } = {}) {
    const porMotor = new Map();   // id de la sesión de engine.io → su socket
    const avisos = [];

    const identificar = (socket, cred) => {
        if (socket.data.cred) return;
        socket.data.cred = cred;
        socket.join(SALA);
        if (cred.tipo === "panel") socket.join(SALA_PANEL);
        for (const f of avisos) { try { f(socket, cred); } catch { /* un aviso que falla no deja al socket sin identificar */ } }
    };

    // Va ANTES que cualquier otro `io.on("connection")`: cuando corre el del servidor, ya se sabe quién es.
    io.on("connection", (socket) => {
        socket.data.cred = null;
        porMotor.set(socket.conn.id, socket);
        socket.on("disconnect", () => porMotor.delete(socket.conn.id));
        // Lo que manda quien no se identificó no llega a ningún manejador (ni da error: se pierde).
        socket.use((_paquete, sigue) => { if (socket.data.cred) sigue(); });
        const cred = credencialDe(socket.handshake.headers.cookie);
        if (cred) identificar(socket, cred);
    });

    // Cada pedido de sondeo: si el socket todavía no se identificó y ahora trae credencial, se identifica.
    io.engine.use((req, _res, sigue) => {
        try {
            const sid = (req._query && req._query.sid) || new URL(req.url, "http://x").searchParams.get("sid");
            const socket = sid ? porMotor.get(sid) : null;
            if (socket && !socket.data.cred) { const cred = credencialDe(req.headers.cookie); if (cred) identificar(socket, cred); }
        } catch { /* si no se puede mirar, queda como estaba: sin identificar */ }
        sigue();
    });

    io.emit = (evento, ...datos) => io.to(SOLO_PANEL.has(evento) ? SALA_PANEL : SALA).emit(evento, ...datos);

    return {
        SALA, SALA_PANEL,
        /** Para mandarle a un socket lo que necesita al entrar (el estado del pánico, las misiones). Corre una vez por socket. */
        alIdentificar: (f) => { avisos.push(f); },
    };
}

module.exports = { protegerSocket, SALA, SALA_PANEL };
