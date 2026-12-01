/** El evento de un rostro para las reglas de aviso (lib-evento-rostro, 1/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { eventoDeRostro } = require("../lib-evento-rostro.js");

test("una persona reconocida a la que se le permite el paso es ALLOW", () => {
    // "GRANT" es lo que escribe server.js: antes se comparaba con "GRANTED" y daba DENY siempre.
    assert.equal(eventoDeRostro(true, "GRANT"), "ALLOW");
    assert.equal(eventoDeRostro(true, "GRANTED"), "ALLOW");
    assert.equal(eventoDeRostro(true, "allow"), "ALLOW");
});
test("una persona reconocida a la que se le niega es DENY", () => {
    assert.equal(eventoDeRostro(true, "DENY"), "DENY");
    assert.equal(eventoDeRostro(true, ""), "DENY");
    assert.equal(eventoDeRostro(true, null), "DENY");
});
test("una cara que no es de nadie es UNKNOWN, diga lo que diga la decisión", () => {
    assert.equal(eventoDeRostro(false, "GRANT"), "UNKNOWN");
    assert.equal(eventoDeRostro(false, "DENY"), "UNKNOWN");
});
