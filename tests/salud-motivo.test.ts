/** Por qué no contestó un equipo, cuando es por la clave (lib/salud-motivo; 4/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { motivoDeFalla, motivoConocido, ROTULO_MOTIVO } from "@/lib/salud-motivo";
import { comoSeCuenta } from "@/lib/equipo-rechazo";
import { MOTIVO_SIN_RED, MOTIVO_COLGADA } from "@/lib/equipo-responde";

test("salud: un 401 con clave guardada es contraseña incorrecta", () => {
    assert.equal(motivoDeFalla({ response: { status: 401 } }, true), "clave");
    assert.equal(ROTULO_MOTIVO.clave, "Clave incorrecta");
});
test("salud: un 401 sin clave guardada no es un rechazo: falta cargarla", () => {
    assert.equal(motivoDeFalla({ response: { status: 401 } }, false), "falta-clave");
});
test("salud: el freno de un equipo que viene rechazando también es de clave, con sus tres mensajes", () => {
    for (const r of [{ bloqueado: false, quedan: 2, faltan: null }, { bloqueado: false, quedan: null, faltan: null }, { bloqueado: true, quedan: null, faltan: 600 }])
        assert.equal(motivoDeFalla(new Error(comoSeCuenta(r, "El equipo 10.0.0.1")), true), "clave");
});
test("salud: no llegar, colgarse o fallar por otra cosa NO es de clave", () => {
    assert.equal(motivoDeFalla(Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }), true), null);
    assert.equal(motivoDeFalla(new Error(MOTIVO_SIN_RED), true), null);
    assert.equal(motivoDeFalla(new Error(MOTIVO_COLGADA), true), null);
    assert.equal(motivoDeFalla({ response: { status: 500 } }, true), null);
    assert.equal(motivoDeFalla({ response: { status: 403 } }, true), null);
    assert.equal(motivoDeFalla(null, true), null);
});
test("salud: de la respuesta sólo se toma un motivo que se sepa decir", () => {
    assert.equal(motivoConocido("clave"), "clave");
    assert.equal(motivoConocido("falta-clave"), "falta-clave");
    assert.equal(motivoConocido("red"), null);
    assert.equal(motivoConocido(undefined), null);
});
