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

test("de fábrica no reparte ni manda Telegram; los plazos tienen sus topes", () => {
    assert.deepEqual(C.ajustesDe({}), { reparto: false, telegram: false, reofrecerMs: 60_000, escalarMs: 180_000 });
    assert.equal(C.ajustesDe({ CASOS_REPARTO: "auto" }).reparto, true);
    assert.equal(C.ajustesDe({ CASOS_REPARTO: "si" }).reparto, false);
    assert.equal(C.ajustesDe({ CASOS_ESCALAR_TELEGRAM: "true" }).telegram, true);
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

test("se escala sólo lo confirmado que ya esperó el plazo, y el aviso dice cuánto y dónde", () => {
    const sin = [{ ts: new Date(t - 5 * 60_000), alguien: true }, { ts: new Date(t - 60_000), alguien: true }, { ts: new Date(t - 30 * 60_000), alguien: false }];
    assert.equal(C.paraEscalar(sin, t, 180_000).length, 1);
    assert.equal(C.textoEscalar({ cuantos: 2, minutos: 5, clientes: ["Nicolás", "Farming"], disponibles: 1 }), "2 eventos confirmados sin dueño (Nicolás, Farming) · el más viejo espera 5 min");
    assert.equal(C.textoEscalar({ cuantos: 1, minutos: 4, clientes: [], disponibles: 0 }), "1 evento confirmado sin dueño · el más viejo espera 4 min · ningún operador disponible");
});
