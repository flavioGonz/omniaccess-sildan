// El clic derecho en el mapa avisa qué hay cerca antes de dejar agregar otro poste encima (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import { cercaDe, RADIO_CERCA_M, textoCoordenadas } from "../src/lib/mapa-menu";

const aqui: [number, number] = [-34.85904, -56.07054];
// ~0,00009° de latitud ≈ 10 m
const puntos = [
    { id: "a", n: 12, lat: -34.85904 + 0.00009, lng: -56.07054 },
    { id: "b", n: 13, lat: -34.85904 + 0.0009, lng: -56.07054 }, // ~100 m
    { id: "c", n: 14, lat: -34.85904 + 0.00004, lng: -56.07054 }, // ~4 m
];

test("ordena por distancia y deja afuera lo que está lejos", () => {
    const r = cercaDe(aqui, puntos, []);
    assert.deepEqual(r.map((x) => x.id), ["c", "a"]);
    assert.equal(r[0].rotulo, "Punto #14");
    assert.ok(r[0].metros < 6 && r[1].metros > 8 && r[1].metros < RADIO_CERCA_M);
});

test("las cajas montadas en un poste no cuentan: no tienen posición propia", () => {
    const cajas = [{ id: "k1", nombre: "C-07", lat: null, lng: null }, { id: "k2", nombre: "C-08", lat: aqui[0], lng: aqui[1] }];
    const r = cercaDe(aqui, [], cajas);
    assert.deepEqual(r.map((x) => [x.tipo, x.rotulo]), [["caja", "Caja C-08"]]);
});

test("como mucho dos: el menú no se llena de vecinos", () => {
    const muchos = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, n: i, lat: aqui[0], lng: aqui[1] }));
    assert.equal(cercaDe(aqui, muchos, []).length, 2);
});

test("coordenadas con cinco decimales", () => {
    assert.equal(textoCoordenadas([-34.859043121, -56.070537567]), "-34.85904, -56.07054");
});

import { nombreDePegada } from "../src/lib/galeria-subir";
test("lo pegado se nombra con la fecha y hora de Uruguay, no «image.png»", () => {
    assert.equal(nombreDePegada("image/png", new Date("2026-12-15T13:05:09Z")), "pegada-2026-12-15-100509.png");
    assert.equal(nombreDePegada("image/jpeg", new Date("2026-12-15T13:05:09Z")).endsWith(".jpg"), true);
    assert.equal(nombreDePegada("image/raro", new Date("2026-12-15T13:05:09Z")).endsWith(".png"), true);
});
