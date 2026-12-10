// Lo último que pasó todavía no se puede reproducir (lib/grabacion-reciente.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { esMuyReciente, inicioPorDefecto, RECIENTE_SEG, REINTENTO_RECIENTE_SEG, RETRASO_GRABADOR_SEG } from "@/lib/grabacion-reciente";

const AHORA = Date.UTC(2026, 11, 10, 19, 33, 0);
/** Lo medido en el lab: hasta cuántos segundos atrás el grabador de las LPR todavía rechaza. */
const PEOR_ATRASO_MEDIDO_SEG = 120;

test("un tramo de hace un rato nomás es «todavía guardando», no «sin grabación»", () => {
    assert.equal(esMuyReciente(AHORA - 70_000, AHORA), true);   // el caso de Nico: la pestaña abría 70 s atrás
    assert.equal(esMuyReciente(AHORA - 105_000, AHORA), true);  // el grabador de las LPR todavía rechazaba
    assert.equal(esMuyReciente(AHORA - (RECIENTE_SEG + 1) * 1000, AHORA), false);
    assert.equal(esMuyReciente(AHORA - 3600_000, AHORA), false); // hace una hora, un 400 sí es «no grabó»
    assert.equal(esMuyReciente(NaN, AHORA), false);
});

test("«Grabación» abre detrás del peor atraso medido, y lo que se espera cubre ese atraso", () => {
    assert.equal(inicioPorDefecto(AHORA), AHORA - RETRASO_GRABADOR_SEG * 1000);
    assert.ok(RETRASO_GRABADOR_SEG > PEOR_ATRASO_MEDIDO_SEG, "abre donde el grabador ya entrega");
    assert.ok(RECIENTE_SEG > PEOR_ATRASO_MEDIDO_SEG, "mientras el grabador puede estar guardando, no se dice «sin grabación»");
    // Abrir por defecto no debe caer en la espera: tiene que reproducir de una.
    assert.ok(REINTENTO_RECIENTE_SEG >= 5, "no se martilla al grabador");
});

test("el servidor y los visores usan la misma regla, no un número suelto", () => {
    const ruta = readFileSync("src/app/api/nvr/playback/route.ts", "utf8");
    assert.match(ruta, /esMuyReciente\(t - pre \* 1000\)/);
    assert.match(ruta, /"muy-reciente"/);
    const modal = readFileSync("src/components/intrusion/LiveModal.tsx", "utf8");
    assert.doesNotMatch(modal, /Date\.now\(\) - 60000\)/, "la pestaña no vuelve a abrir en «hace 60 s»");
    assert.match(modal, /inicioPorDefecto\(\)/);
    assert.match(readFileSync("src/components/visor/GrabacionVisor.tsx", "utf8"), /"muy-reciente"/);
});
