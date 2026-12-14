/** La galería de las garitas y las cámaras: lo que se decide sin tocar el disco (9/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    bytesDeParte, esPuntoId, esSubidaId, leerRango, nombreLimpio, PARTE_BYTES, partesDe, pesoLegible, PUEDE_GALERIA,
    tipoDeArchivo, topeDe, FOTO_MAX_BYTES, VIDEO_MAX_BYTES,
} from "@/lib/galeria";
import { CLAVES_PERMISOS, normalizarPermisos, PLANTILLAS_ROL } from "@/lib/permisos";
import { claseDeApi } from "@/lib/permisos-api";

const bytes = (...xs: (number | string)[]) => {
    const out: number[] = [];
    for (const x of xs) { if (typeof x === "number") out.push(x); else out.push(...[...x].map((c) => c.charCodeAt(0))); }
    while (out.length < 64) out.push(0);
    return new Uint8Array(out);
};

test("el tipo sale de los primeros bytes", () => {
    assert.deepEqual(tipoDeArchivo(bytes(0xff, 0xd8, 0xff, 0xe0)), { tipo: "foto", mime: "image/jpeg", ext: "jpg" });
    assert.deepEqual(tipoDeArchivo(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a)), { tipo: "foto", mime: "image/png", ext: "png" });
    assert.deepEqual(tipoDeArchivo(bytes("RIFF", 0, 0, 0, 0, "WEBP")), { tipo: "foto", mime: "image/webp", ext: "webp" });
    assert.deepEqual(tipoDeArchivo(bytes(0, 0, 0, 0x18, "ftypisom")), { tipo: "video", mime: "video/mp4", ext: "mp4" });
    assert.deepEqual(tipoDeArchivo(bytes(0, 0, 0, 0x14, "ftypqt  ")), { tipo: "video", mime: "video/quicktime", ext: "mov" });
    assert.deepEqual(tipoDeArchivo(bytes(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, "....webm")), { tipo: "video", mime: "video/webm", ext: "webm" });
});

test("lo que el navegador ejecutaría no entra, se llame como se llame", () => {
    assert.equal(tipoDeArchivo(bytes("<svg xmlns=\"http://www.w3.org/2000/svg\">")), null);
    assert.equal(tipoDeArchivo(bytes("<!doctype html><script>")), null);
    assert.equal(tipoDeArchivo(bytes("%PDF-1.7")), null);
    assert.equal(tipoDeArchivo(bytes("RIFF", 0, 0, 0, 0, "AVI ")), null);
    assert.equal(tipoDeArchivo(new Uint8Array([0xff, 0xd8])), null, "muy corto para saber");
});

test("la foto del iPhone sin convertir se rechaza diciendo por qué", () => {
    const r = tipoDeArchivo(bytes(0, 0, 0, 0x18, "ftypheic"));
    assert.ok(r && "rechazo" in r && /HEIC/.test(r.rechazo));
});

test("las partes: todas iguales menos la última", () => {
    assert.equal(partesDe(1), 1);
    assert.equal(partesDe(PARTE_BYTES), 1);
    assert.equal(partesDe(PARTE_BYTES + 1), 2);
    assert.equal(bytesDeParte(PARTE_BYTES * 2 + 10, 0), PARTE_BYTES);
    assert.equal(bytesDeParte(PARTE_BYTES * 2 + 10, 2), 10);
    assert.equal(bytesDeParte(100, 0), 100);
    assert.equal(topeDe("foto"), FOTO_MAX_BYTES);
    assert.equal(topeDe("video"), VIDEO_MAX_BYTES);
    // Una parte tiene que pasar por el middleware de Next, que corta el cuerpo a los 10 MB.
    assert.ok(PARTE_BYTES < 10 * 1024 * 1024);
});

test("un id no puede ser una ruta", () => {
    assert.ok(esPuntoId("g_1733500000000"));
    assert.ok(esPuntoId("cmabc123def456ghi789jkl0"));
    for (const malo of ["", "../etc", "a/b", "a b", "g_1\u0000", "x".repeat(65), null, 7]) assert.equal(esPuntoId(malo), false, String(malo));
    assert.ok(esSubidaId("abcdefghij0123456789"));
    for (const malo of ["corto", "CONMAYUSCULAS0123456789", "../../abcdefghij0123456789", "abcdefghij0123456789.json"]) assert.equal(esSubidaId(malo), false, malo);
});

test("el nombre que se guarda: sin ruta, sin comillas y con la extensión de lo que ES", () => {
    assert.equal(nombreLimpio("C:\\Users\\nico\\Fotos\\garita delta.JPG", "jpg"), "garita delta.jpg");
    assert.equal(nombreLimpio("../../etc/passwd", "jpg"), "passwd.jpg");
    assert.equal(nombreLimpio("foto.php.jpg", "png"), "foto.php.png");
    assert.equal(nombreLimpio("virus.html", "mp4"), "virus.mp4");
    assert.equal(nombreLimpio("a\"b\r\nc.jpg", "jpg"), "abc.jpg");
    assert.equal(nombreLimpio("", "jpg"), "archivo.jpg");
    assert.equal(nombreLimpio(".jpg", "jpg"), "archivo.jpg");
    assert.ok(nombreLimpio("x".repeat(400) + ".jpg", "jpg").length <= 125);
});

test("el rango de un video", () => {
    assert.equal(leerRango(null, 1000), "todo");
    assert.equal(leerRango("otra-cosa", 1000), "todo");
    assert.deepEqual(leerRango("bytes=0-", 1000), { desde: 0, hasta: 999 });
    assert.deepEqual(leerRango("bytes=100-199", 1000), { desde: 100, hasta: 199 });
    assert.deepEqual(leerRango("bytes=900-5000", 1000), { desde: 900, hasta: 999 });
    assert.deepEqual(leerRango("bytes=-200", 1000), { desde: 800, hasta: 999 });
    assert.equal(leerRango("bytes=1000-", 1000), null, "empieza después del final: 416");
    assert.equal(leerRango("bytes=500-100", 1000), null);
});

test("el peso se lee", () => {
    assert.equal(pesoLegible(500), "1 KB");
    assert.equal(pesoLegible(2.5 * 1024 * 1024), "2.5 MB");
    assert.equal(pesoLegible(300 * 1024 * 1024), "300 MB");
});

test("la galería tiene su permiso, y quien instala lo recibe", () => {
    for (const k of [...PUEDE_GALERIA.ver, ...PUEDE_GALERIA.cambiar]) assert.ok(CLAVES_PERMISOS.includes(k), k);
    // Subir trae consigo ver el mapa; ver el mapa no deja subir.
    assert.ok(normalizarPermisos(["mapa.galeria"]).includes("mapa"));
    assert.equal(normalizarPermisos(["mapa"]).includes("mapa.galeria"), false);
    assert.ok(PLANTILLAS_ROL.find((r) => r.id === "tecnico")!.permisos.includes("mapa.galeria"));
    assert.equal(PLANTILLAS_ROL.find((r) => r.id === "monitoreo")!.permisos.includes("mapa.galeria"), false);
    for (const ruta of ["/api/galeria", "/api/galeria/subir", "/api/galeria/x"]) assert.deepEqual(claseDeApi(ruta), ["mapa.galeria", "mapa.editar"], ruta);
});

test("cajas y puntos de la tabla: existen o no según la base, y una caja pide el permiso de la red (14/12)", async () => {
    const path = await import("node:path");
    const RAIZ = path.join(__dirname, "..");
    const poner = (modulo: string, exports: unknown) => {
        const a = require.resolve(path.join(RAIZ, "src", modulo));
        require.cache[a] = { id: a, filename: a, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module;
    };
    poner("lib/prisma.ts", { prisma: {
        cajaConexion: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "caja1" ? { nombre: "C-07" } : null) },
        puntoInstalacion: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "p12" ? { n: 12, nota: null } : null) },
        setting: { findUnique: async () => ({ value: "{}" }) },
    } });
    delete require.cache[require.resolve(path.join(RAIZ, "src", "lib/galeria-servidor.ts"))];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { nombreDelPunto } = require(path.join(RAIZ, "src", "lib/galeria-servidor.ts")) as typeof import("@/lib/galeria-servidor");
    assert.equal(await nombreDelPunto("caja", "caja1"), "Caja C-07");
    assert.equal(await nombreDelPunto("caja", "inventada"), null);
    assert.equal(await nombreDelPunto("punto", "p12"), "Punto #12");
    assert.equal(await nombreDelPunto("punto", "p99"), null);
    const g = await import("@/lib/galeria");
    assert.equal(g.esClase("caja"), true);
    assert.deepEqual([...g.PUEDE_GALERIA_CAJA], ["mapa.infraestructura"]);
});
