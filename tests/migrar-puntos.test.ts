// Migración de los puntos del JSON del mapa a PuntoInstalacion (14/12).
import test from "node:test";
import assert from "node:assert/strict";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { planMigracion } = require("../lib-migrar-puntos.js") as {
    planMigracion: (p: unknown, e: { ids: string[]; numeros: number[]; administraciones: string[] }) => {
        crear: { id: string; n: number; administracionId: string | null; nota: string | null }[];
        yaEstaban: number; invalidos: number; enlacesPendientes: number; adminDesconocida: number;
    };
};

const ADM = "adm1";
const puntos = [
    { id: "p1", n: 1, lat: -34.86, lng: -56.07, administracionId: ADM, deviceIds: ["d1", "d2"] },
    { id: "p2", n: 2, lat: -34.85, lng: -56.08, administracionId: null, deviceIds: [] },
    { id: "p3", n: 3, lat: -34.84, lng: -56.06, administracionId: "borrada", nota: "  esquina  " },
];

test("la primera corrida crea todos conservando id y administración", () => {
    const r = planMigracion(puntos, { ids: [], numeros: [], administraciones: [ADM] });
    assert.deepEqual(r.crear.map((x) => x.id), ["p1", "p2", "p3"]);
    assert.equal(r.crear[0].administracionId, ADM);
    assert.equal(r.yaEstaban, 0);
});

test("la segunda corrida no crea nada e informa los existentes", () => {
    const r = planMigracion(puntos, { ids: ["p1", "p2", "p3"], numeros: [1, 2, 3], administraciones: [ADM] });
    assert.equal(r.crear.length, 0);
    assert.equal(r.yaEstaban, 3);
});

test("los equipos enlazados quedan como pendientes de número, no se inventan cámaras", () => {
    const r = planMigracion(puntos, { ids: [], numeros: [], administraciones: [ADM] });
    assert.equal(r.enlacesPendientes, 2);
});

test("una administración que ya no existe queda en null sin frenar la migración", () => {
    const r = planMigracion(puntos, { ids: [], numeros: [], administraciones: [ADM] });
    const p3 = r.crear.find((x) => x.id === "p3")!;
    assert.equal(p3.administracionId, null);
    assert.equal(p3.nota, "esquina");
    assert.equal(r.adminDesconocida, 1);
});

test("filas rotas y números repetidos con otro id no se crean", () => {
    const r = planMigracion([
        { id: "p9", n: 9, lat: 200, lng: 0 },
        { id: "../x", n: 10, lat: 0, lng: 0 },
        { id: "p11", n: 1, lat: 0, lng: 0 },
        null,
    ], { ids: ["p1"], numeros: [1], administraciones: [] });
    assert.equal(r.crear.length, 0);
    assert.equal(r.invalidos, 4);
});

test("sin puntos en el JSON no hace nada", () => {
    assert.equal(planMigracion(undefined, { ids: [], numeros: [], administraciones: [] }).crear.length, 0);
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { planSincronizacion } = require("../lib-migrar-puntos.js") as {
    planSincronizacion: (p: unknown, t: { id: string; lat: number; lng: number; administracionId: string | null; nota: string | null; sinTocar: boolean }[], a: string[]) => {
        actualizar: { id: string; lat: number; administracionId: string | null }[]; editadosEnLaTabla: number; iguales: number;
    };
};

test("sincronizar: trae lo movido en el mapa viejo sólo a los puntos que nadie tocó en la tabla", () => {
    const json = [
        { id: "p1", n: 1, lat: -34.861, lng: -56.07, administracionId: ADM },       // movido en el mapa viejo
        { id: "p2", n: 2, lat: -34.85, lng: -56.08, administracionId: ADM },         // cambió de administración, pero ya se editó en la tabla
        { id: "p3", n: 3, lat: -34.84 + 1e-12, lng: -56.06, administracionId: null }, // ruido de punto flotante
    ];
    const tabla = [
        { id: "p1", lat: -34.86, lng: -56.07, administracionId: ADM, nota: null, sinTocar: true },
        { id: "p2", lat: -34.85, lng: -56.08, administracionId: null, nota: null, sinTocar: false },
        { id: "p3", lat: -34.84, lng: -56.06, administracionId: null, nota: null, sinTocar: true },
    ];
    const r = planSincronizacion(json, tabla, [ADM]);
    assert.deepEqual(r.actualizar.map((x) => [x.id, x.lat]), [["p1", -34.861]]);
    assert.equal(r.editadosEnLaTabla, 1);
    assert.equal(r.iguales, 1);
});
