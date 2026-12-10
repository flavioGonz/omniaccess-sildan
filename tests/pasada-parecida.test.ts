/** La misma pasada leída con chapa distinta (lib-pasada-parecida.js, 10/12). «LPR Salida» dispara doble. */
import test from "node:test";
import assert from "node:assert/strict";

type Lectura = { t: number; plate: string; eventoId?: string | null; userId?: string | null; credId?: string | null };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const L = require("../lib-pasada-parecida.js") as {
    VENTANA_MS: number;
    calidad(r: Lectura | null): number;
    cualQueda(previa: Lectura, nueva: Lectura): "previa" | "nueva" | "igual";
    gemela(nueva: Lectura, recientes: Lectura[], o?: { ventanaMs?: number }): Lectura | null;
    recordar(recientes: Lectura[], lectura: Lectura, o?: { ventanaMs?: number; tope?: number }): Lectura[];
};

const T0 = 1_000_000;
const r = (seg: number, plate: string, o: Partial<Lectura> = {}): Lectura => ({ t: T0 + seg * 1000, plate, ...o });

test("el caso de Nico: residente leído bien y, un segundo después, un OCR malo de la misma chapa", () => {
    // SDO3995 (residente) y 3913995 (no registrada) — a 1-2 caracteres, mismo segundo, misma cámara.
    const previa = r(0, "SDO3995", { userId: "u1", credId: "c1", eventoId: "e1" });
    const nueva = r(1, "SDO399S"); // un carácter cambiado, sin dueño
    const g = L.gemela(nueva, [previa]);
    assert.equal(g?.eventoId, "e1");
    // La que queda es la del residente: la nueva no mejora.
    assert.equal(L.cualQueda(previa, nueva), "previa");
});

test("si la lectura mala llega PRIMERO, gana igual la buena (no la que llegó antes)", () => {
    const previa = r(0, "SDO399S"); // mal OCR, sin dueño, abrió el evento
    const nueva = r(1, "SDO3995", { userId: "u1", credId: "c1" }); // la buena, del padrón
    assert.equal(L.gemela(nueva, [previa])?.plate, "SDO399S");
    assert.equal(L.cualQueda(previa, nueva), "nueva"); // hay que corregir el evento a la del padrón
});

test("dos residentes distintos con chapas parecidas en el mismo segundo = dos autos, no se juntan", () => {
    const previa = r(0, "SBA1234", { userId: "u1", credId: "c1" });
    const nueva = r(1, "SBA1284", { userId: "u2", credId: "c2" });
    assert.equal(L.gemela(nueva, [previa]), null);
});

test("chapa idéntica no es asunto de esta pieza: la maneja el antirrebote de siempre", () => {
    assert.equal(L.gemela(r(1, "SDO3995"), [r(0, "SDO3995", { eventoId: "e1" })]), null);
});

test("fuera de la ventana, o chapas muy distintas, no son la misma pasada", () => {
    assert.equal(L.gemela(r(9, "SDO399S"), [r(0, "SDO3995", { eventoId: "e1" })]), null); // 9 s > ventana
    assert.equal(L.gemela(r(1, "ABC1234"), [r(0, "SDO3995", { eventoId: "e1" })]), null); // nada que ver
});

test("dos visitantes: ninguno del padrón, se juntan igual y queda la de formato válido", () => {
    const previa = r(0, "SDO3995"); // formato válido, sin dueño
    const nueva = r(1, "SD03995"); // un cero en vez de O: sin formato de chapa
    assert.equal(L.gemela(nueva, [previa])?.plate, "SDO3995");
    assert.equal(L.cualQueda(previa, nueva), "previa"); // la previa tiene formato, la nueva no
    assert.equal(L.calidad(previa), 1);
    assert.equal(L.calidad(nueva), 0);
    // Y al revés: si la de formato llega después, se corrige a ella.
    assert.equal(L.cualQueda(nueva, previa), "nueva");
});

test("empate real: dos sin dueño y sin formato → se queda la que ya estaba", () => {
    assert.equal(L.cualQueda(r(0, "12AB"), r(1, "13AB")), "igual");
});

test("recordar tira lo viejo y no crece sin fin", () => {
    let l: Lectura[] = [];
    for (let i = 0; i < 20; i++) l = L.recordar(l, r(i, "P" + i), { ventanaMs: 5000, tope: 12 });
    assert.ok(l.length <= 12);
    // Todo lo que quedó está dentro de la ventana respecto de la última.
    const ult = l[l.length - 1].t;
    assert.ok(l.every((x) => ult - x.t <= 5000));
});

test("la gemela es la más cercana en el tiempo dentro de la ventana", () => {
    const recientes = [r(0, "SDO3995", { eventoId: "viejo" }), r(3, "SDO3990", { eventoId: "nuevo" })];
    assert.equal(L.gemela(r(3.5, "SDO399S"), recientes)?.eventoId, "nuevo");
});
