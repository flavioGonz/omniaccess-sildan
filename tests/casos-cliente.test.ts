import test from "node:test";
import assert from "node:assert/strict";
import { margenMs, puedeDecidirSobre, puedeTomar, sigueTomado, situacion, textoDeAviso, MARGEN_MIN_DEFECTO } from "@/lib/casos-cliente-reglas";

// 14/12/2026: tomar un evento toma al cliente.
const t0 = Date.parse("2026-12-14T21:00:00Z");

test("el cliente sigue tomado mientras le quede algo pendiente, aunque pase el margen", () => {
    assert.equal(sigueTomado({ actividad: new Date(t0 - 3 * 3600e3) }, 1, t0, 600e3), true);
});

test("sin pendientes, sigue suyo hasta que pasa el margen y después se libera", () => {
    assert.equal(sigueTomado({ actividad: new Date(t0 - 9 * 60e3) }, 0, t0, 600e3), true);
    assert.equal(sigueTomado({ actividad: new Date(t0 - 11 * 60e3).toISOString() }, 0, t0, 600e3), false);
    assert.equal(sigueTomado({ actividad: new Date(t0 - 1000) }, 0, t0, 0), false);
});

test("sobre lo de otro no se decide; un administrador puede quitárselo", () => {
    assert.equal(situacion(null, "ana"), "libre");
    assert.equal(situacion("ana", "ana"), "mio");
    assert.equal(situacion("ana", "beto"), "ajeno");
    assert.equal(situacion("ana", null), "ajeno");
    assert.equal(puedeDecidirSobre("ana", "beto"), false);
    assert.equal(puedeDecidirSobre(null, "beto"), true);
    assert.equal(puedeTomar("ana", "beto", false), false);
    assert.equal(puedeTomar("ana", "beto", true), true);
    assert.equal(puedeTomar("ana", "ana", false), true);
});

test("el margen configurado, con sus topes", () => {
    assert.equal(margenMs(null), MARGEN_MIN_DEFECTO * 60_000);
    assert.equal(margenMs(""), MARGEN_MIN_DEFECTO * 60_000);
    assert.equal(margenMs("abc"), MARGEN_MIN_DEFECTO * 60_000);
    assert.equal(margenMs("0"), 0);
    assert.equal(margenMs("25"), 25 * 60_000);
    assert.equal(margenMs("9999"), 240 * 60_000);
});

test("el aviso que ven los demás", () => {
    assert.equal(textoDeAviso({ operador: "Ana", cliente: "Nicolás", cuantas: 8 }), "Ana tomó Nicolás · 8 eventos");
    assert.equal(textoDeAviso({ operador: "Ana", cliente: "Nicolás", cuantas: 1 }), "Ana tomó Nicolás · 1 evento");
    assert.equal(textoDeAviso({ operador: "Ana", cliente: "Nicolás", cuantas: 0 }), "Ana tomó Nicolás");
    assert.equal(textoDeAviso({ operador: "Beto", cliente: "Nicolás", cuantas: 3, aQuien: "Ana" }), "Beto le tomó Nicolás a Ana · 3 eventos");
});
