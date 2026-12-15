import test from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const S = require("../lib-silencios.js");

// 15/12/2026: «silencias los avisos pero sigue avisando». Quien preguntaba sólo con la cámara no encontraba el
// silencio puesto sobre su grabador.
const base = (silencios: unknown[]) => ({
    setting: { findUnique: async ({ where }: { where: { key: string } }) => where.key === "INTRUSION_SILENCIOS" ? { value: JSON.stringify({ silencios }) }
        : where.key === "NVR_CHANNEL_MAP" ? { value: JSON.stringify({ "10.0.0.5": { nvr: "nvr1", ch: 3 }, "10.0.0.5#2": { nvr: "nvr1", ch: 4 }, "10.0.0.9": { nvrId: "nvr2", ch: 1 } }) } : null },
    device: { findMany: async () => [{ id: "camA", ip: "10.0.0.5" }, { id: "camTermica", ip: "10.0.0.5#2" }, { id: "camB", ip: "10.0.0.9" }, { id: "suelta", ip: "10.0.0.77" }] },
});

test("un silencio sobre el grabador alcanza a sus cámaras aunque sólo se pregunte por la cámara", async () => {
    const p = base([{ alcance: "grabador", id: "nvr1", nombre: "Sitio 1", desde: Date.now(), hasta: null }]);
    await S.leer(p, true);
    assert.equal((await S.deEvento(p, { deviceId: "camA" }))?.id, "nvr1");
    assert.equal((await S.deEvento(p, { deviceId: "camTermica" }))?.id, "nvr1");
    assert.equal(await S.deEvento(p, { deviceId: "camB" }), null);      // es de otro grabador
    assert.equal(await S.deEvento(p, { deviceId: "suelta" }), null);    // no cuelga de ninguno
    assert.equal((await S.deEvento(p, { deviceId: "nvrch-nvr1-7" }))?.id, "nvr1"); // un canal sin cámara cargada
});

test("el silencio de una cámara sigue siendo sólo de esa cámara", async () => {
    const p = base([{ alcance: "camara", id: "camA", nombre: "A", desde: Date.now(), hasta: null }]);
    await S.leer(p, true);
    assert.equal((await S.deEvento(p, { deviceId: "camA" }))?.id, "camA");
    assert.equal(await S.deEvento(p, { deviceId: "camTermica" }), null);
});
