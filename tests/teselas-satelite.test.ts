import test from "node:test";
import assert from "node:assert/strict";
import { nativoEn, teselaDe } from "@/lib/teselas-satelite";

// 14/12/2026: el mapa de «Editar cliente» en Nueva Helvecia salía gris con «Map data not yet available».

test("la baldosa de un punto es la misma que pide Leaflet (medido contra Esri el 14/12)", () => {
    assert.deepEqual(teselaDe(-34.30679, -57.22516, 19), { x: 178803, y: 315391 });
    assert.deepEqual(teselaDe(-34.9011, -56.1645, 18), { x: 90174, y: 158221 });
});

test("donde no hay nivel 19 se queda con el último que tiene foto", async () => {
    const pedidos: string[] = [];
    const z = await nativoEn(-34.30679, -57.22516, async (u) => { pedidos.push(u); return { data: [u.includes("/tilemap/19/") ? 0 : 1] }; });
    assert.equal(z, 18);
    assert.match(pedidos[0], /tilemap\/19\/315391\/178803\/1\/1$/);
    assert.equal(pedidos.length, 2);
    // Lo averiguado no se vuelve a preguntar.
    assert.equal(await nativoEn(-34.30679, -57.22516, async () => { throw new Error("no debería preguntar"); }), 18);
});

test("donde hay nivel 19 lo usa", async () => {
    assert.equal(await nativoEn(-34.9011, -56.1645, async () => ({ data: [1] })), 19);
});

test("si no se pudo preguntar, no se sabe: no inventa un nivel", async () => {
    assert.equal(await nativoEn(-30.1, -55.1, async () => { throw new Error("sin red"); }), null);
    assert.equal(await nativoEn(-30.2, -55.2, async () => null), null);
});
