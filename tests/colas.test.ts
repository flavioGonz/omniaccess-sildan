import test from "node:test";
import assert from "node:assert/strict";
import { CAIDO_MS, estadoVisible } from "@/lib/operadores-reglas";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const C = require("../lib-colas.js");

// 14/12/2026: el reparto a operadores (etapa 3).
const t = Date.parse("2026-12-14T23:00:00Z");

test("el vigía y la web dan por desconectado a un operador con el mismo criterio", () => {
    assert.equal(C.CAIDO_MS, CAIDO_MS);
    for (const estado of ["DISPONIBLE", "PAUSA", "FUERA"]) for (const hace of [1000, CAIDO_MS - 1, CAIDO_MS + 1]) {
        const f = { estado, latido: new Date(t - hace) };
        assert.equal(C.visible(f, t), estadoVisible(f, t));
    }
});

test("de fábrica reparte y avisa (los eventos no pueden quedar sin dueño); un administrador los apaga", () => {
    assert.deepEqual(C.ajustesDe({}), { reparto: true, escalar: true, desde: null, reofrecerMs: 60_000, escalarMs: 180_000 });
    assert.equal(C.ajustesDe({ CASOS_REPARTO: "manual" }).reparto, false);
    assert.equal(C.ajustesDe({ CASOS_REPARTO: "auto" }).reparto, true);
    assert.equal(C.ajustesDe({ CASOS_ESCALAR: "false" }).escalar, false);
    assert.equal(C.ajustesDe({ CASOS_DESDE: "2026-12-14T23:00:00.000Z" }).desde, t);
    assert.equal(C.ajustesDe({ CASOS_REOFRECER_SEG: "1" }).reofrecerMs, 15_000);
    assert.equal(C.ajustesDe({ CASOS_ESCALAR_MIN: "abc" }).escalarMs, 180_000);
});

test("se le asigna al disponible con menos carga; a igual carga, al que hace más que no recibe", () => {
    assert.equal(C.elegirOperador([{ operador: "ana", casos: 5 }, { operador: "beto", casos: 2 }]), "beto");
    assert.equal(C.elegirOperador([{ operador: "ana", casos: 2, ultima: 100 }, { operador: "beto", casos: 2, ultima: 50 }]), "beto");
    assert.equal(C.elegirOperador([{ operador: "beto", casos: 2 }, { operador: "ana", casos: 2 }]), "ana");
    assert.equal(C.elegirOperador([{ operador: "ana", casos: 0 }], ["ana"]), null);
    assert.equal(C.elegirOperador([]), null);
});

test("se reofrece lo que el reparto asignó y nadie abrió; lo tomado a mano o ya visto, no", () => {
    const viejo = new Date(t - 90_000), nuevo = new Date(t - 20_000);
    assert.equal(C.debeReofrecer({ auto: true, visto: null, desde: viejo }, t, 60_000), true);
    assert.equal(C.debeReofrecer({ auto: true, visto: null, desde: nuevo }, t, 60_000), false);
    assert.equal(C.debeReofrecer({ auto: true, visto: new Date(t - 80_000), desde: viejo }, t, 60_000), false);
    assert.equal(C.debeReofrecer({ auto: false, visto: null, desde: viejo }, t, 60_000), false);
});

test("«hay alguien» es una persona o un vehículo que omni-vision vio con confianza", () => {
    assert.equal(C.hayAlguien("OK", { objetos: [{ grupo: "persona", confianza: 0.9 }] }), true);
    assert.equal(C.hayAlguien("OK", { objetos: [{ clase: "truck", confianza: 0.88 }] }), true);
    assert.equal(C.hayAlguien("OK", { objetos: [{ grupo: "persona", confianza: 0.2 }] }), false);
    assert.equal(C.hayAlguien("OK", { objetos: [{ grupo: "animal", confianza: 0.9 }] }), false);
    assert.equal(C.hayAlguien("ERROR", { objetos: [{ grupo: "persona", confianza: 0.9 }] }), false);
    assert.equal(C.hayAlguien("OK", null), false);
});

test("se escala sólo lo que tiene alguien, ya esperó el plazo y es de la última hora; el aviso dice cuánto y dónde", () => {
    // 14/12: había eventos de hacía 13 horas sin dueño; avisarlos cada dos minutos no sirve a nadie.
    const sin = [{ ts: new Date(t - 5 * 60_000), alguien: true }, { ts: new Date(t - 60_000), alguien: true }, { ts: new Date(t - 30 * 60_000), alguien: false }, { ts: new Date(t - 13 * 3_600_000), alguien: true }];
    assert.equal(C.paraEscalar(sin, t, 180_000).length, 1);
    // Lo que entró antes de prender las colas es atraso: no se avisa.
    assert.equal(C.paraEscalar(sin, t, 180_000, t - 60_000).length, 0);
    assert.equal(C.textoEscalar({ cuantos: 2, minutos: 5, clientes: ["Nicolás", "Farming"], disponibles: 1 }), "2 eventos con alguien en la imagen sin atender (Nicolás, Farming) · el más viejo espera 5 min");
    assert.equal(C.textoEscalar({ cuantos: 1, minutos: 4, clientes: [], disponibles: 0 }), "1 evento con alguien en la imagen sin atender · el más viejo espera 4 min · ningún operador disponible");
});
