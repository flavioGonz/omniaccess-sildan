/** La web de un equipo dentro de OmniAccess: las reglas y el intermediario contra una cámara de mentira (30/11). */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import zlib from "node:zlib";
import {
    CLAVE_DE_RELLENO, claveDeSesion, conGuion, conUsuarioDelEquipo, cookiesParaElEquipo, encabezadosDeIda, encabezadosDeVuelta, esRutaDeWebEquipo,
    guionDeIngreso, ingresoAceptado, leerDesafio, reescribirIngreso, soloMira,
} from "@/lib/web-equipo-reglas";
import { pausaDeIngreso, pedirAlEquipo, entradaDeLaWeb, levantarPausa, type EquipoWeb } from "@/lib/web-equipo";

const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const CLAVE = "Clave-De-Prueba-9", USUARIO = "admin";

test("el resumen de la clave es el que arma la web de la cámara (encodePwd), en sus dos variantes", () => {
    // Irreversible: sha(usuario + sal + clave), sha(eso + desafío), y sha otra vez hasta completar las iteraciones.
    let e = sha(sha(USUARIO + "SAL" + CLAVE) + "DESAFIO"); for (let i = 2; i < 100; i++) e = sha(e);
    assert.equal(claveDeSesion(CLAVE, USUARIO, { challenge: "DESAFIO", salt: "SAL", iterations: 100, irreversible: true }), e);
    // La vieja: sha(clave) + desafío, y sha de eso iteraciones − 1 veces.
    let v = sha(CLAVE) + "DESAFIO"; for (let i = 1; i < 100; i++) v = sha(v);
    assert.equal(claveDeSesion(CLAVE, USUARIO, { challenge: "DESAFIO", salt: "", iterations: 100, irreversible: false }), v);
    assert.notEqual(e, v);
});

test("el desafío se lee de la respuesta del equipo; si falta algo no hay ingreso", () => {
    const xml = `<SessionLoginCap version="2.0"><sessionID>abc123</sessionID><challenge>ch</challenge><iterations>100</iterations><isIrreversible>true</isIrreversible><salt>s4l</salt><sessionIDVersion>2</sessionIDVersion></SessionLoginCap>`;
    assert.deepEqual(leerDesafio(xml), { sessionID: "abc123", challenge: "ch", iterations: 100, salt: "s4l", irreversible: true });
    assert.equal(leerDesafio("<html>401</html>"), null);
    assert.equal(leerDesafio(xml.replace("<iterations>100</iterations>", "<iterations>muchas</iterations>")), null);
});

test("el ingreso se reescribe con el usuario del equipo y el resumen de verdad; lo demás queda como lo armó la cámara", () => {
    const cuerpo = `<SessionLogin><userName>cualquiera</userName><password>relleno</password><sessionID>abc</sessionID><isSessionIDValidLongTerm>false</isSessionIDValidLongTerm><sessionIDVersion>2</sessionIDVersion><isNeedSessionTag>true</isNeedSessionTag></SessionLogin>`;
    const r = reescribirIngreso(cuerpo, "admin", "f00d")!;
    assert.match(r, /<userName>admin<\/userName><password>f00d<\/password><sessionID>abc<\/sessionID>/);
    assert.match(r, /<isNeedSessionTag>true<\/isNeedSessionTag>/);
    assert.ok(!r.includes("relleno") && !r.includes("cualquiera"));
    // Un usuario con caracteres de XML no rompe el cuerpo.
    assert.match(reescribirIngreso(cuerpo, "a<b&c", "x")!, /<userName>a&lt;b&amp;c<\/userName>/);
    // Algo que no es un ingreso no se toca ni se manda.
    assert.equal(reescribirIngreso("<Otra><password>x</password></Otra>", "admin", "x"), null);
});

test("el equipo contesta 200 también cuando rechaza: se mira el cuerpo", () => {
    assert.equal(ingresoAceptado(200, "<SessionLogin><statusValue>200</statusValue><statusString>OK</statusString></SessionLogin>"), true);
    assert.equal(ingresoAceptado(200, "<SessionLogin><statusValue>401</statusValue><statusString>Unauthorized</statusString></SessionLogin>"), false);
    assert.equal(ingresoAceptado(401, "<ResponseStatus><statusString>Unauthorized</statusString></ResponseStatus>"), false);
});

test("el desafío se pide con el usuario del equipo, escriba lo que escriba el navegador", () => {
    assert.equal(conUsuarioDelEquipo("/ISAPI/Security/sessionLogin/capabilities?username=otro&random=77", "admin"), "/ISAPI/Security/sessionLogin/capabilities?username=admin&random=77");
    assert.equal(conUsuarioDelEquipo("/ISAPI/Security/sessionLogin/capabilities", "admin"), "/ISAPI/Security/sessionLogin/capabilities?username=admin");
});

test("la sesión del panel nunca viaja al equipo", () => {
    assert.equal(cookiesParaElEquipo("session=eyJ.secreto; WebSession_ab12=xyz; language=es; omni_web_equipo=pase; guardia=g"), "WebSession_ab12=xyz; language=es");
    const ida = encabezadosDeIda({ cookie: "session=s; WebSession=w", authorization: "Bearer x", "x-forwarded-for": "1.2.3.4", accept: "*/*", sessiontag: "T", origin: "https://omniaccess.ejemplo" }, "http://10.0.0.5", "/doc/index.html");
    assert.deepEqual(ida, { accept: "*/*", sessiontag: "T", "accept-encoding": "gzip", cookie: "WebSession=w", origin: "http://10.0.0.5", referer: "http://10.0.0.5/doc/index.html" });
});

test("de vuelta: se saca lo que prohíbe embeber y el pedido de clave del navegador; la cookie queda sin dominio ajeno", () => {
    const v = encabezadosDeVuelta({ "x-frame-options": "SAMEORIGIN", "content-security-policy": "frame-ancestors 'none'", "www-authenticate": "Digest realm=x", "content-type": "text/html", "set-cookie": ["WebSession_1=a; Path=/; Domain=10.0.0.5; Secure; HttpOnly"], location: "http://10.0.0.5/doc/page/login.asp", connection: "close" });
    assert.deepEqual(v, [["content-type", "text/html"], ["set-cookie", "WebSession_1=a; Path=/; HttpOnly"], ["location", "/doc/page/login.asp"]]);
});

test("en un equipo de sólo lectura la web se mira y se entra, no se cambia", () => {
    assert.equal(soloMira("GET", "/ISAPI/Image/channels/1"), true);
    assert.equal(soloMira("POST", "/ISAPI/Security/sessionLogin?timeStamp=1"), true);
    assert.equal(soloMira("PUT", "/ISAPI/Security/sessionHeartbeat"), true);
    assert.equal(soloMira("PUT", "/ISAPI/Security/sessionLogout"), true);
    assert.equal(soloMira("PUT", "/ISAPI/Image/channels/1"), false);
    assert.equal(soloMira("PUT", "/ISAPI/Security/users/1"), false);
    assert.equal(soloMira("DELETE", "/ISAPI/Traffic/channels/1/licensePlateAuditData"), false);
    assert.equal(soloMira("POST", "/ISAPI/System/reboot"), false);
});

test("sólo los caminos de la web del equipo se reenvían", () => {
    for (const c of ["/doc/index.html", "/ISAPI/System/deviceInfo", "/SDK/webLanguage", "/PSIA/System"]) assert.equal(esRutaDeWebEquipo(c), true, c);
    for (const c of ["/admin/devices", "/api/devices", "/docs", "/", "/login", "/_next/static/x.js"]) assert.equal(esRutaDeWebEquipo(c), false, c);
});

test("el guion de ingreso es JavaScript válido, lleva el usuario y la clave de relleno, y nunca la del equipo", () => {
    const g = guionDeIngreso('adm"in</script>');
    const js = g.replace(/^<script>/, "").replace(/<\/script>$/, "");
    assert.doesNotThrow(() => new Function(js));
    assert.ok(js.includes(JSON.stringify(CLAVE_DE_RELLENO)));
    assert.ok(js.includes("adm\\\"in\\u003c/script>"), "el usuario va como literal, con el «<» escapado");
    assert.equal((g.match(/<\/script>/g) || []).length, 1, "un usuario raro no puede cerrar el guion antes de tiempo");
    assert.match(conGuion("<html><body><p>hola</p></body></html>", "<script>1</script>"), /<p>hola<\/p><script>1<\/script><\/body>/);
    assert.equal(conGuion("<p>sin cierre</p>", "<script>1</script>"), "<p>sin cierre</p><script>1</script>");
});

// ── El intermediario, contra una cámara de mentira ──────────────────────────────────────────
type Visto = { metodo: string; ruta: string; cookie: string; cuerpo: string; aceptaGzip: boolean };
async function camaraDeMentira(clave = CLAVE) {
    const vistos: Visto[] = []; let n = 0;
    const desafios = new Map<string, { challenge: string; salt: string }>();
    const srv = http.createServer((q, res) => {
        const partes: Buffer[] = [];
        q.on("data", (c) => partes.push(c));
        q.on("end", () => {
            const cuerpo = Buffer.concat(partes).toString("utf8"), ruta = q.url || "/";
            vistos.push({ metodo: q.method || "", ruta, cookie: String(q.headers.cookie || ""), cuerpo, aceptaGzip: /gzip/.test(String(q.headers["accept-encoding"] || "")) });
            if (ruta === "/") { res.setHeader("content-type", "text/html"); return res.end(`<html><script>window.location.href = "/doc/index.html?t=1";</script></html>`); }
            if (ruta.startsWith("/doc/index.html")) { res.setHeader("content-type", "text/html"); res.setHeader("x-frame-options", "SAMEORIGIN"); return res.end("<html><body><div id=app></div></body></html>"); }
            if (ruta.startsWith("/doc/app.js")) {
                // Como las cámaras de verdad: los guiones sólo salen comprimidos.
                if (!/gzip/.test(String(q.headers["accept-encoding"] || ""))) { res.statusCode = 404; return res.end(); }
                res.setHeader("content-type", "application/javascript"); res.setHeader("content-encoding", "gzip"); return res.end(zlib.gzipSync("console.log('camara')"));
            }
            if (ruta.startsWith("/ISAPI/Security/sessionLogin/capabilities")) {
                const id = `s${++n}`, d = { challenge: `c${n}`, salt: "s4l" }; desafios.set(id, d);
                const usuario = new URL(ruta, "http://x").searchParams.get("username");
                res.setHeader("content-type", "application/xml");
                return res.end(`<SessionLoginCap><sessionID>${id}</sessionID><challenge>${d.challenge}</challenge><iterations>100</iterations><isIrreversible>true</isIrreversible><salt>${usuario === USUARIO ? d.salt : "otra"}</salt><sessionIDVersion>2</sessionIDVersion></SessionLoginCap>`);
            }
            if (ruta.startsWith("/ISAPI/Security/sessionLogin")) {
                const id = (cuerpo.match(/<sessionID>([^<]+)/) || [])[1] || "", d = desafios.get(id);
                const bien = !!d && (cuerpo.match(/<password>([^<]+)/) || [])[1] === claveDeSesion(clave, USUARIO, { ...d, iterations: 100, irreversible: true }) && /<userName>admin<\/userName>/.test(cuerpo);
                res.setHeader("content-type", "application/xml");
                if (!bien) { res.statusCode = 401; return res.end("<SessionLogin><statusValue>401</statusValue><statusString>Unauthorized</statusString></SessionLogin>"); }
                res.setHeader("set-cookie", "WebSession_1=abc; Path=/; HttpOnly");
                return res.end("<SessionLogin><statusValue>200</statusValue><statusString>OK</statusString><sessionTag>T1</sessionTag></SessionLogin>");
            }
            res.setHeader("content-type", "application/xml"); res.end("<ok/>");
        });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const equipo: EquipoWeb = { id: `e${Math.random()}`, name: "Cámara de mentira", ip: "127.0.0.1", httpPort: (srv.address() as { port: number }).port, username: USUARIO, password: CLAVE };
    return { equipo, vistos, cerrar: () => new Promise<void>((ok) => srv.close(() => ok())) };
}
const cuerpoDe = async (c: Buffer | NodeJS.ReadableStream) => { if (Buffer.isBuffer(c)) return c; const p: Buffer[] = []; for await (const x of c) p.push(x as Buffer); return Buffer.concat(p); };
const INGRESO = (sesion: string) => Buffer.from(`<SessionLogin><userName>quien sea</userName><password>${CLAVE_DE_RELLENO}</password><sessionID>${sesion}</sessionID><sessionIDVersion>2</sessionIDVersion></SessionLogin>`);

test("intermediario: el ingreso sale con la clave guardada aunque el navegador mande la de relleno", async () => {
    const c = await camaraDeMentira();
    try {
        assert.equal(await entradaDeLaWeb(c.equipo), "/doc/index.html");
        const d = await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/ISAPI/Security/sessionLogin/capabilities?username=quien+sea", encabezados: { cookie: "session=PANEL" }, cuerpo: null });
        const sesion = leerDesafio((await cuerpoDe(d.cuerpo)).toString())!.sessionID;
        const r = await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin?timeStamp=1", encabezados: { "content-type": "application/xml", cookie: "session=PANEL" }, cuerpo: INGRESO(sesion) });
        assert.equal(r.status, 200);
        assert.match((await cuerpoDe(r.cuerpo)).toString(), /<statusString>OK/);
        assert.ok(r.encabezados.some(([k, v]) => k === "set-cookie" && v.startsWith("WebSession_1=abc")));
        const ingreso = c.vistos.find((v) => v.metodo === "POST")!;
        assert.ok(!ingreso.cuerpo.includes(CLAVE_DE_RELLENO) && !ingreso.cuerpo.includes(CLAVE), "al equipo le llega el resumen, ni la de relleno ni la clave en claro");
        assert.ok(c.vistos.every((v) => !v.cookie.includes("PANEL")), "la sesión del panel no llegó al equipo");
        assert.equal(pausaDeIngreso(c.equipo.id), null);
    } finally { await c.cerrar(); }
});

test("intermediario: si el equipo rechaza, no se vuelve a intentar hasta que una persona lo decida", async () => {
    const c = await camaraDeMentira("otra-clave-en-el-equipo");
    try {
        const pedirDesafio = async () => leerDesafio((await cuerpoDe((await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/ISAPI/Security/sessionLogin/capabilities?username=x", encabezados: {}, cuerpo: null })).cuerpo)).toString())!.sessionID;
        const r1 = await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin?timeStamp=1", encabezados: {}, cuerpo: INGRESO(await pedirDesafio()) });
        assert.equal(r1.status, 401);
        assert.ok(pausaDeIngreso(c.equipo.id));
        // El segundo intento NO llega al equipo: es el que lo bloquearía.
        const antes = c.vistos.filter((v) => v.metodo === "POST").length;
        const r2 = await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin?timeStamp=2", encabezados: {}, cuerpo: INGRESO(await pedirDesafio()) });
        assert.equal(r2.status, 423);
        assert.equal(c.vistos.filter((v) => v.metodo === "POST").length, antes);
        levantarPausa(c.equipo.id);
        assert.equal(pausaDeIngreso(c.equipo.id), null);
    } finally { await c.cerrar(); }
});

test("intermediario: un ingreso sin su desafío no se manda (sería un intento fallido seguro)", async () => {
    const c = await camaraDeMentira();
    try {
        const r = await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin?timeStamp=1", encabezados: {}, cuerpo: INGRESO("inventada") });
        assert.equal(r.status, 409);
        assert.equal(c.vistos.length, 0);
        // Y un desafío no sirve dos veces.
        const d = leerDesafio((await cuerpoDe((await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/ISAPI/Security/sessionLogin/capabilities?username=x", encabezados: {}, cuerpo: null })).cuerpo)).toString())!.sessionID;
        assert.equal((await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin", encabezados: {}, cuerpo: INGRESO(d) })).status, 200);
        assert.equal((await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin", encabezados: {}, cuerpo: INGRESO(d) })).status, 409);
    } finally { await c.cerrar(); }
});

test("intermediario: la página de entrada lleva el guion y pierde la prohibición de embeber; los guiones pasan comprimidos tal cual", async () => {
    const c = await camaraDeMentira();
    try {
        const p = await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/doc/index.html?t=1", encabezados: { "accept-encoding": "gzip, br" }, cuerpo: null });
        const html = (await cuerpoDe(p.cuerpo)).toString();
        assert.match(html, /__omniIngreso/);
        assert.ok(!p.encabezados.some(([k]) => k.toLowerCase() === "x-frame-options"));
        assert.ok(!html.includes(CLAVE), "la clave del equipo no está en la página");
        // Sin que el navegador pida gzip, se pide igual: sin eso la cámara contesta 404.
        const js = await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/doc/app.js?v=1", encabezados: {}, cuerpo: null });
        assert.equal(js.status, 200);
        assert.ok(js.encabezados.some(([k, v]) => k === "content-encoding" && v === "gzip"));
        assert.equal(zlib.gunzipSync(await cuerpoDe(js.cuerpo)).toString(), "console.log('camara')");
    } finally { await c.cerrar(); }
});

test("intermediario: un equipo de sólo lectura se mira y se entra, pero un cambio no sale de OmniAccess", async () => {
    const c = await camaraDeMentira();
    const antes = process.env.OMNI_EQUIPOS_SOLO_LECTURA;
    process.env.OMNI_EQUIPOS_SOLO_LECTURA = "127.0.0.0/8";
    try {
        assert.equal((await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/ISAPI/Image/channels/1", encabezados: {}, cuerpo: null })).status, 200);
        const r = await pedirAlEquipo(c.equipo, { metodo: "PUT", ruta: "/ISAPI/Image/channels/1", encabezados: {}, cuerpo: Buffer.from("<x/>") });
        assert.equal(r.status, 403);
        assert.match((await cuerpoDe(r.cuerpo)).toString(), /solo lectura/);
        assert.ok(!c.vistos.some((v) => v.metodo === "PUT"), "el cambio no llegó al equipo");
        assert.equal((await pedirAlEquipo(c.equipo, { metodo: "PUT", ruta: "/ISAPI/Security/sessionHeartbeat", encabezados: {}, cuerpo: null })).status, 200);
    } finally { if (antes == null) delete process.env.OMNI_EQUIPOS_SOLO_LECTURA; else process.env.OMNI_EQUIPOS_SOLO_LECTURA = antes; await c.cerrar(); }
});

test("intermediario: un equipo que no contesta vuelve como error que se entiende, no como excepción", async () => {
    const r = await pedirAlEquipo({ id: "x", name: "apagada", ip: "127.0.0.1", httpPort: 1, username: "admin", password: "x" }, { metodo: "GET", ruta: "/doc/index.html", encabezados: {}, cuerpo: null });
    assert.equal(r.status, 502);
    assert.match((await cuerpoDe(r.cuerpo)).toString(), /No se pudo hablar con el equipo/);
});

// ── Lo que salió de la primera prueba de Nico: decir por qué no entra, y poder ingresar a mano ──
import { motivoDelRechazo } from "@/lib/web-equipo";

test("el porqué del rechazo sale de lo que cuenta el propio equipo", () => {
    assert.equal(motivoDelRechazo(401, "<SessionLogin><statusValue>401</statusValue><lockStatus>unlock</lockStatus><retryLoginTime>4</retryLoginTime></SessionLogin>"),
        "no aceptó el usuario y la clave guardados; le quedan 4 intentos antes de bloquear al usuario");
    assert.equal(motivoDelRechazo(401, "<x><retryLoginTime>1</retryLoginTime></x>"), "no aceptó el usuario y la clave guardados; le queda 1 intento antes de bloquear al usuario");
    assert.equal(motivoDelRechazo(401, "<SessionLogin><lockStatus>lock</lockStatus><unlockTime>1500</unlockTime></SessionLogin>"), "el equipo tiene bloqueado al usuario por 25 min");
    assert.equal(motivoDelRechazo(401, ""), "no aceptó el usuario y la clave guardados");
    assert.equal(motivoDelRechazo(503, ""), "no aceptó el usuario y la clave guardados (respondió 503)");
});

test("el guion le cuenta a la pantalla cómo va el ingreso, sólo a su propio sitio", () => {
    const js = guionDeIngreso("admin");
    for (const palabra of ["ingresando", "adentro", "rechazado"]) assert.ok(js.includes(`"${palabra}"`), palabra);
    assert.ok(js.includes("postMessage") && js.includes("location.origin"), "el mensaje va sólo al sitio que contiene el marco");
});

test("ingreso a mano: el intermediario no toca el ingreso ni la página", async () => {
    const c = await camaraDeMentira();
    try {
        const p = await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/doc/index.html", encabezados: {}, cuerpo: null }, { manual: true });
        assert.ok(!(await cuerpoDe(p.cuerpo)).toString().includes("__omniIngreso"), "sin guion: el formulario lo completa la persona");
        // El desafío se pide con el usuario que escribió la persona, y el ingreso viaja como lo armó su navegador.
        const d = await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/ISAPI/Security/sessionLogin/capabilities?username=admin", encabezados: {}, cuerpo: null }, { manual: true });
        const des = leerDesafio((await cuerpoDe(d.cuerpo)).toString())!;
        const resumen = claveDeSesion(CLAVE, USUARIO, des);
        const cuerpo = Buffer.from(`<SessionLogin><userName>admin</userName><password>${resumen}</password><sessionID>${des.sessionID}</sessionID></SessionLogin>`);
        const r = await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin?timeStamp=1", encabezados: {}, cuerpo }, { manual: true });
        assert.equal(r.status, 200);
        assert.equal(c.vistos.find((v) => v.metodo === "POST")!.cuerpo, cuerpo.toString(), "llegó al equipo sin tocar");
        // Y una clave mal escrita a mano no deja a OmniAccess en pausa: el intento fue de la persona.
        const d2 = leerDesafio((await cuerpoDe((await pedirAlEquipo(c.equipo, { metodo: "GET", ruta: "/ISAPI/Security/sessionLogin/capabilities?username=admin", encabezados: {}, cuerpo: null }, { manual: true })).cuerpo)).toString())!;
        const mal = await pedirAlEquipo(c.equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin", encabezados: {}, cuerpo: Buffer.from(`<SessionLogin><userName>admin</userName><password>mal</password><sessionID>${d2.sessionID}</sessionID></SessionLogin>`) }, { manual: true });
        assert.equal(mal.status, 401);
        assert.equal(pausaDeIngreso(c.equipo.id), null);
    } finally { await c.cerrar(); }
});

// ───────── Los datos de acceso web: puerto, usuario y clave recordados por equipo ─────────
import { resolverAcceso, leerCambio, loPropio, paraLaFicha } from "@/lib/web-equipo-reglas";

const FICHA = { ip: "10.0.0.9", httpPort: null, username: "admin", password: "la-de-la-ficha" };

test("acceso web: sin datos propios se entra con los de la ficha, y el puerto es el 80", () => {
    const r = resolverAcceso(FICHA, null);
    assert.deepEqual([r.puerto, r.usuario, r.clave], [80, "admin", "la-de-la-ficha"]);
    assert.deepEqual(r.datos.propio, { puerto: false, usuario: false, clave: false });
    assert.equal(r.datos.hayClave, true);
});

test("acceso web: lo propio gana, dato por dato, y lo que falta sale de la ficha", () => {
    const r = resolverAcceso({ ...FICHA, httpPort: 8080 }, { puerto: 8443, usuario: null, clave: "la-de-la-web", aFicha: true });
    assert.deepEqual([r.puerto, r.usuario, r.clave], [8443, "admin", "la-de-la-web"]);
    assert.deepEqual(r.datos.propio, { puerto: true, usuario: false, clave: true });
    assert.deepEqual([r.datos.puertoFicha, r.datos.usuarioFicha, r.datos.aFicha], [8080, "admin", true]);
});

test("acceso web: lo que se le cuenta a la pantalla no lleva la clave", () => {
    const r = resolverAcceso(FICHA, { clave: "la-de-la-web" });
    const texto = JSON.stringify(r.datos);
    assert.ok(!texto.includes("la-de-la-web") && !texto.includes("la-de-la-ficha"));
    assert.equal(resolverAcceso({ ip: "10.0.0.9" }, null).datos.hayClave, false, "sin clave en ningún lado, se dice");
});

test("acceso web: el puerto se valida, y una clave vacía no pisa la guardada", () => {
    assert.deepEqual(leerCambio({ puerto: "8081", usuario: "  operador ", clave: "", aFicha: true }), { puerto: 8081, usuario: "operador", aFicha: true });
    assert.deepEqual(leerCambio({ puerto: "", usuario: "" }), { puerto: null, usuario: null }, "vacío: vuelve al de la ficha");
    for (const mal of [0, 65536, "80a", 80.5, -1]) assert.throws(() => leerCambio({ puerto: mal }), /puerto/, String(mal));
    assert.throws(() => leerCambio({ usuario: "x".repeat(65) }), /usuario/);
    assert.throws(() => leerCambio({ clave: "x".repeat(129) }), /clave/);
    assert.deepEqual(leerCambio(null), {});
});

test("acceso web: lo que coincide con la ficha no se guarda dos veces", () => {
    assert.deepEqual(loPropio({ httpPort: null, username: "admin" }, { puerto: 80, usuario: "admin", clave: "nueva" }), { puerto: null, usuario: null, clave: "nueva" });
    assert.deepEqual(loPropio({ httpPort: 8080, username: "admin" }, { puerto: 80, usuario: "web" }), { puerto: 80, usuario: "web" });
    assert.deepEqual(loPropio({ httpPort: 8080, username: "admin" }, { aFicha: false }), { aFicha: false }, "lo que no vino no se toca");
});

test("acceso web: a la ficha pasa sólo si se pidió, y sólo lo propio", () => {
    assert.equal(paraLaFicha({ puerto: 8081, clave: "x", aFicha: false }), null);
    assert.equal(paraLaFicha(null), null);
    assert.deepEqual(paraLaFicha({ puerto: 8081, usuario: null, clave: "x", aFicha: true }), { password: "x", httpPort: 8081 });
});

test("acceso web: el intermediario entra por el puerto y con la clave del acceso, no con los de la ficha", async () => {
    const c = await camaraDeMentira();
    try {
        // La ficha apunta a otro puerto y tiene otra clave: con ella no se llega ni se entra.
        const ficha = { ip: c.equipo.ip, httpPort: 1, username: USUARIO, password: "vieja" };
        const r = resolverAcceso(ficha, { puerto: c.equipo.httpPort, clave: CLAVE });
        const equipo: EquipoWeb = { id: "acc-1", name: "con acceso propio", ip: ficha.ip, httpPort: r.puerto, username: r.usuario, password: r.clave };
        const d = await pedirAlEquipo(equipo, { metodo: "GET", ruta: `/ISAPI/Security/sessionLogin/capabilities?username=${USUARIO}`, encabezados: {}, cuerpo: null });
        const des = leerDesafio((await cuerpoDe(d.cuerpo)).toString())!;
        const cuerpo = Buffer.from(`<SessionLogin><userName>${USUARIO}</userName><password>relleno</password><sessionID>${des.sessionID}</sessionID></SessionLogin>`);
        const ok = await pedirAlEquipo(equipo, { metodo: "POST", ruta: "/ISAPI/Security/sessionLogin", encabezados: {}, cuerpo });
        assert.equal(ok.status, 200);
        assert.equal(ok.ingreso, "aceptado", "se avisa que el equipo aceptó: ahí se copian los datos a la ficha si se pidió");
    } finally { await c.cerrar(); }
});

import { entradaOFalla, porQueNoSeLlega } from "@/lib/web-equipo";

test("un puerto donde no atiende nadie se dice, y no se confunde con «contestó»", async () => {
    const c = await camaraDeMentira();
    try {
        assert.equal((await entradaOFalla(c.equipo)).falla, null, "contesta: no hay falla");
        // Un puerto recién liberado: nadie escucha ahí.
        const libre = await new Promise<number>((res) => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
        const r = await entradaOFalla({ ...c.equipo, httpPort: libre });
        assert.equal(r.falla, "nadie atiende en ese puerto");
        assert.equal(r.entrada, "/doc/page/login.asp");
    } finally { await c.cerrar(); }
    assert.equal(porQueNoSeLlega(Object.assign(new Error("x"), { code: "EHOSTUNREACH" })), "no se llega a esa dirección desde este servidor");
    assert.equal(porQueNoSeLlega(new Error("el equipo no contestó a tiempo")), "no contestó a tiempo");
});
