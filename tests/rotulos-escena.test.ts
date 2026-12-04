/** Los rótulos de texto sobre la escena (lib/rotulos-escena; 4/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { limpiarRotulos, rotulosDeAjuste, giroConIman, giroNormal, tamValido, TAM_MIN, TAM_MAX, TAM_DEFECTO, ROTULOS_MAX, TEXTO_MAX } from "@/lib/rotulos-escena";

test("rótulos: se guarda lo que se puede dibujar, y lo demás se acomoda o se tira", () => {
    const l = limpiarRotulos([
        { id: "a1", texto: "  Av. del   Lago \n", x: 0.4, y: 0.6, tam: 0.05, giro: -32 },
        { id: "a2", texto: "Daymán", x: 7, y: -3, tam: 9, giro: 450 },
        { id: "a3", texto: "   ", x: 0.5, y: 0.5 },                    // vacío: no es un rótulo
        { id: "a1", texto: "repetido" },                              // el mismo id dos veces
        { id: "<>", texto: "x".repeat(200) },                        // id sin nada que sirva
        "cualquier cosa", null,
    ]);
    assert.deepEqual(l, [
        { id: "a1", texto: "Av. del Lago", x: 0.4, y: 0.6, tam: 0.05, giro: -32 },
        { id: "a2", texto: "Daymán", x: 1, y: 0, tam: TAM_MAX, giro: 90 },
    ]);
    assert.equal(limpiarRotulos([{ id: "b", texto: "y".repeat(200) }])[0].texto.length, TEXTO_MAX);
    assert.deepEqual(limpiarRotulos([{ id: "c", texto: "Sin números" }])[0], { id: "c", texto: "Sin números", x: 0.5, y: 0.5, tam: TAM_DEFECTO, giro: 0 });
    assert.deepEqual(limpiarRotulos("no es una lista"), []);
    assert.equal(limpiarRotulos(Array.from({ length: 80 }, (_, i) => ({ id: `r${i}`, texto: "x" }))).length, ROTULOS_MAX);
});
test("rótulos: el giro se pega a derecho y acostado cuando pasa cerca, y se guarda entre −180 y 180", () => {
    assert.equal(giroConIman(88.2), 90);
    assert.equal(giroConIman(-1.4), 0);
    assert.equal(giroConIman(-33.4), -33.4);
    assert.equal(giroConIman(271), -90);
    assert.equal(giroNormal(190), -170);
    assert.equal(giroNormal(-180), 180);
});
test("rótulos: el tamaño no baja de lo que se lee ni pasa de lo que tapa la escena", () => {
    assert.equal(tamValido(0.0001), TAM_MIN);
    assert.equal(tamValido(3), TAM_MAX);
    assert.equal(tamValido(0.04567891), 0.0457);
});
test("rótulos: del ajuste guardado salen por canal; lo roto queda en nada", () => {
    const v = JSON.stringify({ cam1: [{ id: "a", texto: "Queguay" }], cam2: [], cam3: "roto" });
    assert.deepEqual(Object.keys(rotulosDeAjuste(v)), ["cam1"]);
    assert.deepEqual(rotulosDeAjuste("{no es json"), {});
    assert.deepEqual(rotulosDeAjuste(null), {});
    assert.deepEqual(rotulosDeAjuste("[1,2]"), {});
});
