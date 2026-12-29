// El relleno de lecturas: qué pasadas leyó la cámara y no tienen evento (lib-relleno-lecturas, 29/12).
import test from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pasadasSinEvento, mejorChapa, listaDeCamara, VENTANA_ANTES_MS, CERCA_MS } = require("../lib-relleno-lecturas.js");
import { fraseDelPorque } from "../src/lib/porque-lpr";

const T = Date.parse("2026-12-29T12:00:00Z");
const s = (n: number) => T + n * 1000;
const l = (seg: number, plate: string | null, nueva = true, lista: string | null = null) => ({ picName: `p${seg}`, t: s(seg), plate, nueva, lista });
const ev = (seg: number, ...plates: (string | null)[]) => ({ t: s(seg), plates });
const chapas = (r: { chapa: string; lecturas: number }[]) => r.map((x) => `${x.chapa}×${x.lecturas}`);

test("la lectura que tiene su evento no se toca; la que no, se crea una vez por pasada", () => {
    // La cámara dispara una vez por segundo mientras ve el auto: cuatro lecturas, un evento.
    const r = pasadasSinEvento([l(0, "AAU9032"), l(1, "AAU9032"), l(2, "AAU9032"), l(900, "SBT1234"), l(901, "SBT1234"), l(903, "SBT1234")], [ev(1, "AAU9032")]);
    assert.deepEqual(chapas(r), ["SBT1234×3"]);
    assert.equal(r[0].t, s(900)); // la hora de la primera lectura de la pasada
    assert.equal(r[0].picName, "p900");
});

test("el auto quieto frente a la cámara no abre eventos nuevos: el receptor lo calla hasta diez minutos", () => {
    const quieto = Array.from({ length: 20 }, (_, i) => l(30 + i * 25, "AAU9032")); // ocho minutos de relecturas
    assert.deepEqual(pasadasSinEvento(quieto, [ev(0, "AAU9032")]), []);
    // Y sin ningún evento, veinte relecturas son UNA pasada.
    assert.deepEqual(chapas(pasadasSinEvento(quieto, [])), ["AAU9032×20"]);
    // Pasados los diez minutos sin leerla, es otra pasada.
    const vuelve = [l(0, "AAU9032"), l(VENTANA_ANTES_MS / 1000 + 60, "AAU9032")];
    assert.equal(pasadasSinEvento(vuelve, []).length, 2);
});

test("la misma pasada leída con la chapa un poco distinta no se duplica", () => {
    // El evento quedó con una letra distinta: es la misma pasada.
    assert.deepEqual(pasadasSinEvento([l(0, "SDM1707"), l(1, "SDH1707")], [ev(1, "SDH1707")]), []);
    // Sin evento, las dos lecturas parecidas son una pasada, y queda la que más se leyó.
    assert.deepEqual(chapas(pasadasSinEvento([l(0, "SDM1707"), l(1, "SDH1707"), l(2, "SDH1707")], [])), ["SDH1707×3"]);
});

test("un evento de cualquier chapa a cinco segundos explica la lectura: es la misma pasada leída muy distinto", () => {
    // SDO3995 y 3913995 difieren en tres caracteres: no «se parecen», pero son el mismo auto un segundo después.
    assert.deepEqual(pasadasSinEvento([l(1, "3913995")], [ev(0, "SDO3995")]), []);
    assert.equal(pasadasSinEvento([l(CERCA_MS / 1000 + 2, "3913995")], [ev(0, "SDO3995")]).length, 1);
});

test("lo que la cámara no leyó no se pasa", () => {
    assert.deepEqual(pasadasSinEvento([l(0, null), l(1, "unknown"), l(2, "")], []), []);
});

test("sólo se crean las pasadas que EMPIEZAN en esta tanda; las de antes ya se decidieron", () => {
    // La pasada empezó en la tanda anterior (contexto): no se crea de nuevo aunque siga leyéndose.
    assert.deepEqual(pasadasSinEvento([l(0, "AAU9032", false), l(20, "AAU9032", true)], []), []);
    assert.equal(pasadasSinEvento([l(0, "AAU9032", false), l(20, "SBT1234", true)], []).length, 1);
});

test("de varias lecturas de una pasada queda la que tiene formato de matrícula, y entre iguales la más leída", () => {
    assert.equal(mejorChapa({ SDH1707: 1, "5DH177": 3 }), "SDH1707");
    assert.equal(mejorChapa({ SDH1707: 1, SDM1707: 2 }), "SDM1707");
});

test("la lista de la cámara se traduce como la entiende el motor de decisión", () => {
    assert.deepEqual(["whitelist", "WhiteList", "blacklist", "otherlist", null].map(listaDeCamara), ["blanca", "blanca", "negra", null, null]);
});

test("una recuperada decidida por la regla se explica como cualquiera, con el aviso de que es recuperada", () => {
    const f = fraseDelPorque({ v: 1, regla: "padron", camino: "ANPR", evento: "ALLOW", unica: true, origen: "memoria-camara", picName: "x", lecturas: 3 });
    assert.equal(f.hay, true);
    assert.match(f.avisos[0], /recuperada de la memoria de la cámara/);
    assert.match(f.avisos[0], /3 veces/);
    // Las del guion a mano del 15/12 no tienen regla: siguen diciendo lo de siempre.
    assert.equal(fraseDelPorque({ origen: "memoria-camara", picName: "x", decisionReconstruida: true }).hay, false);
});
