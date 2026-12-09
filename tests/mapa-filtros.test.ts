/** Los filtros del mapa recordados en el navegador (9/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { claveDeFiltros, FILTROS_MAPA, guardarFiltros, leerFiltros } from "@/lib/mapa-filtros";

test("lo que se guarda se lee igual", () => {
    const show = { ...FILTROS_MAPA, lotes: true, cameras: false, ubicLotes: false, fov: true };
    assert.deepEqual(leerFiltros(guardarFiltros(show, "Híbrido")), { show, fondo: "Híbrido" });
});

test("sin nada guardado, o con algo roto, los de fábrica", () => {
    for (const malo of [null, undefined, "", "no es json", "[]", "7", "{\"show\":\"x\"}"]) assert.deepEqual(leerFiltros(malo), { show: FILTROS_MAPA, fondo: null }, String(malo));
});

test("sólo se toman capas que existen, y sólo si son verdadero o falso", () => {
    const r = leerFiltros(JSON.stringify({ show: { cameras: false, capaVieja: true, garitas: "no", names: 0, __proto__: { x: 1 } }, fondo: "Marte" }));
    assert.equal(r.show.cameras, false);
    assert.equal(r.show.garitas, true, "un valor que no es booleano no pisa el de fábrica");
    assert.equal(r.show.names, true);
    assert.equal("capaVieja" in r.show, false);
    assert.equal(r.fondo, null);
    assert.deepEqual(Object.keys(r.show).sort(), Object.keys(FILTROS_MAPA).sort());
});

test("una capa nueva arranca con su valor de fábrica aunque lo guardado sea de antes", () => {
    const r = leerFiltros(JSON.stringify({ show: { cameras: false }, fondo: "Calles" }));
    assert.deepEqual(r.show, { ...FILTROS_MAPA, cameras: false });
    assert.equal(r.fondo, "Calles");
});

test("los dos nombres de lotes nunca a la vez", () => {
    const r = leerFiltros(JSON.stringify({ show: { loteNames: true, ubicLotes: true } }));
    assert.equal(r.show.loteNames && r.show.ubicLotes, false);
});

test("el monitor de pared tiene los suyos", () => {
    assert.notEqual(claveDeFiltros(true), claveDeFiltros(false));
});
