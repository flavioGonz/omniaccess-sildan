import test from "node:test";
import assert from "node:assert/strict";
import { clientesEnMapa, encuadreDeClientes, inicialDe } from "@/lib/clientes-mapa";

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
