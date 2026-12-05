/** El veredicto de escena por franja horaria del diagnóstico de imagen (lib/diagnostico-imagen; 5/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { veredictoEscena, franjaDe, type Cand } from "@/lib/diagnostico-imagen";

const C = (cero: number, habitual: number, extra: Partial<Cand> = {}): Cand => ({ cero, mejor: cero, dx: 0, dy: 0, habitual, nr: 3, ...extra });

test("franja: parte el día en bloques de 2 h por la hora local", () => {
    assert.equal(franjaDe(new Date(2026, 11, 5, 9, 44)), 4);
    assert.equal(franjaDe(new Date(2026, 11, 5, 0, 5)), 0);
    assert.equal(franjaDe(new Date(2026, 11, 5, 23, 59)), 11);
    assert.equal(franjaDe(new Date(2026, 11, 5, 5, 11)), 2);
});

test("sano: el parecido llega a lo habitual de su franja (misma escena, su propia luz)", () => {
    assert.equal(veredictoEscena([C(0.82, 0.9)], false).tipo, "sano");
    // El caso que antes daba falso: de noche con reflector, pero comparado contra SU franja (habitual bajo) → sano.
    assert.equal(veredictoEscena([C(0.55, 0.7)], false).tipo, "sano");
});

test("distinta: el parecido se desploma contra lo habitual y ningún corrimiento lo recupera (movió de verdad)", () => {
    const v = veredictoEscena([C(0.10, 0.9)], false);
    assert.equal(v.tipo, "distinta");
});

test("zona de duda: parecido intermedio no alerta (una nube, una luz nueva)", () => {
    assert.equal(veredictoEscena([C(0.50, 0.9)], false).tipo, "abstener");
});

test("corrida: un corrimiento recupera un parecido alto → movida corrida, no distinta", () => {
    const v = veredictoEscena([C(0.10, 0.9, { mejor: 0.80, dx: 5, dy: 0 })], false);
    assert.equal(v.tipo, "corrida");
    assert.equal(v.best?.dx, 5);
});

test("reflejo/sol quemando el cuadro: no se juzga (abstener), aunque el parecido esté bajo", () => {
    assert.equal(veredictoEscena([C(0.10, 0.9)], true).tipo, "abstener");
    // pero si calza, un cuadro algo saturado igual es sano
    assert.equal(veredictoEscena([C(0.82, 0.9)], true).tipo, "sano");
});

test("franja vecina rescata el borde: si la actual no calza pero una vecina sí, es sano", () => {
    const v = veredictoEscena([C(0.12, 0.9), C(0.80, 0.9)], false);
    assert.equal(v.tipo, "sano");
    assert.equal(v.best?.cero, 0.80);
});

test("sin franjas aprendidas todavía: se abstiene (no alerta durante el aprendizaje)", () => {
    assert.equal(veredictoEscena([], false).tipo, "abstener");
    assert.equal(veredictoEscena([C(0.1, 0.9, { nr: 1 })], false).tipo, "abstener");
});
