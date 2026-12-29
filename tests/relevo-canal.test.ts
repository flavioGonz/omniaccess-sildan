import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const R = require("../lib-relevo-canal.js");

test("una conexión más desde la misma IP, con el canal hablando, no se pone en duda", () => {
    assert.equal(R.hayQueProbar({ ipNueva: "1.1.1.1", ipCanal: "1.1.1.1", calladoMs: 19_000, latidoMs: 20_000 }), false);
});
test("el mismo equipo desde otra IP pone en duda el canal", () => {
    assert.equal(R.hayQueProbar({ ipNueva: "2.2.2.2", ipCanal: "1.1.1.1", calladoMs: 3_000, latidoMs: 20_000 }), true);
});
test("la misma IP con el canal callado más de un latido y medio también", () => {
    assert.equal(R.hayQueProbar({ ipNueva: "1.1.1.1", ipCanal: "1.1.1.1", calladoMs: 31_000, latidoMs: 20_000 }), true);
});
test("un canal que todavía está entrando no se pone en duda", () => {
    assert.equal(R.hayQueProbar({ ipNueva: "2.2.2.2", ipCanal: null, calladoMs: 0, latidoMs: 20_000 }), false);
});
test("si contestó después de la pregunta sigue vivo; si no, se releva", () => {
    assert.equal(R.sigueVivo({ ultimoMs: 1_500, preguntaMs: 1_000, esElCanal: true }), true);
    assert.equal(R.sigueVivo({ ultimoMs: 900, preguntaMs: 1_000, esElCanal: true }), false);
    assert.equal(R.sigueVivo({ ultimoMs: 900, preguntaMs: 1_000, esElCanal: false }), true);
});
