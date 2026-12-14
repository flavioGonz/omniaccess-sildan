import test from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const G = require("../lib-grabadores-vigia.js");

// 14/12/2026: un grabador 8 horas sin llamar y otro que pasó de 4 a 12 cámaras sin video, sin que nadie se enterara.
const canales = (off: number[]) => Array.from({ length: 30 }, (_, i) => ({ ch: i + 1, nombre: `CAM ${i + 1}`, enLinea: !off.includes(i + 1) }));

test("un grabador que no llama se dice con su último contacto", () => {
    const t = Date.parse("2026-12-14T15:00:00Z");
    assert.equal(G.estadoDeLlamada({ conectado: true, desde: "2026-12-14T14:18:08Z" }, t).ok, true);
    const r = G.estadoDeLlamada({ conectado: false, ultimoContacto: "2026-12-14T11:36:10Z" }, t);
    assert.equal(r.ok, false);
    assert.match(r.detalle, /último contacto fue a las 08:36 \(hace 204 min\)/);
    assert.equal(G.estadoDeLlamada({ conectado: false }, t).detalle, "no llama al centro");
});

test("la primera vez es el punto de partida: lo que ya estaba sin video no se avisa", () => {
    const r = G.cambioDeCanales(undefined, canales([3, 10]));
    assert.equal(r.cambio, null);
    assert.equal(r.m.base, "3,10");
});

test("un cambio se avisa cuando se sostiene tres vueltas; un parpadeo, no", () => {
    let m = G.cambioDeCanales(undefined, canales([3, 10])).m;
    let r = G.cambioDeCanales(m, canales([3, 10, 18])); assert.equal(r.cambio, null); m = r.m;
    r = G.cambioDeCanales(m, canales([3, 10])); assert.equal(r.cambio, null); m = r.m;      // volvió: era un parpadeo
    for (let i = 0; i < G.VECES - 1; i++) { r = G.cambioDeCanales(m, canales([3, 10, 18, 26])); assert.equal(r.cambio, null); m = r.m; }
    r = G.cambioDeCanales(m, canales([3, 10, 18, 26]));
    assert.deepEqual(r.cambio.perdidas.map((c: { ch: number }) => c.ch), [18, 26]);
    assert.equal(r.cambio.total, 4);
    assert.equal(G.cambioDeCanales(r.m, canales([3, 10, 18, 26])).cambio, null);            // ya avisado
});

test("el aviso dice cuáles se perdieron, cuáles volvieron y cómo queda", () => {
    const c = { perdidas: [{ ch: 18, nombre: "PICADERO" }, { ch: 26, nombre: "RALLADO" }], recuperadas: [{ ch: 3, nombre: "CALDERA" }], total: 3 };
    assert.equal(G.textoDeCanales("Farming", c, 30), "⚠️ OmniAccess · «Farming» perdió 2 cámaras: PICADERO (18), RALLADO (26)\nY recuperó una cámara: CALDERA (3)\nAhora tiene 3 de 30 sin video.");
    assert.equal(G.textoDeCanales("Farming", { perdidas: [], recuperadas: [{ ch: 3, nombre: "CALDERA" }], total: 0 }, 30), "✅ OmniAccess · «Farming» recuperó una cámara: CALDERA (3)\nAhora tiene las 30 con video.");
});
