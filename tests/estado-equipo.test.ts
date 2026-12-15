// El filtro «Estado» de Dispositivos y lo que el censo lee para contestarlo (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import { contarEstados, esFiltroEstado, FILTROS_ESTADO, pasaEstado, type DatoEstado } from "../src/lib/estado-equipo";
import { leerP2p, leerTarjeta } from "../src/lib/censo-equipo";

const base: DatoEstado = { clave: "ok", analitica: false, p2p: false, tarjeta: "sin", avisa: false, sinNvr: false };

test("cada filtro mira lo suyo", () => {
    assert.equal(pasaEstado("en-linea", base, { reachable: true }), true);
    assert.equal(pasaEstado("sin-respuesta", base, { reachable: false }), true);
    assert.equal(pasaEstado("clave", { ...base, clave: "rechaza" }, undefined), true);
    assert.equal(pasaEstado("clave", { ...base, clave: "bloqueado" }, undefined), true);
    assert.equal(pasaEstado("clave", { ...base, clave: "sin-respuesta" }, undefined), false); // no contestó: no se sabe si la clave está mal
    assert.equal(pasaEstado("p2p", { ...base, p2p: true }, undefined), true);
    assert.equal(pasaEstado("avisa", { ...base, avisa: true }, undefined), true);
    assert.equal(pasaEstado("analitica", { ...base, analitica: true }, undefined), true);
    assert.equal(pasaEstado("sin-nvr", { ...base, sinNvr: true }, undefined), true);
    assert.equal(pasaEstado("microsd", { ...base, tarjeta: "ok" }, undefined), true);
    assert.equal(pasaEstado("microsd", { ...base, tarjeta: "falla" }, undefined), false);
});

test("lo que no se sabe no pasa ningún filtro: ni sin censar, ni sin muestra de salud, ni apagado", () => {
    const sinCensar: DatoEstado = { clave: null, analitica: null, p2p: null, tarjeta: null, avisa: false, sinNvr: false };
    for (const f of FILTROS_ESTADO) assert.equal(pasaEstado(f.clave, sinCensar, undefined), false, f.clave);
    for (const f of FILTROS_ESTADO) assert.equal(pasaEstado(f.clave, undefined, undefined), false, f.clave);
    assert.equal(pasaEstado("sin-respuesta", base, { reachable: false, apagado: true }), false);
    assert.equal(pasaEstado("clave", { ...base, clave: "rechaza" }, { reachable: null, apagado: true }), false);
    assert.equal(pasaEstado("en-linea", base, { reachable: null }), false);
});

test("conexión, credenciales y estado se excluyen: cada equipo que no contesta cae en uno solo", () => {
    // 15/12: «Sin respuesta» y «Clave incorrecta» marcaban los mismos 22 equipos.
    const cae = (salud: Parameters<typeof pasaEstado>[2], d: DatoEstado = base) => (["en-linea", "sin-respuesta", "clave", "error"] as const).filter((f) => pasaEstado(f, d, salud));
    assert.deepEqual(cae({ reachable: true }), ["en-linea"]);
    assert.deepEqual(cae({ reachable: false, motivo: "sin-red" }), ["sin-respuesta"]);
    assert.deepEqual(cae({ reachable: false }), ["sin-respuesta"]); // no se sabe por qué: hasta saber más, no se llega
    for (const motivo of ["clave", "falta-clave", "bloqueado"]) assert.deepEqual(cae({ reachable: false, motivo }), ["clave"], motivo);
    for (const motivo of ["colgada", "error"]) assert.deepEqual(cae({ reachable: false, motivo }), ["error"], motivo);
    // La salud de ahora le gana al censo viejo, en los dos sentidos.
    assert.deepEqual(cae({ reachable: true }, { ...base, clave: "rechaza" }), ["en-linea"]);
    assert.deepEqual(cae({ reachable: false, motivo: "sin-red" }, { ...base, clave: "rechaza" }), ["sin-respuesta"]);
    assert.deepEqual(cae({ reachable: false, motivo: "clave" }, { ...base, clave: "ok" }), ["clave"]);
});

test("los números del bloque cuentan sobre los equipos dados", () => {
    const datos = { a: { ...base, clave: "rechaza", sinNvr: true }, b: { ...base, avisa: true, p2p: true }, c: base, d: base };
    const n = contarEstados(["a", "b", "c", "d", "no-esta"], datos, { a: { reachable: false, motivo: "clave" }, b: { reachable: true }, c: { reachable: true }, d: { reachable: false, motivo: "sin-red" } });
    assert.deepEqual([n["en-linea"], n["sin-respuesta"], n.clave, n.error, n.p2p, n.avisa, n["sin-nvr"], n.microsd], [2, 1, 1, 0, 1, 1, 1, 0]);
});

test("el filtro de la dirección se valida", () => {
    assert.equal(esFiltroEstado("clave"), true);
    assert.equal(esFiltroEstado("cualquiera"), false);
    assert.equal(esFiltroEstado(null), false);
});

test("P2P: lo dice <enabled> dentro de <EZVIZ>; sin eso no se sabe", () => {
    assert.equal(leerP2p(`<EZVIZ version="2.0"><enabled>true</enabled><registerStatus>true</registerStatus></EZVIZ>`), true);
    assert.equal(leerP2p(`<EZVIZ><enabled>false</enabled></EZVIZ>`), false);
    assert.equal(leerP2p(`<ResponseStatus><statusString>Invalid Operation</statusString></ResponseStatus>`), null);
    assert.equal(leerP2p(""), null);
});

test("tarjeta: sin discos, con uno sano, o con uno que falla", () => {
    assert.equal(leerTarjeta(`<hddList version="2.0"></hddList>`), "sin");
    assert.equal(leerTarjeta(`<hddList><hdd><id>1</id><hddType>SD</hddType><status>ok</status><capacity>121000</capacity></hdd></hddList>`), "ok");
    assert.equal(leerTarjeta(`<hddList><hdd version="1.0"><id>1</id><status>unformatted</status></hdd></hddList>`), "falla");
});
