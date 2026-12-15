// Apuntar una cámara arrastrando su cono (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import { ajusteDeTecla, alcanceDesdeRadio, anguloDesde, caminoCono, cardinal, difAngulo, fovDesdeBorde, puntoEn } from "../src/lib/apuntar";

test("el ángulo del puntero es el rumbo: arriba norte, a la derecha este", () => {
    assert.equal(anguloDesde(100, 100, 100, 0), 0);
    assert.equal(anguloDesde(100, 100, 200, 100), 90);
    assert.equal(anguloDesde(100, 100, 171, 171), 135);
    assert.equal(anguloDesde(100, 100, 0, 100), 270);
});

test("abrir arrastrando un borde: el doble de lo que se separa, entre 5 y 360", () => {
    assert.equal(fovDesdeBorde(90, 120), 60);
    assert.equal(fovDesdeBorde(350, 10), 40); // cruza el norte
    assert.equal(fovDesdeBorde(90, 91), 5);
    assert.equal(fovDesdeBorde(0, 180), 360);
    assert.equal(difAngulo(350, 10), 20);
});

test("alargar: el borde del disco es la escala; entre 5 y 500 m", () => {
    assert.equal(alcanceDesdeRadio(60, 120, 100), 50);
    assert.equal(alcanceDesdeRadio(1, 120, 100), 5);
    assert.equal(alcanceDesdeRadio(1200, 120, 100), 500);
});

test("teclado: flechas giran de a 1 (Mayús 10), + y − abren, Re/Av Pág alargan", () => {
    const v = { rumbo: 359, fov: 52, alcance: 42 };
    assert.equal(ajusteDeTecla("ArrowRight", false, v)!.rumbo, 0);
    assert.equal(ajusteDeTecla("ArrowLeft", true, { ...v, rumbo: 5 })!.rumbo, 355);
    assert.equal(ajusteDeTecla("+", false, v)!.fov, 57);
    assert.equal(ajusteDeTecla("PageDown", false, { ...v, alcance: 7 })!.alcance, 5);
    assert.equal(ajusteDeTecla("a", false, v), null);
});

test("cono, puntos y cardinales", () => {
    const [x, y] = puntoEn(0, 0, 90, 10);
    assert.ok(Math.abs(x - 10) < 1e-9 && Math.abs(y) < 1e-9);
    assert.match(caminoCono(50, 50, 0, 60, 40), /^M 50 50 L .* A 40 40 0 0 1 .* Z$/);
    assert.match(caminoCono(50, 50, 0, 360, 40), /a 40 40/);
    assert.deepEqual([cardinal(0), cardinal(135), cardinal(250), cardinal(337)], ["N", "SE", "O", "NO"]);
});
