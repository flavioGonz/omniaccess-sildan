const http = require("http");
const next = require("next");
const { parse } = require("url");
const { WebSocketServer, WebSocket } = require("ws");

const port = parseInt(process.env.PORT || "10001", 10);
const dev = process.env.NODE_ENV !== "production";
const app = next({ dev, port });
const handle = app.getRequestHandler();

const GO2RTC_PORT = 1984;

app.prepare().then(() => {
    const server = http.createServer((req, res) => {
        const parsedUrl = parse(req.url, true);
        handle(req, res, parsedUrl);
    });

    // ── go2rtc WebSocket proxy (ws-to-ws) ──────────────────────
    // Uses the ws library to create a proper WebSocket-to-WebSocket
    // proxy. This avoids the "Invalid frame header" error caused by
    // raw TCP pipe forwarding the 101 response bytes as WS data.
    const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
    const rechazar = (socket, estado) => {
        try { socket.write(`HTTP/1.1 ${estado} ${estado === 404 ? "Not Found" : "Forbidden"}\r\nConnection: close\r\n\r\n`); } catch (e) { }
        socket.destroy();
    };

    const SOCKETIO_PORT = 10000;
    server.on("upgrade", (req, socket, head) => {
        // Socket.IO WS (guardias/eventos + panel): proxy con la lib ws para frames válidos
        if (req.url && (req.url.startsWith("/io/") || req.url.startsWith("/socket.io/"))) {
            const targetPath = req.url.startsWith("/io/") ? req.url.replace(/^\/io/, "") : req.url;
            // Sólo el socket (10/12): `/io/…` reenviaba cualquier camino al servidor de eventos.
            if (!targetPath.startsWith("/socket.io")) { rechazar(socket, 404); return; }
            wss.handleUpgrade(req, socket, head, (clientWs) => {
                // Con las cookies de quien se conecta: el servidor de eventos decide con ellas quién
                // escucha (lib-socket-acceso.js). Sin esto, una conexión por WebSocket llegaba anónima.
                const upstream = new WebSocket(`ws://127.0.0.1:${SOCKETIO_PORT}${targetPath}`, { perMessageDeflate: false, headers: req.headers.cookie ? { cookie: req.headers.cookie } : {} });
                const pending = [];
                clientWs.on("message", (data, isBinary) => { if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary }); else pending.push({ data, isBinary }); });
                upstream.on("open", () => { for (const m of pending) upstream.send(m.data, { binary: m.isBinary }); pending.length = 0; });
                upstream.on("message", (data, isBinary) => { if (clientWs.readyState === WebSocket.OPEN) clientWs.send(data, { binary: isBinary }); });
                upstream.on("close", (code) => { try { if (clientWs.readyState === WebSocket.OPEN) clientWs.close(code >= 1000 && code <= 4999 ? code : 1000); } catch (e) {} });
                upstream.on("error", () => { try { clientWs.close(1011); } catch (e) {} });
                clientWs.on("close", () => { try { upstream.close(); } catch (e) {} });
                clientWs.on("error", () => { try { upstream.close(); } catch (e) {} });
            });
            return;
        }
        if (!req.url || !req.url.startsWith("/go2rtc/")) {
            // Let Next.js handle its own HMR WebSocket upgrades
            return;
        }
        // CERRADO el 10/12. Las conexiones WebSocket no pasan por el middleware de Next, y esto
        // reenviaba a go2rtc el camino y los parámetros que trajeran, sin mirar quién era: todo lo
        // que el middleware valida para el vivo por HTTP (credencial, que `src` sea un nombre) acá
        // no corría. Medido desde internet sin sesión: la conexión abría. Ninguna pantalla lo usa
        // (el vivo va por MP4 y HLS). Si un reproductor nuevo lo necesita, se abre con credencial
        // (lib-credenciales.js) y con `src` validado como en el middleware.
        rechazar(socket, 403);
    });

    server.listen(port, "0.0.0.0", () => {
        console.log("> Next.js + go2rtc WS proxy ready on http://0.0.0.0:" + port);
        setTimeout(function () {
            try {
                var http = require("http");
                http.get("http://127.0.0.1:" + port + "/api/queue/poll?start=1", function (r) {
                    var b = ""; r.on("data", function (d) { b += d; }); r.on("end", function () { console.log("> ONVIF auto-polling:", b.slice(0, 80)); });
                }).on("error", function (e) { console.log("> ONVIF auto-poll start failed:", e.message); });
            } catch (e) { console.log("> ONVIF auto-poll error:", e.message); }
        }, 9000);
    });
});
