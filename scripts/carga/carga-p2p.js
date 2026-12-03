#!/usr/bin/env node
/**
 * Prueba de carga del servicio P2P (dahua-registro.js) con grabadores SIMULADOS. No toca el sitio
 * real: se corre contra una SEGUNDA copia del servicio, en otro puerto y con una copia de la base
 * (ver scripts/carga/LEEME.md). Sirve para contestar con un número cuántos grabadores y cuántos
 * videos a la vez aguanta un proceso antes de quedarse sin procesador.
 *
 *   node carga-p2p.js preparar            → deja en la base de copia N grabadores de mentira y el ajuste
 *   node carga-p2p.js grabadores          → los N grabadores: se presentan, entran, ofrecen conexiones de
 *                                           video, mandan eventos y entregan video cuando se lo piden
 *   node carga-p2p.js mirar <cuántos>     → abre <cuántos> videos a la vez y dice si llegan enteros
 *   node carga-p2p.js sumidero            → recibe los eventos que el servicio pasa (en vez de webhooks)
 *
 * Entorno: CARGA_PUERTO (7100) · CARGA_CONTROL (8657) · CARGA_SUMIDERO (10100) · CARGA_GRABADORES (20)
 *          CARGA_SUBS (16 conexiones de video por grabador) · CARGA_DAV (muestra de video del grabador)
 *          CARGA_EVENTOS_MIN (eventos por minuto y por grabador) · CARGA_BASE (URL de la base de copia)
 */
const net = require("net");
const http = require("http");
const fs = require("fs");

const PUERTO = Number(process.env.CARGA_PUERTO) || 7100;
const CONTROL = Number(process.env.CARGA_CONTROL) || 8657;
const SUMIDERO = Number(process.env.CARGA_SUMIDERO) || 10100;
const GRABADORES = Number(process.env.CARGA_GRABADORES) || 20;
const SUBS = Number(process.env.CARGA_SUBS) || 16;
const EVENTOS_MIN = Number(process.env.CARGA_EVENTOS_MIN) || 2;
const idDe = (i) => `carga${String(i).padStart(4, "0")}xxxxxxxxxxxxxxx`.slice(0, 25);
const registroDe = (i) => `SIM-${String(i).padStart(4, "0")}`;

const trama = (tipo, cuerpo, arma) => { const h = Buffer.alloc(32); h[0] = tipo; h.writeUInt32LE(cuerpo.length, 4); if (arma) arma(h); return Buffer.concat([h, cuerpo]); };
/** Parte lo que llega en tramas de 32 bytes de cabecera + cuerpo. */
function lector(s, alPaquete) {
    let buf = Buffer.alloc(0);
    s.on("data", (d) => {
        buf = buf.length ? Buffer.concat([buf, d]) : d;
        while (buf.length >= 32) {
            const largo = buf.readUInt32LE(4); if (buf.length < 32 + largo) break;
            const h = buf.subarray(0, 32), c = buf.subarray(32, 32 + largo); buf = buf.subarray(32 + largo);
            alPaquete(h, c);
        }
    });
}

function grabador(i, dav, bytesPorSeg) {
    const origen = `127.0.${1 + Math.floor(i / 200)}.${1 + (i % 200)}`;
    const registro = registroDe(i);
    const porConexion = new Map(); let proxima = 100; const sesion = 0x1000 + i;
    const subs = [];
    const principal = net.connect({ port: PUERTO, host: "127.0.0.1", localAddress: origen });
    principal.on("error", () => { });
    principal.on("connect", () => principal.write(trama(0xb4, Buffer.from(registro + "\0", "latin1"))));
    principal.on("close", () => { for (const s of subs) s.destroy(); setTimeout(() => grabador(i, dav, bytesPorSeg), 3000); });
    let adentro = false;
    lector(principal, (h, c) => {
        if (h[0] === 0xa0 && h[1] === 0x01) return void principal.write(trama(0xb0, Buffer.from("Realm:Carga\r\nRandom:12345678\r\n", "latin1")));
        if (h[0] === 0xa0 && h[1] === 0x05) {
            principal.write(trama(0xb0, Buffer.alloc(0), (x) => { x[8] = 0; x.writeUInt32LE(sesion, 16); }));
            if (!adentro) { adentro = true; for (let k = 0; k < SUBS; k++) setTimeout(() => abrirSub(), 200 + k * 30); }
            return;
        }
        if (h[0] === 0xf6) {
            let j; try { j = JSON.parse(c.toString("utf8").replace(/[\n\0]+$/, "")); } catch { return; }
            const r = Buffer.from(JSON.stringify({ id: j.id, session: sesion, result: /factory\.instance/.test(j.method) ? 7 : true }) + "\n\0");
            return void principal.write(trama(0xf6, r, (x) => { x.writeUInt32LE(j.id, 8); x.writeUInt32LE(r.length, 16); x.writeUInt32LE(sesion, 24); }));
        }
        if (h[0] === 0xf4) {
            const t = c.toString("latin1"); const tx = (t.match(/TransactionID:(\d+)/) || [])[1];
            let extra = "";
            if (/ControlConnection\.Passive/.test(t)) extra = `ConnectionID:${++proxima}\r\n`;
            else if (/Network\.Monitor\./.test(t)) {
                const id = (t.match(/ConnectionID:(\d+)/) || [])[1], prende = /state:1/.test(t);
                const s = porConexion.get(id); if (s) s.entregar(prende);
            }
            principal.write(trama(0xf4, Buffer.from(`TransactionID:${tx}\r\nFaultCode:OK\r\n${extra}`, "latin1")));
        }
    });
    function abrirSub() {
        if (principal.destroyed) return;
        const s = net.connect({ port: PUERTO, host: "127.0.0.1", localAddress: origen });
        subs.push(s); s.on("error", () => { });
        s.on("connect", () => s.write(trama(0xb4, Buffer.from(registro + "\0", "latin1"))));
        let reloj = null, pos = 0;
        s.entregar = (prende) => {
            clearInterval(reloj); reloj = null; if (!prende || !dav) return;
            pos = 0; const porTic = Math.max(1, Math.round(bytesPorSeg / 25));
            reloj = setInterval(() => {
                if (s.destroyed) return clearInterval(reloj);
                if (s.writableLength > 4e6) return; // el servicio no está leyendo: no se acumula acá
                let falta = porTic;
                while (falta > 0) { const n = Math.min(falta, dav.length - pos, 16000); s.write(trama(0xbc, dav.subarray(pos, pos + n))); pos += n; falta -= n; if (pos >= dav.length) pos = 0; }
            }, 40);
        };
        s.on("close", () => clearInterval(reloj));
        lector(s, (h, c) => {
            if (h[0] !== 0xf4) return;
            const t = c.toString("latin1"); const tx = (t.match(/TransactionID:(\d+)/) || [])[1], id = (t.match(/ConnectionID:(\d+)/) || [])[1];
            if (id) porConexion.set(id, s);
            s.write(trama(0xf4, Buffer.from(`TransactionID:${tx}\r\nFaultCode:OK\r\n`, "latin1")));
        });
    }
    // Eventos: cruces de línea en canales al azar, repartidos para que no salgan todos juntos.
    let sec = 5000;
    setInterval(() => {
        if (!adentro || principal.destroyed) return;
        const cuerpo = Buffer.from(JSON.stringify({ method: "client.notifyEventStream", params: { eventList: [{ Code: "CrossLineDetection", Action: "Start", Index: Math.floor(Math.random() * 32), Data: { Name: "carga", Object: { ObjectType: "Human" } } }] }, id: ++sec, session: sesion }) + "\n\0");
        principal.write(trama(0xf6, cuerpo, (x) => { x.writeUInt32LE(cuerpo.length, 16); }));
    }, Math.max(250, 60000 / EVENTOS_MIN)).unref?.();
}

async function preparar() {
    const { PrismaClient } = require("@prisma/client");
    const url = process.env.CARGA_BASE; if (!url || !/carga/.test(url)) throw new Error("CARGA_BASE tiene que ser la base de COPIA (su nombre lleva «carga»)");
    const prisma = new PrismaClient({ datasources: { db: { url } } });
    const molde = await prisma.device.findFirst({ where: { deviceType: "NVR" } });
    if (!molde) throw new Error("la copia no tiene ningún grabador que sirva de molde");
    const equipos = {};
    for (let i = 0; i < GRABADORES; i++) {
        const id = idDe(i); equipos[id] = registroDe(i);
        const datos = { ...molde, id, name: `Carga ${i}`, ip: `10.250.${Math.floor(i / 250)}.${1 + (i % 250)}` };
        delete datos.createdAt; delete datos.updatedAt;
        for (const k of Object.keys(datos)) if (datos[k] === null) delete datos[k];
        await prisma.device.upsert({ where: { id }, create: datos, update: {} }).catch((e) => { throw new Error(`no se pudo crear el grabador ${i}: ${String(e.message).split("\n").pop()}`); });
    }
    const value = JSON.stringify({ activo: true, puerto: PUERTO, video: true, equipos });
    await prisma.setting.upsert({ where: { key: "DAHUA_REGISTRO" }, create: { key: "DAHUA_REGISTRO", value }, update: { value } });
    console.log(`listo: ${GRABADORES} grabadores de mentira y el servicio de la copia en el puerto ${PUERTO}`);
    await prisma.$disconnect();
}

function mirar(cuantos, segundos) {
    const porStream = []; let abiertos = 0, fallidos = 0;
    for (let k = 0; k < cuantos; k++) {
        const g = k % GRABADORES, canal = 1 + Math.floor(k / GRABADORES);
        const st = { bytes: 0, primero: null, mayorHueco: 0, ultimo: 0, t0: Date.now() }; porStream.push(st);
        const q = http.get(`http://127.0.0.1:${CONTROL}/vivo/${idDe(g)}/${canal}/1?dhav=1`, (r) => {
            if (r.statusCode !== 200) { fallidos++; r.resume(); return; }
            abiertos++;
            r.on("data", (d) => { const a = Date.now(); if (!st.primero) st.primero = a - st.t0; else st.mayorHueco = Math.max(st.mayorHueco, a - st.ultimo); st.ultimo = a; st.bytes += d.length; });
        });
        q.on("error", () => { fallidos++; });
        setTimeout(() => q.destroy(), segundos * 1000);
    }
    setTimeout(() => {
        const con = porStream.filter((s) => s.bytes > 0);
        const orden = (f) => con.map(f).sort((a, b) => a - b); const p = (v, q) => (v.length ? v[Math.min(v.length - 1, Math.floor(v.length * q))] : null);
        const kbps = orden((s) => Math.round((s.bytes * 8) / segundos / 1000)), arranque = orden((s) => s.primero), hueco = orden((s) => s.mayorHueco);
        console.log(JSON.stringify({ pedidos: cuantos, abiertos, fallidos, conVideo: con.length, kbps: { min: kbps[0], mediana: p(kbps, 0.5) }, arranqueMs: { mediana: p(arranque, 0.5), p95: p(arranque, 0.95) }, mayorHuecoMs: { mediana: p(hueco, 0.5), p95: p(hueco, 0.95), max: hueco[hueco.length - 1] } }));
        process.exit(0);
    }, segundos * 1000 + 1500);
}

const modo = process.argv[2];
if (modo === "preparar") preparar().catch((e) => { console.error(e.message); process.exit(1); });
else if (modo === "grabadores") {
    const ruta = process.env.CARGA_DAV; const dav = ruta && fs.existsSync(ruta) ? fs.readFileSync(ruta) : null;
    const seg = Number(process.env.CARGA_DAV_SEG) || 12; const bytesPorSeg = dav ? dav.length / seg : 0;
    console.log(`${GRABADORES} grabadores, ${SUBS} conexiones de video cada uno, ${EVENTOS_MIN} eventos/min cada uno${dav ? `, video de ${Math.round((bytesPorSeg * 8) / 1000)} kbps` : ", SIN video"}`);
    for (let i = 0; i < GRABADORES; i++) setTimeout(() => grabador(i, dav, bytesPorSeg), i * 150);
} else if (modo === "mirar") mirar(Number(process.argv[3]) || 10, Number(process.argv[4]) || 30);
else if (modo === "sumidero") {
    let n = 0, desde = Date.now();
    http.createServer((q, r) => { q.resume(); q.on("end", () => { n++; r.end("{}"); }); }).listen(SUMIDERO, "127.0.0.1");
    setInterval(() => { console.log(`eventos recibidos: ${n} (${(n / ((Date.now() - desde) / 60000)).toFixed(0)}/min)`); }, 10000);
} else { console.log("uso: carga-p2p.js preparar | grabadores | mirar <cuántos> [segundos] | sumidero"); process.exit(1); }
