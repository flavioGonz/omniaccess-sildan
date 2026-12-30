import { test } from "node:test";
import assert from "node:assert/strict";
import { camarasCaidas, camaraDeFlujo } from "../src/lib/grabadores-caidos-reglas";

const nombres = new Map([["nvr1", "Grabador Uno"], ["cam9", "Cámara suelta"]]);
const camaras = [{ id: "c1", ip: "192.168.2.10" }, { id: "c2", ip: "192.168.2.11" }, { id: "c3", ip: "p2p:0005#1" }, { id: "cam9", ip: "p2p:0009" }];
const mapa = { "192.168.2.10": { nvrId: "nvr1", ch: 1 }, "192.168.2.11": { nvr: "nvr1", ch: 2 }, "p2p:0005#1": { nvrId: "nvr2", ch: 1 } };

test("sin cortes abiertos no hay cámaras caídas", () => { assert.deepEqual(camarasCaidas([], nombres, camaras, mapa), {}); });

test("las cámaras de un grabador que no llama quedan caídas, con su nombre y desde cuándo", () => {
    const r = camarasCaidas([{ deviceId: "nvr1", inicio: "2026-12-30T11:31:21.000Z" }], nombres, camaras, mapa);
    assert.deepEqual(Object.keys(r).sort(), ["c1", "c2"]);
    assert.deepEqual(r.c1, { grabador: "Grabador Uno", desde: "2026-12-30T11:31:21.000Z" });
});

test("las de otro grabador no se tocan, y la cámara suelta es su propio equipo", () => {
    const r = camarasCaidas([{ deviceId: "cam9", inicio: new Date("2026-12-30T10:00:00Z") }], nombres, camaras, mapa);
    assert.deepEqual(Object.keys(r), ["cam9"]); assert.equal(r.cam9.grabador, "Cámara suelta");
});

test("de la dirección del video sale el id de la cámara, con o sin HD", () => {
    assert.equal(camaraDeFlujo("/go2rtc/api/stream.mp4?src=lpr_cmwdpdpxt00014c5dye7hkjdc&_=3.1"), "cmwdpdpxt00014c5dye7hkjdc");
    assert.equal(camaraDeFlujo("/go2rtc/api/webrtc?src=lpr_cmwdpdpxt00014c5dye7hkjdc_hd"), "cmwdpdpxt00014c5dye7hkjdc");
    assert.equal(camaraDeFlujo("/otra/cosa"), null);
});
