import test from "node:test";
import assert from "node:assert/strict";
import { CAIDO_MS, debeSoltar, estadoInicial, estadoPedido, estadoVisible, limpiarMotivo, pausaLarga, recibe, textoDeEstado, topePausaMs } from "@/lib/operadores-reglas";

// 14/12/2026: disponible, en pausa o desconectado.
const t = Date.parse("2026-12-14T22:00:00Z");
const hace = (ms: number) => new Date(t - ms);

test("sin latido por un rato está desconectado, diga lo que diga su estado", () => {
    assert.equal(estadoVisible({ estado: "DISPONIBLE", latido: hace(20_000) }, t), "disponible");
    assert.equal(estadoVisible({ estado: "DISPONIBLE", latido: hace(CAIDO_MS + 1) }, t), "desconectado");
    assert.equal(estadoVisible({ estado: "PAUSA", latido: hace(CAIDO_MS + 1) }, t), "desconectado");
    assert.equal(estadoVisible({ estado: "PAUSA", latido: hace(1000) }, t), "pausa");
    assert.equal(estadoVisible({ estado: "FUERA", latido: hace(1000) }, t), "fuera");
});

test("una pestaña en segundo plano late una vez por minuto: no se la da por ida", () => {
    assert.equal(estadoVisible({ estado: "DISPONIBLE", latido: hace(70_000) }, t), "disponible");
});

test("sólo el disponible recibe; la pausa y la desconexión devuelven lo suyo a la cola, el administrador «fuera» no", () => {
    assert.deepEqual((["disponible", "pausa", "desconectado", "fuera"] as const).map(recibe), [true, false, false, false]);
    assert.deepEqual((["disponible", "pausa", "desconectado", "fuera"] as const).map(debeSoltar), [false, true, true, false]);
});

test("la pausa larga se avisa una sola vez", () => {
    const f = { estado: "PAUSA", latido: hace(1000), desde: hace(16 * 60_000) };
    assert.equal(pausaLarga(f, t, 15 * 60_000), true);
    assert.equal(pausaLarga({ ...f, avisoPausa: hace(1000) }, t, 15 * 60_000), false);
    assert.equal(pausaLarga({ ...f, desde: hace(5 * 60_000) }, t, 15 * 60_000), false);
    assert.equal(pausaLarga({ ...f, estado: "DISPONIBLE" }, t, 15 * 60_000), false);
    assert.equal(pausaLarga(f, t, 0), false);
});

test("el administrador entra sin recibir; el operador, disponible. «Fuera» sólo lo pide un administrador", () => {
    assert.equal(estadoInicial(true), "FUERA");
    assert.equal(estadoInicial(false), "DISPONIBLE");
    assert.equal(estadoPedido("PAUSA", false), "PAUSA");
    assert.equal(estadoPedido("FUERA", false), null);
    assert.equal(estadoPedido("FUERA", true), "FUERA");
    assert.equal(estadoPedido("cualquiera", true), null);
});

test("motivo, tope y el aviso a los demás", () => {
    assert.equal(limpiarMotivo("  Almuerzo \n largo "), "Almuerzo largo");
    assert.equal(limpiarMotivo(""), null);
    assert.equal(topePausaMs(null), 15 * 60_000);
    assert.equal(topePausaMs("30"), 30 * 60_000);
    assert.equal(topePausaMs("0"), 0);
    assert.equal(textoDeEstado({ operador: "Ana", estado: "pausa", motivo: "Almuerzo", liberados: 12 }), "Ana se puso en pausa (Almuerzo) · 12 eventos vuelven a la cola");
    assert.equal(textoDeEstado({ operador: "Ana", estado: "desconectado", liberados: 1 }), "Ana se desconectó · 1 evento vuelve a la cola");
    assert.equal(textoDeEstado({ operador: "Ana", estado: "disponible" }), "Ana está disponible");
});
