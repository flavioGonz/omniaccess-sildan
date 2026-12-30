// El historial de salud de un equipo, listo para dibujar (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import { caidasDe, duroLegible, lineaDeTiempo, resumenDe, serieDe, tramosDe, type Muestra } from "../src/lib/salud-historia";

const T0 = Date.parse("2026-12-15T12:00:00Z");
const min = (n: number) => T0 + n * 60_000;
const m = (n: number, ok: boolean, lat: number | null = ok ? 40 : null): Muestra => ({ ts: new Date(min(n)).toISOString(), reachable: ok, latencyMs: lat, memPct: null });
const cada = (desde: number, hasta: number, ok: boolean) => Array.from({ length: hasta - desde }, (_, i) => m(desde + i, ok));

test("en línea, una caída de diez minutos, y en línea otra vez", () => {
    const ms = [...cada(0, 20, true), ...cada(20, 30, false), ...cada(30, 60, true)];
    const ts = tramosDe(ms, min(0), min(60));
    assert.deepEqual(ts.map((t) => [t.estado, Math.round((t.hasta - t.desde) / 60_000)]), [["bien", 20], ["mal", 10], ["bien", 30]]);
    const cs = caidasDe(ts, min(60));
    assert.deepEqual(cs.map((c) => [c.minutos, c.hasta != null]), [[10, true]]);
    const r = resumenDe(ms, ts, min(60));
    assert.deepEqual([r.disponibilidad, r.caidas, r.caidaMasLarga, r.latenciaMediana, r.enLineaAhora], [83.3, 1, 10, 40, true]);
});

test("un hueco sin muestras no es en línea ni caído, y no cuenta para la disponibilidad", () => {
    const ms = [...cada(0, 10, true), ...cada(40, 60, true)]; // media hora sin medir
    const ts = tramosDe(ms, min(0), min(60));
    assert.deepEqual(ts.map((t) => t.estado), ["bien", "sin-dato", "bien"]);
    assert.equal(resumenDe(ms, ts, min(60)).disponibilidad, 100);
});

test("sin ninguna muestra: todo el período es «no se sabe»", () => {
    const ts = tramosDe([], min(0), min(60));
    assert.deepEqual(ts.map((t) => t.estado), ["sin-dato"]);
    const r = resumenDe([], ts, min(60));
    assert.deepEqual([r.disponibilidad, r.enLineaAhora, r.caidas], [null, null, 0]);
});

test("una caída que llega al final del período sigue abierta", () => {
    const ms = [...cada(0, 50, true), ...cada(50, 60, false)];
    const cs = caidasDe(tramosDe(ms, min(0), min(60)), min(60));
    assert.deepEqual(cs.map((c) => c.hasta), [null]);
});

test("la serie se achica a casilleros parejos y deja null donde no hubo dato", () => {
    const ms = [m(0, true, 10), m(1, true, 30), m(30, false), m(59, true, 100)];
    const s = serieDe(ms, (x) => x.latencyMs, min(0), min(60), 6); // casilleros de diez minutos
    assert.deepEqual(s.map((p) => p.v), [20, null, null, null, null, 100]);
});

test("la línea de tiempo junta alertas y caídas, sin repetir la caída que ya tiene su alerta", () => {
    const alertas = [
        { id: "a1", type: "offline", severity: "critical", message: "Sin respuesta ISAPI (offline)", openedAt: new Date(min(21)).toISOString(), resolvedAt: new Date(min(30)).toISOString(), active: false },
        { id: "a2", type: "silencio", severity: "warning", message: "Sin lecturas hace 35 min", openedAt: new Date(min(50)).toISOString(), resolvedAt: null, active: true },
    ];
    const caidas = [{ desde: min(20), hasta: min(30), minutos: 10, clase: null }, { desde: min(5), hasta: min(6), minutos: 1, clase: null }];
    const l = lineaDeTiempo(alertas, caidas, min(60));
    assert.deepEqual(l.map((h) => [h.titulo, h.activa, h.tono]), [["Dejó de mandar eventos", true, "aviso"], ["Dejó de responder", false, "quieto"], ["Sin respuesta", false, "quieto"]]);
    assert.equal(l[0].minutos, 10); // sigue abierta: dura hasta ahora
});

test("no llegar, rechazar la clave y andar mal son tramos y caídas distintos", () => {
    const con = (desde: number, hasta: number, motivo: string) => cada(desde, hasta, false).map((x) => ({ ...x, motivo }));
    const ms = [...cada(0, 10, true), ...con(10, 20, "sin-red"), ...con(20, 40, "clave"), ...con(40, 50, "colgada"), ...cada(50, 60, true)];
    const ts = tramosDe(ms, min(0), min(60));
    assert.deepEqual(ts.map((t) => [t.estado, t.clase, Math.round((t.hasta - t.desde) / 60_000)]), [["bien", null, 10], ["mal", "conexion", 10], ["mal", "credenciales", 20], ["mal", "estado", 10], ["bien", null, 10]]);
    const l = lineaDeTiempo([], caidasDe(ts, min(60)), min(60));
    assert.deepEqual(l.map((h) => h.titulo), ["Error del equipo", "Rechazó la clave", "Sin conexión"]);
    // Una alerta «clave» abierta al minuto de la caída la reemplaza, igual que la de «offline».
    const conAlerta = lineaDeTiempo([{ id: "c", type: "clave", severity: "warning", message: "Error de credenciales: está en la red pero rechaza la clave guardada", openedAt: new Date(min(21)).toISOString(), resolvedAt: null, active: true }], caidasDe(ts, min(60)), min(60));
    assert.deepEqual(conAlerta.map((h) => [h.titulo, h.origen]), [["Error del equipo", "muestras"], ["Rechaza la clave", "alerta"], ["Sin conexión", "muestras"]]);
    // …aunque se haya abierto tarde, mientras la caída seguía. Y una «offline» no tapa una caída de credenciales.
    const tarde = lineaDeTiempo([{ id: "c", type: "clave", severity: "warning", message: "x", openedAt: new Date(min(35)).toISOString(), resolvedAt: null, active: true }], caidasDe(ts, min(60)), min(60));
    assert.equal(tarde.filter((h) => /clave/i.test(h.titulo)).length, 1);
    const otra = lineaDeTiempo([{ id: "o", type: "offline", severity: "critical", message: "x", openedAt: new Date(min(21)).toISOString(), resolvedAt: null, active: true }], caidasDe(ts, min(60)), min(60));
    assert.equal(otra.filter((h) => h.titulo === "Rechazó la clave").length, 1);
});

test("la duración se dice como una persona", () => {
    assert.deepEqual([duroLegible(12), duroLegible(130), duroLegible(120), duroLegible(1440 * 3 + 240)], ["12 min", "2 h 10 min", "2 h", "3 días 4 h"]);
});

// ── 30/12: las cámaras de intrusión guardan una muestra cada 5 minutos (el barrido), no cada minuto ──
test("con una muestra cada cinco minutos, el espacio entre dos muestras no es un hueco", () => {
    const cada5 = (desde: number, hasta: number, ok: boolean) => Array.from({ length: (hasta - desde) / 5 }, (_, i) => m(desde + i * 5, ok));
    const ms = [...cada5(0, 20, true), ...cada5(20, 30, false), ...cada5(30, 60, true)];
    // Leídas como si fueran de a una por minuto, cada espacio de cinco es «no se sabe»…
    assert.ok(tramosDe(ms, min(0), min(60)).some((t) => t.estado === "sin-dato"));
    // …y con su ritmo, son tres tramos seguidos.
    const ts = tramosDe(ms, min(0), min(60), 5 * 60_000);
    assert.deepEqual(ts.map((t) => [t.estado, Math.round((t.hasta - t.desde) / 60_000)]), [["bien", 20], ["mal", 10], ["bien", 30]]);
});

test("cada cinco minutos, un hueco de verdad sigue siendo un hueco", () => {
    const ms = [m(0, true), m(5, true), m(40, true), m(45, true), m(50, true), m(55, true)];
    const ts = tramosDe(ms, min(0), min(60), 5 * 60_000);
    // La última antes del hueco vale lo que dura un paso (5 min), no hasta la que sigue.
    assert.deepEqual(ts.map((t) => [t.estado, Math.round((t.hasta - t.desde) / 60_000)]), [["bien", 10], ["sin-dato", 30], ["bien", 20]]);
});
