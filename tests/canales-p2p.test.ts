import test from "node:test";
import assert from "node:assert/strict";
import { canalesConDireccionP2p } from "@/lib/canales-p2p";

type Canal = { channel: number; ip?: string | null; ipReal?: string | null };

// 14/12/2026: el asistente mostraba 8 cámaras «para importar» de un grabador por P2P y al importar no creaba
// ninguna. La lista le ponía a cada canal su dirección «p2p:<ID>#<canal>» y la importación no.

test("grabador por P2P: cada canal queda con la dirección p2p:<ID>#<canal>, tenga o no IP en la red del cliente", () => {
    const c = canalesConDireccionP2p<Canal>("p2p:0006", [{ channel: 1, ip: "192.168.1.108" }, { channel: 2, ip: null }, { channel: 3 }]);
    assert.deepEqual(c.map((x) => x.ip), ["p2p:0006#1", "p2p:0006#2", "p2p:0006#3"]);
    assert.equal(c[0].ipReal, "192.168.1.108");
    assert.equal(c[1].ipReal, null);
});

test("grabador con dirección propia: los canales quedan como vinieron", () => {
    const canales: Canal[] = [{ channel: 1, ip: "192.168.1.108" }, { channel: 2, ip: null }];
    assert.deepEqual(canalesConDireccionP2p("179.27.94.154", canales), canales);
    assert.deepEqual(canalesConDireccionP2p(null, canales), canales);
});

test("no toca lo que recibe ni vuelve a traducir lo ya traducido (la lectura del grabador queda guardada un rato)", () => {
    const leidos: Canal[] = [{ channel: 4, ip: "10.0.0.4" }];
    const una = canalesConDireccionP2p("p2p:0006", leidos);
    assert.equal(leidos[0].ip, "10.0.0.4");
    const dos = canalesConDireccionP2p("p2p:0006", una);
    assert.equal(dos[0].ip, "p2p:0006#4");
    assert.equal(dos[0].ipReal, "10.0.0.4");
});
