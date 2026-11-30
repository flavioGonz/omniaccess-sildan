import test from "node:test";
import assert from "node:assert/strict";
import { diaYNoche, peoresHoras, sugerencias, estadoTasa, type Hora } from "@/lib/tasa-lectura";

const horas = (f: (h: number) => [number, number]): Hora[] => Array.from({ length: 24 }, (_, h) => { const [total, read] = f(h); return { hour: h, total, read, ratePct: total ? Math.round((read / total) * 1000) / 10 : null }; });

test("tasa: las horas peores necesitan intentos suficientes", () => {
    const hs = horas((h) => (h === 3 ? [2, 0] : h === 20 ? [40, 10] : h === 21 ? [30, 15] : [20, 19]));
    const p = peoresHoras(hs);
    assert.deepEqual(p.map((x) => x.hour), [20, 21], "la de las 3 tiene dos intentos: no se juzga");
});
test("tasa: día y noche por separado", () => {
    const hs = horas((h) => ([19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6].includes(h) ? [10, 3] : [10, 9]));
    const { dia, noche } = diaYNoche(hs);
    assert.equal(dia, 90); assert.equal(noche, 30);
});
test("tasa: una cámara que cae de noche lo dice con los números", () => {
    const hs = horas((h) => ([19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6].includes(h) ? [10, 3] : [10, 9]));
    const s = sugerencias({ metodo: "anpr", total: 240, read: 144, ratePct: 60, horas: hs });
    assert.equal(s[0].titulo, "Cae de noche"); assert.match(s[0].detalle, /30%.*90%/);
    assert.ok(!s.some((x) => x.titulo === "Lee poco todo el día"), "no se dice dos veces lo mismo");
});
test("tasa: OmniVision por escena y zona que descarta", () => {
    const hs = horas(() => [10, 1]);
    const s = sugerencias({ metodo: "omnivision", total: 240, read: 24, ratePct: 10, horas: hs, minutosEscenaPct: 80, fueraDeLinea: 30 });
    assert.equal(s[0].titulo, "Dispara por escena");
    assert.ok(s.some((x) => x.titulo === "La zona descarta lecturas buenas"));
    assert.ok(s.some((x) => x.titulo === "Lee poco todo el día"));
});
test("tasa: ANPR que OmniVision rescata, y pocos datos", () => {
    const s = sugerencias({ metodo: "anpr", total: 100, read: 60, ratePct: 60, horas: horas(() => [4, 2]), recuperadas: 25 });
    assert.ok(s.some((x) => x.titulo === "OmniVision lee lo que la cámara no"));
    assert.equal(sugerencias({ metodo: "anpr", total: 3, read: 1, ratePct: 33, horas: [] })[0].titulo, "Pocos datos");
    assert.equal(estadoTasa(95), "bien"); assert.equal(estadoTasa(80), "regular"); assert.equal(estadoTasa(10), "mal"); assert.equal(estadoTasa(null), "sin datos");
});

// ── Reiniciar la medición (30/11) ───────────────────────────────────────────────────────────
import { SIN_REINICIO, desdeCuando, leerReinicio, quitarReinicio, reiniciar } from "@/lib/tasa-lectura";

const LUNES_15 = new Date("2026-11-30T18:00:00.000Z"), HACE_7 = new Date("2026-11-23T18:00:00.000Z");

test("sin reinicio se cuenta todo el período", () => {
    assert.deepEqual(desdeCuando(SIN_REINICIO, "cam1", HACE_7), { desde: HACE_7, reinicio: null, propio: false });
});

test("reiniciar todas: se cuenta desde ese momento y no se toca nada más", () => {
    const r = reiniciar(SIN_REINICIO, LUNES_15);
    assert.deepEqual(r, { todas: "2026-11-30T18:00:00.000Z", camaras: {} });
    assert.deepEqual(desdeCuando(r, "cam1", HACE_7), { desde: LUNES_15, reinicio: "2026-11-30T18:00:00.000Z", propio: false });
});

test("reiniciar una sola cámara no recorta a las demás", () => {
    const r = reiniciar(SIN_REINICIO, LUNES_15, "cam1");
    assert.equal(desdeCuando(r, "cam1", HACE_7).propio, true);
    assert.equal(desdeCuando(r, "cam1", HACE_7).reinicio, "2026-11-30T18:00:00.000Z");
    assert.deepEqual(desdeCuando(r, "cam2", HACE_7), { desde: HACE_7, reinicio: null, propio: false });
});

test("manda el reinicio más reciente: el de todas o el de la cámara", () => {
    const antes = new Date("2026-11-28T12:00:00.000Z");
    // La cámara se reinició después que todas: manda el suyo.
    const a = reiniciar(reiniciar(SIN_REINICIO, antes), LUNES_15, "cam1");
    assert.deepEqual(desdeCuando(a, "cam1", HACE_7), { desde: LUNES_15, reinicio: LUNES_15.toISOString(), propio: true });
    assert.equal(desdeCuando(a, "cam2", HACE_7).reinicio, antes.toISOString());
    // Reiniciar todas después absorbe el propio: no quedan marcas viejas dando vueltas.
    assert.deepEqual(reiniciar(a, new Date("2026-12-01T10:00:00.000Z")).camaras, {});
});

test("si el período elegido empieza después del reinicio, el reinicio no recorta nada", () => {
    const r = reiniciar(SIN_REINICIO, new Date("2026-11-20T10:00:00.000Z"));
    assert.deepEqual(desdeCuando(r, "cam1", HACE_7), { desde: HACE_7, reinicio: null, propio: false });
});

test("quitar el reinicio deja todo como estaba; quitar el de una cámara deja el de todas", () => {
    const r = reiniciar(reiniciar(SIN_REINICIO, new Date("2026-11-28T12:00:00.000Z")), LUNES_15, "cam1");
    assert.deepEqual(quitarReinicio(r, "cam1"), { todas: "2026-11-28T12:00:00.000Z", camaras: {} });
    assert.deepEqual(quitarReinicio(r), { todas: null, camaras: {} });
    // No cambia el que se le pasó.
    assert.deepEqual(Object.keys(r.camaras), ["cam1"]);
});

test("lo guardado roto no esconde datos: se mide todo", () => {
    assert.deepEqual(leerReinicio(null), { todas: null, camaras: {} });
    assert.deepEqual(leerReinicio("{no es json"), { todas: null, camaras: {} });
    assert.deepEqual(leerReinicio({ todas: "ayer", camaras: { cam1: "nunca", cam2: "2026-11-30T18:00:00Z" } }), { todas: null, camaras: { cam2: "2026-11-30T18:00:00.000Z" } });
    assert.deepEqual(leerReinicio(JSON.stringify(reiniciar(SIN_REINICIO, LUNES_15, "cam1"))), { todas: null, camaras: { cam1: LUNES_15.toISOString() } });
});
