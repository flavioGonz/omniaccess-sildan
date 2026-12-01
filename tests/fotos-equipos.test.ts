// La grilla de Dispositivos: cuándo se renueva una foto guardada y qué baldosas van grandes.
import test from "node:test";
import assert from "node:assert/strict";
import { debeRenovar, edadDeFoto, esBaldosaGrande, ESPERA_TRAS_FALLO_MS, FORZAR_MIN_MS, limpiarIds, TOPE_IDS, VIGENCIA_MS } from "@/lib/fotos-equipos-reglas";

const AHORA = Date.UTC(2026, 11, 1, 12, 0, 0);

test("sin foto se pide; con una reciente no; vencida, sí", () => {
    assert.equal(debeRenovar({ t: null, ahora: AHORA }), true);
    assert.equal(debeRenovar({ t: AHORA - 60_000, ahora: AHORA }), false);
    assert.equal(debeRenovar({ t: AHORA - VIGENCIA_MS, ahora: AHORA }), true);
});

test("una cámara que no dio foto no se vuelve a probar enseguida: es un pedido a la cámara cada vez", () => {
    assert.equal(debeRenovar({ t: null, ahora: AHORA, ultimoFallo: AHORA - 30_000 }), false);
    assert.equal(debeRenovar({ t: null, ahora: AHORA, ultimoFallo: AHORA - ESPERA_TRAS_FALLO_MS }), true);
});

test("«Actualizar» a mano renueva aunque la foto sea reciente, pero no más de una vez por minuto", () => {
    assert.equal(debeRenovar({ t: AHORA - 5000, ahora: AHORA, forzar: true }), true);
    assert.equal(debeRenovar({ t: AHORA - 5000, ahora: AHORA, forzar: true, ultimoPedido: AHORA - 10_000 }), false);
    assert.equal(debeRenovar({ t: AHORA - 5000, ahora: AHORA, forzar: true, ultimoPedido: AHORA - FORZAR_MIN_MS }), true);
    // Y a mano también se le insiste a la que venía fallando.
    assert.equal(debeRenovar({ t: null, ahora: AHORA, forzar: true, ultimoFallo: AHORA - 30_000 }), true);
});

test("la edad de la foto se dice corta, y después de una hora ya es vieja", () => {
    assert.deepEqual(edadDeFoto(AHORA - 20_000, AHORA), { texto: "recién", vieja: false });
    assert.deepEqual(edadDeFoto(AHORA - 9 * 60_000, AHORA), { texto: "hace 9 min", vieja: false });
    assert.deepEqual(edadDeFoto(AHORA - 3 * 3600_000, AHORA), { texto: "hace 3 h", vieja: true });
    assert.deepEqual(edadDeFoto(AHORA - 2 * 86_400_000, AHORA), { texto: "hace 2 d", vieja: true });
    assert.equal(edadDeFoto(AHORA + 5000, AHORA).texto, "recién", "un reloj adelantado no da una edad negativa");
});

test("grandes van las lectoras de los accesos y lo que tiene una alerta abierta", () => {
    assert.equal(esBaldosaGrande({ deviceType: "LPR_CAMERA" }), true);
    assert.equal(esBaldosaGrande({ deviceType: "LPR_INTERIOR", trackAcceso: true }), true);
    assert.equal(esBaldosaGrande({ deviceType: "LPR_INTERIOR", trackAcceso: false }), false);
    assert.equal(esBaldosaGrande({ deviceType: "CAMERA" }), false);
    assert.equal(esBaldosaGrande({ deviceType: "CAMERA" }, 2), true);
});

test("los ids que llegan del navegador se acotan: forma, repetidos y cantidad", () => {
    assert.deepEqual(limpiarIds(["abc_1", "abc_1", "../etc/passwd", "", 7, null, "x".repeat(65), "ok-2"]), ["abc_1", "ok-2"]);
    assert.deepEqual(limpiarIds("abc"), []);
    assert.equal(limpiarIds(Array.from({ length: TOPE_IDS + 50 }, (_, i) => `id${i}`)).length, TOPE_IDS);
});
