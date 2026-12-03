/** Cuánto espera OmniVision a una cámara que no entrega cuadros (lib-espera-fallo, 3/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { esperaTrasFallo } = require("../lib-espera-fallo.js");
const MIN = 60_000;

test("los primeros fallos se espacian como siempre: 8 s, 16 s… hasta 10 minutos", () => {
    assert.equal(esperaTrasFallo(1), 8000); assert.equal(esperaTrasFallo(2), 16000); assert.equal(esperaTrasFallo(5), 128000);
    assert.equal(esperaTrasFallo(8), 10 * MIN); assert.equal(esperaTrasFallo(11), 10 * MIN);
});
test("más de una hora sin imagen: se pregunta cada hora; más de un día, cada seis", () => {
    assert.equal(esperaTrasFallo(12), 60 * MIN); assert.equal(esperaTrasFallo(35), 60 * MIN);
    assert.equal(esperaTrasFallo(36), 360 * MIN);
    // Perimetral 36 llevaba 157 seguidos y recibía un pedido cada 10 minutos.
    assert.equal(esperaTrasFallo(157), 360 * MIN);
});
test("un número raro no rompe ni deja sin espera", () => {
    for (const n of [0, -3, undefined, "x"]) assert.equal(esperaTrasFallo(n), 8000);
    assert.equal(esperaTrasFallo(100000), 360 * MIN);
});
