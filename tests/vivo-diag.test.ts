/** Cómo se dicen los datos decodificados del vivo (lib/vivo-diag; 4/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { decodificadoTxt, caudalTxt, retrasoTxt } from "@/lib/vivo-diag";

test("decodificado: códec, tamaño y cuadros; lo que no se sabe no se pone", () => {
    assert.equal(decodificadoTxt({ codec: "H.265", ancho: 2560, alto: 1440, fps: 25 }), "H.265 · 2560×1440 · 25 fps");
    assert.equal(decodificadoTxt({ codec: null, ancho: 640, alto: 360, fps: null }), "640×360");
    assert.equal(decodificadoTxt({ codec: "H.264", ancho: null, alto: null, fps: 0 }), "H.264 · 0 fps");
    assert.equal(decodificadoTxt({}), "");
});
test("caudal y retraso: en la unidad que se lee de un vistazo", () => {
    assert.equal(caudalTxt(146), "146 kbps");
    assert.equal(caudalTxt(4096), "4,1 Mbps");
    assert.equal(retrasoTxt(850), "850 ms");
    assert.equal(retrasoTxt(1240), "1,2 s");
});
