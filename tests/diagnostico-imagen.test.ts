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

// ── 8/12: la regla alrededor de la medida (lib/diagnostico-escena) ───────────────────────────────
import { esAmbiente, modoRaro, calce as calceEscena, RW, RH, type Contexto } from "@/lib/diagnostico-escena";

/** Una cámara que ya conoce su día, a una hora que conoce, con la luz de siempre. */
const madura = (cambios: Partial<Contexto> = {}): Contexto => ({ flare: false, franjaAprendida: true, aprendidas: 12, modoRaro: false, ...cambios });

test("la luz no sigue al reloj: alcanza con parecerse a CUALQUIER aspecto conocido, aunque sea de otra hora", () => {
    // 21 h con el reflector apagado: no se parece a su franja ni a las vecinas, pero sí a la de las 3 de la mañana.
    const v = veredictoEscena([C(0.08, 0.9, { franja: 10 }), C(0.10, 0.9, { franja: 9 }), C(0.05, 0.9, { franja: 11 }), C(0.78, 0.85, { franja: 1, buscado: false })], madura());
    assert.equal(v.tipo, "sano");
    assert.equal(v.best?.franja, 1);
});

test("girada: debajo del piso contra TODOS sus aspectos; con uno solo que se le parezca algo, es duda", () => {
    assert.equal(veredictoEscena([C(0.10, 0.9), C(0.05, 0.9), C(0.12, 0.85)], madura()).tipo, "distinta");
    const v = veredictoEscena([C(0.10, 0.9), C(0.33, 0.9)], madura());
    assert.deepEqual([v.tipo, v.motivo], ["abstener", "duda"]);
    // 0,35 con lo habitual en 0,9 antes era «distinta» (0,35 < 0,405). Medido el 8/12: dos cámaras distintas
    // nunca pasaron de 0,28; a 0,35 es la misma escena con otra luz.
    assert.equal(veredictoEscena([C(0.35, 0.9)], madura()).tipo, "abstener");
    // …y tampoco si corriéndose se le parece (sin llegar a ser una corrida).
    assert.equal(veredictoEscena([C(0.10, 0.9, { mejor: 0.34, dx: 1, dy: 0 })], madura()).tipo, "abstener");
});

test("una hora que la cámara no conoce no se juzga contra la de al lado: se aprende (la primera noche)", () => {
    // El lab había aprendido de 8 a 20 h. El primer cuadro nocturno contra la franja de las 18 h daba «girada».
    const v = veredictoEscena([C(0.04, 0.95, { franja: 9 })], madura({ franjaAprendida: false, aprendidas: 6 }));
    assert.deepEqual([v.tipo, v.motivo], ["abstener", "franja-nueva"]);
});

test("una cámara que todavía no vio su día entero no dice «girada», aunque esa franja ya la tenga", () => {
    const v = veredictoEscena([C(0.04, 0.95), C(0.06, 0.9)], madura({ aprendidas: 7 }));
    assert.deepEqual([v.tipo, v.motivo], ["abstener", "aprendiendo-el-dia"]);
    assert.equal(veredictoEscena([C(0.04, 0.95), C(0.06, 0.9)], madura({ aprendidas: 10 })).tipo, "distinta");
});

test("un modo de luz que no es el de esa hora (se prendió o se apagó una luz) no es una cámara girada", () => {
    const v = veredictoEscena([C(0.04, 0.95)], madura({ modoRaro: true }));
    assert.deepEqual([v.tipo, v.motivo], ["abstener", "otra-iluminacion"]);
    assert.equal(modoRaro(0.02, true), true, "infrarrojo donde siempre hay color");
    assert.equal(modoRaro(0.97, false), true, "color donde siempre hay infrarrojo");
    assert.equal(modoRaro(0.5, true), false, "una franja de atardecer tiene de los dos");
    assert.equal(modoRaro(0.97, true), false);
    assert.equal(modoRaro(undefined, true), false, "lo aprendido antes no lo guardaba: no se opina");
});

test("para decir que no se parece a ninguno hay que haber buscado el corrimiento en todos", () => {
    const v = veredictoEscena([C(0.04, 0.95), C(0.02, 0.9, { buscado: false })], madura());
    assert.deepEqual([v.tipo, v.motivo], ["abstener", "sin-buscar"]);
});

test("corrida es geometría: se dice aunque la cámara esté aprendiendo o la hora sea nueva", () => {
    const corrida = C(0.30, 0.9, { mejor: 0.75, dx: 0, dy: -2 });
    assert.equal(veredictoEscena([corrida], madura({ franjaAprendida: false, aprendidas: 5, modoRaro: true })).tipo, "corrida");
    // 1 px es ruido de la compresión, y una ganancia chica no es un corrimiento
    assert.equal(veredictoEscena([C(0.30, 0.9, { mejor: 0.75, dx: 1, dy: 0 })], madura()).tipo, "abstener");
    assert.equal(veredictoEscena([C(0.55, 0.9, { mejor: 0.60, dx: 4, dy: 0 })], madura()).tipo, "abstener");
});

test("muchas cámaras «giradas» a la vez es el ambiente (niebla, corte de luz), no las cámaras", () => {
    assert.equal(esAmbiente(1, 70), false);
    assert.equal(esAmbiente(3, 10), false, "menos de cuatro no alcanza, sea la fracción que sea");
    assert.equal(esAmbiente(4, 70), false, "cuatro de setenta pueden ser cuatro cámaras");
    assert.equal(esAmbiente(15, 70), true);
    assert.equal(esAmbiente(4, 20), true);
    assert.equal(esAmbiente(5, 0), false);
});

test("el calce encuentra un corrimiento de verdad, y a una imagen que no tiene nada que ver no le encuentra ninguno", () => {
    // Una escena con bordes en varias direcciones: franjas, un rectángulo y una diagonal.
    const escena = (ox: number, oy: number) => Array.from({ length: RW * RH }, (_, i) => {
        const x = (i % RW) - ox, y = Math.floor(i / RW) - oy;
        return (Math.abs(Math.floor(x / 9)) % 2 ? 60 : 150) + (x > 40 && x < 90 && y > 20 && y < 50 ? 70 : 0) + (Math.abs(x + 2 * y) % 23 < 4 ? 40 : 0);
    });
    const misma = calceEscena(escena(0, 0), escena(0, 0));
    assert.ok(misma.cero > 0.95);
    const corrida = calceEscena(escena(0, 0), escena(5, -3));
    assert.deepEqual([corrida.dx, corrida.dy], [5, -3]);
    assert.ok(corrida.mejor > 0.9 && corrida.cero < corrida.mejor - 0.08);
    let s = 3; const ruido = Array.from({ length: RW * RH }, () => (s = (s * 1103515245 + 12345) % 2147483648) % 256);
    assert.ok(calceEscena(escena(0, 0), ruido).mejor < 0.30, "ruido contra una escena queda debajo del piso");
});
