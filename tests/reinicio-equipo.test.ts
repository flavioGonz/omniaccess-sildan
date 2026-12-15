// Reiniciar un equipo no es configurar, pero tampoco pasa solo por una red de sólo lectura (15/12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cambiaAlgo, esReinicio } from "@/lib/solo-lectura";

const conInterruptor = (valor: string | undefined, f: () => void) => {
    const antes = process.env.OMNI_PERMITE_REINICIO;
    if (valor === undefined) delete process.env.OMNI_PERMITE_REINICIO; else process.env.OMNI_PERMITE_REINICIO = valor;
    try { f(); } finally { if (antes === undefined) delete process.env.OMNI_PERMITE_REINICIO; else process.env.OMNI_PERMITE_REINICIO = antes; }
};

test("se reconoce el reinicio de Hikvision y el de Dahua, y nada más", () => {
    assert.equal(esReinicio("/ISAPI/System/reboot"), true);
    assert.equal(esReinicio("/cgi-bin/magicBox.cgi?action=reboot"), true);
    assert.equal(esReinicio("/ISAPI/System/status"), false);
    assert.equal(esReinicio("/ISAPI/System/factoryReset?mode=full"), false);
    assert.equal(esReinicio("/cgi-bin/magicBox.cgi?action=getSystemInfo"), false);
});

test("sin el interruptor, reiniciar cuenta como escritura: la red de sólo lectura lo frena", () => {
    conInterruptor(undefined, () => {
        assert.equal(cambiaAlgo("PUT", "/ISAPI/System/reboot"), true);
        assert.equal(cambiaAlgo("GET", "/cgi-bin/magicBox.cgi?action=reboot"), true);
    });
});

test("con OMNI_PERMITE_REINICIO=1 pasa el reinicio, y sólo el reinicio", () => {
    conInterruptor("1", () => {
        assert.equal(cambiaAlgo("PUT", "/ISAPI/System/reboot"), false);
        assert.equal(cambiaAlgo("GET", "/cgi-bin/magicBox.cgi?action=reboot"), false);
        assert.equal(cambiaAlgo("PUT", "/ISAPI/System/factoryReset?mode=full"), true);
        assert.equal(cambiaAlgo("PUT", "/ISAPI/System/time"), true);
    });
});
