/** El inventario y el paquete de equipos (lib/informes/equipos-datos, lib/equipos-paquete; 26/11). */
import test from "node:test";
import assert from "node:assert/strict";
import { aplanarAreas, retencionTxt, discoBien, tiempoPrendido } from "@/lib/informes/equipos-datos";
import { cifrar, descifrar } from "@/lib/equipos-paquete";

test("inventario: las áreas salen en orden de árbol, con su camino", () => {
    const a = aplanarAreas([
        { id: "p", nombre: "Perímetro", padre: "r", orden: 1 }, { id: "r", nombre: "San Nicolás", padre: null, orden: 0 },
        { id: "l", nombre: "LPR", padre: "r", orden: 0 }, { id: "n", nombre: "Norte", padre: "p", orden: 0 },
    ]);
    assert.deepEqual(a.map((x) => x.camino), ["San Nicolás", "San Nicolás › LPR", "San Nicolás › Perímetro", "San Nicolás › Perímetro › Norte"]);
    assert.equal(a[3].nivel, 2);
});
test("inventario: retención, discos y prendido en palabras", () => {
    assert.equal(retencionTxt({ dias: 31, desde: "2026-10-26", grabando: true, calculado: "" }), "31 días");
    assert.equal(retencionTxt({ dias: 12, desde: "2026-11-14", grabando: false, calculado: "" }), "12 días · NO graba");
    assert.equal(retencionTxt(null), "—");
    assert.ok(discoBien("ok") && discoBien("sleeping") && !discoBien("error") && !discoBien("unformatted"));
    assert.equal(tiempoPrendido(3 * 86400 + 5 * 3600), "3 d 5 h");
});
test("paquete: los secretos se abren sólo con la frase", () => {
    const secreto = JSON.stringify({ abc: { usuario: "admin", clave: "x-no-es-real", rtsp: null } });
    const c = cifrar(secreto, "una frase larga de prueba");
    assert.ok(!JSON.stringify(c).includes("x-no-es-real"), "nada en claro");
    assert.equal(descifrar(c, "una frase larga de prueba"), secreto);
    assert.throws(() => descifrar(c, "otra frase cualquiera"));
});

/* ── Las partes del informe: de corrido, por área, por tipo y las cantidades (3/12) ── */
import { areaCorta, cantidades, gruposPorArea, gruposPorTipo, leerSecciones, listaCompleta, SIN_MODELO } from "@/lib/informes/equipos-vistas";
import type { EquipoInv } from "@/lib/informes/equipos-datos";

const eq = (nombre: string, rotuloTipo: string, areaId: string | null, x: Partial<EquipoInv> = {}): EquipoInv => ({
    numero: null, id: nombre, nombre, tipo: "CAMERA", rotuloTipo, marca: "Hikvision", modelo: null, firmware: null, ip: "10.0.0.1", puertoHttp: 80, mac: null, ubicacion: null, sentido: null,
    areaId, area: areaId || "Sin área", nvr: null, canal: null, retencion: null, usuario: null, clave: null, tieneClave: false,
    enLinea: null, latenciaMs: null, ultimaMuestra: null, alertas: [], comprobado: null, alta: "2026-01-01T00:00:00.000Z",
    claveEstado: null, claveVista: null, numeroEquipo: null, analiticas: null, ...x,
});
const invDePrueba = () => {
    const areas = aplanarAreas([
        { id: "r", nombre: "Barrio", padre: null, orden: 0 }, { id: "p", nombre: "Perímetro", padre: "r", orden: 0 },
        { id: "n", nombre: "Norte", padre: "p", orden: 0 }, { id: "v", nombre: "Vacía", padre: "r", orden: 1 },
    ]);
    const equipos = [
        eq("Cámara 10", "Cámara de intrusión", "n", { modelo: "DS-2CD2T46", enLinea: true }),
        eq("Cámara 2", "Cámara de intrusión", "n", { modelo: "ds-2cd2t46", enLinea: false }),
        eq("Cámara 1", "Cámara de intrusión", "p", { modelo: "DS-2DE4425", enLinea: true }),
        eq("Entrada", "Cámara LPR", "r", { modelo: "iDS-2CD7A46", sentido: "Entrada", enLinea: true }),
        eq("Grabador", "NVR / grabador", null, { tipo: "NVR" }),
    ];
    return { areas, equipos };
};

test("exportar: sin pedir partes sale el informe de siempre, y las pedidas van en el orden del informe", () => {
    assert.deepEqual(leerSecciones(undefined, "pdf"), ["grabadores", "area"]);
    assert.deepEqual(leerSecciones(undefined, "xlsx"), ["grabadores", "lista"]);
    assert.deepEqual(leerSecciones(["tipo", "lista", "cantidades"], "pdf"), ["cantidades", "lista", "tipo"]);
    assert.deepEqual(leerSecciones(["cualquiera", 7], "pdf"), ["grabadores", "area"], "lo que no existe no deja el informe vacío");
    assert.deepEqual(leerSecciones(["lista"], "pdf"), ["lista"], "sólo la lista: sin grabadores ni áreas");
});
test("exportar: la lista completa va por número de inventario; sin número, al final y por nombre", () => {
    assert.deepEqual(listaCompleta(invDePrueba()).map((e) => e.nombre), ["Cámara 1", "Cámara 2", "Cámara 10", "Entrada", "Grabador"]);
    const inv = invDePrueba();
    inv.equipos.find((e) => e.nombre === "Grabador")!.numero = 1;
    inv.equipos.find((e) => e.nombre === "Cámara 10")!.numero = 2;
    assert.deepEqual(listaCompleta(inv).map((e) => e.nombre), ["Grabador", "Cámara 10", "Cámara 1", "Cámara 2", "Entrada"]);
});
test("exportar: por área va en el orden del árbol, sin las vacías y con «Sin área» al final", () => {
    const g = gruposPorArea(invDePrueba());
    assert.deepEqual(g.map((x) => [x.titulo, x.equipos.length]), [["Barrio", 1], ["Barrio › Perímetro", 1], ["Barrio › Perímetro › Norte", 2], ["Sin área", 1]]);
    assert.deepEqual(g[2].equipos.map((e) => e.nombre), ["Cámara 2", "Cámara 10"]);
});
test("exportar: por tipo va del que más hay al que menos", () => {
    assert.deepEqual(gruposPorTipo(invDePrueba()).map((x) => [x.titulo, x.equipos.length]), [["Cámara de intrusión", 3], ["Cámara LPR", 1], ["NVR / grabador", 1]]);
});
test("exportar: las cantidades por tipo, por modelo y por área suman lo mismo", () => {
    const c = cantidades(invDePrueba());
    assert.equal(c.total, 5);
    assert.equal(c.porTipo.reduce((a, x) => a + x.n, 0), 5);
    assert.equal(c.porModelo.reduce((a, x) => a + x.n, 0), 5);
    assert.equal(c.porArea.reduce((a, x) => a + x.n, 0) + c.sinArea, 5);
    assert.deepEqual(c.porTipo[0], { rotulo: "Cámara de intrusión", n: 3, enLinea: 2, fuera: 1, sinDato: 0 });
    // El mismo modelo escrito con otra caja es el mismo modelo; el que no lo tiene cargado se dice.
    assert.deepEqual(c.porModelo[0], { rotulo: "Cámara de intrusión", marca: "Hikvision", modelo: "DS-2CD2T46", n: 2 });
    assert.ok(c.porModelo.some((x) => x.modelo === SIN_MODELO && x.rotulo === "NVR / grabador"));
    // Cada área cuenta lo suyo y, aparte, lo suyo más lo de adentro. La vacía no figura.
    assert.deepEqual(c.porArea.map((a) => [a.camino, a.n, a.conSubareas]), [["Barrio", 1, 4], ["Barrio › Perímetro", 1, 3], ["Barrio › Perímetro › Norte", 2, 2]]);
    assert.equal(c.sinArea, 1);
});
test("exportar: en la columna Área la raíz única no se repite en cada fila", () => {
    const { areas, equipos } = invDePrueba();
    const corta = areaCorta(areas);
    const conCamino = equipos.map((e) => ({ ...e, area: areas.find((a) => a.id === e.areaId)?.camino || "Sin área" }));
    assert.deepEqual(conCamino.map(corta), ["Perímetro › Norte", "Perímetro › Norte", "Perímetro", "Barrio", "Sin área"]);
    // Con dos raíces el camino entero sí distingue: no se toca.
    const dos = aplanarAreas([{ id: "a", nombre: "Norte", padre: null }, { id: "b", nombre: "Sur", padre: null }, { id: "c", nombre: "Portón", padre: "a" }]);
    assert.equal(areaCorta(dos)({ ...equipos[0], area: "Norte › Portón" }), "Norte › Portón");
});
