// Importar la planilla de relevamiento de cámaras (14/12).
import test from "node:test";
import assert from "node:assert/strict";
import { leerFilas, planPlanilla, textoDeCelda, type CtxPlanilla } from "../src/lib/infraestructura-planilla";

// La forma real de San-Nicolas-puntos-de-camara.xlsx: título, aclaración, vacía, encabezados en la 4.
const CAB = ["#", "Latitud", "Longitud", "Google Maps", "Calle (si tenía)", "Admin. actual", "Cámara 1", "N° 1", "Cámara 2", "N° 2", "Cámara 3", "N° 3", "Etapa"];
const fila = (n: number | string, c1: [string?, unknown?] = [], c2: [string?, unknown?] = [], etapa?: string) =>
    [n, -34.86, -56.07, { text: "abrir", hyperlink: "https://www.google.com/maps?q=0,0" }, "", "1-3", c1[0], c1[1], c2[0], c2[1], undefined, undefined, etapa];
const hoja = (...filas: unknown[][]) => [["San Nicolás — Puntos de cámara"], ["Completá SOLO las columnas amarillas."], [], CAB, ...filas];

const ctx = (): CtxPlanilla => ({
    puntos: [{ id: "p12", n: 12, administracionId: "a13" }, { id: "p14", n: 14, administracionId: "a45" }],
    camaras: [{ id: "c41", numero: 41, puntoId: "p12", deviceId: "dCostanera" }],
    equipos: [{ id: "dCostanera", name: "Costanera y Daymán" }, { id: "dGarita", name: "Garita #7 LPR" }, { id: "dx1", name: "Doble" }, { id: "dx2", name: "doble" }],
    administraciones: [{ id: "a13", sigla: "1-3", nombre: "Etapas 1, 2 y 3" }, { id: "a45", sigla: "4-5", nombre: "Etapas 4 y 5" }, { id: "a6", sigla: "6ª", nombre: "6ª Etapa" }],
});

test("lee los encabezados por nombre, salta título y filas vacías, y entiende hipervínculos", () => {
    const f = leerFilas(hoja(fila(12, ["Garita #7 LPR", 50]), [], fila(14, [], [], "6ª")))!;
    assert.equal(f.length, 2);
    assert.deepEqual([f[0].fila, f[0].n, f[0].camaras[0].nombre, f[0].camaras[0].numero], [5, 12, "Garita #7 LPR", "50"]);
    assert.equal(f[1].etapa, "6ª");
    assert.equal(textoDeCelda({ richText: [{ text: "Gar" }, { text: "ita" }] }), "Garita");
    assert.equal(leerFilas([["sin encabezados"]]), null);
});

test("vista previa sin errores: crea la cámara, cambia la etapa y lo ya cargado sale sin cambios", () => {
    const p = planPlanilla(leerFilas(hoja(
        fila(12, ["Costanera y Daymán", 41], ["Garita #7 LPR", 50]),
        fila(14, [undefined, 77], [], "6a"),
    ))!, ctx());
    assert.deepEqual(p.resumen, { filas: 2, aCrear: 2, aCambiar: 1, sinCambios: 0, conProblemas: 0 });
    assert.deepEqual(p.filas[0].acciones, [{ tipo: "crearCamara", puntoId: "p12", numero: 50, deviceId: "dGarita", administracionId: "a13" }]);
    // «6a» es «6ª»: la cámara sin equipo hereda la etapa nueva.
    assert.deepEqual(p.filas[1].acciones[1], { tipo: "crearCamara", puntoId: "p14", numero: 77, deviceId: null, administracionId: "a6" });
});

test("número repetido, equipo inexistente, nombre ambiguo y N° faltante: la fila no se aplica", () => {
    const p = planPlanilla(leerFilas(hoja(
        fila(14, ["Garita #7 LPR", 41]),
        fila(12, ["No existe", 90]),
        fila(12, ["Doble", 91]),
        fila(12, ["Garita #7 LPR", ""]),
        fila(99, [undefined, 5]),
    ))!, ctx());
    assert.match(p.filas[0].problemas[0], /cámara 41 ya existe, en el punto #12/);
    assert.match(p.filas[1].problemas[0], /«No existe» no existe en el sistema/);
    assert.match(p.filas[2].problemas[0], /2 equipos llamados/);
    assert.match(p.filas[3].problemas[0], /Falta el N° físico/);
    assert.match(p.filas[4].problemas[0], /No hay un punto #99/);
    assert.equal(p.resumen.conProblemas, 5);
    assert.ok(p.filas.every((f) => f.acciones.length === 0));
});

test("una fila con un problema no se aplica a medias", () => {
    const p = planPlanilla(leerFilas(hoja(fila(12, ["Garita #7 LPR", 50], ["No existe", 51])))!, ctx());
    assert.equal(p.filas[0].acciones.length, 0);
    assert.equal(p.filas[0].problemas.length, 1);
});

test("aplicar dos veces: la segunda sale sin cambios", () => {
    const c = ctx();
    const filas = leerFilas(hoja(fila(12, ["Costanera y Daymán", 41], ["Garita #7 LPR", 50])))!;
    const uno = planPlanilla(filas, c);
    // Se aplicó: ahora la base tiene la 50 con su equipo.
    c.camaras.push({ id: "c50", numero: 50, puntoId: "p12", deviceId: "dGarita" });
    const dos = planPlanilla(filas, c);
    assert.equal(uno.resumen.aCrear, 1);
    assert.deepEqual(dos.resumen, { filas: 1, aCrear: 0, aCambiar: 0, sinCambios: 1, conProblemas: 0 });
});

test("la misma cámara o el mismo número en dos filas se marca", () => {
    const p = planPlanilla(leerFilas(hoja(fila(12, ["Garita #7 LPR", 50]), fila(14, ["Garita #7 LPR", 60]), fila(14, [undefined, 50])))!, ctx());
    assert.match(p.filas[1].problemas[0], /aparece también en la fila 5/);
    assert.match(p.filas[2].problemas[0], /se repite en la planilla \(fila 5\)/);
});

test("una cámara cargada sin equipo se enlaza con el de la planilla", () => {
    const c = ctx(); c.camaras.push({ id: "c60", numero: 60, puntoId: "p14", deviceId: null });
    const p = planPlanilla(leerFilas(hoja(fila(14, ["Garita #7 LPR", 60])))!, c);
    assert.deepEqual(p.filas[0].acciones, [{ tipo: "enlazar", camaraId: "c60", deviceId: "dGarita" }]);
});
