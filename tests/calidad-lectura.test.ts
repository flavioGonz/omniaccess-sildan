/** El grado de una lectura para los puntos del calibrador (lib/calidad-lectura; 4/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { calidadDeLectura, resumenDeLecturas, radioDePunto, anchoTxt, RADIO_MIN, RADIO_MAX } from "@/lib/calidad-lectura";

test("calidad: manda la peor de las dos señales", () => {
    assert.equal(calidadDeLectura({ conf: 97, w: 0.06 }).calidad, "buena");
    // Confianza alta con la chapa chica: es un aviso de encuadre, no una lectura buena.
    assert.deepEqual(calidadDeLectura({ conf: 97, w: 0.018 }), { calidad: "floja", porConf: "buena", porAncho: "floja" });
    assert.deepEqual(calidadDeLectura({ conf: 97, w: 0.022 }), { calidad: "justa", porConf: "buena", porAncho: "justa" });
    // Chapa grande leída con poca confianza: decide la confianza.
    assert.deepEqual(calidadDeLectura({ conf: 64, w: 0.07 }), { calidad: "floja", porConf: "floja", porAncho: "buena" });
    assert.equal(calidadDeLectura({ conf: 78, w: 0.07 }).calidad, "justa");
});
test("calidad: los cortes son inclusivos hacia arriba", () => {
    assert.equal(calidadDeLectura({ conf: 85, w: 0.025 }).calidad, "buena");
    assert.equal(calidadDeLectura({ conf: 84, w: 0.025 }).calidad, "justa");
    assert.equal(calidadDeLectura({ conf: 70, w: 0.02 }).calidad, "justa");
    assert.equal(calidadDeLectura({ conf: 69, w: 0.05 }).calidad, "floja");
});
test("calidad: sin confianza informada decide el tamaño, y no se inventa un número", () => {
    assert.deepEqual(calidadDeLectura({ conf: null, w: 0.05 }), { calidad: "buena", porConf: null, porAncho: "buena" });
    assert.equal(calidadDeLectura({ conf: null, w: 0.015 }).calidad, "floja");
    assert.equal(calidadDeLectura({ conf: NaN, w: 0.05 }).porConf, null);
});
test("resumen: cuenta cada grado y dice si las chapas entran chicas", () => {
    const r = resumenDeLecturas([{ conf: 97, w: 0.021 }, { conf: 96, w: 0.019 }, { conf: 97, w: 0.022 }, { conf: null, w: 0.06 }, { conf: 60, w: 0.07 }]);
    assert.deepEqual([r.total, r.buena, r.justa, r.floja], [5, 1, 2, 2]);
    assert.equal(r.anchoMediano, 0.022);
    assert.equal(r.confMediana, 96.5);   // el que no informó confianza no entra en la mediana
    assert.equal(r.chicas, true);
    const bien = resumenDeLecturas([{ conf: 97, w: 0.07 }, { conf: 97, w: 0.02 }, { conf: 97, w: 0.06 }]);
    assert.equal(bien.chicas, false);
    const vacio = resumenDeLecturas([]);
    assert.deepEqual([vacio.total, vacio.anchoMediano, vacio.confMediana, vacio.chicas], [0, null, null, false]);
});
test("punto: el radio crece con la chapa y no se sale de la escala", () => {
    assert.equal(radioDePunto(0.001), RADIO_MIN);
    assert.equal(radioDePunto(0.5), RADIO_MAX);
    assert.ok(radioDePunto(0.02) < radioDePunto(0.035) && radioDePunto(0.035) < radioDePunto(0.07));
    assert.equal(anchoTxt(0.0214), "2,1 %");
});
