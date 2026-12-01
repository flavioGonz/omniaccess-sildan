/** La lista negra leída por OmniVision y no por la cámara (lib/lista-negra-relectura, 1/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { relecturaParaAvisar } from "@/lib/lista-negra-relectura";

test("la cámara leyó otra parecida y OmniVision, con confianza, la correcta: se mira la lista con ésa", () => {
    assert.equal(relecturaParaAvisar({ estado: "LEIDA", plate: "SCH1707" }, "SDH1707"), "SCH1707");
});
test("la cámara no leyó nada: vale igual", () => {
    assert.equal(relecturaParaAvisar({ estado: "LEIDA", plate: "sch 1707" }, "NO_LEIDA"), "SCH1707");
    assert.equal(relecturaParaAvisar({ estado: "LEIDA", plate: "SCH1707" }, null), "SCH1707");
});
test("si es la misma que leyó la cámara no se avisa dos veces", () => {
    assert.equal(relecturaParaAvisar({ estado: "LEIDA", plate: "SCH1707" }, "SCH-1707"), null);
});
test("una lectura dudosa no hace sonar la guardia", () => {
    assert.equal(relecturaParaAvisar({ estado: "DUDOSA", plate: "SCH1707" }, "SDH1707"), null);
    assert.equal(relecturaParaAvisar({ estado: "SIN_CHAPA", plate: null }, "SDH1707"), null);
    assert.equal(relecturaParaAvisar({ estado: "LEIDA", plate: "" }, "SDH1707"), null);
});
