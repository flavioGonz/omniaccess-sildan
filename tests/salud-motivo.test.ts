/** Por qué no contestó un equipo: conexión, credenciales o estado (lib/salud-motivo; 4/12 y 15/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { claseDe, codigoDeFalla, diagnosticoDe, motivoDeFalla, motivoConocido, ROTULO_MOTIVO } from "@/lib/salud-motivo";
import { comoSeCuenta } from "@/lib/equipo-rechazo";
import { MOTIVO_SIN_RED, MOTIVO_COLGADA } from "@/lib/equipo-responde";

test("salud: un 401 con clave guardada es contraseña incorrecta", () => {
    assert.equal(motivoDeFalla({ response: { status: 401 } }, true), "clave");
    assert.equal(ROTULO_MOTIVO.clave, "Clave incorrecta");
});
test("salud: un 401 sin clave guardada no es un rechazo: falta cargarla", () => {
    assert.equal(motivoDeFalla({ response: { status: 401 } }, false), "falta-clave");
});
test("salud: el freno de un equipo que viene rechazando es de credenciales, y si bloqueó al usuario se dice", () => {
    const m = (r: Parameters<typeof comoSeCuenta>[0]) => motivoDeFalla(new Error(comoSeCuenta(r, "El equipo 10.0.0.1")), true);
    assert.equal(m({ bloqueado: false, quedan: 2, faltan: null }), "clave");
    assert.equal(m({ bloqueado: false, quedan: null, faltan: null }), "clave");
    assert.equal(m({ bloqueado: true, quedan: null, faltan: 600 }), "bloqueado");
    for (const k of ["clave", "falta-clave", "bloqueado"]) assert.equal(claseDe(k), "credenciales");
});
test("salud: no llegar es de CONEXIÓN, con el error de red o con la pregunta corta", () => {
    assert.equal(motivoDeFalla(Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }), true), "sin-red");
    assert.equal(motivoDeFalla(Object.assign(new Error("connect EHOSTUNREACH"), { code: "EHOSTUNREACH" }), true), "sin-red");
    assert.equal(motivoDeFalla(new Error("timeout of 5000ms exceeded"), true), "sin-red");
    assert.equal(motivoDeFalla(new Error(MOTIVO_SIN_RED), true), "sin-red");
    assert.equal(claseDe("sin-red"), "conexion");
});
test("salud: estar en la red y andar mal es de ESTADO: colgada, o un error que no es de clave", () => {
    assert.equal(motivoDeFalla(new Error(MOTIVO_COLGADA), true), "colgada");
    assert.equal(motivoDeFalla({ response: { status: 500 } }, true), "error");
    assert.equal(motivoDeFalla({ response: { status: 403 } }, true), "error");
    assert.equal(codigoDeFalla({ response: { status: 503 } }), 503);
    assert.equal(codigoDeFalla(new Error("x")), null);
    for (const k of ["colgada", "error"]) assert.equal(claseDe(k), "estado");
});
test("salud: lo que no se sabe decir no se inventa", () => {
    assert.equal(motivoDeFalla(null, true), null);
    assert.equal(motivoDeFalla(new Error("Cannot read properties of undefined"), true), null);
});
test("salud: de la respuesta sólo se toma un motivo que se sepa decir", () => {
    assert.equal(motivoConocido("clave"), "clave");
    assert.equal(motivoConocido("sin-red"), "sin-red");
    assert.equal(motivoConocido("red"), null);
    assert.equal(motivoConocido("toString"), null);
    assert.equal(motivoConocido(undefined), null);
});
test("salud: el diagnóstico dice la clase, y sólo la conexión va en rojo", () => {
    const d = (h: Parameters<typeof diagnosticoDe>[0]) => { const x = diagnosticoDe(h); return [x.estado, x.clase, x.corto, x.tono]; };
    assert.deepEqual(d({ reachable: true, latencyMs: 12 }), ["bien", null, "On", "bien"]);
    assert.deepEqual(d({ reachable: false, motivo: "sin-red" }), ["falla", "conexion", "Sin red", "mal"]);
    assert.deepEqual(d({ reachable: false, motivo: "clave" }), ["falla", "credenciales", "Clave", "aviso"]);
    assert.deepEqual(d({ reachable: false, motivo: "colgada" }), ["falla", "estado", "Colgada", "aviso"]);
    assert.deepEqual(d({ reachable: false }), ["falla", null, "Off", "mal"]);
    assert.deepEqual(d({ reachable: null, apagado: true }), ["apagado", null, "Apagado", "quieto"]);
    assert.deepEqual(d(undefined), ["sin-dato", null, "…", "quieto"]);
    assert.match(diagnosticoDe({ reachable: false, motivo: "error", codigo: 503 }).rotulo, /HTTP 503/);
    assert.match(diagnosticoDe({ reachable: false, motivo: "clave" }).detalle, /^Error de credenciales\./);
});
