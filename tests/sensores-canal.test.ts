import test from "node:test";
import assert from "node:assert/strict";
import { conDireccionPorSensor, esModeloTermico, esTermica, ipSinSensor } from "@/lib/sensores-canal";

// 14/12/2026: dos térmicas híbridas detrás de un grabador, cada una en dos canales con la misma IP.
type C = { channel: number; ip?: string | null; ipReal?: string | null; sensorDe?: number | null };

test("el segundo canal de la misma IP es otra cámara, con dirección <ip>#2; el primero queda igual", () => {
    const c = conDireccionPorSensor<C>([{ channel: 27, ip: "192.168.1.43", sensorDe: 26 }, { channel: 26, ip: "192.168.1.43" }, { channel: 28, ip: "192.168.1.12" }]);
    assert.deepEqual(c.map((x) => [x.channel, x.ip]), [[26, "192.168.1.43"], [27, "192.168.1.43#2"], [28, "192.168.1.12"]]);
    assert.equal(c[1].ipReal, "192.168.1.43");
    assert.equal(c[1].sensorDe, 26);
});

test("sin IP, por P2P o ya traducido, no se toca", () => {
    const canales: C[] = [{ channel: 1, ip: null }, { channel: 2, ip: "p2p:0006#2" }, { channel: 3, ip: "p2p:0006#3" }, { channel: 4, ip: "10.0.0.4" }, { channel: 5, ip: "10.0.0.4#2" }];
    assert.deepEqual(conDireccionPorSensor(canales), canales);
});

test("tres sensores: #2 y #3", () => {
    assert.deepEqual(conDireccionPorSensor<C>([{ channel: 1, ip: "10.0.0.9" }, { channel: 2, ip: "10.0.0.9" }, { channel: 3, ip: "10.0.0.9" }]).map((x) => x.ip), ["10.0.0.9", "10.0.0.9#2", "10.0.0.9#3"]);
});

test("térmica es el segundo sensor de un modelo térmico; el visible de la misma cámara, no", () => {
    assert.equal(esModeloTermico("DH-TPC-BF2221P-BD"), true);
    assert.equal(esModeloTermico("DS-2TD2628-3/QA"), true);
    assert.equal(esModeloTermico("DH-IPC-HFW2449SP-S-IL-0280B"), false);
    assert.equal(esTermica({ deviceModel: "DH-TPC-BF2221P-BD", ip: "192.168.1.43#2" }), true);
    assert.equal(esTermica({ deviceModel: "DH-TPC-BF2221P-BD", ip: "192.168.1.43" }), false);
    assert.equal(esTermica({ deviceModel: "DH-P3D-3F-PV-P", ip: "p2p:OMNI-SST-0002#2" }), false);
    assert.equal(esTermica(null), false);
    assert.equal(ipSinSensor("192.168.1.43#2"), "192.168.1.43");
});
