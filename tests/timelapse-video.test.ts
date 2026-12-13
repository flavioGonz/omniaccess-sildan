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

test("los subtítulos llevan un renglón por foto y el título sin llaves ni saltos", () => {
    const t0 = Date.parse("2026-12-13T13:00:00Z");
    const ass = V.subtitulos({ instantes: [t0, t0 + 300_000, t0 + 600_000], fps: 24, ancho: 1920, alto: 1080, titulo: "Portón {\\b1}\nObra" });
    assert.equal((ass.match(/,Reloj,/g) || []).length, 3);
    assert.match(ass, /,Titulo,,0,0,0,,Portón\s+b1\s+Obra\n/);
    assert.match(ass, /10:10\n$/);
});

test("el tamaño de salida: a lo sumo 1920 de ancho y lados pares", () => {
    assert.deepEqual(V.tamanoDeSalida({ ancho: 2560, alto: 1440 }), { ancho: 1920, alto: 1080 });
    assert.deepEqual(V.tamanoDeSalida({ ancho: 705, alto: 577 }), { ancho: 706, alto: 578 });
    assert.deepEqual(V.tamanoDeSalida(null), { ancho: 1280, alto: 720 });
});

test("el tamaño de un JPEG sale de su cabecera", () => {
    // SOI, APP0 de 4 bytes, SOF0 con 1440 de alto y 2560 de ancho.
    const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x05, 0xa0, 0x0a, 0x00, 0x03, 0x01, 0x22, 0x00]);
    assert.deepEqual(V.tamanoJpeg(b), { ancho: 2560, alto: 1440 });
    assert.equal(V.tamanoJpeg(Buffer.from("no es una foto")), null);
});
