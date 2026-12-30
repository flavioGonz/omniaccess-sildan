import { test } from "node:test";
import assert from "node:assert/strict";
import { campos, leerDeTextos, renglones, problema, diferencias } from "../src/lib/dahua-termica-reglas";

// Como lo devuelve el grabador (recortado), canal 27 = índice 26.
const fuego = ["table.FireWarning[26][0].Enable=false", "table.FireWarning[26][0].TimeDurationEnable=false", "table.FireWarning[26][0].FireDuration=60", "table.FireWarning[26][0].DetectWindow[0].TargetSize=3", "table.FireWarning[26][0].DetectWindow[0].Sensitivity=5", "table.FireWarning[26][0].DetectWindow[0].Name=Region1", "table.FireWarning[2][0].Enable=true"].join("\r\n");
const punto = "table.HeatImagingThermometry[26].HotSpotColorMode=Auto\r\ntable.HeatImagingThermometry[26].HotSpotFollow=true";
const calor = "table.HeatImagingTemper[26].Enable=false\r\ntable.HeatImagingTemper[26].EventHandler.RecordEnable=true";
const caps = "caps.FireWarning.Sensitivity.Max=100.000000\r\ncaps.FireWarning.Sensitivity.Min=1.000000";
const t = leerDeTextos(26, { fuego, punto, calor, caps });

test("se lee el canal pedido y no el de al lado", () => {
    assert.equal(campos(fuego, "FireWarning[26][0].").Enable, "false");
    assert.deepEqual(t.fuego, { activo: false, sensibilidad: 5, tamano: 3, conDuracion: false, duracionSeg: 60 });
    assert.deepEqual(t.puntoCaliente, { seguir: true }); assert.deepEqual(t.calor, { activo: false });
    assert.deepEqual(t.limites, { sensMin: 1, sensMax: 100 });
});

test("un canal que no trae esas tablas no ofrece esas funciones", () => {
    const v = leerDeTextos(3, { fuego, punto, calor, caps: "" });
    assert.equal(v.fuego, null); assert.equal(v.puntoCaliente, null); assert.equal(v.calor, null);
    assert.deepEqual(v.limites, { sensMin: 1, sensMax: 100 });
});

test("sólo se escribe lo que cambia", () => {
    assert.deepEqual(renglones(26, t, { fuego: { activo: false, sensibilidad: 5 }, puntoCaliente: { seguir: true } }), []);
    assert.deepEqual(renglones(26, t, { fuego: { activo: true, sensibilidad: 60 }, calor: { activo: true } }), ["FireWarning[26][0].Enable=true", "FireWarning[26][0].DetectWindow[0].Sensitivity=60", "HeatImagingTemper[26].Enable=true"]);
    assert.deepEqual(renglones(26, t, { puntoCaliente: { seguir: false } }), ["HeatImagingThermometry[26].HotSpotFollow=false"]);
});

test("lo que no tiene sentido no se manda", () => {
    assert.match(problema(t, { fuego: { sensibilidad: 0 } })!, /sensibilidad/);
    assert.match(problema(t, { fuego: { duracionSeg: 99999 } })!, /duración/);
    assert.equal(problema(t, { fuego: { sensibilidad: 100, tamano: 10 } }), null);
    assert.match(problema(leerDeTextos(3, { fuego, punto, calor, caps }), { fuego: { activo: true } })!, /no tiene detección de fuego/);
});

test("si el equipo no dejó algo como se pidió, se dice", () => {
    assert.deepEqual(diferencias(t, { fuego: { activo: false } }), []);
    assert.deepEqual(diferencias(t, { fuego: { activo: true, sensibilidad: 60 } }), ["La detección de fuego quedó apagada.", "La sensibilidad quedó en 5."]);
});
