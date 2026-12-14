// Lógica pura de la infraestructura de CCTV del mapa (14/12).
import test from "node:test";
import assert from "node:assert/strict";
import { recorrido, metrosTramo, metrosEntre, normalizarNombre, normalizarRumbo, sanearVertices, esMaterialCaja } from "../src/lib/infraestructura";

const montaje = { camaras: { c41: "p12" }, cajas: { c07: "p12", c09: null, cab: null } as Record<string, string | null> };

test("recorrido completo: cámara → caja del poste → C-09 → cabecera", () => {
    const r = recorrido({ tipo: "camara", id: "c41" }, [
        { id: "e1", desdeTipo: "caja", desdeId: "c07", hastaTipo: "caja", hastaId: "c09" },
        { id: "e2", desdeTipo: "caja", desdeId: "c09", hastaTipo: "caja", hastaId: "cab" },
        { id: "e3", desdeTipo: "caja", desdeId: "c09", hastaTipo: "punto", hastaId: "p99" },
    ], ["cab"], montaje);
    assert.equal(r.llega, true);
    assert.deepEqual(r.enlaces, ["e1", "e2"]); // e3 es una rama que no lleva a la cabecera
    assert.equal(r.corteEn, null);
});

test("recorrido cortado: informa la última caja alcanzada", () => {
    const r = recorrido({ tipo: "camara", id: "c41" }, [
        { id: "e1", desdeTipo: "caja", desdeId: "c07", hastaTipo: "caja", hastaId: "c09" },
    ], ["cab"], montaje);
    assert.equal(r.llega, false);
    assert.deepEqual(r.corteEn, { tipo: "caja", id: "c09" });
    assert.deepEqual(r.enlaces, ["e1"]);
});

test("recorrido con un ciclo termina y encuentra la cabecera", () => {
    const r = recorrido({ tipo: "camara", id: "c41" }, [
        { id: "a", desdeTipo: "caja", desdeId: "c07", hastaTipo: "caja", hastaId: "c09" },
        { id: "b", desdeTipo: "caja", desdeId: "c09", hastaTipo: "caja", hastaId: "c07" },
        { id: "c", desdeTipo: "caja", desdeId: "c09", hastaTipo: "caja", hastaId: "cab" },
    ], ["cab"], montaje);
    assert.equal(r.llega, true);
    assert.equal(r.enlaces.at(-1), "c");
});

test("cámara sin nada: el corte es la propia cámara", () => {
    const r = recorrido({ tipo: "camara", id: "suelta" }, [], ["cab"], { camaras: {}, cajas: {} });
    assert.deepEqual(r.corteEn, { tipo: "camara", id: "suelta" });
});

test("metros de un tramo conocido: un grado de latitud ≈ 111,2 km", () => {
    assert.ok(Math.abs(metrosEntre([0, 0], [1, 0]) - 111195) < 50);
    const ida = metrosTramo([[-34.86, -56.07], [-34.86, -56.069], [-34.859, -56.069]]);
    assert.ok(ida > 190 && ida < 210, String(ida));
});

test("emparejar nombres de la planilla con acentos, mayúsculas y signos", () => {
    assert.equal(normalizarNombre("Costanera y DAYMÁN #2"), normalizarNombre("costanera y dayman 2"));
    assert.equal(normalizarNombre("  Garita – Entrada  "), "garita entrada");
});

test("rumbo, vértices y materiales", () => {
    assert.equal(normalizarRumbo(-90), 270);
    assert.equal(normalizarRumbo("361"), 1);
    assert.equal(normalizarRumbo("x"), null);
    assert.deepEqual(sanearVertices([[1, 2], [200, 0], "x", [3, 4, 5]]), [[1, 2]]);
    assert.equal(esMaterialCaja("plastica"), true);
    assert.equal(esMaterialCaja("madera"), false);
});
