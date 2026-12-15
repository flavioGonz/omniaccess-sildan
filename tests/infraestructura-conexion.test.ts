// De dónde le llega la red a un poste (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import { candidatosDeConexion, conexionDe, type DatosConexion } from "../src/lib/infraestructura-conexion";

// Cabecera C-01 (suelta) ─fibra─ Poste #1 (caja C-02 montada) ─ethernet─ Poste #2 (cámara 41)
const base = (): DatosConexion => ({
    puntos: [
        { id: "p1", n: 1, tipo: "poste", lat: -34.8590, lng: -56.0700 },
        { id: "p2", n: 2, tipo: "columna", lat: -34.8599, lng: -56.0700 },
        { id: "p3", n: 3, tipo: "poste", lat: -34.8700, lng: -56.0700 },
    ],
    camaras: [{ id: "c41", numero: 41, puntoId: "p2" }, { id: "c42", numero: 42, puntoId: "p1" }],
    cajas: [
        { id: "k1", nombre: "C-01", puntoId: null, lat: -34.8581, lng: -56.0700, cabecera: true },
        { id: "k2", nombre: "C-02", puntoId: "p1", lat: null, lng: null, cabecera: false },
    ],
    enlaces: [
        { id: "e1", tipo: "fibra", desdeTipo: "caja", desdeId: "k1", hastaTipo: "caja", hastaId: "k2", vertices: [] },
        { id: "e2", tipo: "ethernet", desdeTipo: "caja", desdeId: "k2", hastaTipo: "camara", hastaId: "c41", vertices: [] },
        { id: "e3", tipo: "ethernet", desdeTipo: "caja", desdeId: "k2", hastaTipo: "camara", hastaId: "c42", vertices: [] }, // patch interno de p1
    ],
});

test("el poste 2 lo alimenta la caja C-02 por ethernet, y llega a la cabecera en dos tramos", () => {
    const c = conexionDe(base(), { tipo: "punto", id: "p2" });
    assert.equal(c.tramos.length, 1);
    assert.deepEqual([c.tramos[0].otro.rotulo, c.tramos[0].tipo, c.tramos[0].alimenta, c.tramos[0].propio], ["Caja C-02", "ethernet", true, "Cámara 41 (#2)"]);
    assert.ok(c.tramos[0].metros! > 95 && c.tramos[0].metros! < 105);
    assert.equal(c.cabecera?.nombre, "Caja C-01");
    assert.equal(c.cabecera?.tramos, 2);
});

test("el patch interno del poste no es una conexión; la fibra que entra sí, y alimenta", () => {
    const c = conexionDe(base(), { tipo: "punto", id: "p1" });
    assert.deepEqual(c.tramos.map((t) => [t.enlaceId, t.alimenta]), [["e1", true], ["e2", false]]);
    assert.equal(c.tramos[0].otro.rotulo, "Caja C-01");
});

test("un poste sin tramos no llega a ninguna cabecera, y no se inventa", () => {
    const c = conexionDe(base(), { tipo: "punto", id: "p3" });
    assert.deepEqual(c, { tramos: [], cabecera: null });
});

test("la cabecera misma: llega en cero tramos", () => {
    const c = conexionDe(base(), { tipo: "caja", id: "k1" });
    assert.equal(c.cabecera?.tramos, 0);
    assert.equal(c.tramos[0].otro.rotulo, "Caja C-02");
});

test("candidatos: del más cercano al más lejano, sin lo del propio poste", () => {
    const xs = candidatosDeConexion(base(), { tipo: "punto", id: "p1" });
    assert.ok(!xs.some((x) => x.id === "k2" || x.id === "p1"));
    assert.deepEqual(xs.map((x) => x.id), ["k1", "p2", "p3"]);
});
