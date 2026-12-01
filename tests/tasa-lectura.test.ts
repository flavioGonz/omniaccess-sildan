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

// ── La cuenta de las interiores (1/12) ──────────────────────────────────────────────────────
import { intentosDeRafagas, VACIAS_MIN_RAFAGAS } from "@/lib/tasa-lectura";

test("interiores: el intento es la ráfaga que tenía una chapa nueva para leer", () => {
    // Lo medido el 30/11 en tres cámaras: 40 vacías, 26 releídas, 35 útiles y 27 fallidas.
    assert.deepEqual(intentosDeRafagas({ utiles: 35, fallidas: 27, viejas: 0, viejasLeidas: 0 }), { total: 62, read: 35 });
});
test("interiores: las ráfagas anteriores al cambio se cuentan como se contaban", () => {
    assert.deepEqual(intentosDeRafagas({ utiles: 0, fallidas: 0, viejas: 128, viejasLeidas: 35 }), { total: 128, read: 35 });
    // Mezcladas: cada parte con su cuenta, sin inventarle un desglose a las viejas.
    assert.deepEqual(intentosDeRafagas({ utiles: 10, fallidas: 5, viejas: 100, viejasLeidas: 8 }), { total: 115, read: 18 });
});
test("interiores: una cámara que dispara sin chapa a la vista lo dice, aunque le queden pocos intentos", () => {
    const s = sugerencias({ metodo: "omnivision", total: 6, read: 4, ratePct: 66.7, horas: [], rafagas: 300, vacias: 280, releidas: 14, fallidas: 2, sinDesglose: 0 });
    assert.equal(s[0].titulo, "Dispara sin una chapa a la vista"); assert.match(s[0].detalle, /280 de 300/);
    assert.equal(s[1].titulo, "Pocos datos"); assert.match(s[1].detalle, /6 ráfagas con una chapa para leer/);
});
test("interiores: las vacías se miden sobre las ráfagas que guardaron la clase, no sobre las viejas", () => {
    const hs = horas(() => [10, 9]);
    // 500 ráfagas, 480 anteriores al cambio: quedan 20 con desglose y 5 vacías (25 %): no avisa.
    assert.ok(!sugerencias({ metodo: "omnivision", total: 240, read: 216, ratePct: 90, horas: hs, rafagas: 500, vacias: 5, sinDesglose: 480 }).some((x) => x.titulo === "Dispara sin una chapa a la vista"));
    // Y con menos del mínimo de ráfagas no se juzga.
    assert.ok(!sugerencias({ metodo: "omnivision", total: 240, read: 216, ratePct: 90, horas: hs, rafagas: VACIAS_MIN_RAFAGAS - 1, vacias: VACIAS_MIN_RAFAGAS - 1, sinDesglose: 0 }).some((x) => x.titulo === "Dispara sin una chapa a la vista"));
});
test("interiores: «ve la chapa pero no la lee» compara ráfagas con ráfagas, y sin desglose dice recortes", () => {
    const hs = horas(() => [10, 3]);
    const nueva = sugerencias({ metodo: "omnivision", total: 240, read: 72, ratePct: 30, horas: hs, rafagas: 400, vacias: 100, releidas: 60, fallidas: 168, sinDesglose: 0, descartes: 900 });
    const t = nueva.find((x) => x.titulo === "Ve la chapa pero no la lee");
    assert.ok(t); assert.match(t!.detalle, /En 168 ráfagas/); assert.doesNotMatch(t!.detalle, /900/);
    const vieja = sugerencias({ metodo: "omnivision", total: 240, read: 72, ratePct: 30, horas: hs, descartes: 900 });
    const v = vieja.find((x) => x.titulo === "Ve la chapa pero no la lee");
    assert.ok(v); assert.match(v!.detalle, /900 recortes descartados/); assert.doesNotMatch(v!.detalle, /ráfagas sin lectura/);
});
test("interiores: con las dos cuentas mezcladas, «ve la chapa pero no la lee» sigue con la regla de antes", () => {
    // Lo visto en el lab a los 8 minutos del cambio: 293 ráfagas viejas, 2 nuevas con 1 fallida.
    const s = sugerencias({ metodo: "omnivision", total: 295, read: 36, ratePct: 12.2, horas: horas(() => [12, 1]), rafagas: 295, vacias: 0, releidas: 0, fallidas: 1, sinDesglose: 293, descartes: 280 });
    const v = s.find((x) => x.titulo === "Ve la chapa pero no la lee");
    assert.ok(v, "no se pierde el aviso por tener dos ráfagas nuevas"); assert.match(v!.detalle, /280 recortes descartados/);
});
