/** Qué fue cada ráfaga del seguimiento (lib-rafaga-resultado, 1/12): la cuenta de la tasa de las interiores. */
import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { claseDeLectura, resultadoDeRafaga, VACIA, RELEIDA, UTIL, FALLIDA } = require("../lib-rafaga-resultado.js");

const ok = (x: Record<string, unknown>) => ({ status: 200, ...x });

test("los nombres de las clases son los de las columnas de la muestra", () => {
    assert.deepEqual([VACIA, RELEIDA, UTIL, FALLIDA], ["vacias", "releidas", "utiles", "fallidas"]);
});

test("una pasada y el primer avistamiento fuera de la zona son lecturas nuevas", () => {
    assert.equal(claseDeLectura(ok({ estado: "PASO" })), "nueva");
    assert.equal(claseDeLectura(ok({ estado: "OCUPA" })), "nueva");
    // Primera lectura de un vehículo fuera de la línea: nace en VISTO, no venía de antes.
    assert.equal(claseDeLectura(ok({ estado: "VISTO", nuevo: false, quieto: false })), "nueva");
    // Tenía una estadía y se movió: arrancó delante de la cámara.
    assert.equal(claseDeLectura(ok({ estado: "VISTO", quieto: false })), "nueva");
});

test("el mismo vehículo otra vez es una relectura, llegue como llegue", () => {
    assert.equal(claseDeLectura({ status: 202, ignorado: "repetido", estado: "PASO" }), "relectura");
    assert.equal(claseDeLectura(ok({ estado: "ESTACIONADO", quieto: true })), "relectura");
    // La estadía recién confirmada es el mismo auto visto de nuevo, no uno nuevo.
    assert.equal(claseDeLectura(ok({ estado: "ESTACIONADO", quieto: true, nuevo: true })), "relectura");
    assert.equal(claseDeLectura(ok({ estado: "VISTO", repetido: true })), "relectura");
});

test("lo que la aplicación descarta no es una lectura", () => {
    assert.equal(claseDeLectura({ status: 202, ignorado: "no parece matrícula" }), "ruido");
    assert.equal(claseDeLectura({ status: 202, ignorado: "el recuadro es demasiado grande para ser una chapa acá" }), "ruido");
    assert.equal(claseDeLectura({ status: 202, ignorado: "confianza baja" }), "ruido");
    assert.equal(claseDeLectura(ok({})), "ruido");
});

test("fuera de la zona con las estadías apagadas no es culpa del lector", () => {
    assert.equal(claseDeLectura(ok({ estado: "IGNORADA" })), "fuera");
});

test("si la aplicación falla, no se saca ninguna conclusión del lector", () => {
    assert.equal(claseDeLectura({ status: 500 }), "error");
    assert.equal(claseDeLectura({ status: 401, estado: "PASO" }), "error");
    assert.equal(claseDeLectura(null), "error");
});

test("sin ninguna chapa a la vista, la ráfaga es vacía", () => {
    assert.equal(resultadoDeRafaga({ detecciones: 0 }), VACIA);
    assert.equal(resultadoDeRafaga(), VACIA);
});

test("una lectura nueva alcanza, aunque al lado haya un estacionado o algo que no se leyó", () => {
    assert.equal(resultadoDeRafaga({ detecciones: 9, nuevas: 1 }), UTIL);
    assert.equal(resultadoDeRafaga({ detecciones: 9, nuevas: 1, relecturas: 2, cerca: 1 }), UTIL);
});

test("sólo releer un estacionado no es fallar", () => {
    assert.equal(resultadoDeRafaga({ detecciones: 6, relecturas: 1 }), RELEIDA);
});

test("un estacionado no excusa la chapa que casi se lee al lado", () => {
    assert.equal(resultadoDeRafaga({ detecciones: 8, relecturas: 1, cerca: 1 }), FALLIDA);
});

test("había algo parecido a una chapa y no salió nada: falló", () => {
    assert.equal(resultadoDeRafaga({ detecciones: 4 }), FALLIDA);
    assert.equal(resultadoDeRafaga({ detecciones: 4, cerca: 2 }), FALLIDA);
});

test("las cuatro clases del 30/11 dan la tasa que mide al lector", () => {
    // Delta, Av. del Lago y Queguay y LPR Interior, ráfagas por aviso: 40 vacías, 26 relecturas, 35 nuevas, 27 fallidas.
    const utiles = 35, fallidas = 27, todas = 128;
    assert.equal(Math.round((utiles / todas) * 100), 27);              // como se contaba
    assert.equal(Math.round((utiles / (utiles + fallidas)) * 100), 56); // como se cuenta ahora
});
