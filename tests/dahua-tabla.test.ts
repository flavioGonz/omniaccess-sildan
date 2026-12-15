import test from "node:test";
import assert from "node:assert/strict";
import { aTabla, renglonesDeCambio } from "@/lib/dahua-tabla";

// 15/12/2026: el calibrador decía «la cámara no tiene nada dibujado» de cámaras con reglas activas, detrás de un grabador con dirección propia.
// Renglones copiados de la respuesta real de un grabador (canal 37, índice 36).
const TEXTO = [
    "table.RemoteVideoAnalyseRule[36][0].Enable=false", "table.RemoteVideoAnalyseRule[36][0].Type=VideoAbnormalDetection",
    "table.RemoteVideoAnalyseRule[36][1].Class=Normal", "table.RemoteVideoAnalyseRule[36][1].Config.DetectRegion[0][0]=127", "table.RemoteVideoAnalyseRule[36][1].Config.DetectRegion[0][1]=8045",
    "table.RemoteVideoAnalyseRule[36][1].Config.DetectRegion[1][0]=4000", "table.RemoteVideoAnalyseRule[36][1].Config.DetectRegion[1][1]=8045", "table.RemoteVideoAnalyseRule[36][1].Config.DetectRegion[2][0]=4000", "table.RemoteVideoAnalyseRule[36][1].Config.DetectRegion[2][1]=100",
    "table.RemoteVideoAnalyseRule[36][1].Config.Direction=Both", "table.RemoteVideoAnalyseRule[36][1].Config.SizeFilter.MinSize[0]=0", "table.RemoteVideoAnalyseRule[36][1].Enable=true", "table.RemoteVideoAnalyseRule[36][1].Name=Regla1", "table.RemoteVideoAnalyseRule[36][1].Type=CrossRegionDetection",
    "table.RemoteVideoAnalyseRule[36][3].Config.DetectLine[0][0]=8064", "table.RemoteVideoAnalyseRule[36][3].Config.DetectLine[0][1]=3014", "table.RemoteVideoAnalyseRule[36][3].Config.DetectLine[1][0]=7900", "table.RemoteVideoAnalyseRule[36][3].Config.DetectLine[1][1]=6003",
    "table.RemoteVideoAnalyseRule[36][3].Config.Direction=Both", "table.RemoteVideoAnalyseRule[36][3].Enable=true", "table.RemoteVideoAnalyseRule[36][3].Name=Regla3", "table.RemoteVideoAnalyseRule[36][3].Type=CrossLineDetection",
    "table.RemoteVideoAnalyseRule[37][0].Type=CrossLineDetection",
].join("\r\n");

test("el texto del grabador se arma como la tabla que entrega el registro", () => {
    const t = aTabla(TEXTO, "RemoteVideoAnalyseRule[36]") as { Type?: string; Enable?: boolean; Name?: string; Config?: { DetectRegion?: number[][]; DetectLine?: number[][]; Direction?: string; SizeFilter?: { MinSize?: number[] } } }[];
    assert.equal(t.length, 4);
    assert.equal(t[0].Enable, false);
    assert.deepEqual(t[1].Config?.DetectRegion, [[127, 8045], [4000, 8045], [4000, 100]]);
    assert.deepEqual([t[1].Type, t[1].Name, t[1].Enable, t[1].Config?.SizeFilter?.MinSize?.[0]], ["CrossRegionDetection", "Regla1", true, 0]);
    assert.equal(t[2], undefined);                                   // el índice que el grabador no mandó queda vacío, no inventado
    assert.deepEqual(t[3].Config?.DetectLine, [[8064, 3014], [7900, 6003]]);
});

test("un error del equipo o una tabla que no vino no es una tabla vacía", () => {
    assert.equal(aTabla("Error\r\nBad Request!", "RemoteVideoAnalyseRule[36]"), null);
    assert.equal(aTabla(TEXTO, "RemoteVideoAnalyseRule[5]"), null);
    assert.equal(aTabla("", "RemoteVideoAnalyseRule[36]"), null);
});

test("sólo se manda lo que cambió, y un dibujo más corto rellena con su último punto", () => {
    const antes = aTabla(TEXTO, "RemoteVideoAnalyseRule[36]") as never[];
    const ahora = JSON.parse(JSON.stringify(antes));
    assert.deepEqual(renglonesDeCambio("RemoteVideoAnalyseRule[36]", antes, ahora), []);
    ahora[3].Config.DetectLine = [[100, 200], [300, 400], [500, 600]]; ahora[3].Config.Direction = "LeftToRight";
    assert.deepEqual(renglonesDeCambio("RemoteVideoAnalyseRule[36]", antes, ahora), [
        "RemoteVideoAnalyseRule[36][3].Config.DetectLine[0][0]=100", "RemoteVideoAnalyseRule[36][3].Config.DetectLine[0][1]=200",
        "RemoteVideoAnalyseRule[36][3].Config.DetectLine[1][0]=300", "RemoteVideoAnalyseRule[36][3].Config.DetectLine[1][1]=400",
        "RemoteVideoAnalyseRule[36][3].Config.DetectLine[2][0]=500", "RemoteVideoAnalyseRule[36][3].Config.DetectLine[2][1]=600",
        "RemoteVideoAnalyseRule[36][3].Config.Direction=LeftToRight",
    ]);
    const corto = JSON.parse(JSON.stringify(antes)); corto[1].Config.DetectRegion = [[1, 2], [3, 4]];
    assert.deepEqual(renglonesDeCambio("RemoteVideoAnalyseRule[36]", antes, corto).slice(-2), ["RemoteVideoAnalyseRule[36][1].Config.DetectRegion[2][0]=3", "RemoteVideoAnalyseRule[36][1].Config.DetectRegion[2][1]=4"]);
});
