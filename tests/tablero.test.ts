import test from "node:test";
import assert from "node:assert/strict";
import { duracion, percentil, resumenPorOperador } from "@/lib/tablero-reglas";

// 14/12/2026: el tablero de supervisor.
test("mediana y percentil 90; sin datos no hay tiempo", () => {
    assert.equal(percentil([], 50), null);
    assert.equal(percentil([30], 90), 30);
    assert.equal(percentil([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 50), 50);
    assert.equal(percentil([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90), 90);
    assert.equal(percentil([100, 10, NaN, 50], 50), 50);
});

test("la duración se lee de un vistazo", () => {
    assert.equal(duracion(45), "45 s");
    assert.equal(duracion(200), "3 min");
    assert.equal(duracion(4800), "1 h 20 min");
    assert.equal(duracion(null), "—");
});

test("lo que hizo cada operador sale de la bitácora; lo que no tiene autor no cuenta", () => {
    const r = resumenPorOperador([{ por: "ana", accion: "TOMO", n: 5 }, { por: "ana", accion: "MARCO_FALSA", n: 12 }, { por: "ana", accion: "CONFIRMO_REAL", n: 1 }, { por: "beto", accion: "PASO", n: 2 }, { por: null, accion: "MARCO_FALSA", n: 9 }]);
    assert.deepEqual(r, [{ operador: "ana", tomo: 5, reales: 1, falsas: 12, paso: 0 }, { operador: "beto", tomo: 0, reales: 0, falsas: 0, paso: 2 }]);
});
