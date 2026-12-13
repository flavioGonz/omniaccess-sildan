import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const S = require("../lib-siluetas.js");

// 13/12/2026: las siluetas de OmniVision sobre la foto de los avisos.
const persona = { nombre: "Persona", grupo: "persona", confianza: 0.9, caja: [0.2, 0.3, 0.3, 0.7], silueta: [[[0.22, 0.3], [0.28, 0.3], [0.3, 0.7], [0.2, 0.7]]] };

test("sin objetos no hay nada que dibujar: la foto sale como siempre", () => {
    assert.equal(S.svgDeObjetos([], 1280, 720), null);
    assert.equal(S.svgDeObjetos(null, 1280, 720), null);
    assert.equal(S.svgDeObjetos([{ nombre: "x", confianza: 0.9 }], 1280, 720), null);
});

test("la silueta sale como polígono en píxeles y con su nombre", () => {
    const svg = S.svgDeObjetos([persona], 1000, 500);
    assert.match(svg, /<polygon points="220\.0,150\.0 280\.0,150\.0 300\.0,350\.0 200\.0,350\.0"/);
    assert.match(svg, />Persona 90%</);
});

test("sin silueta se dibuja el recuadro; lo poco seguro no se dibuja", () => {
    const svg = S.svgDeObjetos([{ nombre: "Auto", clase: "car", confianza: 0.8, caja: [0.5, 0.5, 0.9, 0.8] }, { nombre: "Duda", confianza: 0.1, caja: [0, 0, 1, 1] }], 1000, 500);
    assert.match(svg, /<rect x="500\.0" y="250\.0" width="400\.0" height="150\.0"/);
    assert.doesNotMatch(svg, /Duda/);
});

test("el nombre no puede romper el SVG y hay un tope de objetos", () => {
    assert.match(S.svgDeObjetos([{ ...persona, nombre: "<b>&" }], 1000, 500), /&lt;b&gt;&amp;/);
    assert.equal(S.dibujables(Array.from({ length: 40 }, () => persona)).length, S.MAX_OBJETOS);
});

test("el grupo se reconoce aunque el modelo lo nombre distinto", () => {
    assert.equal(S.grupoDe({ clase: "person" }), "persona");
    assert.equal(S.grupoDe({ nombre: "Camión" }), "vehiculo");
    assert.equal(S.grupoDe({ nombre: "Perro" }), "animal");
    assert.equal(S.grupoDe({ nombre: "Mochila" }), "otro");
});
