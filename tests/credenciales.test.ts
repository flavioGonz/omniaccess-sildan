/** Quién es quién: la sesión del panel, el guardia y la pantalla no valen una por otra (10/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { SignJWT } from "jose";
import { esSesionDePanel } from "@/lib/sesion-panel";
import { permisosDeSesion } from "@/lib/permisos";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const C = require("../lib-credenciales.js") as {
    leerJwt: (t: unknown, clave?: string) => Record<string, unknown> | null;
    esSesionDePanel: (p: unknown) => boolean;
    cookiesDe: (c: unknown) => Record<string, string>;
    credencialDeCookies: (c: unknown, clave?: string) => { tipo: string; nombre: string } | null;
    esDelPropioEquipo: (req: unknown) => boolean;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { protegerSocket } = require("../lib-socket-acceso.js") as { protegerSocket: (io: unknown, o?: unknown) => { SALA: string; alIdentificar: (f: (s: unknown, c: { tipo: string }) => void) => void } };

const CLAVE = "clave-de-prueba-0123456789abcdef0123456789abcdef";
const firmar = (carga: Record<string, unknown>, o: { clave?: string; vence?: string } = {}) =>
    new SignJWT(carga).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(o.vence || "5m").sign(new TextEncoder().encode(o.clave || CLAVE));

const PANEL = { sub: "u1", role: "ADMIN", name: "Nico" }, PANEL_NUEVA = { tipo: "panel", sub: "u1", role: "OPERATOR", name: "Ana", perms: ["mapa"], pv: 2 };
const GUARDIA = { tipo: "guardia", nombre: "Pérez" }, PANTALLA = { tipo: "pantalla", enlace: "e1", vista: "camaras" }, PASE = { tipo: "web-equipo", d: "x", u: "x" };

test("una sesión del panel dice de quién es y no es de otro tipo", () => {
    assert.ok(esSesionDePanel(PANEL), "las de antes del 10/12, sin tipo");
    assert.ok(esSesionDePanel(PANEL_NUEVA));
    for (const no of [GUARDIA, PANTALLA, PASE, { tipo: "guardia", sub: "u1", role: "ADMIN" }, { role: "ADMIN" }, { sub: "" }, null, undefined, "x", 7]) assert.equal(esSesionDePanel(no), false, JSON.stringify(no));
});

test("la regla es la misma para Next y para los procesos sueltos", () => {
    for (const p of [PANEL, PANEL_NUEVA, GUARDIA, PANTALLA, PASE, { tipo: "panel" }, { sub: "u", tipo: "otra" }, {}, null]) assert.equal(C.esSesionDePanel(p), esSesionDePanel(p), JSON.stringify(p));
});

test("lo que la revisión encontró: una credencial sin permisos adentro recibía los del operador", () => {
    // Por eso no alcanza con la firma: estas tres, tomadas por sesión, daban permisos de sobra.
    for (const p of [GUARDIA, PANTALLA, PASE]) { assert.ok(permisosDeSesion(p as never).length > 5); assert.equal(esSesionDePanel(p), false); }
});

test("leerJwt: firma, vencimiento y nada de «alg» elegido por quien llega", async () => {
    const bueno = await firmar(PANEL);
    assert.equal(C.leerJwt(bueno, CLAVE)?.sub, "u1");
    assert.equal(C.leerJwt(bueno, "otra-clave"), null);
    assert.equal(C.leerJwt(await firmar(PANEL, { clave: "otra-clave-distinta" }), CLAVE), null);
    assert.equal(C.leerJwt(await firmar(PANEL, { vence: "-1m" }), CLAVE), null, "vencido");
    const [h, c] = bueno.split(".");
    assert.equal(C.leerJwt(`${h}.${c}.`, CLAVE), null, "sin firma");
    const sinAlg = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    assert.equal(C.leerJwt(`${sinAlg}.${c}.`, CLAVE), null, "alg none");
    const adulterado = `${h}.${Buffer.from(JSON.stringify({ ...PANEL, role: "ADMIN", sub: "otro", exp: 9999999999 })).toString("base64url")}.${bueno.split(".")[2]}`;
    assert.equal(C.leerJwt(adulterado, CLAVE), null, "contenido cambiado");
    for (const basura of ["", "a.b", "a.b.c", null, undefined, 7, "x".repeat(9000)]) assert.equal(C.leerJwt(basura, CLAVE), null);
    assert.equal(C.leerJwt(bueno, ""), null, "sin clave nadie pasa");
});

test("cada credencial vale sólo en su cookie", async () => {
    const [panel, guardia, pantalla, pase] = await Promise.all([firmar(PANEL), firmar(GUARDIA), firmar(PANTALLA), firmar(PASE)]);
    assert.equal(C.credencialDeCookies(`session=${panel}`, CLAVE)?.tipo, "panel");
    assert.equal(C.credencialDeCookies(`otra=1; guardia=${guardia}`, CLAVE)?.tipo, "guardia");
    assert.equal(C.credencialDeCookies(`pantalla=${pantalla}`, CLAVE)?.tipo, "pantalla");
    // Cruzadas: ninguna vale.
    assert.equal(C.credencialDeCookies(`session=${guardia}`, CLAVE), null);
    assert.equal(C.credencialDeCookies(`session=${pantalla}`, CLAVE), null);
    assert.equal(C.credencialDeCookies(`session=${pase}`, CLAVE), null);
    assert.equal(C.credencialDeCookies(`guardia=${panel}`, CLAVE), null);
    assert.equal(C.credencialDeCookies(`pantalla=${guardia}`, CLAVE), null);
    assert.equal(C.credencialDeCookies(`session=${await firmar(PANEL, { clave: "otra" })}`, CLAVE), null);
    for (const nada of ["", undefined, null, "session=", "session=basura"]) assert.equal(C.credencialDeCookies(nada, CLAVE), null);
    // Con una sesión vencida y un guardia vigente, vale el guardia.
    assert.equal(C.credencialDeCookies(`session=${await firmar(PANEL, { vence: "-1m" })}; guardia=${guardia}`, CLAVE)?.tipo, "guardia");
});

test("«del propio equipo»: directo a 127.0.0.1, no lo que pasó por un proxy", () => {
    const req = (de: string, cabeceras: Record<string, string> = {}) => ({ socket: { remoteAddress: de }, headers: cabeceras });
    assert.ok(C.esDelPropioEquipo(req("127.0.0.1")));
    assert.ok(C.esDelPropioEquipo(req("::1")));
    assert.ok(C.esDelPropioEquipo(req("::ffff:127.0.0.1")));
    assert.equal(C.esDelPropioEquipo(req("192.168.1.50")), false);
    // Next reenvía desde 127.0.0.1 y agrega estos encabezados: eso vino de afuera.
    assert.equal(C.esDelPropioEquipo(req("127.0.0.1", { "x-forwarded-for": "200.1.2.3" })), false);
    assert.equal(C.esDelPropioEquipo(req("127.0.0.1", { "x-forwarded-host": "omniaccess.example" })), false);
    assert.equal(C.esDelPropioEquipo(req("127.0.0.1", { "x-real-ip": "200.1.2.3" })), false);
    assert.equal(C.esDelPropioEquipo({}), false);
});

test("el socket: sin credencial no se escucha ni se es oído; identificarse después alcanza", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Server } = require("socket.io"), { io: cliente } = require("socket.io-client");
    const servidor = http.createServer();
    const io = new Server(servidor, { addTrailingSlash: false });
    const [panel, guardia] = await Promise.all([firmar(PANEL), firmar(GUARDIA)]);
    const acceso = protegerSocket(io, { credencialDe: (c: unknown) => C.credencialDeCookies(c, CLAVE) });
    const oidos: string[] = [], identificados: string[] = [];
    acceso.alIdentificar((_s, cred) => { identificados.push(cred.tipo); });
    io.on("connection", (socket: { data: { cred: { tipo: string } | null }; on: (e: string, f: (d: string) => void) => void }) => {
        socket.on("hablar", (d) => oidos.push(`${socket.data.cred?.tipo}:${d}`));
    });
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    const puerto = (servidor.address() as { port: number }).port;
    type Cliente = { emit: (e: string, d: string) => void; onAny: (f: (e: string) => void) => void; on: (e: string, f: () => void) => void; close: () => void; io: { engine: { transport: { opts: { extraHeaders: Record<string, string> } } } } };
    const conectar = (cookie?: string) => new Promise<{ s: Cliente; visto: string[] }>((ok) => {
        const s: Cliente = cliente(`http://127.0.0.1:${puerto}`, { transports: ["polling"], upgrade: false, extraHeaders: cookie ? { cookie } : {}, reconnection: false });
        const visto: string[] = [];
        s.onAny((ev: string) => visto.push(ev));
        s.on("connect", () => ok({ s, visto }));
    });
    const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
        const anonimo = await conectar(), delPanel = await conectar(`session=${panel}`), deGuardia = await conectar(`guardia=${guardia}`);
        await espera(150);
        io.emit("lectura_lpr", { chapa: "ABC1234" });
        io.emit("webhook_debug", { crudo: true });
        anonimo.s.emit("hablar", "anonimo"); delPanel.s.emit("hablar", "panel"); deGuardia.s.emit("hablar", "guardia");
        await espera(400);
        assert.deepEqual(anonimo.visto, [], "el desconocido no recibe nada");
        assert.deepEqual(delPanel.visto.sort(), ["lectura_lpr", "webhook_debug"]);
        assert.deepEqual(deGuardia.visto, ["lectura_lpr"], "lo de depurar no va a la guardia");
        assert.deepEqual(oidos.sort(), ["guardia:guardia", "panel:panel"], "lo que manda el desconocido no llega");

        // La consola de la garita: abre el socket, DESPUÉS el guardia pone su PIN y el navegador ya manda la cookie.
        anonimo.s.io.engine.transport.opts.extraHeaders = { cookie: `guardia=${guardia}` };
        anonimo.s.emit("hablar", "ya-identificado");
        await espera(400);
        assert.ok(oidos.includes("guardia:ya-identificado"), "el mismo pedido que trae la cookie ya se atiende");
        io.emit("alert_status", { active: true });
        await espera(400);
        assert.deepEqual(anonimo.visto, ["alert_status"]);
        assert.deepEqual(identificados.sort(), ["guardia", "guardia", "panel"], "se avisa una sola vez por socket");
        for (const c of [anonimo, delPanel, deGuardia]) c.s.close();
    } finally { io.close(); servidor.close(); }
});
