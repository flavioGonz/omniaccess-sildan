import test from "node:test";
import assert from "node:assert/strict";
import { clientesEnMapa, conActividad, encuadreDeClientes, estadoDelPin, haceCuanto, inicialDe, PIN_VIVO_MS } from "@/lib/clientes-mapa";

// 14/12/2026: el punto que se marca en «Editar cliente» tiene que verse en /admin/mapa.
const lover = { id: "cl_lover1", nombre: "Lover", color: "#ec4899", direccion: "Federico Fischer 1324, Nueva Helvecia, Colonia", telefono: "", geo: { lat: -34.30679, lng: -57.22516 }, contactos: [{ nombre: "Ana", telefono: "099" }], directivas: "llamar antes", avisos: ["598"] };

test("sale el cliente con punto, y sólo lo que el mapa muestra", () => {
    const [c] = clientesEnMapa([lover]);
    assert.deepEqual(c, { id: "cl_lover1", nombre: "Lover", color: "#ec4899", direccion: "Federico Fischer 1324, Nueva Helvecia, Colonia", telefono: "", lat: -34.30679, lng: -57.22516 });
});

test("sin punto, o con un punto que no es un sitio, no se dibuja", () => {
    const sin = [{ id: "a", nombre: "A" }, { id: "b", nombre: "B", geo: null }, { id: "c", nombre: "C", geo: { lat: 0, lng: 0 } }, { id: "d", nombre: "D", geo: { lat: 120, lng: 5 } }, { id: "e", nombre: "E", geo: { lat: NaN, lng: 5 } }];
    assert.deepEqual(clientesEnMapa(sin), []);
});

test("un color que no es un color cae al de siempre", () => {
    assert.equal(clientesEnMapa([{ ...lover, color: "javascript:alert(1)" }])[0].color, "#6366f1");
});

test("el encuadre contiene a todos; sin clientes no hay encuadre", () => {
    assert.equal(encuadreDeClientes([]), null);
    assert.deepEqual(encuadreDeClientes([{ lat: -34.3, lng: -57.2 }, { lat: -34.9, lng: -56.1 }]), [[-34.9, -57.2], [-34.3, -56.1]]);
});

test("la inicial del pin", () => {
    assert.equal(inicialDe("  lover"), "L");
    assert.equal(inicialDe(""), "?");
});

// 14/12/2026: cada pin reacciona a los eventos de su cliente.
test("a cada cliente, sus eventos: los que esperan, el total y el último; lo que no es intrusión no cuenta", () => {
    const base = clientesEnMapa([lover, { ...lover, id: "cl_otro1", nombre: "Otro" }]);
    const alarmas = [
        { fuente: "intrusion", deviceId: "cam1", estado: "pendiente", ts: "2026-12-14T20:00:00Z" },
        { fuente: "vision", deviceId: "cam2", estado: "atendida", ts: "2026-12-14T21:00:00Z" },
        { fuente: "lpr", deviceId: "cam1", estado: "pendiente", ts: "2026-12-14T22:00:00Z" },
        { fuente: "intrusion", deviceId: "suelta", estado: "pendiente", ts: "2026-12-14T22:00:00Z" },
        { fuente: "intrusion", deviceId: null, estado: "pendiente", ts: "2026-12-14T22:00:00Z" },
    ];
    const [l, o] = conActividad(base, { cam1: "cl_lover1", cam2: "cl_lover1", cam9: "cl_otro1" }, alarmas);
    assert.deepEqual([l.pendientes, l.total, l.ultimo], [1, 2, "2026-12-14T21:00:00Z"]);
    assert.deepEqual(l.equipos, ["cam1", "cam2"]);
    assert.deepEqual([o.pendientes, o.total, o.ultimo, o.equipos], [0, 0, null, ["cam9"]]);
});

test("el pin suena un rato por un evento que acaba de entrar; después queda marcado si hay eventos esperando", () => {
    const t = 1_800_000_000_000;
    assert.equal(estadoDelPin({ pendientes: 0 }, undefined, t), "calma");
    assert.equal(estadoDelPin({}, undefined, t), "calma");
    assert.equal(estadoDelPin({ pendientes: 3 }, undefined, t), "pendiente");
    assert.equal(estadoDelPin({ pendientes: 0 }, t - 1000, t), "vivo");
    assert.equal(estadoDelPin({ pendientes: 0 }, t - PIN_VIVO_MS - 1, t), "calma");
    assert.equal(estadoDelPin({ pendientes: 2 }, t - PIN_VIVO_MS - 1, t), "pendiente");
});

test("hace cuánto fue el último", () => {
    const t = Date.parse("2026-12-14T21:00:00Z");
    assert.equal(haceCuanto("2026-12-14T20:59:50Z", t), "recién");
    assert.equal(haceCuanto("2026-12-14T20:56:00Z", t), "hace 4 min");
    assert.equal(haceCuanto("2026-12-14T18:00:00Z", t), "hace 3 h");
    assert.equal(haceCuanto(null, t), "");
});
