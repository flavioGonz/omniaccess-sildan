const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '.env') });

console.log("DEBUG ENV: Loading .env from", path.join(__dirname, '.env'));

// Robust URL selection
const fallbackUrl = "postgresql://postgres:eElbebe*2011@192.168.99.111:5432/lpr_db?schema=public";
const dbUrl = process.env.DATABASE_URL || fallbackUrl;
const isUsingFallback = !process.env.DATABASE_URL;

// Mask password for logs
const maskedUrl = dbUrl.replace(/:([^@]+)@/, ":****@");

console.log(`DEBUG ENV: DATABASE_URL status: ${isUsingFallback ? "USING FALLBACK 🛡️" : "LOADED FROM .ENV ✅"}`);
console.log(`DEBUG ENV: Target Database: ${maskedUrl}`);

const { createServer } = require("https");
const http = require("http");
const { PrismaClient } = require("@prisma/client");
const { registrarAvistamiento } = require("./lib-sightings");
const { esElMismoQuieto, recordar: recordarCaja } = require("./lib-chapa-quieta");
const { Server } = require("socket.io");
const { XMLParser } = require("fast-xml-parser");
const fs = require("fs");
const fsPromises = require("fs/promises");
const Busboy = require("busboy");

const axios = require("axios");
const https = require("https");
const crypto = require("crypto");
const { uploadToS3 } = require("./lib-s3");
const { achicarEscena, esRecorteDeChapa } = require("./lib-escena");
// La decisión de acceso de una matrícula: una sola regla para la lectora, la cámara leída por el
// servidor, la corrección a mano y la relectura (lista negra, padrón, proveedores, invitados).
const { evaluar: evaluarDecision, anotarRepeticion } = require("./lib-decision-lpr");
const { eventoDeRostro } = require("./lib-evento-rostro");
// Los carriles, zonas y líneas del calibrador, para lo que lee la propia cámara (en prueba: sólo anota).
const geometriaAnpr = require("./lib-geometria-anpr");
const { mapaQuePersiste, esperarCarga } = require("./lib-antirrebote");
const { juntarLeida } = require("./lib-aviso-doble");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pasadaParecida = require("./lib-pasada-parecida");
const { contextoDeLectura, busquedaPrendida } = require("./lib-contexto-vigilancia");
const { captureForDevice: captureIntrusion } = require("./lib-intrusion-capture");
const { getVehicleColorName, getVehicleBrandName } = require("./hikvision-codes");
const { handleWahaWebhook } = require("./waha-handler");
const { esDelPropioEquipo } = require("./lib-credenciales");
const { protegerSocket } = require("./lib-socket-acceso");
// Intrusión (capa transversal): cruce de línea / zona de las cámaras AcuSense.

// Configure axios defaults for device communication
const agent = new https.Agent({
    rejectUnauthorized: false
});
axios.defaults.httpsAgent = agent;
axios.defaults.headers.common['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
axios.defaults.headers.common['Accept'] = '*/*';

const prisma = new PrismaClient({
    datasources: {
        db: {
            url: dbUrl,
        },
    },
});
// Claves de los equipos cifradas en la base: se leen descifradas (lib-cifrado-datos, punto 5).
require("./lib-cifrado-datos").enPrisma(prisma);
const hostname = process.env.HOST || "0.0.0.0";
const port = parseInt(process.env.WEBHOOK_PORT || "10000", 10);

console.log(`\x1b[36m%s\x1b[0m`, `🚀 SERVIDOR UNIFICADO v10.5 ACTIVE`);
console.log("DEBUG: Prisma initialized with URL length:", process.env.DATABASE_URL ? process.env.DATABASE_URL.length : "NULL");

// Helper to validate image bytes
const isValidImage = (buffer, contentType) => {
    if (!buffer || buffer.length < 100) return false;
    if (contentType && contentType.includes('image/')) return true;
    const header = buffer.slice(0, 4);
    if (header[0] === 0xFF && header[1] === 0xD8) return true;
    if (header[0] === 0x89 && header[1] === 0x50) return true;
    return false;
};

/**
 * La dirección web de un equipo con su puerto (21/10). Se armaba siempre como http://<ip>, o sea al
 * puerto 80, aunque la ficha dijera otro (los equipos detrás de un NAT o un NVR en el 91/92).
 */
const baseHttp = (device) => {
    const ip = String(device.ip || "");
    if (ip.startsWith("http")) return ip;
    const p = Number(device.httpPort) || 80;
    return p === 80 || /:\d+$/.test(ip) ? `http://${ip}` : `http://${ip}:${p}`;
};

/*
 * Equipos apagados por área (EQUIPOS_APAGADOS, lib/apagado): OmniAccess no consume esas cámaras.
 * El receptor igual registraba sus eventos y les sacaba foto. Se lee con un caché corto.
 */
let _apagados = { t: 0, ids: new Set() };
async function estaApagado(id) {
    if (!id) return false;
    if (Date.now() - _apagados.t > 10000) {
        try { const f = await prisma.setting.findUnique({ where: { key: "EQUIPOS_APAGADOS" } }); _apagados = { t: Date.now(), ids: new Set(JSON.parse((f && f.value) || "[]").map(String)) }; }
        catch (e) { _apagados = { t: Date.now(), ids: new Set() }; }
    }
    return _apagados.ids.has(String(id));
}

// Helper for Camera Snapshots (Basic/Digest)
const fetchCameraSnapshot = async (device) => {
    let baseUrl = baseHttp(device);
    if (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

    const isSPA = (device.name && device.name.toUpperCase().includes("SPA"));
    const isTorre = (device.name && device.name.toUpperCase().includes("TORRE"));
    const isAndroid = (device.brand === 'AKUVOX' && device.deviceModel && ["R29", "A05", "E16", "E18", "X915"].some(m => device.deviceModel.toUpperCase().includes(m)));

    // Priority: SPA, Torre and Android models go to 8080 first
    const ports = (device.brand === 'AKUVOX') ? ((isSPA || isTorre || isAndroid) ? ['8080', null] : [null, '8080']) : [null];

    let basePaths = [];
    if (device.brand === 'AKUVOX') {
        basePaths = (isSPA || isTorre) ? [
            "/picture.jpg",
            "/picture.cgi",
            "/jpeg.cgi",
            "/video.cgi",
            "/api/camera/snapshot",
            "/fcgi/do?action=mjpeg"
        ] : [
            "/api/camera/snapshot",
            "/video.cgi",
            "/picture.cgi",
            "/picture.jpg",
            "/jpeg.cgi",
            "/fcgi/video.cgi",
            "/fcgi/do?action=mjpeg",
            "/fcgi/do?action=Snapshot",
            "/fcgi/video.cgi?action=snapshot",
            "/live.mjpg",
            "/video.mjpg",
            "/fcgi?action=snapshot",
            "/fcgi-bin/snapshot.fcgi",
            "/snapshot.jpg",
            "/jpg/image.jpg",
            "/cgi-bin/snapshot.cgi"
        ];
    } else if (device.brand === 'HIKVISION') {
        basePaths = ["/ISAPI/Streaming/channels/1/picture"];
    } else if (device.brand === 'DAHUA') {
        basePaths = ["/cgi-bin/snapshot.cgi"];
    } else {
        basePaths = ["/fcgi-bin/snapshot.fcgi", "/cgi-bin/snapshot.cgi", "/snapshot.jpg"];
    }

    const authHeaderBasic = "Basic " + Buffer.from(`${device.username}:${device.password}`).toString("base64");
    // console.log(`\n[Snap-v7] 🔍 ${device.name} (${device.ip})`);

    for (const port of ports) {
        let currentBaseUrl = baseUrl;
        if (port) {
            try {
                const urlObj = new URL(baseUrl);
                urlObj.port = port;
                currentBaseUrl = urlObj.toString();
                if (currentBaseUrl.endsWith('/')) currentBaseUrl = currentBaseUrl.slice(0, -1);
            } catch (e) {
                currentBaseUrl = `${baseUrl}:${port}`;
            }
        }

        // console.log(`[Snap] 🔌 Trying port: ${port || 'default'}`);

        for (const path of basePaths) {
            const urlToTry = currentBaseUrl + path;

            // Strategy 1: NO-AUTH (per user's direct request)
            try {
                const response = await axios.get(urlToTry, {
                    responseType: 'arraybuffer',
                    timeout: 2500,
                    validateStatus: s => s === 200
                });
                if (isValidImage(response.data, response.headers['content-type'])) {
                    // console.log(`[Snap] ✓ SUCCESS! ${path} (Port: ${port || 'default'}) [No-Auth]`);
                    return response.data;
                }
            } catch (e) {
                // If 401, we handle below
            }

            // Strategy 2: DIGEST/BASIC (Calculated based on 401 response)
            try {
                const firstRes = await axios.get(urlToTry, { validateStatus: s => true, timeout: 3000 });

                if (firstRes.status === 401) {
                    const wwwAuth = firstRes.headers["www-authenticate"] || "";
                    if (wwwAuth.toLowerCase().includes("digest")) {
                        // console.log(`[Snap] 🔐 401 Digest detected on ${path}. Negotiating...`);
                        const digestResult = await tryFetchWithDigest(urlToTry, path, device);
                        if (digestResult) {
                            // console.log(`[Snap] ✓ SUCCESS! ${path} via Digest`);
                            return digestResult;
                        }
                    } else if (wwwAuth.toLowerCase().includes("basic")) {
                        const resBasic = await axios.get(urlToTry, {
                            headers: { 'Authorization': authHeaderBasic },
                            responseType: 'arraybuffer',
                            timeout: 4000
                        });
                        if (isValidImage(resBasic.data, resBasic.headers['content-type'])) {
                            // console.log(`[Snap] ✓ SUCCESS! ${path} [Basic]`);
                            return resBasic.data;
                        }
                    }
                }
            } catch (error) {
                if (error.code === 'ECONNREFUSED' && port) break;
            }
        }
    }

    console.warn(`[Snap] ✗ FAILED - No valid image found for ${device.name}`);
    return null;
};

// Helper for Digest fetch
const tryFetchWithDigest = async (url, path, device, method = "GET") => {
    try {
        // First call to get nonce (with no auth)
        const firstRes = await axios({
            method: method,
            url: url,
            validateStatus: () => true,
            timeout: 15000,
            headers: { 'Connection': 'close' },
            httpsAgent: agent
        }).catch(e => e.response);

        if (!firstRes || firstRes.status !== 401) return null;

        const wwwAuth = firstRes.headers["www-authenticate"] || firstRes.headers["www-authenticate".toLowerCase()];
        if (!wwwAuth || !wwwAuth.toLowerCase().includes("digest")) {
            // Fallback: If it's a 401 but no Digest, maybe it wants simple Basic?
            const basicHeader = "Basic " + Buffer.from(`${device.username}:${device.password}`).toString("base64");
            const basicRetry = await axios({
                method: method,
                url: url,
                headers: { 'Authorization': basicHeader, 'Connection': 'close' },
                responseType: 'arraybuffer',
                timeout: 20000,
                httpsAgent: agent,
                validateStatus: (s) => s === 200
            }).catch(() => null);
            if (basicRetry && isValidImage(basicRetry.data)) return basicRetry.data;
            return null;
        }

        const getVal = (key) => {
            const match = wwwAuth.match(new RegExp(`${key}="?([^",]+)"?`, 'i'));
            return match ? match[1] : null;
        };

        const realm = getVal("realm") || "HTTPAPI";
        const nonce = getVal("nonce");
        const qop = getVal("qop");
        const opaque = getVal("opaque");
        const algorithmFromDevice = getVal("algorithm") || "MD5";

        if (!nonce) return null;

        const ha1 = crypto.createHash("md5").update(`${device.username}:${realm}:${device.password}`).digest("hex");
        const ha2 = crypto.createHash("md5").update(`${method}:${path}`).digest("hex");
        const nc = "00000001";
        const cnonce = crypto.randomBytes(8).toString("hex");

        let responseStr;
        if (qop === 'auth' || qop === 'auth-int') {
            responseStr = crypto.createHash("md5").update(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`).digest("hex");
        } else {
            responseStr = crypto.createHash("md5").update(`${ha1}:${nonce}:${ha2}`).digest("hex");
        }

        let authParts = [
            `Digest username="${device.username}"`,
            `realm="${realm}"`,
            `nonce="${nonce}"`,
            `uri="${path}"`,
            `response="${responseStr}"`
        ];
        if (opaque) authParts.push(`opaque="${opaque}"`);
        if (qop) {
            authParts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
        }
        if (algorithmFromDevice) authParts.push(`algorithm=${algorithmFromDevice}`);

        const retryResponse = await axios({
            method: method,
            url: url,
            headers: { 'Authorization': authParts.join(', '), 'Connection': 'close' },
            responseType: 'arraybuffer',
            timeout: 30000,
            httpsAgent: agent,
            validateStatus: (status) => true
        });

        if (retryResponse.status === 200 && isValidImage(retryResponse.data, retryResponse.headers['content-type'])) {
            return retryResponse.data;
        }
    } catch (e) {
        console.error(`[Digest Error] ${device.ip}: ${e.message}`);
    }
    return null;
};

/**
 * Proxy direct MJPEG stream from device to response
 */
const proxyVideoStream = async (device, res, req) => {
    let baseUrl = baseHttp(device);
    if (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

    const isSPA = (device.name && device.name.toUpperCase().includes("SPA"));
    const isTorre = (device.name && device.name.toUpperCase().includes("TORRE"));
    const isAndroid = (device.deviceModel && ["R29", "A05", "E16", "E18", "X915"].some(m => device.deviceModel.toUpperCase().includes(m)));
    const ports = (device.brand === 'AKUVOX') ? ((isSPA || isTorre || isAndroid) ? ['8080', null] : [null, '8080']) : [null];

    const endpoints = [
        "/video.cgi",
        "/fcgi/video.cgi",
        "/fcgi/do?action=mjpeg",
        "/live.mjpg",
        "/video.mjpg",
        "/cgi-bin/mjpg/video.cgi?subtype=1"
    ];

    const authHeaderBasic = "Basic " + Buffer.from(`${device.username}:${device.password}`).toString("base64");

    let activeSource = null;
    let isClosed = false;

    // Monitor client disconnection to stop everything immediately
    const cleanup = () => {
        if (isClosed) return;
        isClosed = true;
        console.log(`[Proxy] Client disconnected. Closing stream for ${device.name}.`);
        if (activeSource) {
            if (typeof activeSource.destroy === 'function') activeSource.destroy();
            // Force socket destruction to ensure camera stops sending
            if (activeSource.socket && typeof activeSource.socket.destroy === 'function') {
                activeSource.socket.destroy();
            }
        }
    };

    res.on('close', cleanup);
    res.on('finish', cleanup);
    if (req) req.on('close', cleanup);

    for (const port of ports) {
        if (isClosed) break;
        let currentBaseUrl = baseUrl;
        if (port) {
            try {
                const urlObj = new URL(baseUrl);
                urlObj.port = port;
                currentBaseUrl = urlObj.toString();
                if (currentBaseUrl.endsWith('/')) currentBaseUrl = currentBaseUrl.slice(0, -1);
            } catch (e) { currentBaseUrl = `${baseUrl}:${port}`; }
        }

        for (const path of endpoints) {
            if (isClosed) break;
            const streamUrl = currentBaseUrl + path;
            console.log(`[Proxy] Trying MJPEG Source: ${streamUrl}`);

            try {
                let sourceRes;
                try {
                    sourceRes = await axios.get(streamUrl, {
                        responseType: 'stream',
                        timeout: 3000,
                        validateStatus: (status) => status === 200,
                        headers: { 'Connection': 'close' }
                    });
                } catch (e) {
                    if (isClosed) break;
                    if (e.response?.status === 401) {
                        const wwwAuth = e.response.headers["www-authenticate"] || "";
                        if (wwwAuth.toLowerCase().includes("digest")) {
                            console.log(`[Proxy] 🔐 401 Digest detected on ${path}, negotiating challenge...`);
                            sourceRes = await tryStreamWithDigest(streamUrl, path, device);
                        } else {
                            console.log(`[Proxy] Trying BASIC-AUTH: ${streamUrl}`);
                            sourceRes = await axios.get(streamUrl, {
                                headers: { 'Authorization': authHeaderBasic, 'Connection': 'close' },
                                responseType: 'stream',
                                timeout: 5000,
                                validateStatus: (status) => status === 200
                            });
                        }
                    } else { throw e; }
                }

                if (sourceRes && sourceRes.data) {
                    activeSource = sourceRes.data;
                    const contentType = (sourceRes.headers['content-type'] || '').toLowerCase();

                    if (!contentType.includes('multipart/')) {
                        console.log(`[Proxy] ⚠️ ${path} is not a multipart stream (${contentType}). Skipping...`);
                        activeSource.destroy();
                        activeSource = null;
                        continue;
                    }

                    if (isClosed) {
                        activeSource.destroy();
                        return true;
                    }

                    console.log(`[Proxy] ✓ Stream STABLE (${contentType}) at ${path}. Piping...`);
                    res.writeHead(200, {
                        'Content-Type': contentType,
                        'Cache-Control': 'no-cache',
                        'Connection': 'close',
                        'Pragma': 'no-cache'
                    });

                    activeSource.pipe(res);
                    return true;
                }
            } catch (error) {
                if (isClosed) break;
                if (error.response?.status !== 404) {
                    console.log(`[Proxy] ✗ ${path} -> ${error.response?.status || error.code}`);
                }
            }
        }
    }
    return false;
};

/**
 * Special helper for Digest Streaming
 */
const tryStreamWithDigest = async (url, path, device) => {
    try {
        const firstRes = await axios.get(url, { validateStatus: () => true, timeout: 5000, headers: { 'Connection': 'close' } }).catch(e => e.response);
        const wwwAuth = firstRes.headers["www-authenticate"] || firstRes.headers["www-authenticate".toLowerCase()];
        if (!wwwAuth || !wwwAuth.toLowerCase().includes("digest")) return null;

        console.log(`[Digest-Stream] Challenge from ${device.ip}: ${wwwAuth}`);

        const getVal = (key) => {
            const match = wwwAuth.match(new RegExp(`${key}="?([^",]+)"?`, 'i'));
            return match ? match[1] : null;
        };

        const realm = getVal("realm") || "HTTPAPI";
        const nonce = getVal("nonce");
        const qop = getVal("qop");
        const opaque = getVal("opaque");
        const algorithmFromDevice = getVal("algorithm");
        const algorithm = algorithmFromDevice || "MD5";

        if (!nonce) return null;

        const ha1 = crypto.createHash("md5").update(`${device.username}:${realm}:${device.password}`).digest("hex");
        const ha2 = crypto.createHash("md5").update(`GET:${path}`).digest("hex");
        const nc = "00000001";
        const cnonce = crypto.randomBytes(8).toString("hex");

        let responseStr;
        if (qop === 'auth' || qop === 'auth-int') {
            responseStr = crypto.createHash("md5").update(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`).digest("hex");
        } else {
            responseStr = crypto.createHash("md5").update(`${ha1}:${nonce}:${ha2}`).digest("hex");
        }

        let authParts = [
            `Digest username="${device.username}"`,
            `realm="${realm}"`,
            `nonce="${nonce}"`,
            `uri="${path}"`,
            `response="${responseStr}"`
        ];

        if (algorithmFromDevice) authParts.push(`algorithm=${algorithmFromDevice}`);
        if (opaque) authParts.push(`opaque="${opaque}"`);
        if (qop) {
            authParts.push(`qop=${qop}`);
            authParts.push(`nc=${nc}`);
            authParts.push(`cnonce="${cnonce}"`);
        }

        const authHeader = authParts.join(', ');
        console.log(`[Digest-Stream] -> Sending Header to ${device.ip}`);

        return await axios.get(url, {
            headers: {
                'Authorization': authHeader,
                'Connection': 'close'
            },
            responseType: 'stream',
            timeout: 15000
        });
    } catch (e) {
        console.error(`[Digest Stream Error] ${e.message}`);
        return null;
    }
};

// Helper to construct Akuvox Face URL according to "Rule of Gold"
const getAkuvoxFaceFilename = (date, time) => {
    // Rule: YYYY-MM-DD_H-m-s.jpg (stripping leading zeros from time)
    const cleanTime = time.split(':').map(t => parseInt(t, 10)).join('-');
    return `${date}_${cleanTime}.jpg`;
};

/**
 * Fetch face/event image from Akuvox device
 * Akuvox doesn't support snapshot capture - we must use doorlog API or user profile
 * @param device - The device configuration
 * @param options - Optional: userId, eventType, path (from webhook)
 */
const fetchAkuvoxFaceImage = async (device, options = {}) => {
    let baseUrl = baseHttp(device);
    if (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

    const authHeaderBasic = "Basic " + Buffer.from(`${device.username}:${device.password}`).toString("base64");

    // Sanitize options to avoid matching against un-replaced device macros ($user_name, etc)
    if (options.name && options.name.startsWith('$')) options.name = null;
    if (options.userId && options.userId.startsWith('$')) options.userId = null;
    if (options.card && options.card.startsWith('$')) options.card = null;

    // console.log(`[Akuvox] Attempting to fetch face image from ${device.name} (ID: ${options.userId || 'any'}, Name: ${options.name || 'any'})`);

    const isValidImage = (buffer) => {
        if (!buffer || buffer.length < 100) return false;
        const header = buffer.slice(0, 4);
        if (header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF) return true;
        if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4E && header[3] === 0x47) return true;
        return false;
    };

    const makeRequest = async (url, isJson = false, method = "GET", postBody = null) => {
        const path = new URL(url).pathname + new URL(url).search;
        try {
            const config = {
                method: method,
                url: url,
                headers: { 'Authorization': authHeaderBasic },
                responseType: isJson ? 'json' : 'arraybuffer',
                timeout: 5000 // Reduced from 25s to 5s to avoid blocking
            };
            if (postBody) {
                config.data = postBody;
                config.headers['Content-Type'] = 'application/json';
            }
            const response = await axios(config);
            return response.data;
        } catch (e) {
            if (e.response?.status === 401) {
                const wwwAuth = e.response.headers["www-authenticate"];
                if (wwwAuth && wwwAuth.includes("Digest")) {
                    try {
                        const getVal = (key) => {
                            const match = wwwAuth.match(new RegExp(`${key}="?([^",]+)"?`));
                            return match ? match[1] : null;
                        };
                        const realm = getVal("realm");
                        const nonce = getVal("nonce");
                        const qop = getVal("qop");
                        const opaque = getVal("opaque");
                        const ha1 = crypto.createHash("md5").update(`${device.username}:${realm}:${device.password}`).digest("hex");
                        const ha2 = crypto.createHash("md5").update(`${method}:${path}`).digest("hex");
                        const nc = "00000001";
                        const cnonce = crypto.randomBytes(8).toString("hex");
                        let responseStr = qop
                            ? crypto.createHash("md5").update(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`).digest("hex")
                            : crypto.createHash("md5").update(`${ha1}:${nonce}:${ha2}`).digest("hex");

                        const authStr = `Digest username="${device.username}", realm="${realm}", nonce="${nonce}", uri="${path}", qop="${qop || ''}", nc=${nc}, cnonce="${cnonce}", response="${responseStr}", opaque="${opaque || ''}", algorithm="MD5"`;

                        const retryConfig = {
                            method: method,
                            url: url,
                            headers: { 'Authorization': authStr },
                            responseType: isJson ? 'json' : 'arraybuffer',
                            timeout: 8000 // Reduced from 25s to 8s
                        };
                        if (postBody) {
                            retryConfig.data = postBody;
                            retryConfig.headers['Content-Type'] = 'application/json';
                        }
                        const retryResponse = await axios(retryConfig);
                        return retryResponse.data;
                    } catch (digestError) {
                        console.error(`[Akuvox] Digest Auth Failed for ${url}:`, digestError.message);
                    }
                }
            }
            // console.warn(`[Akuvox] Request failed to ${url}: ${e.message}`);
            return null;
        }
    };

    // Strategy 0: Direct path from webhook
    if (options.path && options.path.length > 5 && options.path !== "undefined" && options.path !== "--") {
        console.log(`[Akuvox] Strategy 0: Trying direct path from webhook: ${options.path}`);
        const fullUrl = options.path.startsWith('http') ? options.path : `${baseUrl}${options.path.startsWith('/') ? '' : '/'}${options.path}`;
        const buffer = await makeRequest(fullUrl, false);
        if (isValidImage(buffer)) {
            console.log(`[Akuvox] ✓ Success: Image retrieved from direct path.`);
            return buffer;
        }
        console.warn(`[Akuvox] Strategy 0 failed: Path provided but no valid image found at ${fullUrl}`);
    }

    // Strategy 1: Log Polling (doorlog, searchlog)
    const logApis = ["doorlog", "searchlog", "accesslog"];
    const apiPorts = [null, "8080"];

    for (let retry = 0; retry < 2; retry++) { // Reduced from 6 retries to 2
        // console.log(`[Akuvox] Log Polling Attempt ${retry + 1}/6...`);

        for (const port of apiPorts) {
            let currentBaseUrl = baseUrl;
            if (port) {
                try {
                    const urlObj = new URL(baseUrl);
                    urlObj.port = port;
                    currentBaseUrl = urlObj.toString();
                    if (currentBaseUrl.endsWith('/')) currentBaseUrl = currentBaseUrl.slice(0, -1);
                } catch (e) { currentBaseUrl = `${baseUrl}:${port}`; }
            }

            for (const api of logApis) {
                try {
                    // Try both POST (Unified API) and GET (Legacy API)
                    let logData = await makeRequest(`${currentBaseUrl}/api/${api}/get`, true, "POST", {
                        "target": api, "action": "get", "data": { "num": 10 }
                    });

                    if (!logData || logData.retcode !== 0) {
                        logData = await makeRequest(`${currentBaseUrl}/api/${api}/get?num=10`, true);
                    }

                    if (logData?.retcode === 0 && logData.data?.item?.length > 0) {
                        console.log(`[Akuvox] ${api} poll (Port: ${port || '80'}) returned ${logData.data.item.length} items.`);

                        for (const entry of logData.data.item) {
                            const imageUrl = entry.PicUrl || entry.FaceUrl || entry.SnapUrl || entry.ImageUrl || entry.Pic;
                            if (imageUrl && !imageUrl.startsWith('$')) {
                                const entryUser = entry.UserID || entry.ID || entry.UserId;
                                const entryCard = entry.Card || entry.CardSn || entry.CardCode;
                                const entryName = entry.Name || entry.UserName;

                                const matchUser = options.userId && (String(entryUser) === String(options.userId));
                                const matchCard = options.card && (String(entryCard) === String(options.card));
                                const matchName = options.name && (String(entryName).toLowerCase() === String(options.name).toLowerCase());
                                const matchType = options.type && (String(entry.Type).toLowerCase() === String(options.type).toLowerCase()); // For call events

                                const isMatch = matchUser || matchCard || matchName || matchType;
                                const isLastResort = retry >= 4 && entryName !== "Unknown" && entryName !== "Desconocido";

                                if (isMatch || isLastResort) {
                                    const fullImageUrl = imageUrl.startsWith('http') ? imageUrl : `${currentBaseUrl}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
                                    console.log(`[Akuvox] Attempting download from: ${fullImageUrl} (Reason: ${isMatch ? 'Match' : 'Last Resort'})`);

                                    const buffer = await makeRequest(fullImageUrl, false);
                                    if (isValidImage(buffer)) {
                                        console.log(`[Akuvox] ✓ SUCCESS: Retrieved image from ${api}`);
                                        return buffer;
                                    }
                                }
                            }
                        }
                    }
                } catch (e) { /* silent fail for specific api/port combo */ }
            }
        }

        const waitTime = retry < 2 ? 1000 : 2000;
        await new Promise(r => setTimeout(r, waitTime));
    }

    // Strategy 3: User Profile
    if (options.userId) {
        const userData = await makeRequest(`${baseUrl}/api/user/get?UserID=${options.userId}`, true);
        const faceUrl = userData?.data?.item?.[0]?.FaceUrl;
        if (faceUrl) {
            const buffer = await makeRequest(faceUrl.startsWith('http') ? faceUrl : `${baseUrl}${faceUrl.startsWith('/') ? '' : '/'}${faceUrl}`, false);
            if (isValidImage(buffer)) return buffer;
        }
    }

    // Strategy 4: Direct Snapshot / MJPEG fallback
    console.log(`[Akuvox] Strategy 4: Intentando captura directa...`);
    return await fetchCameraSnapshot(device);
};

const DEBOUNCE_TIME = 5000;
/**
 * El estado del antirrebote se copia a Redis para que sobreviva al reinicio (lib-antirrebote.js,
 * 30/11). La memoria sigue decidiendo; Redis es sólo la copia. Si Redis no está, esto anda igual
 * que antes: en memoria y nada más.
 */
const redisAntirrebote = (() => {
    try {
        const IORedis = require("ioredis");
        const r = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379", { maxRetriesPerRequest: 2, connectTimeout: 2000, retryStrategy: (n) => Math.min(30000, n * 1000) });
        r.on("error", () => { /* lo dice lib-antirrebote, una vez; acá sólo se evita que el error tire el proceso */ });
        return r;
    } catch (e) { console.warn(`[antirrebote] sin Redis (${e && e.message}): sólo en memoria.`); return null; }
})();
const debounceCache = mapaQuePersiste("recibida", DEBOUNCE_TIME * 2, redisAntirrebote);
/** matrícula -> id del último evento que abrió: para anotarle las lecturas que el antirrebote absorbe (30/11). */
const eventoDeChapa = mapaQuePersiste("evento", 10 * 60 * 1000, redisAntirrebote);
// Antirrebote LPR por la HORA DEL EVENTO (la de la cámara), por cámara + matrícula. Medido el
// 7/10 en San Nicolás: LPR Salida manda 3-4 avisos de la misma pasada en 3 s (18:30:09, :10,
// :10, :12) y el servidor tarda ~5,5 s en procesar cada uno (sube la foto antes), así que el
// antirrebote de 5 s contado al PROCESAR los dejaba pasar a todos: 1.087 de 2.060 eventos del
// día eran repeticiones de menos de 30 s. Dos pasadas reales de la misma chapa por la misma
// cámara en 20 s no ocurren (la barrera tarda más que eso en cerrar).
const ANTIRREBOTE_LPR_EVENTO_MS = 20000;
/**
 * "ip|chapa" -> { t: hora del evento (ms), cajas: últimos recuadros de la chapa, eventoId }.
 *
 * Antes guardaba sólo la hora. Ahora también el recuadro, porque es lo que distingue al auto
 * QUIETO frente a la cámara de una pasada nueva (lib-chapa-quieta.js): el antirrebote de 20 s no
 * lo agarra, la cámara lo relee cada 20-45 s. Y el id del evento, para sumarle las repeticiones
 * al que ya está en vez de escribir uno nuevo.
 *
 * Vivía sólo en memoria: si el servidor se reiniciaba, la primera lectura del auto que seguía ahí
 * abría un evento nuevo y la cadena arrancaba de cero. Desde el 30/11 se copia a Redis y al
 * arrancar se trae de vuelta (lib-antirrebote.js). Vale diez minutos: la ventana más larga que lo
 * mira es la del auto quieto, de cinco.
 */
const ultimoEventoLpr = mapaQuePersiste("pasada", 10 * 60 * 1000, redisAntirrebote);
// La misma pasada leída con chapa DISTINTA (lib-pasada-parecida): lista de lecturas recientes por cámara.
const pasadaCamaraLpr = mapaQuePersiste("camara", pasadaParecida.VENTANA_MS * 2, redisAntirrebote);
/** Lo que quedó de antes del reinicio. Las primeras lecturas lo esperan un momento (ver el uso). */
const antirreboteCargado = Promise.all([debounceCache.cargar(), eventoDeChapa.cargar(), ultimoEventoLpr.cargar(), pasadaCamaraLpr.cargar()])
    .then(([a, b, c]) => { if (a + b + c > 0) console.log(`[antirrebote] recuperadas de antes del reinicio: ${c} lecturas recientes, ${b} eventos, ${a} recibidas`); })
    .catch(() => { })
    .finally(() => { antirreboteListo = true; });
let antirreboteListo = false;

/**
 * Al evento que ya está, decirle cuántas veces se releyó al auto quieto y hasta cuándo.
 *
 * La información no se pierde por no escribir filas nuevas: queda en el evento de la llegada, que
 * es donde se la busca («llegó a las 16:17 y siguió ahí»). Se reemplaza el tramo anterior para no
 * ir alargando el detalle con cada lectura.
 */
async function sumarRepeticionLpr(eventoId, lecturas, hasta) {
    const fila = await prisma.accessEvent.findUnique({ where: { id: eventoId }, select: { details: true } });
    if (!fila) return;
    // En ISO y no como hora suelta: la base guarda UTC y la pantalla dibuja en hora de Uruguay;
    // una hora sin fecha ni zona se interpreta distinto de cada lado y el tramo salía corrido.
    const limpio = String(fila.details || "").replace(/,?\s*Quieto: [^,]*/, "");
    await prisma.accessEvent.update({ where: { id: eventoId }, data: { details: `${limpio}, Quieto: ${lecturas} lecturas hasta ${new Date(hasta).toISOString()}` } });
}

// Debug Logs History (In-memory)
const debugLogsHistory = [];
const MAX_DEBUG_LOGS = 500;

const addDebugLog = (data) => {
    const log = {
        id: data.id || `log-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        timestamp: new Date(),
        ...data
    };
    debugLogsHistory.unshift(log);
    if (debugLogsHistory.length > MAX_DEBUG_LOGS) {
        debugLogsHistory.pop();
    }
    if (global.io) {
        global.io.emit("webhook_debug", log);
    }
    return log;
};

const parseMultipart = (req) => {
    return new Promise((resolve, reject) => {
        const busboy = Busboy({ headers: req.headers });
        const result = { xmlContent: "", jsonContent: "", images: [] };
        const filePromises = [];

        busboy.on('file', (name, file, info) => {
            const { filename, encoding, mimeType } = info;
            console.log(`[Busboy] Part [${name}]: filename=${filename}, mimeType=${mimeType}`);

            const chunks = [];
            file.on('data', (chunk) => chunks.push(chunk));

            const p = new Promise((res, rej) => {
                file.on('end', () => {
                    const buffer = Buffer.concat(chunks);

                    // Priority 1: Check if it's an image
                    if (mimeType.includes("image") || name.toLowerCase().includes("pic") || name.toLowerCase().includes("image") || name.toLowerCase().includes("capture")) {
                        result.images.push({
                            buffer: buffer,
                            mimeType: mimeType || 'image/jpeg',
                            size: buffer.length,
                            name: name
                        });
                        console.log(`[Busboy] Image captured: ${name} (${buffer.length} bytes)`);
                    }
                    // Priority 2: Inspect content for JSON vs XML (More reliable than name)
                    else {
                        const text = buffer.toString('utf8').trim();
                        if (text.startsWith('{') || text.startsWith('[')) {
                            result.jsonContent = text;
                        } else if (text.startsWith('<')) {
                            result.xmlContent = text;
                        } else {
                            // Fallback based on name/mime if content inspection matches nothing
                            if (mimeType.includes("xml") || name.toLowerCase().includes("xml") || name.toLowerCase().includes("event")) {
                                result.xmlContent = text;
                            } else if (mimeType.includes("json") || name.toLowerCase().includes("json") || name.toLowerCase().includes("alarm")) {
                                result.jsonContent = text;
                            }
                        }
                    }
                    res();
                });
                file.on('error', rej);
            });
            filePromises.push(p);
        });

        busboy.on('field', (name, val) => {
            if (val.trim().startsWith("<")) {
                result.xmlContent = val;
            } else if (val.trim().startsWith("{") || val.trim().startsWith("[")) {
                result.jsonContent = val;
            }
        });

        busboy.on('finish', async () => {
            await Promise.all(filePromises);
            resolve(result);
        });

        busboy.on('error', reject);

        req.pipe(busboy);
    });
};

const handleWebhook = async (req, res, logPrefix) => {
    try {
        console.log(`${logPrefix} === Hikvision Webhook Received ===`);
        const contentType = req.headers['content-type'] || "";

        // Initial placeholder for debug data
        let debugData = {
            id: Date.now().toString(),
            timestamp: new Date(),
            source: 'hikvision',
            method: req.method,
            url: req.url,
            params: { contentType },
            credentialValue: null
        };

        let xmlContent = "";
        let jsonContent = "";
        let images = [];

        if (contentType.includes("multipart/form-data")) {
            const parsed = await parseMultipart(req);
            xmlContent = parsed.xmlContent;
            jsonContent = parsed.jsonContent;
            images = parsed.images;
            if (images.length > 0) console.log(`${logPrefix} [Hik] Multipart images found: ${images.length}`);
            if (jsonContent) console.log(`${logPrefix} [Hik] Multipart JSON metadata found.`);
        } else {
            const buffers = [];
            for await (const chunk of req) {
                buffers.push(chunk);
            }
            const rawBody = Buffer.concat(buffers).toString();
            if (rawBody.trim().startsWith("<")) {
                xmlContent = rawBody;
            } else if (rawBody.trim().startsWith("{")) {
                jsonContent = rawBody;
            }
        }

        if (!xmlContent && !jsonContent) {
            console.error(`${logPrefix} No XML or JSON metadata received`);
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: "No XML/JSON metadata found" }));
            return;
        }

        // ==========================================
        // PATH A: JSON Content (Likely Face Event)
        // ==========================================
        // Check if it matches FACE event structure
        let jsonData = null;
        let isFaceEvent = false;
        if (jsonContent) {
            try {
                jsonData = JSON.parse(jsonContent);
                // Check if it contains Face Detection data
                const keys = Object.keys(jsonData);
                const hasFaceKeys = jsonData.alarmResult?.[0]?.faces || jsonData.faceMatchResult || jsonData.faces || jsonData.FaceInfo || jsonData.faceInfo;
                // Also check eventType
                const evtType = jsonData.eventType || jsonData.alarmResult?.eventType;

                if (hasFaceKeys || (evtType && evtType.toLowerCase().includes('face'))) {
                    isFaceEvent = true;
                } else {
                    console.log(`${logPrefix} [Hik] JSON metadata found but does not look like Face Event. Keys: ${keys.join(', ')}. Falling back to XML/LPR.`);
                }
            } catch (e) {
                console.error(`${logPrefix} [Hik] JSON parse error: ${e.message}. Falling back to XML/LPR.`);
            }
        }

        // ==========================================
        // PATH A: JSON Content (Likely Face Event)
        // ==========================================
        if (isFaceEvent && jsonData) {
            console.log(`${logPrefix} [DEBUG-JSON] Processing as FACE Event.`);

            // Normalización de Datos de Rostro
            const alarmData = jsonData.alarmResult?.[0] || jsonData.faceMatchResult || jsonData;
            const faceData = alarmData.faces?.[0] || alarmData.faceInfo || {};
            const identifyData = faceData.identify?.[0] || {};
            const candidate = identifyData.candidate?.[0] || {}; // Mejor coincidencia

            // Determinar Tipo de Evento
            const eventType = jsonData.eventType || alarmData.eventType || "faceCapture";
            // Lógica de Matching
            const isMatch = candidate.similarity && candidate.similarity > 70; // Hard threshold or just existence? 
            // The user said: "Solo debes almacenar los rostros que coinciden con la lista". 
            // Often un-matched faces have no candidate or very low similarity.
            // Hikvision usually sends 'blackList' or 'whiteList' type if matched.

            const personName = (candidate.reserve_field?.name || candidate.name || "").trim();
            const similarity = candidate.similarity ? Math.floor(candidate.similarity * 100) : 0;

            console.log(`${logPrefix} 👤 [FACE] Event: ${eventType}, Name: '${personName}', Sim: ${similarity}%`);

            // --- FILTER: Only Store Matches ---
            if (!personName || personName === "msg.unknown" || personName === "unknown" || personName === "") {
                console.log(`${logPrefix} 🚫 [FILTER] Ignored non-matched face (Name: ${personName || 'Empty'}).`);
                res.writeHead(200);
                res.end(JSON.stringify({ status: "ignored", reason: "No match" }));
                return;
            }

            // Debug Data Enrichment
            debugData.credentialValue = personName;
            debugData.status = 200;

            // --- Find Device ---
            const macAddress = jsonData.macAddress || alarmData.macAddress || jsonData.mac || null;
            const ipAddress = jsonData.ipAddress || alarmData.ipAddress || jsonData.ip || null;
            const eventTimestamp = jsonData.dateTime ? new Date(jsonData.dateTime) : new Date();

            const normalizeMac = (m) => m ? m.replace(/[:-\s]/g, "").toUpperCase() : null;
            let device = null;
            const cleanIncomingMac = normalizeMac(macAddress);

            if (cleanIncomingMac) {
                const allDevices = await prisma.device.findMany();
                device = allDevices.find(d => normalizeMac(d.mac) === cleanIncomingMac);
            }
            if (!device && ipAddress) {
                device = await prisma.device.findFirst({ where: { ip: ipAddress } });
            }

            // --- Process Images (Full vs Face) ---
            let fullImagePath = "";
            let faceImagePath = "";

            if (images.length > 0) {
                // Improved Image Classification based on Field Name
                // Hikvision usually sends 'FaceImage' and 'BackgroundImage'
                let fullImg = images.find(img => img.name && (img.name.toLowerCase().includes('background') || img.name.toLowerCase().includes('scene')));
                let faceImg = images.find(img => img.name && (img.name.toLowerCase() === 'faceimage' || img.name.toLowerCase() === 'facecaptured' || img.name.toLowerCase().includes('face')));

                // Fallback: Sort by size (Largest = Full, Smallest = Face)
                if (!fullImg) {
                    images.sort((a, b) => b.size - a.size);
                    fullImg = images[0];
                }

                // If we found a full image by size, and still need a face image, pick the smallest one (provided it's not the same as full)
                if (!faceImg && images.length > 1) {
                    images.sort((a, b) => a.size - b.size); // Smallest first
                    if (images[0] !== fullImg) faceImg = images[0];
                }

                try {
                    // Upload Full (Using 'face' bucket for all face recognition events)
                    const fnameFull = `hik_face_full_${Date.now()}_${personName.replace(/\s+/g, '_')}.jpg`;
                    fullImagePath = await uploadToS3(fullImg.buffer, fnameFull, fullImg.mimeType, "face");
                    console.log(`${logPrefix} [S3] Full image uploaded to face bucket: ${fullImagePath}`);

                    // Upload Face Crop (if exists)
                    if (faceImg) {
                        const fnameFace = `hik_face_crop_${Date.now()}_${personName.replace(/\s+/g, '_')}.jpg`;
                        faceImagePath = await uploadToS3(faceImg.buffer, fnameFace, faceImg.mimeType, "face");
                        console.log(`${logPrefix} [S3] Face crop uploaded to face bucket: ${faceImagePath}`);
                    }
                } catch (imgError) {
                    console.error(`${logPrefix} [S3] Upload FAILED: ${imgError.message}`);
                }
            }

            // --- Find User (if matched) ---
            let credentialId = null;
            let userId = null;
            // let user = null; // Defined in prisma block below

            // Try to find the user in our DB by name
            const user = await prisma.user.findFirst({ where: { name: personName } });
            if (user) {
                userId = user.id;
                // Find or create a FACE credential placeholder if needed
                const cred = await prisma.credential.findFirst({ where: { userId: user.id, type: 'FACE' } });
                if (cred) credentialId = cred.id;
            }

            // --- Check System Mode for Face ---
            const modeSetting = await prisma.setting.findUnique({ where: { key: 'MODE_FACE' } });
            const mode = modeSetting?.value || 'WHITELIST'; // Default to Whitelist

            let finalDecision = "GRANT";
            if (mode === 'BLACKLIST') {
                finalDecision = "DENY";
                console.log(`${logPrefix} ⛔ [MODE-FACE] BLACKLIST Active - Identified user DENIED.`);
            } else {
                console.log(`${logPrefix} ✅ [MODE-FACE] WHITELIST Active - Identified user GRANTED.`);
            }

            // --- Create Event ---
            const event = await prisma.accessEvent.create({
                data: {
                    deviceId: device ? device.id : null,
                    credentialId,
                    userId,
                    timestamp: eventTimestamp,
                    accessType: 'FACE',
                    direction: device?.direction || "ENTRY",
                    decision: finalDecision, // Dynamic Decision
                    snapshotPath: fullImagePath, // Store FULL image as main snapshot
                    plateDetected: null,
                    plateNumber: null,
                    // Store extra details including Face Crop Path
                    details: `Rostro: ${personName}, ${faceImagePath ? `FaceImage: ${faceImagePath}, ` : ''}Similitud: ${similarity}% (Modo: ${mode})`
                }
            });

            // --- Notify UI ---
            if (global.io) {
                global.io.emit("access_event", {
                    ...event,
                    device,
                    user,
                    direction: event.direction
                });
                // Emit webhook event for topology animation
                global.io.emit("webhook-event", {
                    type: "FACE",
                    device: device?.name || "Unknown",
                    timestamp: new Date().toISOString()
                });
            }

            // Reglas de notificacion de Face, por el mismo motor que LPR y Filas.
            notificarPorReglas({
                modulo: "FACE",
                // Antes se comparaba con "GRANTED", que la decisión nunca vale: todo reconocido llegaba como DENY (lib-evento-rostro).
                evento: eventoDeRostro(!!user, finalDecision),
                deviceId: device ? device.id : null,
                deviceName: (device && device.name) || null,
                personName: personName || null,
                direction: (device && device.direction) || "ENTRY",
                snapshotPath: faceImagePath || null,
            }).catch(() => { });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: "processed", type: "FACE", decision: finalDecision }));
            return;
        }

        // ==========================================
        // PATH B: XML Content (LPR / ANPR)
        // ==========================================

        // Parse XML
        const parser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: "@_"
        });
        const xmlData = parser.parse(xmlContent);

        // DEBUG: Log the keys of the parsed XML to see the structure
        console.log(`${logPrefix} [DEBUG-XML] Root keys: ${Object.keys(xmlData).join(', ')}`);

        // Extract Data
        let eventAlert = xmlData.EventNotificationAlert || xmlData;

        // If it's a nested structure like { EventNotificationAlert: { ... } }
        if (xmlData.EventNotificationAlert) {
            eventAlert = xmlData.EventNotificationAlert;
        }

        const macAddress = xmlData.macAddress || eventAlert.macAddress || eventAlert.ANPR?.macAddress || eventAlert['@_macAddress'];
        const ipAddress = xmlData.ipAddress || eventAlert.ipAddress || eventAlert.ANPR?.ipAddress || eventAlert['@_ipAddress'];

        const plateNumber = xmlData.ANPR?.licensePlate ||
            eventAlert.ANPR?.licensePlate ||
            xmlData.licensePlate ||
            eventAlert.licensePlate ||
            xmlData.EventNotificationAlert?.ANPR?.licensePlate;

        // --- HANDLE HIKVISION NON-EVENT MESSAGES (Heartbeats / Tests / Stun) ---
        const eventType = xmlData.eventType || eventAlert.eventType || "";
        const isHeartbeat = eventType.toLowerCase().includes('heartbeat') ||
            xmlContent.toLowerCase().includes('heartbeat') ||
            xmlContent.toLowerCase().includes('stun');

        // Check for ANPR Data presence to determine if it's a vehicle event despite missing plate
        const hasAnprData = xmlData.ANPR || eventAlert.ANPR || xmlData.EventNotificationAlert?.ANPR || eventAlert.vehicleInfo;

        // Intrusión (cruce de línea / zona): una sola pila, la de ANALÍTICAS de más abajo
        // (Detection + general_detection + captura), que es la que miran monitor-intrusion,
        // el mapa y Evidencia. Hasta el 6/10 acá se interceptaba con handlers/intrusion-handler
        // (IntrusionEvent + intrusion_alert), y el monitor nuevo nunca veía nada: dos pilas,
        // cada pantalla escuchando a la otra. Decisión del 3/10: queda la del primer barrio.

        if (!plateNumber && !hasAnprData) {
            if (isHeartbeat) {
                // UPDATE: Track push connection for heartbeats too
                const cleanIncomingMac = macAddress ? macAddress.replace(/[:-\s]/g, "").toUpperCase() : null;
                if (cleanIncomingMac || ipAddress) {
                    await prisma.device.updateMany({
                        where: {
                            OR: [
                                { mac: { contains: cleanIncomingMac } },
                                { ip: ipAddress }
                            ]
                        },
                        data: { lastOnlinePush: new Date() }
                    }).catch(e => console.error(`${logPrefix} Error updating heartbeat: ${e.message}`));
                }

                // Return silently for heartbeats - no log spam, no socket emission
                res.writeHead(200);
                res.end(JSON.stringify({ status: "ok", type: "heartbeat" }));
                return;
            }

            // --- ANALÍTICAS / DETECCIONES GENERALES (cruce de línea, intrusión, región, movimiento) ---
            try {
                const etLower = (eventType || "").toLowerCase();
                const MAP = { linedetection: "LINECROSS", fielddetection: "INTRUSION", regionentrance: "REGION_ENTER", regionexiting: "REGION_EXIT", vmd: "MOTION", motiondetection: "MOTION" };
                let genType = null;
                for (const k of Object.keys(MAP)) { if (etLower.includes(k)) { genType = MAP[k]; break; } }
                if (genType) {
                    if (genType === "MOTION") {
                        // Movimiento simple (VMD): NO se almacena, NO se emite, NO se captura imagen.
                        // Solo interesan analíticas clasificadas (cruce de línea, intrusión de zona, persona/vehículo).
                        // El VMD por cambio de cuadro genera miles de eventos/imágenes y satura el sistema.
                        res.writeHead(200); res.end(JSON.stringify({ status: "ok", type: "motion", ignored: true })); return;
                    }

                    const cleanMac = macAddress ? macAddress.replace(/[:\-\s]/g, "").toUpperCase() : null;
                    const orq = [];
                    if (cleanMac) orq.push({ mac: { contains: cleanMac } });
                    if (ipAddress) orq.push({ ip: ipAddress });
                    let dev = orq.length ? await prisma.device.findFirst({ where: { OR: orq } }) : null;
                    // Si quien avisa es un NVR, la cámara es el CANAL que trae el evento (channelID /
                    // dynChannelID), resuelto por el mapa de canales (Setting NVR_CHANNEL_MAP:
                    // { ipCámara: { nvr, ch } }). Sin esto, los cruces de una perimetral conectada por
                    // el NVR quedaban atribuidos al NVR entero y el monitor no sabía qué cámara era.
                    // Canal sin mapear: la detección queda sobre el NVR, rotulada, para que se vea.
                    let etiquetaCanal = null;
                    if (dev && String(dev.deviceType) === "NVR") {
                        const canal = Number(eventAlert.channelID || xmlData.channelID || eventAlert.dynChannelID || xmlData.dynChannelID || 0);
                        if (canal > 0) {
                            try {
                                const fila = await prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } });
                                const mapa = fila && fila.value ? JSON.parse(fila.value) : {};
                                const ipCam = Object.keys(mapa).find((ip) => { const v = mapa[ip]; const ch = typeof v === "object" ? Number(v.ch) : Number(v); const nvr = typeof v === "object" ? (v.nvr || v.nvrId || null) : null; return ch === canal && (!nvr || nvr === dev.id); });
                                const cam = ipCam ? await prisma.device.findFirst({ where: { ip: ipCam } }) : null;
                                if (cam) dev = cam; else etiquetaCanal = "canal " + canal + " sin mapear";
                            } catch (e) { etiquetaCanal = "canal " + canal + " sin mapear"; }
                        }
                    }
                    // Clase de objeto que clasificó la cámara (AcuSense): human | vehicle. Viene en
                    // DetectionRegionList > DetectionRegionEntry > detectionTarget del push Hik.
                    let targetClass = null;
                    try {
                        const drl = eventAlert.DetectionRegionList || xmlData.DetectionRegionList;
                        let entry = drl && (drl.DetectionRegionEntry || drl);
                        if (Array.isArray(entry)) entry = entry[0];
                        const dt = entry && (entry.detectionTarget || entry.targetType || entry.objectType);
                        if (dt) { const t = String(dt).toLowerCase(); targetClass = t.includes("vehicle") || t.includes("car") ? "vehicle" : t.includes("human") || t.includes("person") || t.includes("pedestrian") ? "human" : null; }
                    } catch (e) {}
                    if (dev && await estaApagado(dev.id)) {
                        res.writeHead(200); res.end(JSON.stringify({ status: "ok", type: "analytic", ignored: "apagado" })); return;
                    }
                    /*
                     * Una cámara LPR que usa su línea o su zona para DISPARAR la lectura (trackTrigger
                     * linea/zona) no está avisando una intrusión: está diciendo «pasó un auto» (27/11,
                     * Nico: «cuando activamos líneas de disparo agrega líneas de intrusión y saltan popups
                     * de intrusión; pretendemos que sea función LPR»). La regla de la cámara es la misma
                     * para las dos cosas, así que lo que decide es para qué la usa OmniAccess: el aviso lo
                     * toma el tracking-worker (por su propio flujo de eventos) y acá no se crea una
                     * detección. Sólo si a esa cámara se le eligió a propósito un modo de intrusión que
                     * avisa (camara/doble) sigue siendo también intrusión.
                     */
                    const esLpr = dev && String(dev.deviceType).startsWith("LPR");
                    const disparaLectura = esLpr && (dev.trackTrigger === "linea" || dev.trackTrigger === "zona");
                    const intrusionElegida = dev && (dev.intrusionModo === "camara" || dev.intrusionModo === "doble");
                    if (disparaLectura && !intrusionElegida && (genType === "LINECROSS" || genType === "INTRUSION" || genType === "REGION_ENTER" || genType === "REGION_EXIT")) {
                        await prisma.device.update({ where: { id: dev.id }, data: { lastOnlinePush: new Date() } }).catch(() => {});
                        res.writeHead(200); res.end(JSON.stringify({ status: "ok", type: "analytic", ignored: "disparo LPR" })); return;
                    }
                    const det = await prisma.detection.create({ data: { deviceId: dev ? dev.id : null, type: genType, eventType: eventType || null, label: etiquetaCanal || targetClass, timestamp: new Date() } });
                    if (dev) { await prisma.device.update({ where: { id: dev.id }, data: { lastOnlinePush: new Date() } }).catch(() => {}); }
                    if (global.io) global.io.emit("general_detection", { id: det.id, deviceId: det.deviceId, deviceName: dev ? dev.name : null, type: genType, eventType: eventType || null, label: targetClass, timestamp: det.timestamp });
                    console.log(logPrefix + " 🟣 [ANALYTIC] " + genType + " (" + eventType + ") dev=" + (dev ? dev.name : "?"));
                    // Captura a MinIO (bucket intrusion) y recién después las reglas de notificación,
                    // para que el WhatsApp/Telegram salga con la foto y no con un enlace vacío. La foto
                    // vive en S3 como todas las demás; el despacho la lee por /api/files/<bucket>/<key>.
                    const avisar = (foto) => notificarPorReglas({
                        modulo: "INTRUSION", evento: genType,
                        deviceId: dev ? dev.id : null, deviceName: dev ? dev.name : null,
                        clase: targetClass, snapshotPath: foto || null,
                        extra: { detectionId: det.id, eventType: eventType || null },
                    }).catch(() => {});
                    if (dev && dev.ip && genType !== "MOTION") {
                        captureIntrusion(dev, det.id)
                            .then((p) => { if (p && global.io) global.io.emit("detection_snapshot", { id: det.id, snapshotPath: p }); avisar(p); })
                            .catch(() => avisar(null));
                    } else { avisar(null); }
                    res.writeHead(200); res.end(JSON.stringify({ status: "ok", type: "analytic", kind: genType })); return;
                }
            } catch (e) { console.error(logPrefix + " [ANALYTIC] err: " + (e && e.message)); }

            // If it's a known non-plate message, we still emit debug but don't log error
            addDebugLog({ ...debugData, status: 200, credentialValue: "NON-ANPR" });

            console.warn(`${logPrefix} ℹ️ Webhook received without plate (possible test or non-ANPR event)`);
            res.writeHead(200);
            res.end(JSON.stringify({ status: "ok", message: "Ignored: No plate found" }));
            return;
        }

        // Enrich debug data with the plate

        // Extraer Metadatos Adicionales (Color, Tipo, Marca, Decisión de Cámara)
        // Hikvision guarda la info del vehículo en el objeto vehicleInfo
        const vehicleInfo = xmlData.ANPR?.vehicleInfo || eventAlert.ANPR?.vehicleInfo || {};

        // Extraer color - Hikvision envía AMBOS: código numérico Y texto
        const colorCode = vehicleInfo.colorDepth ||
            vehicleInfo.vehicleColor ||
            xmlData.ANPR?.vehicleColor ||
            eventAlert.ANPR?.vehicleColor;

        const colorText = vehicleInfo.color ||
            xmlData.ANPR?.color ||
            eventAlert.ANPR?.color;

        const brandCode = vehicleInfo.vehicleLogoRecog ||
            vehicleInfo.vehicleLogo ||
            vehicleInfo.vehicleBrand ||
            vehicleInfo.brand ||
            xmlData.ANPR?.vehicleLogo ||
            eventAlert.ANPR?.vehicleLogo ||
            xmlData.ANPR?.vehicleBrand ||
            eventAlert.ANPR?.vehicleBrand;

        // Mapeo de colores en inglés a español
        const COLOR_TEXT_MAP = {
            'white': 'Blanco',
            'silver': 'Plateado',
            'gray': 'Gris',
            'grey': 'Gris',
            'black': 'Negro',
            'red': 'Rojo',
            'blue': 'Azul',
            'darkblue': 'Azul Oscuro',
            'yellow': 'Amarillo',
            'green': 'Verde',
            'brown': 'Marrón',
            'pink': 'Rosa',
            'purple': 'Púrpura',
            'cyan': 'Cian',
            'orange': 'Naranja'
        };

        // Priorizar el texto directo sobre el código numérico
        let vehicleColor = "Unknown";
        if (colorText && COLOR_TEXT_MAP[colorText.toLowerCase()]) {
            vehicleColor = COLOR_TEXT_MAP[colorText.toLowerCase()];
        } else if (colorCode) {
            vehicleColor = getVehicleColorName(colorCode);
        }

        const vehicleBrand = brandCode ? getVehicleBrandName(brandCode) : "Unknown";

        const vehicleType = xmlData.ANPR?.vehicleType || eventAlert.ANPR?.vehicleType || "Unknown";

        const vehicleModel = vehicleInfo.vehicleModel ||
            vehicleInfo.vehileModel || // Typo en la API de Hikvision
            vehicleInfo.model ||
            xmlData.ANPR?.vehicleModel ||
            eventAlert.ANPR?.vehicleModel ||
            "Unknown";

        // --- Bounding box de la patente (para overlay #28). Hikvision: normalmente 0-1000 ---
        const _findRect = (o) => {
            if (!o || typeof o !== 'object') return null;
            const bb = o.boundingBox || o.BoundingBox || o.plateRect || o.PlateRect || o.rect || o.Rect || o.region;
            if (!bb || typeof bb !== 'object') return null;
            const x = parseFloat(bb.x ?? bb.X ?? bb.positionX ?? bb.left ?? bb.minX);
            const y = parseFloat(bb.y ?? bb.Y ?? bb.positionY ?? bb.top ?? bb.minY);
            const w = parseFloat(bb.width ?? bb.Width ?? bb.w);
            const h = parseFloat(bb.height ?? bb.Height ?? bb.h);
            if ([x, y, w, h].every((n) => !isNaN(n))) return { x, y, w, h };
            return null;
        };
        const _picInfo = eventAlert.ANPR?.pictureInfoList?.pictureInfo || xmlData.ANPR?.pictureInfoList?.pictureInfo;
        const _picArr = Array.isArray(_picInfo) ? _picInfo : (_picInfo ? [_picInfo] : []);
        const _picRect = _picArr.find((x) => x && (x.plateRect || x.boundingBox));
        const plateRect = _findRect(_picRect) || _findRect(eventAlert.ANPR) || _findRect(xmlData.ANPR) || _findRect(vehicleInfo);
        const rectStr = plateRect ? `, PlateRect: ${Math.round(plateRect.x)}/${Math.round(plateRect.y)}/${Math.round(plateRect.w)}/${Math.round(plateRect.h)}` : "";
        // Cómo se leyó y con qué confianza. La ANPR de Hikvision manda confidenceLevel
        // (0..100) en el bloque ANPR; si este firmware no lo trae, no se inventa: queda
        // sólo el método, y la pantalla muestra la confianza como "sin dato". Mismo
        // formato (Metodo/Confianza) que las lecturas por RTSP del contenedor, para que el
        // monitor y el reporte las muestren igual.
        const _confRaw = eventAlert.ANPR?.confidenceLevel ?? xmlData.ANPR?.confidenceLevel ?? eventAlert.confidenceLevel ?? null;
        const _confNum = _confRaw != null && _confRaw !== "" && !Number.isNaN(Number(_confRaw)) ? Math.round(Number(_confRaw)) : null;
        const metodoStr = `, Metodo: ANPR${_confNum != null ? `, Confianza: ${_confNum}%` : ""}`;
        if (plateRect) console.log(`${logPrefix} \u{1F7E9} [ANPR-RECT] plate box (0-1000?):`, plateRect);

        // Guardar TODOS los datos ANPR para futuras implementaciones
        const rawAnprData = {
            ...eventAlert.ANPR,
            vehicleInfo: vehicleInfo,
            codes: {
                colorCode,
                colorText,
                brandCode
            }
        };

        // DEBUG: Log all ANPR fields to identify correct field names
        console.log(`${logPrefix} 🔍 [DEBUG-ANPR] Extracted values:`, {
            color: vehicleColor,
            type: vehicleType,
            brand: vehicleBrand,
            model: vehicleModel
        });
        try { console.log(`${logPrefix} [ANPR-RAW]`, JSON.stringify(eventAlert.ANPR || xmlData.ANPR || {}).slice(0, 1900)); } catch (e) {}

        // Match Info desde la cámara (Si la cámara ya decidió)
        // Estructura usual: eventAlert.ANPR.originalLicensePlate o matches...
        // A veces viene en <ListName> o <ListType> dentro de matchInfo
        // Buscamos en varios lugares posibles según firmware

        // Lo que la cámara dijo de SU lista: "blanca", "negra" o null. Es un hecho, no la decisión:
        // la decisión la toma lib-decision-lpr.js con éste y los demás hechos (30/11).
        let listaDeCamara = null;

        // Método 1: Buscar en matches/matchInfo
        const matchList = eventAlert.ANPR?.matches || eventAlert.matches || eventAlert.ANPR?.matchInfo || eventAlert.matchInfo;
        if (matchList) {
            // Puede ser un array o un objeto único
            const matchInfo = Array.isArray(matchList) ? matchList[0] : matchList;
            console.log(`${logPrefix} 🔍 [MATCH-INFO] matchInfo:`, matchInfo);

            if (matchInfo) {
                // Verificar diferentes variantes de campo
                const listType = matchInfo.listType || matchInfo.ListType || matchInfo.type;
                const listName = matchInfo.listName || matchInfo.ListName || matchInfo.name;

                console.log(`${logPrefix} 🔍 [MATCH-INFO] listType: ${listType}, listName: ${listName}`);

                if (listType === 'whiteList' || listType === 'WhiteList' || listName === 'whiteList' || listName === 'WhiteList') {
                    listaDeCamara = "blanca";
                    console.log(`${logPrefix} ✅ [WHITELIST] Detected from camera - GRANT`);
                } else if (listType === 'blackList' || listType === 'BlackList' || listName === 'blackList' || listName === 'BlackList') {
                    listaDeCamara = "negra";
                    console.log(`${logPrefix} ❌ [BLACKLIST] Detected from camera - DENY`);
                }
            }
        }

        // Método 2: Buscar directamente en ANPR
        if (!listaDeCamara) {
            const anprListType = eventAlert.ANPR?.listType || eventAlert.ANPR?.ListType;
            const anprListName = eventAlert.ANPR?.listName || eventAlert.ANPR?.ListName;
            const vehicleListName = eventAlert.ANPR?.vehicleListName; // Campo específico de Hikvision

            if (anprListType || anprListName || vehicleListName) {
                console.log(`${logPrefix} 🔍 [ANPR-LIST] listType: ${anprListType}, listName: ${anprListName}, vehicleListName: ${vehicleListName}`);

                // Verificar vehicleListName primero (más específico)
                if (vehicleListName) {
                    const listNameLower = vehicleListName.toLowerCase();
                    if (listNameLower.includes('white') || listNameLower.includes('allow') || listNameLower.includes('blanca') || listNameLower.includes('permitida')) {
                        listaDeCamara = "blanca";
                        console.log(`${logPrefix} ✅ [WHITELIST] Detected from vehicleListName: ${vehicleListName} - GRANT`);
                    } else if (listNameLower.includes('black') || listNameLower.includes('block') || listNameLower.includes('negra') || listNameLower.includes('bloqueada')) {
                        listaDeCamara = "negra";
                        console.log(`${logPrefix} ❌ [BLACKLIST] Detected from vehicleListName: ${vehicleListName} - DENY`);
                    } else if (listNameLower.includes('other')) {
                        console.log(`${logPrefix} ℹ️ [OTHER-LIST] Plate on 'otherList' (Common for unknown plates) - Will check DB`);
                    }
                }

                // Si no se detectó por vehicleListName, verificar otros campos
                if (!listaDeCamara && (anprListType === 'whiteList' || anprListType === 'WhiteList' || anprListName === 'whiteList' || anprListName === 'WhiteList')) {
                    listaDeCamara = "blanca";
                    console.log(`${logPrefix} ✅ [WHITELIST] Detected from ANPR - GRANT`);
                } else if (!listaDeCamara && (anprListType === 'blackList' || anprListType === 'BlackList' || anprListName === 'blackList' || anprListName === 'BlackList')) {
                    listaDeCamara = "negra";
                    console.log(`${logPrefix} ❌ [BLACKLIST] Detected from ANPR - DENY`);
                }
            }
        }

        if (!listaDeCamara) {
            console.log(`${logPrefix} ⚠️ [NO-CAMERA-DECISION] Camera did not send whitelist/blacklist info`);
            console.log(`${logPrefix} ⚠️ [NO-CAMERA-DECISION] Event will be marked as UNKNOWN - manual review required`);
        }

        const cleanPlate = (plateNumber || "").toString().toUpperCase().replace(/[^A-Z0-9]/g, "");
        const isUnknown = cleanPlate === "UNKNOWN" || cleanPlate === "";
        const finalPlate = isUnknown ? "NO_LEIDA" : cleanPlate;

        // Enrich debug data with the plate
        debugData.credentialValue = finalPlate;

        // Timestamp: trust the camera clock ONLY if it's within 10 min of server time.
        // Some cameras have drifted/unsynced clocks (seen 11h off) which would poison
        // "hace X" and event ordering. Otherwise fall back to server ingest time.
        let eventTimestamp = new Date();
        const cameraDateTime = xmlData.dateTime || eventAlert.dateTime;
        if (cameraDateTime) {
            try {
                const camT = new Date(cameraDateTime);
                if (!isNaN(camT.getTime()) && Math.abs(Date.now() - camT.getTime()) <= 10 * 60 * 1000) {
                    eventTimestamp = camT;
                }
            } catch (e) { /* keep server time */ }
        }

        // Debounce
        // Recién arrancado: esperar (poco) a que llegue de Redis lo que se sabía antes del reinicio.
        if (!antirreboteListo) await esperarCarga(antirreboteCargado);
        const now = Date.now();
        const lastSeen = debounceCache.get(finalPlate);
        // Además del antirrebote al recibir, el de la hora del evento (ver ANTIRREBOTE_LPR_EVENTO_MS).
        // NO_LEIDA no se agrupa: dos lecturas sin chapa pueden ser dos autos.
        const claveEvento = `${ipAddress || "?"}|${finalPlate}`;
        const tEvento = eventTimestamp.getTime();
        const previo = finalPlate !== "NO_LEIDA" ? ultimoEventoLpr.get(claveEvento) : undefined;
        const tPrevio = previo ? previo.t : null;
        if (tPrevio != null && Math.abs(tEvento - tPrevio) < ANTIRREBOTE_LPR_EVENTO_MS) {
            console.log(`${logPrefix} Debounced (misma pasada, ${Math.round(Math.abs(tEvento - tPrevio) / 1000)} s): ${finalPlate}`);
            // No abre un evento nuevo, pero queda anotado en el que ya estaba cuál antirrebote actuó.
            if (previo.eventoId) anotarRepeticion(prisma, previo.eventoId, "pasada", tEvento).catch(() => { });
            // Y dónde estaba la matrícula en este aviso: con dos recuadros de la misma pasada se sabe
            // hacia dónde iba el vehículo (lib-geometria-anpr). Al costado, sin demorar la respuesta.
            if (previo.eventoId && plateRect) geometriaAnpr.repeticion(prisma, previo.eventoId, plateRect, (tEvento - (previo.desde || tPrevio)) / 1000)
                .then((r) => { if (r && global.io) global.io.emit("lectura_lpr", geometriaAnpr.paraElVivo({ ...r, confianza: _confNum, pasada: previo.eventoId })); }).catch(() => { });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: "Debounced", plate: finalPlate }));
            return;
        }

        // ── El auto QUIETO frente a la cámara (lib-chapa-quieta.js) ──
        // El recuadro de la chapa no se movió y la lectura anterior es de hace menos de cinco
        // minutos: es el mismo vehículo parado, no una pasada nueva. No se escribe un evento ni un
        // avistamiento: se le suman las repeticiones al que ya está, que es lo que el seguimiento
        // tiene que mostrar («estacionado desde las 16:17, 327 lecturas») en vez de 327 tarjetas.
        //
        // Va ACÁ a propósito, antes de subir la foto: esas 327 lecturas eran además 327 subidas al
        // almacenamiento de la misma escena. Y no toca la barrera: este webhook no abre nada —la
        // decisión y el relé son de la cámara—, así que suprimir la fila no cambia quién pasa.
        if (previo && esElMismoQuieto(previo.cajas, plateRect, tEvento - tPrevio)) {
            const seg = Math.round((tEvento - tPrevio) / 1000);
            ultimoEventoLpr.set(claveEvento, { t: tEvento, cajas: recordarCaja(previo.cajas, plateRect), eventoId: previo.eventoId, desde: previo.desde || tPrevio, n: (previo.n || 1) + 1 });
            const m = ultimoEventoLpr.get(claveEvento);
            if (previo.eventoId) {
                sumarRepeticionLpr(previo.eventoId, m.n, new Date(tEvento)).catch(() => { });
                anotarRepeticion(prisma, previo.eventoId, "quieto", tEvento).catch(() => { });
            }
            console.log(`${logPrefix} Quieto (mismo recuadro, ${seg} s, ${m.n} lecturas): ${finalPlate}`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: "Quieto", plate: finalPlate, lecturas: m.n }));
            return;
        }
        if (finalPlate !== "NO_LEIDA") {
            // (Lo viejo se vence solo: el mapa barre lo que pasó de diez minutos.)
            ultimoEventoLpr.set(claveEvento, { t: tEvento, cajas: recordarCaja(previo ? previo.cajas : [], plateRect), eventoId: null, desde: tEvento, n: 1 });
        }
        if (lastSeen && now - lastSeen < DEBOUNCE_TIME) {
            console.log(`${logPrefix} Debounced: ${finalPlate}`);
            if (finalPlate !== "NO_LEIDA" && eventoDeChapa.get(finalPlate)) anotarRepeticion(prisma, eventoDeChapa.get(finalPlate), "rebote", tEvento).catch(() => { });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: "Debounced", plate: finalPlate }));
            return;
        }
        debounceCache.set(finalPlate, now);

        // Save Image to S3 (MinIO)
        // Save Image to S3 (MinIO)
        let relativeImagePath = "";

        // Sort images by size to pick the largest (Full Scene) instead of the crop
        if (images.length > 1) {
            images.sort((a, b) => b.size - a.size);
        }
        // Si lo ÚNICO que llegó es el recorte de la chapa, no se guarda como si fuera la escena (15/12).
        // Pasó con la escucha directa: el cuadro del vehículo no llegaba a tiempo, y el recorte agrandado
        // quedaba de foto del evento en el historial, en el monitor y en la ventana del evento. Sin
        // escena se dice «sin foto del vehículo», que es la verdad, y el recorte va a su lugar.
        const soloRecorte = images.length === 1 && esRecorteDeChapa(images[0].name);
        const imageFile = images.length > 0 && !soloRecorte ? images[0] : null;

        if (imageFile) {
            try {
                const filename = `hik_${finalPlate}_${eventTimestamp.getTime()}.jpg`;
                console.log(`${logPrefix} [S3] Attempting upload of ${imageFile.size} bytes to bucket 'lpr'...`);
                // Achicada antes de guardar (lib-escena, 25/11): 1,55 MB → ~0,44 MB, la chapa se sigue leyendo.
                relativeImagePath = await uploadToS3(await achicarEscena(imageFile.buffer), filename, "image/jpeg", "lpr");
                console.log(`${logPrefix} [S3] Upload SUCCESS: ${relativeImagePath}`);
            } catch (imgError) {
                console.error(`${logPrefix} [S3] Upload FAILED: ${imgError.message}`);
                // Fallback to empty to avoid crashing but log it clearly
            }
        } else {
            console.warn(`${logPrefix} [S3] Skip upload: No image part in webhook.`);
        }

        // Recorte de patente (licensePlatePicture) + guardarlo aparte
        let plateCropPath = "";
        try {
            const cropImg = images.find(i => esRecorteDeChapa(i.name)) || (images.length > 1 ? images[images.length - 1] : null);
            if (cropImg && cropImg.buffer && cropImg !== imageFile && cropImg.size > 300) {
                const cfn = `plate_${finalPlate}_${eventTimestamp.getTime()}.jpg`;
                plateCropPath = await uploadToS3(cropImg.buffer, cfn, cropImg.mimeType || "image/jpeg", "lpr");
                console.log(`${logPrefix} [S3] Plate crop uploaded: ${plateCropPath}`);
            }
        } catch (e) { console.error(`${logPrefix} [S3] Plate crop upload FAILED: ${e.message}`); }

        // Helper to normalize MAC (removes colons, dashes, and makes uppercase)
        const normalizeMac = (m) => m ? m.replace(/[:-\s]/g, "").toUpperCase() : null;

        // Find Device - Strategic lookup
        let device = null;
        const cleanIncomingMac = normalizeMac(macAddress);

        if (cleanIncomingMac) {
            const allDevices = await prisma.device.findMany();
            device = allDevices.find(d => normalizeMac(d.mac) === cleanIncomingMac);
        }

        if (!device && ipAddress) {
            device = await prisma.device.findFirst({ where: { ip: ipAddress } });
        }

        if (!device) {
            // Last resort: find any Hikvision device if we only have one
            const hikDevices = await prisma.device.findMany({ where: { brand: 'HIKVISION' } });
            if (hikDevices.length === 1) {
                device = hikDevices[0];
                console.log(`${logPrefix} [RECOVERY] Auto-matched to the only available Hikvision device: ${device.name}`);
            }
        }

        // Una LPR apagada por área no registra lecturas (lib/apagado): OmniAccess no la consume.
        if (device && await estaApagado(device.id)) {
            res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ status: "ok", ignored: "apagado" })); return;
        }

        // UPDATE: Track push connection for actual events
        if (device) {
            await prisma.device.update({
                where: { id: device.id },
                data: { lastOnlinePush: new Date() }
            }).catch(e => { });
        }

        // Fallback: si el webhook ANPR llego SIN imagen, capturar snapshot por ISAPI (ej. P6-202)
        if (!relativeImagePath && device) {
            try {
                const snapBuf = await fetchCameraSnapshot(device);
                if (snapBuf && snapBuf.length > 500) {
                    const fnSnap = `hik_${finalPlate}_${eventTimestamp.getTime()}.jpg`;
                    relativeImagePath = await uploadToS3(await achicarEscena(snapBuf), fnSnap, "image/jpeg", "lpr");
                    console.log(`${logPrefix} [S3] Snapshot fallback (ISAPI) SUCCESS: ${relativeImagePath}`);
                }
            } catch (e) { console.error(`${logPrefix} [S3] Snapshot fallback FAILED: ${e.message}`); }
        }

        // Finalize debug emission for ACTUAL events
        addDebugLog({
            ...debugData,
            status: 200,
            deviceName: device?.name,
            deviceMac: macAddress || device?.mac
        });

        // ── LA DECISIÓN ──────────────────────────────────────────────────────────────────────
        // Acá estaba la regla escrita a mano: la lista de la cámara, después el padrón y el modo
        // del sitio, después la lista negra por encima, después el proveedor del lote. Era una de
        // cuatro copias (ésta, la cámara leída por el servidor, la corrección a mano y la
        // relectura de OmniVision) y las cuatro decidían distinto. Desde el 30/11 la regla vive en
        // lib-decision-lpr.js y acá sólo se le dan los hechos de esta lectura. Mientras el ajuste
        // DECISION_LPR_UNICA esté apagado devuelve la decisión de antes y anota en el porqué qué
        // decidiría la regla única (etapa de sombra).
        const d = await evaluarDecision(prisma, { chapa: finalPlate, instante: eventTimestamp, camino: "ANPR", camara: listaDeCamara, sinLeer: isUnknown,
            // Con qué confianza la leyó la cámara: va al porqué, no sólo al texto de `details`.
            lectura: { lector: "camara", confianza: _confNum } });
        const accessDecision = d.decision;
        const credential = d.credencial;
        const credentialId = credential ? credential.id : null;
        const userId = credential ? credential.userId : null;
        const listaNegra = d.negra;
        let watchHit = listaNegra.watch ? { label: listaNegra.watch.label, category: listaNegra.watch.category, color: listaNegra.watch.color, source: listaNegra.watch.source, motivo: listaNegra.watch.motivo } : null;
        // Lo que va al principio de `details`, con las mismas palabras de siempre (hay pantallas que lo leen).
        const detalleNegra = d.textos.negra ? `${d.textos.negra}, ` : "";
        const proveedor = d.proveedor;
        const detalleProveedor = [d.textos.proveedor, d.textos.invitado].filter(Boolean).map((t) => `${t} `).join("");
        console.log(`${logPrefix} [DECISION] ${finalPlate} -> ${accessDecision} (${d.regla}${listaDeCamara ? `, cámara: lista ${listaDeCamara}` : ""}${d.porque.nueva ? `; regla única: ${d.porque.nueva.decision} ${d.porque.nueva.regla}` : ""})`);

        // Dónde estaba la matrícula en el cuadro, qué dijo la cámara del sentido y, si esta cámara tiene
        // carriles, zonas o líneas dibujados en el calibrador, cuál la tomó (lib-geometria-anpr). EN
        // PRUEBA: se anota en el porqué y nada más; ni la decisión ni el sentido del evento lo miran.
        const geoDibujada = geometriaAnpr.leer(device && device.lprGeometria);
        const geoAnpr = geometriaAnpr.inicial({ rect: plateRect, direction: eventAlert.ANPR?.direction ?? xmlData.ANPR?.direction, indice: vehicleInfo.index });
        if (geoAnpr && d.porque) {
            const veredictoGeo = geometriaAnpr.juzgar(geoDibujada, geoAnpr);
            if (veredictoGeo) geoAnpr.veredicto = veredictoGeo;
            d.porque.geometria = geoAnpr;
        }

        // Persist Event
        const event = await prisma.accessEvent.create({
            data: {
                deviceId: device ? device.id : null,
                credentialId,
                userId,
                timestamp: eventTimestamp,
                accessType: 'PLATE',
                direction: device?.direction || "ENTRY",
                decision: accessDecision,
                porque: d.porque,
                snapshotPath: relativeImagePath,
                plateNumber: finalPlate,
                plateDetected: finalPlate, // Ensure we fill both
                details: `${detalleNegra}${detalleProveedor}${isUnknown ? 'ALERTA: Matrícula No Reconocida. ' : ''}Marca: ${vehicleBrand}, Modelo: ${vehicleModel}, Color: ${vehicleColor}, Tipo: ${vehicleType}, Source: ${listaDeCamara ? 'Camera' : 'Server'}${metodoStr}${rectStr}${plateCropPath ? `, PlateCrop: ${plateCropPath}` : ''}`
            }
        });

        console.log(`${logPrefix} Event created: ${event.id} (${accessDecision}) - Plate: ${finalPlate}`);
        // Para encadenar las relecturas del auto quieto con ESTE evento (ver lib-chapa-quieta.js).
        const enMemoria = ultimoEventoLpr.get(claveEvento);
        if (enMemoria) { enMemoria.eventoId = event.id; ultimoEventoLpr.guardar(claveEvento); }
        if (!isUnknown) eventoDeChapa.set(finalPlate, event.id);
        // ── La misma pasada leída con chapa DISTINTA (lib-pasada-parecida) — EN SOMBRA ───────────
        // «LPR Salida» dispara el ANPR dos veces sobre un auto en movimiento y lo lee distinto cada
        // vez (SDO3995 / 3913995): dos filas, y si una es de un residente queda una falsa «No
        // registrada». El antirrebote de arriba agrupa por chapa exacta y no las ve. Acá se detecta
        // por chapa parecida en la misma cámara a pocos segundos, con el resguardo de dos padrones
        // distintos = dos autos. POR AHORA sólo anota y avisa (capa «parecida-sombra»); no oculta
        // ninguna fila hasta medir que junta bien. Al costado, sin demorar la respuesta.
        if (!isUnknown && ipAddress) {
            try {
                const recientes = pasadaCamaraLpr.get(ipAddress) || [];
                const g = pasadaParecida.gemela({ t: tEvento, plate: finalPlate, credId: credentialId }, recientes);
                if (g && g.eventoId) {
                    const cual = pasadaParecida.cualQueda(g, { plate: finalPlate, userId, credId: credentialId });
                    console.log(`${logPrefix} [pasada-parecida/sombra] misma pasada que ${g.eventoId} (quedaría: ${cual === "nueva" ? "ésta" : "la anterior"})`);
                    anotarRepeticion(prisma, g.eventoId, "parecida-sombra", tEvento).catch(() => { });
                    if (global.io && device) global.io.emit("camara_doble_disparo", { deviceId: device.id, cuando: new Date(tEvento).toISOString() });
                }
                pasadaCamaraLpr.set(ipAddress, pasadaParecida.recordar(recientes, { t: tEvento, plate: finalPlate, eventoId: event.id, userId, credId: credentialId }));
            } catch (e) { console.error(`${logPrefix} [pasada-parecida] no se pudo evaluar: ${(e && e.message) || e}`); }
        }
        // El calibrador abierto en esta cámara la dibuja al instante, con el carril que la tomó.
        if (geoAnpr && device && global.io) global.io.emit("lectura_lpr", geometriaAnpr.paraElVivo({ deviceId: device.id, plate: finalPlate, confianza: _confNum, cajas: geoAnpr.cajas, veredicto: geoAnpr.veredicto || null, hayGeometria: !!geoDibujada, foto: relativeImagePath || null, pasada: event.id }));
        // El aviso doble (lib-aviso-doble.js): si la cámara ya había avisado de este mismo vehículo sin
        // matrícula y OmniVision leyó ésta en esa foto, aquel aviso sobra. Va al costado, sin demorar
        // nada; y se repite a los ocho segundos, porque la relectura del otro puede terminar después.
        if (!isUnknown) {
            const juntar = () => juntarLeida(prisma, event.id).then((hechos) => {
                for (const j of hechos) { console.log(`${logPrefix} Aviso doble: ${j.dobleId} es el mismo vehículo que ${j.gemeloId}`); if (global.io) global.io.emit("lectura_descartada", { accessEventId: j.dobleId, motivo: "aviso-doble", de: j.gemeloId }); }
            }).catch(() => { });
            juntar(); setTimeout(juntar, 8000).unref();
        }

        // Recorrido del vehiculo: se registra al costado, sin demorar la barrera.
        registrarAvistamiento({
            plate: finalPlate,
            deviceId: device ? device.id : null,
            cameraName: device?.name || null,
            timestamp: eventTimestamp,
            source: "LPR",
            eventType: device?.direction || "ENTRY",
            decision: accessDecision,
            snapshotUrl: relativeImagePath || null,
            accessEventId: event.id,
        }).catch(() => { });

        // Reglas de notificacion de LPR: destinatarios, horarios, plantillas y
        // antirrebote, igual que Filas. Fuera del camino de la barrera.
        notificarPorReglas({
            modulo: "LPR",
            // El tipo de evento sale de la regla (lib-decision-lpr). Antes se comparaba la decisión con
            // "GRANTED" y "ALLOW", valores que nunca toma: toda lectura con chapa se informaba DENY. En
            // sombra se sigue informando igual; con la regla única prendida, un residente es ALLOW.
            evento: d.evento,
            deviceId: device ? device.id : null,
            deviceName: (device && device.name) || null,
            plate: finalPlate,
            direction: (device && device.direction) || "ENTRY",
            snapshotPath: relativeImagePath || null,
        }).catch(() => { });

        // ---- MERODEO (loitering) detection — LPR only ----
        try { await checkMerodeo(finalPlate, device, event, logPrefix); }
        catch (e) { console.error(`${logPrefix} Merodeo check error:`, (e && e.message) || e); }

        // ---- WATCHLIST: avisos. La decisión ya se tomó arriba (lista negra); acá sólo se avisa ----
        // Se avisa igual venga la lista negra de una fila manual, de una persona marcada o del
        // rol: antes la regla WATCHLIST sólo disparaba para el rol y Telegram sólo para lo manual.
        try {
            // Lista Amarilla: cuánto se la vio antes (openspec seguimiento-lista-amarilla). Sólo
            // para las amarillas y con la función prendida; si la consulta falla o tarda, el
            // aviso sale igual, sin la línea. Va en `watchHit` porque de ahí lo toman los cuatro
            // destinos: el socket (monitor y Control LPR), el Telegram y las reglas.
            if (watchHit && watchHit.category === 'SEARCH' && await busquedaPrendida(prisma)) {
                try { watchHit.contexto = await contextoDeLectura(prisma, { plate: finalPlate, eventId: event.id, ahora: event.timestamp || new Date() }); }
                catch (e) { console.error(`${logPrefix} [WATCHLIST] sin contexto para ${finalPlate}:`, (e && e.message) || e); }
            }
            if (watchHit) {
                const cat = watchHit.category;
                const quien = watchHit.label || '';
                const etiqueta = watchCatLabel(cat);
                const contexto = (watchHit.contexto && watchHit.contexto.frase) || '';
                if (watchHit.motivo || listaNegra.watch?.notify !== false) {
                    notifyWatchTelegram(`🚨 <b>${etiqueta}</b> · ${finalPlate}\n${quien}${watchHit.motivo ? `\n${watchHit.motivo}` : ''}${contexto ? `\n📍 ${contexto}` : ''}\nCámara: ${(device && device.name) || 'N/D'} (${event.direction === 'ENTRY' ? 'Entrada' : 'Salida'})`);
                }
                if (cat === 'BLACKLISTED' || cat === 'SEARCH') {
                    notificarPorReglas({
                        modulo: "LPR", evento: "WATCHLIST",
                        deviceId: device ? device.id : null,
                        deviceName: (device && device.name) || null,
                        plate: finalPlate,
                        direction: event.direction || "ENTRY",
                        snapshotPath: relativeImagePath || null,
                        extra: { categoria: etiqueta, motivo: watchHit.motivo || null, origen: listaNegra.origen || watchHit.source, contexto: contexto || null, lecturas7: watchHit.contexto ? watchHit.contexto.lecturas7 : null, dias7: watchHit.contexto ? watchHit.contexto.dias7 : null },
                    }).catch(() => { });
                }
                console.log(`${logPrefix} [WATCHLIST] ${finalPlate} (${cat}, ${watchHit.source})${contexto ? ` · ${contexto}` : ''}`);
            }
        } catch (e) { console.error(`${logPrefix} Watchlist notify error:`, (e && e.message) || e); }

        // ---- INVITADOS / visitas temporales — LPR (precedencia: lista negra SIEMPRE gana) ----
        let guestHit = null;
        try {
            const isBlack = watchHit && (watchHit.category === 'BLACKLISTED' || watchHit.category === 'negra');
            // Una LPR de adentro (sentido INTERIOR, 26/11) no marca entradas ni salidas de invitados.
            if (!isUnknown && !isBlack && device?.direction !== 'INTERIOR') {
                const gm = await matchInvitedPlate(finalPlate);
                if (gm) {
                    const direction = event.direction || 'ENTRY';
                    const ge = await prisma.guestEntry.create({ data: {
                        guestId: gm.guestId, invitationId: gm.invitationId, accessEventId: event.id,
                        gate: device ? device.id : null, direction, method: 'LPR', plate: finalPlate
                    }});
                    guestHit = { guestId: gm.guestId, invitationId: gm.invitationId, name: gm.name, hostName: gm.hostName, hostLabel: gm.hostLabel, title: gm.title, validTo: gm.validTo, direction };
                    if (global.io) global.io.emit('guest_entry', { ...guestHit, entryId: ge.id, device: device ? { id: device.id, name: device.name } : null, plate: finalPlate, timestamp: new Date().toISOString() });
                    console.log(`${logPrefix} [INVITADO] ${finalPlate} -> ${gm.name} (${gm.hostLabel})`);
                    notifyHostGuest(gm, finalPlate, device, direction).catch(() => {});
                }
            }
        } catch (e) { console.error(`${logPrefix} Invitados check error:`, (e && e.message) || e); }

        // Notify UI
        if (global.io) {
            console.log(`${logPrefix} [SOCKET] Emitting access_event for plate: ${cleanPlate}`);
            global.io.emit("access_event", {
                ...event,
                device,
                user: credential ? credential.user : null,
                direction: event.direction, // Ensure direction is explicitly sent
                watch: watchHit,
                guest: guestHit,
                proveedor
            });
            // Emit webhook event for topology animation
            global.io.emit("webhook-event", {
                type: "LPR",
                device: device?.name || "Unknown",
                plate: cleanPlate,
                timestamp: new Date().toISOString()
            });
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: "processed", decision: accessDecision }));

    } catch (error) {
        console.error(`${logPrefix} Webhook Error:`, error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: "Internal Server Error" }));
    }
}

const handleAkuvoxWebhook = async (req, res, logPrefix) => {
    try {
        console.log(`${logPrefix} === Akuvox Webhook Received ===`);
        const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
        const params = Object.fromEntries(parsedUrl.searchParams);

        console.log(`${logPrefix} Akuvox Params:`, params);

        // Required params based on our spec
        let eventType = params.event;
        const macAddress = params.mac;
        const cardNumber = params.card;

        // Normalización de eventos según recomendación en docs/akuvox/AKUVOX_CALLBACKS.md
        // Soporta eventos directos (event=door_open) o anidados (event=relay&status=open)
        if (eventType === 'relay' || eventType === 'relay_open' || eventType === 'relay_close') {
            const isOpening = eventType === 'relay_open' || (eventType === 'relay' && params.status === 'open');
            eventType = isOpening ? 'door_open' : 'door_close';
        } else if (eventType === 'card') {
            eventType = params.type === 'invalid' ? 'card_invalid' : 'card_valid';
        } else if (eventType === 'face') {
            eventType = params.type === 'invalid' ? 'face_invalid' : 'face_valid';
        } else if (eventType === 'code') {
            eventType = params.type === 'invalid' ? 'code_invalid' : 'code_valid';
        } else if (eventType === 'qr' || eventType === 'qr_valid' || eventType === 'qr_invalid') {
            const isInvalid = eventType === 'qr_invalid' || params.type === 'invalid' || params.unlocktype === 'Null';
            eventType = isInvalid ? 'qr_invalid' : 'qr_valid';
        } else if (eventType === 'call_start') {
            eventType = 'calling';
        } else if (eventType === 'call_end' || eventType === 'hangup') {
            eventType = 'call_end';
        } else if (eventType === 'boot' || eventType === 'setup_completed') {
            eventType = 'boot';
        }

        // Eventos de sistema (si vienen por el parámetro event directamente)
        // Ejemplos: tamper, calling, login_fail, motion

        if (!macAddress) {
            console.warn(`${logPrefix} Akuvox webhook missing MAC`);
            res.writeHead(400);
            res.end("Missing MAC");
            return;
        } else {
            const allDevices = await prisma.device.findMany({ where: { brand: 'AKUVOX' } });
            const normalizeMac = (m) => m ? m.replace(/[:-\s]/g, "").toUpperCase() : null;
            const cleanIncomingMac = normalizeMac(macAddress);
            const device = allDevices.find(d => normalizeMac(d.mac) === cleanIncomingMac);
            if (device) {
                await prisma.device.update({
                    where: { id: device.id },
                    data: { lastOnlinePush: new Date() }
                }).catch(e => { });
            }
        }

        // Helper to normalize MAC (moved here for broader scope if needed, but also defined above)
        const normalizeMac = (m) => m ? m.replace(/[:-\s]/g, "").toUpperCase() : null;
        const cleanMac = normalizeMac(macAddress);

        // Find Device
        const allDevices = await prisma.device.findMany();
        let device = allDevices.find(d => normalizeMac(d.mac) === cleanMac);

        // Emit debug event for monitoring (after finding device)
        addDebugLog({
            id: Date.now().toString(),
            timestamp: new Date(),
            source: 'akuvox',
            method: req.method,
            url: req.url,
            params: params,
            deviceName: device?.name || 'Dispositivo Desconocido',
            deviceMac: macAddress,
            credentialValue: params.card || params.user || params.name || params.code || eventType
        });

        if (!device) {
            // RECOVERY: If MAC is invalid (macro literal like $mac) or not found, try by IP
            const remoteIp = req.socket.remoteAddress;
            const cleanRemoteIp = remoteIp ? remoteIp.replace(/^.*:/, '') : null;

            console.log(`${logPrefix} [RECOVERY] MAC not matched ($mac or unknown). Attempting IP match for: ${cleanRemoteIp}`);

            if (cleanRemoteIp) {
                device = allDevices.find(d => d.ip === cleanRemoteIp || d.ip.includes(cleanRemoteIp));
            }

            if (!device && allDevices.length === 1 && allDevices[0].brand === 'AKUVOX') {
                device = allDevices[0];
                console.log(`${logPrefix} [RECOVERY] Only one Akuvox device in DB. Auto-matching...`);
            }
        }

        if (!device) {
            console.warn(`${logPrefix} Unknown Akuvox Device. MAC: ${macAddress}, IP: ${req.socket.remoteAddress}`);
        }

        let accessDecision = "DENY";
        let credentialType = null;
        let credentialValue = null;
        let userId = null;
        let user = null;
        let details = "";
        let snapPath = null; // Defined here for all logic types

        // Process Event Type
        if (eventType === 'door_open') {
            // Door opened remotely or manually
            console.log(`${logPrefix} Door Open Event from ${macAddress}`);
            details = `Puerta Abierta (${params.id || 'Relay A'})`;
            accessDecision = "GRANT";
            credentialType = "TAG";
            credentialValue = "DOOR_OPEN";

            if (device) {
                try {
                    await prisma.device.update({
                        where: { id: device.id },
                        data: { doorStatus: 'OPEN' }
                    });

                    // ATOMIC CAPTURE ON REMOTE OPEN
                    console.log(`${logPrefix} [AUTO-SNAP] Triggering Akuvox face image fetch for DOOR_OPEN event...`);
                    const snapBuffer = await fetchAkuvoxFaceImage(device, { name: params.user || params.name });
                    if (snapBuffer) {
                        try {
                            const filename = `aku_open_${device.id}_${Date.now()}.jpg`;
                            snapPath = await uploadToS3(snapBuffer, filename, "image/jpeg", "face");
                            details += " (Evidencia capturada)";
                        } catch (e) {
                            console.error("Error uploading open snapshot to S3:", e.message);
                        }
                    }
                } catch (e) { console.error("Error updating door status:", e); }
            }

            if (global.io) {
                global.io.emit("device_status", {
                    deviceId: device?.id,
                    mac: macAddress,
                    doorStatus: 'open',
                    timestamp: new Date()
                });
            }

        } else if (eventType === 'door_close') {
            console.log(`${logPrefix} Door Close Event from ${macAddress}`);
            details = `Puerta Cerrada`;
            accessDecision = "GRANT";
            credentialType = 'TAG';
            credentialValue = 'DOOR_CLOSE';

            if (device) {
                try {
                    await prisma.device.update({
                        where: { id: device.id },
                        data: { doorStatus: 'CLOSED' }
                    });
                } catch (e) { console.error("Error updating door status:", e); }
            }

            if (global.io) {
                global.io.emit("device_status", {
                    deviceId: device?.id,
                    mac: macAddress,
                    doorStatus: 'closed',
                    timestamp: new Date()
                });
            }

        } else if (eventType === 'card_valid') {
            credentialType = 'TAG';
            credentialValue = cardNumber;
            accessDecision = "GRANT";
            details = `Tarjeta RFID Válida: ${cardNumber}`;

            if (device) {
                console.log(`${logPrefix} [AUTO-SNAP] Triggering Akuvox face image fetch for card event...`);
                const snapBuffer = await fetchAkuvoxFaceImage(device, { userId: params.userid, card: cardNumber, name: params.user || params.name });
                if (snapBuffer) {
                    try {
                        const filename = `aku_card_${device.id}_${Date.now()}.jpg`;
                        snapPath = await uploadToS3(snapBuffer, filename, "image/jpeg", "face");
                        details += " (Evidencia capturada)";
                    } catch (e) {
                        console.error("Error uploading card snapshot to S3:", e.message);
                    }
                }
            }

        } else if (eventType === 'card_invalid') {
            credentialType = 'TAG';
            credentialValue = cardNumber;
            accessDecision = "DENY";
            details = `Tarjeta RFID Inválida: ${cardNumber}`;

        } else if (eventType === 'face_valid' || eventType === 'face_invalid') {
            const isSuccess = eventType === 'face_valid';
            credentialType = 'FACE';

            // Filter out device macros that weren't replaced ($name, $user, etc)
            const rawValue = params.user || params.name || (isSuccess ? "Unknown" : "Desconocido");
            credentialValue = rawValue.startsWith('$') ? "No Identificado" : rawValue;

            // Default access decision (will be overridden by MODE_FACE logic if user found)
            accessDecision = isSuccess ? "GRANT" : "DENY";
            details = isSuccess ? `Rostro: ${credentialValue}, Similitud: ${params.similarity || '100'}%` : `Rostro: Desconocido, Similitud: 0%`;

            // ATOMIC CAPTURE ON FACE EVENT
            if (device) {
                console.log(`${logPrefix} [AUTO-SNAP] Triggering Akuvox face image fetch for face event...`);
                console.log(`${logPrefix} [AUTO-SNAP] Params: FaceUrl=${params.FaceUrl}, PicUrl=${params.PicUrl}, userid=${params.userid}`);

                // Priority: FaceUrl from hook (if provided), then userId lookup
                const snapBuffer = await fetchAkuvoxFaceImage(device, {
                    userId: params.userid,
                    name: params.user || params.name,
                    path: params.FaceUrl || params.PicUrl,
                    card: params.card
                });
                if (snapBuffer) {
                    try {
                        const filename = `aku_face_${device.id}_${Date.now()}.jpg`;
                        snapPath = await uploadToS3(snapBuffer, filename, "image/jpeg", "face");

                        // Enrich details for the UI modal (EventDetailsDialog expects FaceImage: <path>)
                        if (details.includes('Rostro:')) {
                            details += `, FaceImage: ${snapPath}`;
                        } else {
                            details += ` - FaceImage: ${snapPath}`;
                        }

                        console.log(`${logPrefix} [AUTO-SNAP] ✓ Face image uploaded to S3: ${snapPath}`);
                    } catch (e) {
                        console.error("Error uploading face snapshot to S3:", e.message);
                    }
                } else {
                    console.warn(`${logPrefix} [AUTO-SNAP] ✗ Failed to fetch face image from device`);
                }
            }

        } else if (eventType === 'code_valid') {
            credentialType = 'PIN';
            credentialValue = params.code;
            accessDecision = "GRANT";
            details = `Código PIN Válido: ${params.code}`;

            if (device) {
                console.log(`${logPrefix} [AUTO-SNAP] Triggering Akuvox face image fetch for pin event...`);
                const snapBuffer = await fetchAkuvoxFaceImage(device, { userId: params.userid, name: params.user || params.name });
                if (snapBuffer) {
                    try {
                        const filename = `aku_pin_${device.id}_${Date.now()}.jpg`;
                        snapPath = await uploadToS3(snapBuffer, filename, "image/jpeg", "face");
                        details += " (Evidencia capturada)";
                    } catch (e) {
                        console.error("Error uploading pin snapshot to S3:", e.message);
                    }
                }
            }

        } else if (eventType === 'code_invalid') {
            credentialType = 'PIN';
            credentialValue = params.code || "XXXX";
            accessDecision = "DENY";
            details = `Código PIN Inválido: ${credentialValue}`;

        } else if (eventType === 'tamper') {
            details = `¡ALERTA!: Sensor Tamper activado (Sabotaje detectado)`;
            accessDecision = "DENY";
            credentialType = 'TAG';
            credentialValue = 'ALARM_TAMPER';

        } else if (eventType === 'calling' || eventType === 'invite' || eventType === 'call_created') {
            details = `Llamada entrante a: ${params.to || 'Central'}`;
            accessDecision = "GRANT";
            credentialType = 'TAG';
            credentialValue = 'CALL_START';

            // ATOMIC CAPTURE ON CALL
            if (device) {
                console.log(`${logPrefix} [AUTO-SNAP] Triggering Akuvox face image fetch for call event...`);
                // For calls, we only have doorlog strategy since there's no userId yet
                const snapBuffer = await fetchAkuvoxFaceImage(device, { name: params.user || params.name, type: 'intercom' });
                if (snapBuffer) {
                    try {
                        const filename = `aku_call_${device.id}_${Date.now()}.jpg`;
                        snapPath = await uploadToS3(snapBuffer, filename, "image/jpeg", "face");
                        details += " (Foto S3 capturada)";
                    } catch (e) {
                        console.error("Error uploading call snapshot to S3:", e.message);
                    }
                }
            }

            if (global.io) {
                global.io.emit("device_call", { mac: macAddress, to: params.to, timestamp: new Date(), snapshot: snapPath });
            }

        } else if (eventType === 'qr_valid') {
            credentialType = 'TAG';
            credentialValue = params.qrcode || "QR_CODE";
            accessDecision = "GRANT";
            details = `Código QR Válido: ${credentialValue}`;

            if (device) {
                const snapBuffer = await fetchAkuvoxFaceImage(device, { userId: params.userid, name: params.user || params.name });
                if (snapBuffer) {
                    try {
                        const filename = `aku_qr_${device.id}_${Date.now()}.jpg`;
                        snapPath = await uploadToS3(snapBuffer, filename, "image/jpeg", "face");
                        details += " (Foto S3 capturada)";
                    } catch (e) { }
                }
            }

        } else if (eventType === 'qr_invalid') {
            credentialType = 'TAG';
            credentialValue = params.qrcode || "QR_INVALID";
            accessDecision = "DENY";
            details = `Código QR Inválido detectado`;

        } else if (eventType === 'input_open' || eventType === 'input_close') {
            const sensor = params.input || "Default";
            details = `Sensor ${sensor}: ${eventType === 'input_open' ? 'ACTIVADO' : 'CERRADO'}`;
            accessDecision = "GRANT";
            credentialType = 'TAG';
            credentialValue = `INPUT_${sensor}`;

        } else if (eventType === 'call_end') {
            details = `Llamada finalizada (Hang Up)`;
            accessDecision = "GRANT";
            credentialType = 'TAG';
            credentialValue = 'CALL_END';

        } else if (eventType === 'boot') {
            details = `Dispositivo Reiniciado (Boot) - FW: ${params.firmware || 'N/A'}, Modelo: ${params.model || 'N/A'}`;
            accessDecision = "GRANT";
            credentialType = 'TAG';
            credentialValue = 'SYSTEM_BOOT';

        } else {
            console.warn(`${logPrefix} Unknown Akuvox event: ${eventType}`);
            details = `Evento Desconocido: ${eventType}`;
            accessDecision = "DENY";
        }

        // Try to find user by credential or userid
        if (params.userid) {
            // First try by person external ID (numeric ID in Akuvox should match user.id in some setups, or be mapped)
            // In our system, Akuvox ID = numeric translation of user.id
            const potentialUser = await prisma.user.findFirst({
                where: {
                    OR: [
                        { id: params.userid }, // Direct match if ID is numeric
                        { id: { endsWith: params.userid.padStart(4, '0') } } // Fallback for padded IDs
                    ]
                }
            });
            if (potentialUser) {
                user = potentialUser;
                userId = user.id;
                details += ` - User: ${user.name} (Match ID)`;
                console.log(`${logPrefix} ✓ User found by ID: ${user.name} (${user.id})`);
            }
        }

        if (!user && credentialValue && credentialType) {
            console.log(`${logPrefix} 🔍 [DB-SEARCH] Searching for credential: "${credentialValue}" (type: ${credentialType})`);
            const credential = await prisma.credential.findFirst({
                where: {
                    value: credentialValue,
                    type: credentialType
                },
                include: { user: { include: { unit: true } } }
            });

            if (credential) {
                user = credential.user;
                userId = user.id;
                details += ` - User: ${user.name}`;
                console.log(`${logPrefix} ✓ User found by ${credentialType} credential: ${user.name} (${user.id})`);

                // --- Apply FACE Mode Logic (similar to LPR) ---
                if (credentialType === 'FACE') {
                    const modeSetting = await prisma.setting.findUnique({ where: { key: 'MODE_FACE' } });
                    const mode = modeSetting?.value || 'WHITELIST';
                    details += `, Modo: ${mode}`;

                    if (mode === 'BLACKLIST') {
                        accessDecision = "DENY";
                        console.log(`${logPrefix} ⛔ [MODE-FACE] BLACKLIST Active - Face found in DB -> DENIED.`);
                    } else if (mode === 'WHITELIST') {
                        accessDecision = "GRANT";
                        console.log(`${logPrefix} ✅ [MODE-FACE] WHITELIST Active - Face found in DB -> GRANTED.`);
                    }
                }
            } else {
                console.log(`${logPrefix} ✗ No user found for ${credentialType} credential: ${credentialValue}`);

                // If FACE event and user NOT found in DB, check MODE to decide
                if (credentialType === 'FACE' && eventType === 'face_valid') {
                    const modeSetting = await prisma.setting.findUnique({ where: { key: 'MODE_FACE' } });
                    const mode = modeSetting?.value || 'WHITELIST';
                    details += `, Modo: ${mode}`;

                    if (mode === 'BLACKLIST') {
                        // In BLACKLIST mode, unknown faces should be GRANTED (not in blacklist)
                        accessDecision = "GRANT";
                        console.log(`${logPrefix} ✅ [MODE-FACE] BLACKLIST Active - Unknown face -> GRANTED (not blacklisted).`);
                    } else {
                        // In WHITELIST mode, unknown faces should be DENIED (not in whitelist)
                        accessDecision = "DENY";
                        console.log(`${logPrefix} ❌ [MODE-FACE] WHITELIST Active - Unknown face -> DENIED (not whitelisted).`);
                    }
                }
            }
        }

        // Persist Access Event
        if (device) {
            const event = await prisma.accessEvent.create({
                data: {
                    deviceId: device.id,
                    timestamp: new Date(),
                    accessType: credentialType || (eventType.includes('face') ? 'FACE' : 'TAG'),
                    direction: device.direction || "ENTRY",
                    decision: accessDecision,
                    userId: userId,
                    details: details,
                    plateDetected: credentialValue, // Use this for ID/Tag display if no plate
                    plateNumber: null,
                    snapshotPath: snapPath || null
                }
            });

            // Notify UI via WebSocket
            if (global.io) {
                console.log(`${logPrefix} [SOCKET] Emitting access_event for Akuvox event: ${eventType}`);
                global.io.emit("access_event", {
                    ...event,
                    device,
                    user,
                    direction: event.direction // Ensure direction is explicitly sent
                });
                // Emit webhook event for topology animation
                global.io.emit("webhook-event", {
                    type: "AKUVOX",
                    device: device?.name || "Unknown",
                    eventType: eventType,
                    timestamp: new Date().toISOString()
                });
            }

            console.log(`${logPrefix} Akuvox Event Logged: ${event.id} - ${eventType} - ${accessDecision}`);
        } else {
            console.warn(`${logPrefix} Event skipped - Device not found in DB (MAC: ${macAddress})`);
        }

        res.writeHead(200);
        res.end("OK");

    } catch (error) {
        console.error(`${logPrefix} Akuvox Handler Error:`, error);
        res.writeHead(500);
        res.end("Error");
    }
};

const requestHandler = async (req, res) => {
    const logPrefix = `[${new Date().toISOString()}]`;
    const remoteIp = req.socket.remoteAddress;
    // --- LOG POST/PUT REQUESTS (For Webhook Debugging) ---
    if (req.method === 'POST' || req.method === 'PUT') {
        console.log(`${logPrefix} 📥 [${req.method}] ${req.url} from ${remoteIp}`);
    }

    // Health check
    if (req.url === '/health' || req.url === '/ping') {
        res.writeHead(200);
        res.end('OK');
        return;
    }

    // Ignorar rutas de Socket.IO (el motor las intercepta automáticamente, 
    // pero evitamos que lleguen al 404 final o que ensucien el log)
    if (req.url.startsWith('/socket.io')) {
        return;
    }

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    // --- ROUTING LOGIC (SOPORTE ULTRA-PERMISIVO) ---
    const url = req.url.toLowerCase();

    // Lo que es de puertas adentro (10/12): emitir a las pantallas y pedirle imagen o video a un
    // equipo con su clave. Lo llaman los procesos de este mismo servidor, directo a 127.0.0.1. Hasta
    // hoy contestaban a cualquiera que llegara al puerto —y por el reenvío de /io, a internet—: se
    // midió un 200 al emitir un evento inventado a todas las pantallas, sin sesión. Los avisos de
    // las cámaras NO están acá: las cámaras tienen que poder llegar.
    if ((url === '/internal/emit' || url.includes('/api/proxy/face') || url.includes('/api/proxy/device-image') || url.includes('/api/live/')) && !esDelPropioEquipo(req)) {
        console.warn(`${logPrefix} 🚫 ${req.method} ${req.url.split('?')[0]} desde ${remoteIp}: sólo se atiende desde el propio equipo`);
        res.writeHead(403);
        res.end("Forbidden");
        return;
    }

    // AKUVOX FACE IMAGE PROXY (From Doorlog)
    if (url.includes('/api/proxy/face')) {
        const query = new URL(req.url, `http://${req.headers.host}`).searchParams;
        const deviceId = query.get('deviceId');
        const date = query.get('date');
        const time = query.get('time');

        if (!deviceId || !date || !time) {
            res.writeHead(400);
            res.end("Missing parameters (deviceId, date, time)");
            return;
        }

        const device = await prisma.device.findUnique({ where: { id: deviceId } });
        if (!device) {
            res.writeHead(404);
            res.end("Device not found");
            return;
        }

        // STRID SPECIFICATIONS IMPLEMENTATION (V13)
        // Rule of Gold: Stripping leading zeros from time components
        const hms = time.split(':');
        const cleanTime = hms.map(t => parseInt(t, 10)).join('-'); // 08:05:07 -> 8-5-7
        const leadZeroTime = hms.join('-');

        const fileNameVariations = [
            `${date}_${cleanTime}_0.jpg`,   // NEW: Working example suffix _0
            `${date}_${cleanTime}.jpg`,     // Rule of Gold
            `${date}_${leadZeroTime}_0.jpg`,
            `${date}_${leadZeroTime}.jpg`
        ];

        const folders = ['DoorPicture', 'IntercomPicture'];
        const protocols = ['https', 'http'];

        const pureIp = device.ip.replace(/^https?:\/\//, '').split(':')[0];

        for (const protocol of protocols) {
            const currentBaseUrl = `${protocol}://${pureIp}`;

            for (const folder of folders) {
                for (const fileName of fileNameVariations) {
                    const finalUrl = `${currentBaseUrl}/Image/${folder}/${fileName}`;
                    const relativePath = `/Image/${folder}/${fileName}`;

                    console.log(`${logPrefix} [Proxy-Face-V13] 🔍 Testing -> ${finalUrl}`);

                    try {
                        let imageRes;
                        try {
                            // Try WITHOUT forced Basic first (often fixes Digest issues or works with No-Auth)
                            imageRes = await axios.get(finalUrl, {
                                responseType: 'arraybuffer',
                                timeout: 30000,
                                headers: { 'Connection': 'close' },
                                validateStatus: (status) => status === 200,
                                maxRedirects: 10,
                                httpsAgent: agent
                            });
                        } catch (e) {
                            if (e.response?.status === 401) {
                                console.log(`${logPrefix} [Proxy-Face] 🔐 Negotiating Auth for ${fileName}`);
                                const buffer = await tryFetchWithDigest(finalUrl, relativePath, device);
                                if (buffer) {
                                    console.log(`${logPrefix} [Proxy-Face] ✅ Success via Auth!`);
                                    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
                                    res.end(buffer);
                                    return;
                                }
                            }
                            throw e;
                        }

                        if (imageRes && imageRes.status === 200 && isValidImage(imageRes.data, imageRes.headers['content-type'])) {
                            console.log(`${logPrefix} [Proxy-Face] ✅ Found! (${folder}/${fileName})`);
                            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
                            res.end(imageRes.data);
                            return;
                        }
                    } catch (error) {
                        const status = error.response?.status;
                        if (status !== 404) {
                            console.warn(`${logPrefix} [Proxy-Face] ✗ Error: ${error.code || status} at ${fileName}`);
                        }
                    }
                }
            }
        }

        console.error(`${logPrefix} [Proxy-Face] 🚫 Not found for ${device.name} using strict spec after trying Door & Intercom.`);
        res.end("Image not found");
        return;
    }

    // DISPOSITIVO IMAGE PROXY (Generic for Doorlogs/Memory)
    if (url.includes('/api/proxy/device-image')) {
        const query = new URL(req.url, `http://${req.headers.host}`).searchParams;
        const deviceId = query.get('deviceId');
        const pathParam = query.get('path');

        if (!deviceId || !pathParam) {
            res.writeHead(400);
            res.end("Missing parameters (deviceId, path)");
            return;
        }

        const device = await prisma.device.findUnique({ where: { id: deviceId } });
        if (!device) {
            res.writeHead(404);
            res.end("Device not found");
            return;
        }

        // Handle synthetic path from AkuvoxDriver (PROXY_FACE|date|time)
        if (pathParam.startsWith('PROXY_FACE|')) {
            const [, date, time] = pathParam.split('|');
            const hms = time.split(':');
            const cleanTime = hms.map(t => parseInt(t, 10)).join('-');
            const leadZeroTime = hms.join('-');
            const compactTime = hms.join('');
            const compactDate = date.replace(/-/g, '');

            const fileNameVariations = [
                `${date}_${cleanTime}_0.jpg`,
                `${date}_${cleanTime}.jpg`,
                `${date}_${leadZeroTime}_0.jpg`,
                `${date}_${leadZeroTime}.jpg`,
                `${compactDate}_${compactTime}_0.jpg`,
                `${compactDate}_${compactTime}.jpg`,
                `${compactDate}${compactTime}.jpg`
            ];

            const folders = ['DoorPicture', 'IntercomPicture', 'CapPicture', 'Snapshot'];
            const pureIp = device.ip.replace(/^https?:\/\//, '').split(':')[0];
            const ports = [null, '8080'];

            for (const port of ports) {
                const currentIp = port ? `${pureIp}:${port}` : pureIp;

                for (const folder of folders) {
                    for (const fileName of fileNameVariations) {
                        const finalUrl = `http://${currentIp}/Image/${folder}/${fileName}`;
                        const relativePath = `/Image/${folder}/${fileName}`;

                        // console.log(`${logPrefix} [Proxy-Device-Image] 🔍 Testing synthetic -> ${finalUrl}`);
                        try {
                            let imageRes = await axios.get(finalUrl, {
                                responseType: 'arraybuffer',
                                timeout: 3500, // Shorter timeout to try many variations quickly
                                validateStatus: (status) => status === 200,
                                httpsAgent: agent
                            }).catch(async (e) => {
                                if (e.response?.status === 401) {
                                    return { data: await tryFetchWithDigest(finalUrl, relativePath, device), status: 200 };
                                }
                                return null;
                            });

                            const buffer = imageRes?.data;
                            if (buffer && isValidImage(buffer)) {
                                console.log(`${logPrefix} [Proxy-Device-Image] ✅ Success! (${folder}/${fileName}) Port: ${port || '80'}`);
                                res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
                                res.end(buffer);
                                return;
                            }
                        } catch (e) { /* continue */ }
                    }
                }
            }
        } else {
            // Direct path proxy
            const pureIp = device.ip.replace(/^https?:\/\//, '').split(':')[0];
            const finalUrl = pathParam.startsWith('http') ? pathParam : `http://${pureIp}${pathParam.startsWith('/') ? '' : '/'}${pathParam}`;

            try {
                let imageRes = await axios.get(finalUrl, {
                    responseType: 'arraybuffer',
                    timeout: 10000,
                    validateStatus: (status) => status === 200,
                    httpsAgent: agent
                }).catch(async (e) => {
                    if (e.response?.status === 401) {
                        return { data: await tryFetchWithDigest(finalUrl, pathParam, device), status: 200 };
                    }
                    return null;
                });

                const buffer = imageRes?.data;
                if (buffer && isValidImage(buffer)) {
                    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
                    res.end(buffer);
                    return;
                }
            } catch (e) {
                console.error(`${logPrefix} [Proxy-Device-Image] Direct path failed: ${finalUrl}`);
            }
        }

        res.writeHead(404);
        res.end("Not found");
        return;
    }

    // INTERNAL: Socket event emitter (called by Next.js onvif-polling)
    if (url === '/internal/emit' && req.method === 'POST') {
        let body = '';
        req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                if (global.io) {
                    global.io.emit(data.__event || 'webhook-event', data);
                }
                res.writeHead(200);
                res.end('ok');
            } catch {
                res.writeHead(400);
                res.end('bad');
            }
        });
        return;
    }

    // LIVE PROXY (Para ver cámaras remotas en el navegador)
    if (url.includes('/api/live/')) {
        console.log(`${logPrefix} 🎯 Match: LIVE Proxy (Path: ${req.url})`);
        // Extraer el ID limpiamente (sin query params ni slashes extras)
        const parts = req.url.split('/');
        const rawId = parts[parts.length - 1] || parts[parts.length - 2];
        const deviceId = rawId.split('?')[0];

        const device = await prisma.device.findUnique({ where: { id: deviceId } });
        if (!device) {
            console.error(`${logPrefix} [LIVE] Device not found for ID: ${deviceId}`);
            res.writeHead(404);
            res.end("Device not found");
            return;
        }

        const clientIp = req.socket.remoteAddress;
        console.log(`${logPrefix} [LIVE] Proxying for ${device.name} (${device.ip}) - Client: ${clientIp}`);

        // UPDATE STATUS: Marking device as online because we are connecting to it
        await prisma.device.update({
            where: { id: device.id },
            data: { lastOnlinePush: new Date() }
        }).catch(() => { });

        // STRATEGY 1: Direct MJPEG Pipe (Linux/Dahua Efficient Stream)
        if (device.brand === 'AKUVOX' || device.brand === 'DAHUA') {
            const success = await proxyVideoStream(device, res, req);
            if (success) return;
        }

        // STRATEGY 2: Snapshot Polling Fallback (Works with Digest/Android/Slow devices)
        console.log(`${logPrefix} [LIVE] Falling back to Snapshot Polling Strategy for ${device.name}`);
        res.writeHead(200, {
            'Content-Type': 'multipart/x-mixed-replace; boundary=--frame',
            'Cache-Control': 'no-cache',
            'Connection': 'close',
            'Pragma': 'no-cache'
        });

        const sendFrames = async () => {
            while (true) {
                // EXTREME SAFETY CAUSE: Check if socket is still alive BEFORE each fetch
                if (req.socket.destroyed || req.socket.writableEnded) {
                    console.log(`${logPrefix} [LIVE] Client disconnected. Stopping stream for ${device.name}.`);
                    break;
                }

                const buffer = await fetchCameraSnapshot(device);

                // Re-check after long-running fetch
                if (req.socket.destroyed || req.socket.writableEnded) break;

                if (buffer) {
                    try {
                        res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${buffer.length}\r\n\r\n`);
                        res.write(buffer);
                        res.write('\r\n');
                    } catch (e) {
                        console.log(`${logPrefix} [LIVE] Write failed (client closed).`);
                        break;
                    }
                }
                const pollInterval = (device.brand === 'AKUVOX') ? 300 : 500;
                await new Promise(r => setTimeout(r, pollInterval));
            }
        };
        sendFrames();
        return;
    }

    // HIKVISION (LPR) fallback or explicit path
    // Many cameras send to root '/' if not configured with a path
    if (url.includes('hikvision') || (url === '/' && req.method === 'POST')) {
        console.log(`${logPrefix} 🎯 Match: HIKVISION Driver (Path: ${req.url})`);
        await handleWebhook(req, res, logPrefix);
        return;
    }

    // AKUVOX (FACE/TAG/DOOR)
    // Detection: Explicit path OR Characteristic parameters (mac + event/card)
    const isAkuvoxParams = (req.url.includes('mac=') && (req.url.includes('event=') || req.url.includes('card=') || req.url.includes('user=')));
    if (url.includes('akuvox') || isAkuvoxParams) {
        console.log(`${logPrefix} 🎯 Match: AKUVOX Driver (Path: ${req.url})`);
        await handleAkuvoxWebhook(req, res, logPrefix);
        return;
    }

    // WAHA (WhatsApp Chatbot)
    if (url.includes('/api/waha/webhook')) {
        console.log(`${logPrefix} 💬 Match: WAHA WhatsApp Webhook`);
        await handleWahaWebhook(req, res, logPrefix, prisma);
        return;
    }

    // OTROS (Solo log para identificar qué llega)
    if (url.includes('webhook') || url.includes('event')) {
        console.warn(`${logPrefix} ❓ Webhook detectado pero no coincide con marca específica: ${req.url}`);
    }

    console.log(`${logPrefix} ⚠️  404 Not Found: ${req.method} ${req.url}`);
    res.writeHead(404);
    res.end();
};

const httpServer = http.createServer(requestHandler);

// NOTA: Unificamos Socket.IO en el mismo puerto 10000
const io = new Server(httpServer, {
    addTrailingSlash: false,
    perMessageDeflate: false, // #WS evita frames comprimidos (RSV1) que rompen el upgrade via proxy
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Quién escucha y quién habla (10/12, lib-socket-acceso.js): sin credencial se puede conectar, pero
// no se recibe nada ni se es oído. Va antes de cualquier `io.on("connection")`, y desde acá
// `io.emit` es «a todos los identificados».
const accesoSocket = protegerSocket(io);

// ── Guard GPS relay ─────────────────────────────────────────────────────
// Las tablets PWA (/guard) emiten guard_location_update (watchPosition) y
// guard_presence (heartbeat). Acá se agregan, se expiran y se re-emiten como
// guard_locations a TODOS los clientes (consola de guardia, /admin/mapa, etc.)
const guardState = new Map(); // socket.id -> { guardName, lat, lng, accuracy, ts, guardPhoto, deviceInfo, socketId }
function guardsArray() {
    const now = Date.now();
    const out = [];
    for (const [sid, g] of guardState) {
        if (now - g.ts > 120000) { guardState.delete(sid); continue; } // 2 min sin señal -> fuera
        out.push({ id: sid, socketId: sid, guardName: g.guardName, name: g.guardName, lat: g.lat, lng: g.lng, accuracy: g.accuracy, ts: g.ts, ip: g.ip || null, since: g.since || g.ts, guardPhoto: g.guardPhoto || null, deviceInfo: g.deviceInfo || null, battery: g.battery != null ? g.battery : null, signal: g.signal != null ? g.signal : null, heading: g.heading != null ? g.heading : null, steps: g.steps != null ? g.steps : null });
    }
    return out;
}
function broadcastGuards() { try { io.emit("guard_locations", guardsArray().filter(g => g.lat != null)); } catch (e) { } }

// ── Usuarios en línea (panel + guardias) ─────────────────────────────────
// Los clientes del panel (/admin) emiten panel_hello {name, role} al conectar
// y panel_ping periódico. Se combinan con los guardias (guardState) y se
// re-emiten como online_users a todos.
const panelState = new Map(); // socket.id -> { name, role, ts }
function onlineSnapshot() {
    const now = Date.now();
    const panel = [];
    for (const [sid, p] of panelState) {
        if (now - p.ts > 70000) { panelState.delete(sid); continue; } // 70s sin ping -> fuera
        panel.push({ id: sid, name: p.name, role: p.role, ts: p.ts });
    }
    const guards = guardsArray().map(g => ({ id: g.id, socketId: g.socketId, name: g.guardName || "Guardia", role: "GUARD", ip: g.ip || null, lat: g.lat, lng: g.lng, ts: g.ts, since: g.since || g.ts }));
    return { panel, guards, total: panel.length + guards.length };
}
function broadcastOnline() { try { io.emit("online_users", onlineSnapshot()); } catch (e) { } }
setInterval(broadcastOnline, 30000);
setInterval(() => { const before = guardState.size; const arr = guardsArray(); if (arr.length !== before) broadcastGuards(); }, 30000);

// #197 Cierre de sesión remoto de guardias: candado en memoria + persistencia en Setting
const guardRevoke = new Map(); // guardNameLower -> revokedAtMs
function forceGuardLogoutByName(name, revokedAt) {
    const k = String(name || "").trim().toLowerCase();
    if (!k) return 0;
    const ts = revokedAt || Date.now();
    guardRevoke.set(k, Math.max(ts, guardRevoke.get(k) || 0));
    let n = 0;
    for (const [sid, g] of guardState) {
        if (String(g.guardName || "").toLowerCase() === k) {
            try { io.to(sid).emit("force_logout", { reason: "admin" }); } catch (e) { }
            guardState.delete(sid); n++;
        }
    }
    try { broadcastGuards(); broadcastOnline(); } catch (e) { }
    return n;
}
// Puente con el proceso web (server actions): las revocaciones se persisten en Setting
// y se recargan periódicamente acá, expulsando a los sockets vivos que correspondan.
async function reloadGuardRevokes(kick) {
    try {
        const rows = await prisma.setting.findMany({ where: { key: { startsWith: "guard_revoked_" } } });
        for (const r of rows) {
            const k = r.key.slice("guard_revoked_".length);
            const ts = Number(r.value) || 0;
            if (ts > (guardRevoke.get(k) || 0)) {
                guardRevoke.set(k, ts);
                if (kick) for (const [sid, g] of guardState) {
                    if (String(g.guardName || "").toLowerCase() === k && (g.loginTs || 0) < ts) {
                        try { io.to(sid).emit("force_logout", { reason: "admin" }); } catch (e) { }
                        guardState.delete(sid);
                    }
                }
            }
        }
    } catch (e) { }
}
reloadGuardRevokes(false);
setInterval(() => reloadGuardRevokes(true), 12000);

// ── MODULE_GUARD panic/backup relay ─────────────────────────────────────
// El cliente /guard emite alert_toggle / request_backup / respond_backup /
// resolve_backup / cancel_backup y escucha alert_status / backup_* / active_missions.
// Este relay se perdió al portar el módulo (igual que el GPS) -> se re-agrega.
const backupMissions = new Map(); // id -> mission
let panicState = { active: false, triggeredBy: null, explanation: "", timestamp: null };

io.on("connection", (socket) => {
    console.log(`Socket client connected: ${socket.id}`);
    const guardIp = (String(socket.handshake.headers["x-forwarded-for"] || "").split(",")[0].trim()) || socket.handshake.address || "";

    // Lo que se le manda a quien entra (el historial de avisos, el pánico, las misiones) sale de
    // `alIdentificar`, más abajo: recién cuando se sabe quién es, y el historial sólo al panel.

    // ── Pánico ──
    socket.on("alert_toggle", (data) => {
        try {
            panicState = {
                active: !!(data && data.active),
                triggeredBy: (data && data.triggeredBy) || "Guardia",
                explanation: (data && data.explanation) || "",
                timestamp: new Date().toISOString()
            };
            io.emit("alert_status", panicState);
        } catch (e) { console.error("[relay alert_toggle]", e && e.message); }
    });

    // ── Backup / misiones ──
    socket.on("request_backup", (mission) => {
        try {
            if (!mission || !mission.id) return;
            const m = { ...mission, requesterSocketId: socket.id, status: mission.status || "PENDING", ts: Date.now() };
            backupMissions.set(mission.id, m);
            socket.to(accesoSocket.SALA).emit("backup_requested", m); // a los OTROS guardias (no al que lo pidió), sólo identificados
            io.emit("active_missions", Array.from(backupMissions.values()));
        } catch (e) { console.error("[relay request_backup]", e && e.message); }
    });

    socket.on("respond_backup", (data) => {
        try {
            if (!data || !data.requestId) return;
            const m = backupMissions.get(data.requestId);
            if (m) { m.status = data.accepted ? "ACCEPTED" : "REJECTED"; m.responderId = socket.id; m.responderName = data.responderName || "Guardia"; backupMissions.set(data.requestId, m); }
            io.emit("backup_status_update", { requestId: data.requestId, accepted: !!data.accepted, responderId: socket.id, responderName: (data && data.responderName) || "Guardia" });
            io.emit("active_missions", Array.from(backupMissions.values()));
        } catch (e) { console.error("[relay respond_backup]", e && e.message); }
    });

    socket.on("resolve_backup", (data) => {
        try {
            if (!data || !data.requestId) return;
            backupMissions.delete(data.requestId);
            io.emit("backup_resolved", { requestId: data.requestId, resolverName: (data && data.guardName) || "Guardia", outcome: (data && data.outcome) || "", notes: (data && data.notes) || "" });
            io.emit("active_missions", Array.from(backupMissions.values()));
        } catch (e) { console.error("[relay resolve_backup]", e && e.message); }
    });

    socket.on("cancel_backup", (data) => {
        try {
            if (!data || !data.requestId) return;
            backupMissions.delete(data.requestId);
            io.emit("backup_cancelled", { requestId: data.requestId, cancelledBy: (data && data.guardName) || "Guardia", reason: (data && data.reason) || "" });
            io.emit("active_missions", Array.from(backupMissions.values()));
        } catch (e) { console.error("[relay cancel_backup]", e && e.message); }
    });

    socket.on("guard_location_update", (data) => {
        try {
            if (!data || typeof data.lat !== "number" || typeof data.lng !== "number") return;
            const prev = guardState.get(socket.id) || {};
            guardState.set(socket.id, { ...prev, guardName: data.guardName || prev.guardName || "Guardia", lat: data.lat, lng: data.lng, accuracy: data.accuracy || null, ts: Date.now() });
            broadcastGuards();
        } catch (e) { }
    });

    socket.on("guard_presence", (data) => {
        try {
            const nameLower = String((data && data.guardName) || "").toLowerCase();
            const loginTs = Number(data && data.loginTs) || 0;
            const rv = guardRevoke.get(nameLower);
            if (rv && loginTs && rv >= loginTs) { try { socket.emit("force_logout", { reason: "admin" }); } catch (e) { } guardState.delete(socket.id); return; }
            const prev = guardState.get(socket.id);
            if (prev) {
                guardState.set(socket.id, { ...prev, guardName: (data && data.guardName) || prev.guardName, guardPhoto: (data && data.guardPhoto) || prev.guardPhoto, deviceInfo: (data && data.deviceInfo) || prev.deviceInfo, ip: (data && data.reportedIp) || prev.ip || guardIp, loginTs: loginTs || prev.loginTs, since: prev.since || Date.now(), ts: Date.now() });
            } else if (data && data.guardName) {
                // presencia sin GPS todavía: registrar sin posición (no se emite hasta tener lat/lng)
                guardState.set(socket.id, { guardName: data.guardName, guardPhoto: data.guardPhoto, deviceInfo: data.deviceInfo, ip: (data && data.reportedIp) || guardIp, loginTs, since: Date.now(), lat: null, lng: null, ts: Date.now() });
            }
        } catch (e) { }
    });

    // #197 Cierre remoto desde el panel admin (emitido por /admin/consolas sobre su socket)
    socket.on("admin_force_logout", async (data) => {
        try {
            // Cerrarle la consola a un guardia es del panel: ni otro guardia ni un enlace de pantalla.
            if (!socket.data.cred || socket.data.cred.tipo !== "panel") return;
            const name = data && data.guardName;
            if (!name) return;
            const ts = Date.now();
            const key = "guard_revoked_" + String(name).toLowerCase();
            try { await prisma.setting.upsert({ where: { key }, update: { value: String(ts) }, create: { key, value: String(ts) } }); } catch (e) { }
            const kicked = forceGuardLogoutByName(name, ts);
            try { socket.emit("admin_force_logout_ok", { guardName: name, kicked }); } catch (e) { }
        } catch (e) { }
    });

    // ── Telemetría nativa (batería/señal/brújula/pasos) desde la APK ──
    socket.on("guard_telemetry", (data) => {
        try {
            if (!data) return;
            const prev = guardState.get(socket.id) || { guardName: data.guardName || "Guardia", lat: null, lng: null, ts: Date.now() };
            guardState.set(socket.id, { ...prev,
                guardName: data.guardName || prev.guardName,
                battery: (data.battery != null ? data.battery : prev.battery),
                signal: (data.signal != null ? data.signal : prev.signal),
                heading: (data.heading != null ? data.heading : prev.heading),
                steps: (data.steps != null ? data.steps : prev.steps),
                ts: Date.now() });
            broadcastGuards();
        } catch (e) {}
    });

    // ── Rondas: fichaje y punto vencido (passthrough para supervisores) ──
    socket.on("guard_checkpoint", (data) => { try { io.emit("guard_checkpoint", { ...(data || {}), ts: Date.now() }); } catch (e) {} });
    socket.on("guard_checkpoint_missed", (data) => { try { io.emit("guard_checkpoint_missed", { ...(data || {}), ts: Date.now() }); } catch (e) {} });

    // ── Geocerca: guardia fuera de zona ──
    socket.on("guard_fence", (data) => {
        try { io.emit("guard_fence", { ...(data || {}), ts: Date.now() }); } catch (e) {}
    });

    socket.on("panel_hello", (data) => {
        try {
            if (!data || !data.name) return;
            panelState.set(socket.id, { name: String(data.name), role: String(data.role || "ADMIN"), ts: Date.now() });
            broadcastOnline();
        } catch (e) { }
    });

    socket.on("panel_ping", () => { const p = panelState.get(socket.id); if (p) p.ts = Date.now(); });

    socket.on("get_online_users", () => { try { socket.emit("online_users", onlineSnapshot()); } catch (e) { } });

    socket.on("get_guard_locations", () => {
        try { socket.emit("guard_locations", guardsArray().filter(g => g.lat != null)); } catch (e) { }
    });

    socket.on("disconnect", () => {
        const eraGuard = guardState.delete(socket.id);
        const eraPanel = panelState.delete(socket.id);
        if (eraGuard) broadcastGuards();
        if (eraGuard || eraPanel) broadcastOnline();
    });
});

// Al identificarse (al conectar, o después: el guardia que puso su PIN con la consola ya abierta).
accesoSocket.alIdentificar((socket, cred) => {
    try {
        // El historial de avisos crudos de las cámaras trae matrículas y nombres: sólo al panel.
        if (cred.tipo === "panel" && debugLogsHistory.length > 0) socket.emit("webhook_history", debugLogsHistory);
        socket.emit("alert_status", panicState);
        socket.emit("active_missions", Array.from(backupMissions.values()));
    } catch (e) { }
});

global.io = io;

// ── go2rtc WebSocket proxy ──────────────────────────────────────────────
// Next.js rewrites only handle HTTP; WebSocket upgrade requests for
// /go2rtc/ must be proxied here so the MSE player can reach go2rtc.
const GO2RTC_PORT = 1984;

// CERRADO el 10/12. Reenviaba a go2rtc cualquier conexión WebSocket a /go2rtc/…, con el camino y
// los parámetros que trajera y sin mirar quién era: go2rtc arma un flujo nuevo con lo que venga
// en `src`, así que era hacerle abrir al servidor lo que uno quisiera. Ninguna pantalla lo usa
// (el vivo va por MP4 y HLS, que pasan por el middleware de Next y piden credencial). Si un
// reproductor nuevo necesita el WebSocket, se agrega con credencial y con `src` validado.
httpServer.on("upgrade", (req, socket) => {
    // Socket.IO atiende sus propios upgrades
    if (!req.url || !req.url.startsWith("/go2rtc/")) return;
    try { socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); } catch (e) { }
    socket.destroy();
});

// ── HTTP proxy for go2rtc REST API (snapshots, stream list, etc.) ───────
// This lets the client fetch /go2rtc/api/streams etc. through port 10000
// without needing the Next.js rewrite.

// Escuchamos en todas las interfaces explícitamente ("0.0.0.0")
httpServer.listen(port, "0.0.0.0", () => {
    console.log(`\n🚀 SERVIDOR UNIFICADO ACTIVO EN EL PUERTO ${port}`);
    console.log(`> LPR/Face Webhooks: http://[TU_IP]:${port}/api/webhooks/...`);
    console.log(`> WebSockets: ws://[TU_IP]:${port}`);
    console.log(`> go2rtc proxy: ws://[TU_IP]:${port}/go2rtc/api/ws`);
    console.log(`> Registro de conexiones activado para diagnóstico.\n`);
});




// --- Sondeo de alcance: ONLINE/OFFLINE fiable (TCP al 554 de cada equipo, cada 60 s) ---
// Antes se tragaba cualquier error sin decir nada, asi que una camara podia quedar
// OFFLINE para siempre sin dejar rastro de por que. Ahora avisa una vez por ciclo.
const _netReach = require("net");
let _sondeoAviso = 0;
setInterval(async () => {
    try {
        // Ojo: en el esquema "ip" es String no nulo, asi que { not: null } hace fallar
        // toda la consulta. El filtro real se hace abajo, descartando las vacias.
        const devs = await prisma.device.findMany({ select: { id: true, ip: true } });
        if (!devs.length && Date.now() - _sondeoAviso > 600000) { _sondeoAviso = Date.now(); console.log("[sondeo] no hay equipos con IP"); }
        for (const d of devs) {
            const host = String(d.ip || "").replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
            if (!host) continue;
            await new Promise((resolve) => {
                let done = false;
                const sock = _netReach.connect({ host, port: 554, timeout: 3000 }, () => {
                    done = true; try { sock.destroy(); } catch (e) {}
                    prisma.device.update({ where: { id: d.id }, data: { lastOnlinePull: new Date() } }).catch(() => {});
                    resolve();
                });
                sock.on("error", () => { if (!done) { try { sock.destroy(); } catch (e) {} resolve(); } });
                sock.on("timeout", () => { if (!done) { try { sock.destroy(); } catch (e) {} resolve(); } });
            });
        }
    } catch (e) {
        if (Date.now() - _sondeoAviso > 600000) { _sondeoAviso = Date.now(); console.log("[sondeo] fallo:", e && e.message ? String(e.message).split("\n")[0] : e); }
    }
}, 60000);


// ===================== MERODEO (loitering) detection =====================
async function getMerodeoConfig() {
    const now = Date.now();
    if (global.__merodeoCfg && (now - (global.__merodeoCfgAt || 0)) < 30000) return global.__merodeoCfg;
    let m = {};
    try {
        const rows = await prisma.setting.findMany({ where: { key: { in: ['MERODEO_ENABLED','MERODEO_WINDOW_MIN','MERODEO_THRESHOLD','MERODEO_COOLDOWN_MIN','MERODEO_EXCLUDE_RESIDENTS'] } } });
        rows.forEach(r => { m[r.key] = r.value; });
    } catch (e) {}
    const cfg = {
        enabled: (m.MERODEO_ENABLED == null ? 'true' : m.MERODEO_ENABLED) === 'true',
        windowMin: parseInt(m.MERODEO_WINDOW_MIN || '30') || 30,
        threshold: parseInt(m.MERODEO_THRESHOLD || '3') || 3,
        cooldownMin: parseInt(m.MERODEO_COOLDOWN_MIN || '30') || 30,
        excludeResidents: (m.MERODEO_EXCLUDE_RESIDENTS == null ? 'true' : m.MERODEO_EXCLUDE_RESIDENTS) === 'true',
    };
    global.__merodeoCfg = cfg; global.__merodeoCfgAt = now;
    return cfg;
}

// ── Invitados / visitas temporales: match tolerante de patente (LPR lee con errores) ──
function normPlateJS(x){ return String(x||"").toUpperCase().replace(/[^A-Z0-9]/g,""); }
function editDistLEJS(a,b,max){ if(Math.abs(a.length-b.length)>max) return false; const dp=Array.from({length:a.length+1},(_,i)=>i); for(let j=1;j<=b.length;j++){ let prev=dp[0]; dp[0]=j; let best=dp[0]; for(let i=1;i<=a.length;i++){ const tmp=dp[i]; dp[i]=Math.min(dp[i]+1,dp[i-1]+1,prev+(a[i-1]===b[j-1]?0:1)); prev=tmp; if(dp[i]<best) best=dp[i]; } if(best>max) return false; } return dp[a.length]<=max; }
function platesCloseJS(a,b){ const x=normPlateJS(a),y=normPlateJS(b); if(!x||!y) return false; if(x===y) return true; const max=x.length>=6?2:1; return editDistLEJS(x,y,max); }
async function matchInvitedPlate(plate){
    const np=normPlateJS(plate); if(!np) return null;
    const now=new Date();
    const rows=await prisma.guestPlate.findMany({
        where:{ guest:{ status:{ not:"DENIED" }, invitation:{ status:"ACTIVE", validFrom:{ lte:now }, validTo:{ gte:now } } } },
        include:{ guest:{ include:{ invitation:true } } }
    });
    let best=null;
    for(const r of rows){ if(platesCloseJS(r.plate,np)){ const exact=normPlateJS(r.plate)===np; if(exact){ best={r,exact:true}; break; } if(!best) best={r,exact:false}; } }
    if(!best) return null;
    const g=best.r.guest, inv=g.invitation;
    return { guestId:g.id, invitationId:inv.id, name:g.name, hostName:inv.hostName, hostLabel:inv.hostLabel, title:inv.title, validTo:inv.validTo, hostUserId:inv.hostUserId };
}
async function notifyHostGuest(gm, plate, device, direction){
    try{
        if(!gm || !gm.hostUserId) return;
        const inv=await prisma.invitation.findUnique({ where:{ id:gm.invitationId }, select:{ notify:true } });
        if(inv && inv.notify===false) return;
        const u=await prisma.user.findUnique({ where:{ id:gm.hostUserId }, select:{ phone:true } });
        const phone=((u&&u.phone)||"").replace(/\D/g,""); if(!phone) return;
        // OPENWA_* primero, WAHA_* de respaldo (misma regla que getWhatsAppConfig).
        const rows=await prisma.setting.findMany({ where:{ key:{ in:["OPENWA_URL","OPENWA_API_KEY","WAHA_URL","WAHA_API_KEY","OPENWA_SESSION"] } } });
        const c={}; for(const r of rows) c[r.key]=r.value;
        const url=(c.OPENWA_URL||c.WAHA_URL||"http://127.0.0.1:3000").replace(/\/+$/,"");
        const ws={ value:c.OPENWA_SESSION };
        const headers={ "Content-Type":"application/json" }; const k=c.OPENWA_API_KEY||c.WAHA_API_KEY; if(k) headers["X-Api-Key"]=k;
        const dir=direction==="EXIT"?"salió":"entró";
        const hora=new Date().toLocaleTimeString("es-UY",{ hour:"2-digit", minute:"2-digit" });
        const text=`✅ Tu invitado ${gm.name||plate} ${dir} ${hora} por ${(device&&device.name)||"un acceso"} (${plate}).`;
        await fetch(`${url}/api/sendText`, { method:"POST", headers, body:JSON.stringify({ session:(ws&&ws.value)||"default", chatId:`${phone}@c.us`, text }) }).catch(()=>{});
    }catch(e){}
}

async function checkMerodeo(plate, device, event, logPrefix) {
    if (!plate) return;
    const clean = String(plate).toUpperCase().trim();
    if (!clean || ['NO_LEIDA','UNKNOWN','S/P','DOOR_OPEN','DOOR_CLOSE'].includes(clean)) return;
    const cfg = await getMerodeoConfig();
    if (!cfg.enabled) return;
    // Skip authorized residents (GRANT with a linked user), if configured
    if (cfg.excludeResidents && event.decision === 'GRANT' && event.userId) return;
    global.__merodeoCooldown = global.__merodeoCooldown || new Map();
    const now = Date.now();
    const last = global.__merodeoCooldown.get(clean);
    if (last && (now - last) < cfg.cooldownMin * 60000) return;
    const since = new Date(now - cfg.windowMin * 60000);
    const passes = await prisma.accessEvent.findMany({
        where: { accessType: 'PLATE', plateDetected: clean, timestamp: { gte: since } },
        select: { direction: true, timestamp: true, deviceId: true },
        orderBy: { timestamp: 'asc' }
    });
    const count = passes.length;
    if (count < cfg.threshold) return;
    const distinctDevices = new Set(passes.map(p => p.deviceId).filter(Boolean)).size;
    global.__merodeoCooldown.set(clean, now);
    console.warn(`${logPrefix} [MERODEO] ${clean}: ${count} pasadas en ${cfg.windowMin}min (${distinctDevices} acceso/s)`);
    try {
        await prisma.bitacora.create({ data: {
            type: 'MERODEO',
            plate: clean,
            photoPath: event.snapshotPath || null,
            notes: `Merodeo: ${count} pasadas en ${cfg.windowMin} min a traves de ${distinctDevices} acceso/s. Ultima camara: ${(device && device.name) || 'N/D'}.`,
            accessEventId: event.id,
        }});
    } catch (e) { /* accessEventId unique or bitacora issue - ignore */ }
    if (global.io) {
        global.io.emit('merodeo_alert', {
            plate: clean, count, windowMin: cfg.windowMin, distinctDevices,
            // La lectura que lo disparó: con ella el aviso abre su ficha y se modera (l:<evento>) como cualquier alarma LPR.
            accessEventId: event.id,
            deviceName: (device && device.name) || null,
            snapshotPath: event.snapshotPath || null,
            direction: event.direction, timestamp: new Date().toISOString(),
        });
    }
}


/**
 * Dispara las reglas de notificacion del modulo correspondiente. Va por la API
 * interna porque el motor vive del lado de Next; si falla, no pasa nada: el
 * acceso ya se resolvio.
 */
async function notificarPorReglas(evento) {
    try {
        let token = process.env.TRACKING_TOKEN || "";
        if (!token) {
            const s = await prisma.setting.findUnique({ where: { key: "TRACKING_TOKEN" } });
            token = (s && s.value) || "";
        }
        if (!token) return;
        const base = process.env.INTERNAL_BASE_URL || "http://127.0.0.1:10001";
        const r = await fetch(`${base}/api/notifications/event`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-tracking-token": token },
            body: JSON.stringify(evento),
            signal: AbortSignal.timeout(8000),
        });
        // Un 401/500 acá es una regla que no disparó: tiene que verse en el log, no tragarse.
        if (!r.ok) console.error(`[reglas] /api/notifications/event respondió ${r.status} para ${evento.modulo}/${evento.evento}`);
    } catch (e) {
        console.error("[reglas] no se pudo notificar:", (e && e.message) || e);
    }
}

// ── Watchlist: notificación Telegram (bot compartido, offline-safe) ──
function normalizeWatchCat(x) {
    const s = (x || '').toString().toUpperCase();
    if (s === 'NEGRA' || s === 'BLACKLIST' || s === 'BLACKLISTED') return 'BLACKLISTED';
    if (s === 'VIP' || s === 'WHITELIST' || s === 'WHITELISTED') return 'WHITELISTED';
    if (s === 'BUSCA' || s === 'SEARCH') return 'SEARCH';
    return 'BLACKLISTED';
}
function watchCatLabel(cat) {
    const c = normalizeWatchCat(cat);
    return c === 'SEARCH' ? 'EN BÚSQUEDA' : c === 'WHITELISTED' ? 'VIP / AUTORIZADO' : 'LISTA NEGRA';
}
async function notifyWatchTelegram(text) {
    try {
        // Del .env o de Ajustes › Notificaciones; sin configurar no se manda (antes había un bot
        // real escrito acá como respaldo, publicado en el repo; ver src/lib/telegram.ts).
        let token = process.env.TELEGRAM_BOT_TOKEN || "", chat = process.env.TELEGRAM_CHAT_ID || "";
        if (!token || !chat) {
            const filas = await prisma.setting.findMany({ where: { key: { in: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"] } } }).catch(() => []);
            for (const f of filas) { if (f.key === "TELEGRAM_BOT_TOKEN") token ||= (f.value || "").trim(); else chat ||= (f.value || "").trim(); }
        }
        if (!token || !chat) return;
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML" }),
        });
    } catch (e) { console.error("[Watchlist] telegram error:", (e && e.message) || e); }
}

// #208 Ingesta de eventos de intrusión Dahua (attach)
try { setTimeout(() => { try { require("./dahua-events").start(); } catch (e) { console.error("[dahua-events] require:", e.message); } }, 4000); } catch (e) {}
