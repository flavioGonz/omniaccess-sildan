/** ¿La web del equipo contesta? (lib/equipo-responde, 2/12). Contra servidores de verdad en este equipo. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import net from "net";
import { MOTIVO_COLGADA, MOTIVO_SIN_RED, olvidarRespuesta, respondeWeb } from "@/lib/equipo-responde";

const escuchar = (s: net.Server) => new Promise<number>((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as net.AddressInfo).port)));

test("una cámara sana contesta 401 sin clave: eso es contestar", async () => {
    olvidarRespuesta();
    const s = http.createServer((_q, res) => { res.statusCode = 401; res.end(); }); const p = await escuchar(s);
    assert.deepEqual(await respondeWeb(`127.0.0.1:${p}`, null, 800), { ok: true });
    s.close();
});
test("la web colgada: acepta la conexión y no contesta nunca — se sabe en lo que dura la espera, no en veinte segundos", async () => {
    olvidarRespuesta();
    const abiertos: net.Socket[] = [];
    const s = net.createServer((c) => { abiertos.push(c); }); const p = await escuchar(s);
    const t0 = Date.now();
    const r = await respondeWeb(`127.0.0.1:${p}`, null, 300);
    assert.deepEqual(r, { ok: false, motivo: MOTIVO_COLGADA, colgada: true });
    assert.ok(Date.now() - t0 < 1500);
    // Y se recuerda: la segunda lectura del calibrador no vuelve a esperar.
    const t1 = Date.now();
    assert.equal((await respondeWeb(`127.0.0.1:${p}`, null, 300)).ok, false);
    assert.ok(Date.now() - t1 < 100, "la segunda vez no espera");
    for (const c of abiertos) c.destroy(); s.close();
});
test("sin nadie en ese puerto: no es la web colgada, es que no se llega", async () => {
    olvidarRespuesta();
    const s = net.createServer(); const p = await escuchar(s); await new Promise((ok) => s.close(ok));
    assert.deepEqual(await respondeWeb(`127.0.0.1:${p}`, null, 500), { ok: false, motivo: MOTIVO_SIN_RED, colgada: false });
});
test("olvidar deja preguntar de nuevo (la reiniciaron y ya anda)", async () => {
    olvidarRespuesta();
    const s0 = net.createServer(); const p = await escuchar(s0); await new Promise((ok) => s0.close(ok));
    assert.equal((await respondeWeb(`127.0.0.1:${p}`, null, 300)).ok, false);
    const s = http.createServer((_q, res) => { res.statusCode = 401; res.end(); }); await new Promise<void>((ok) => s.listen(p, "127.0.0.1", () => ok()));
    assert.equal((await respondeWeb(`127.0.0.1:${p}`, null, 300)).ok, false, "todavía se acuerda");
    olvidarRespuesta("127.0.0.1");
    assert.equal((await respondeWeb(`127.0.0.1:${p}`, null, 300)).ok, true);
    s.close();
});

// ── Un equipo en duda (3/12): digest-auth no vuelve a esperarlo el tiempo entero ──
import { anotarSinRespuesta, esSinRespuesta, olvidarDudas, sigueSinContestar } from "@/lib/equipo-responde";

test("a un equipo sano no se le pregunta nada", async () => {
    olvidarDudas(); olvidarRespuesta();
    let pedidos = 0;
    const s = http.createServer((_q, res) => { pedidos++; res.statusCode = 401; res.end(); }); const p = await escuchar(s);
    assert.equal(await sigueSinContestar(`127.0.0.1:${p}`, 300), null);
    assert.equal(pedidos, 0, "sin duda previa no hay pregunta");
    s.close();
});
test("en duda y colgado: el pedido falla en lo que dura la pregunta corta, con el motivo", async () => {
    olvidarDudas(); olvidarRespuesta();
    const abiertos: net.Socket[] = [];
    const s = net.createServer((c) => { abiertos.push(c); }); const p = await escuchar(s);
    anotarSinRespuesta(`127.0.0.1:${p}`);
    const t0 = Date.now();
    assert.equal(await sigueSinContestar(`127.0.0.1:${p}`, 300), MOTIVO_COLGADA);
    assert.ok(Date.now() - t0 < 1500);
    // El siguiente pedido, dentro del recuerdo, ni espera.
    const t1 = Date.now(); assert.equal(await sigueSinContestar(`127.0.0.1:${p}`, 300), MOTIVO_COLGADA); assert.ok(Date.now() - t1 < 100);
    for (const c of abiertos) c.destroy(); s.close();
});
test("en duda pero ya contesta (la reiniciaron): sale de la duda y no se le pregunta más", async () => {
    olvidarDudas(); olvidarRespuesta();
    let pedidos = 0;
    const s = http.createServer((_q, res) => { pedidos++; res.statusCode = 401; res.end(); }); const p = await escuchar(s);
    anotarSinRespuesta(`127.0.0.1:${p}`);
    assert.equal(await sigueSinContestar(`127.0.0.1:${p}`, 500), null);
    assert.equal(pedidos, 1);
    olvidarRespuesta();
    assert.equal(await sigueSinContestar(`127.0.0.1:${p}`, 500), null);
    assert.equal(pedidos, 1, "ya no está en duda: no hubo otra pregunta");
    s.close();
});
test("sólo cuenta como «no contestó» el fallo de la red, no una respuesta con error", () => {
    assert.equal(esSinRespuesta({ code: "ECONNABORTED", message: "timeout of 20000ms exceeded" }), true);
    assert.equal(esSinRespuesta({ code: "ECONNREFUSED" }), true);
    assert.equal(esSinRespuesta({ message: "socket hang up" }), true);
    assert.equal(esSinRespuesta({ response: { status: 401 }, message: "Request failed with status code 401" }), false);
    assert.equal(esSinRespuesta({ response: { status: 500 } }), false);
    assert.equal(esSinRespuesta(new Error("el equipo rechazó la clave")), false);
    assert.equal(esSinRespuesta(null), false);
});
