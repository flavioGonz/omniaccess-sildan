import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const V = require("../lib-timelapse-video.js");

// 13/12/2026: el video de un timelapse. Lo que se prueba acá es lo que no necesita ffmpeg.

test("repartir deja todo si entra, y si no toma parejo con la primera y la última", () => {
    assert.deepEqual(V.repartir([1, 2, 3], 5), [1, 2, 3]);
    const mil = Array.from({ length: 1000 }, (_, i) => i);
    const r = V.repartir(mil, 100);
    assert.equal(r.length, 100); assert.equal(r[0], 0); assert.equal(r[99], 999);
    assert.ok(r.every((x: number, i: number) => i === 0 || x > r[i - 1]), "en orden y sin repetir");
});

test("la marca de tiempo del ASS", () => {
    assert.equal(V.marca(0), "0:00:00.00");
    assert.equal(V.marca(1 / 24), "0:00:00.04");
    assert.equal(V.marca(3725.5), "1:02:05.50");
});

test("el reloj va en la hora del sitio, no en la del servidor", () => {
    // 13:05 UTC son las 10:05 en Montevideo.
    assert.match(V.reloj(Date.parse("2026-12-13T13:05:00Z")), /13\/12\/2026 10:05$/);
});

test("la barra lleva un renglón de hora por foto y el título sin llaves ni saltos", () => {
    const t0 = Date.parse("2026-12-13T13:00:00Z");
    const m = V.medidas({ ancho: 1920, alto: 1080 }, V.limpiarOpciones({}));
    const ass = V.assBarra({ instantes: [t0, t0 + 300_000, t0 + 600_000], ritmo: 2, m, camara: "Portón {\\b1}", titulo: "Obra\nnorte", conLogo: true, conReloj: true });
    assert.equal((ass.match(/,Der,/g) || []).length, 3);
    assert.match(ass, /Portón b1\s+·\s+Obra norte\n/);
    assert.match(ass, /10:10\n$/);
});

test("las medidas: la resolución de la cámara, lados pares, y la barra debajo", () => {
    const op = V.limpiarOpciones({});
    const m = V.medidas({ ancho: 2560, alto: 1440 }, op);
    assert.deepEqual([m.ancho, m.alto, m.barra, m.total], [2560, 1440, 110, 1550]);
    assert.equal(V.medidas({ ancho: 5120, alto: 2880 }, op).ancho, 3840);
    const sinNada = V.medidas({ ancho: 705, alto: 577 }, V.limpiarOpciones({ barra: false, marca: false }));
    assert.deepEqual([sinNada.ancho, sinNada.alto, sinNada.barra, sinNada.total], [706, 578, 0, 578]);
    // Un subflujo CIF/D1 es una imagen panorámica apretada: sale 16:9, no casi cuadrada.
    const sub = V.medidas({ ancho: 704, alto: 576 }, V.limpiarOpciones({ barra: false, marca: false }));
    assert.deepEqual([sub.ancho, sub.alto], [704, 396]);
    // Vertical para redes: se recorta al 9:16 dentro de la foto, no se deforma.
    const vertical = V.medidas({ ancho: 2560, alto: 1440 }, V.limpiarOpciones({ formato: "9:16", barra: false, marca: false }));
    assert.deepEqual([vertical.ancho, vertical.alto], [810, 1440]);
    assert.equal(V.medidas({ ancho: 2560, alto: 1440 }, V.limpiarOpciones({ calidad: "1080" })).alto, 1080);
});

test("las opciones se acotan y un encuadre que es toda la imagen no es un encuadre", () => {
    const o = V.limpiarOpciones({ titulo: " Obra\n norte ", duracionSeg: 99999, horaDesde: "19:00", horaHasta: "07:00", formato: "raro", recorte: { x: 0, y: 0, w: 1, h: 1 } });
    assert.equal(o.titulo, "Obra  norte"); assert.equal(o.duracionSeg, V.DURACION_MAX);
    assert.equal(o.horaDesde, null); assert.equal(o.formato, "original"); assert.equal(o.recorte, null);
    assert.deepEqual(V.limpiarOpciones({ recorte: { x: 0.8, y: 0.1, w: 0.5, h: 0.5 } }).recorte, { x: 0.5, y: 0.1, w: 0.5, h: 0.5 });
});

test("saltear la noche y el ritmo para una duración", () => {
    const op = V.limpiarOpciones({ horaDesde: "07:00", horaHasta: "19:00" });
    assert.equal(V.enFranja(Date.parse("2026-12-13T15:00:00Z"), op), true);    // 12:00 en el sitio
    assert.equal(V.enFranja(Date.parse("2026-12-13T02:00:00Z"), op), false);   // 23:00 del día anterior
    assert.equal(V.ritmoPara(288, 24), 12); assert.equal(V.ritmoPara(9000, 20), 30); assert.equal(V.ritmoPara(3, 60), 1);
});

test("el tamaño común es el que más se repite", () => {
    assert.deepEqual(V.tamanoComun([{ ancho: 704, alto: 576 }, { ancho: 2560, alto: 1440 }, { ancho: 2560, alto: 1440 }, null]), { ancho: 2560, alto: 1440 });
    assert.deepEqual(V.tamanoComun([]), { ancho: 1280, alto: 720 });
});

test("el tamaño de un JPEG sale de su cabecera", () => {
    // SOI, APP0 de 4 bytes, SOF0 con 1440 de alto y 2560 de ancho.
    const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x05, 0xa0, 0x0a, 0x00, 0x03, 0x01, 0x22, 0x00]);
    assert.deepEqual(V.tamanoJpeg(b), { ancho: 2560, alto: 1440 });
    assert.equal(V.tamanoJpeg(Buffer.from("no es una foto")), null);
});

test("el mosaico: casillas 16:9, la última fila centrada y nunca más de 3840 de ancho", () => {
    const g = V.grillaMosaico(3);
    assert.deepEqual([g.cols, g.filas, g.celdaW, g.celdaH, g.ancho, g.alto], [2, 2, 1920, 1080, 3840, 2160]);
    assert.deepEqual(g.celdas, [{ x: 0, y: 0 }, { x: 1920, y: 0 }, { x: 960, y: 1080 }]);
    const g9 = V.grillaMosaico(9);
    assert.deepEqual([g9.cols, g9.celdaW, g9.ancho], [3, 1280, 3840]);
});

test("los cuadros del mosaico: a la cámara que le falta el instante se le deja la última foto", () => {
    const c = V.cuadrosDeMosaico([{ fotos: [{ ms: 1 }, { ms: 3 }] }, { fotos: [{ ms: 2 }] }]);
    assert.deepEqual(c.map((x: { ms: number; fotos: { ms: number }[] }) => [x.ms, ...x.fotos.map((f) => f.ms)]), [[1, 1, 2], [2, 1, 2], [3, 3, 2]]);
});

test("las opciones de varias cámaras, audio y logos se acotan", () => {
    const o = V.limpiarOpciones({ camaras: ["camara_uno", "camara_uno", "x", "camara_dos"], disposicion: "otra", audio: { id: "recurso_1", volumen: 7, desdeSeg: -3 }, logoApertura: "recurso_2", logoCierre: 5 });
    assert.deepEqual(o.camaras, ["camara_uno", "camara_dos"]); assert.equal(o.disposicion, "recorrido");
    assert.equal(o.cambioSeg, 4); assert.equal(V.limpiarOpciones({ cambioSeg: 999 }).cambioSeg, 30);
    assert.deepEqual(o.audio, { id: "recurso_1", volumen: 1, desdeSeg: 0 });
    assert.equal(o.logoApertura, "recurso_2"); assert.equal(o.logoCierre, null);
    assert.equal(V.limpiarOpciones({ audio: { id: "no" } }).audio, null);
});

test("en un recorrido la barra cambia de nombre cuando cambia la cámara: un renglón por tramo", () => {
    const m = V.medidas({ ancho: 1920, alto: 1080 }, V.limpiarOpciones({}));
    const ass = V.assBarra({ instantes: [1, 2, 3, 4].map((x) => 1797180000000 + x * 3e5), ritmo: 2, m, camaraPorFoto: ["Uno", "Uno", "Dos", "Dos"], titulo: "Obra", conLogo: false, conReloj: false });
    assert.equal((ass.match(/,Izq,/g) || []).length, 2);
    assert.match(ass, /0:00:00\.00,0:00:01\.00,Izq,.*Uno/); assert.match(ass, /0:00:01\.00,.*Izq,.*Dos/);
});

test("alternado: el tiempo corre una vez y la cámara cambia por bloques; sin foto de esa cámara, ese cuadro no va", () => {
    const cuadros = [1, 2, 3, 4, 5, 6].map((ms) => ({ ms, fotos: [{ a: ms }, ms >= 4 ? { b: ms } : null] }));
    const r = V.cuadrosAlternados(cuadros, 2, 2, 1);   // 2 fotos por segundo, cambia cada 1 s → bloques de 2
    assert.deepEqual(r.map((x: { ms: number; cam: number }) => [x.ms, x.cam]), [[1, 0], [2, 0], [4, 1], [5, 0], [6, 0]]);
});
