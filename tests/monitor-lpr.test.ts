// Las reglas del Monitor LPR (lib/monitor-lpr.ts): qué queda en pantalla y qué pide atención.
import test from "node:test";
import assert from "node:assert/strict";
import { atencionDe, esSinLeer, ESPERA_RELECTURA_MS, POR_SENTIDO, recorteDeCamara, resultadoDe, sumarDelVivo, unirLecturas } from "@/lib/monitor-lpr";

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);
/** n lecturas de un sentido, la más nueva primero; `desde` corre el reloj hacia atrás en minutos. */
const tanda = (sentido: "ENTRY" | "EXIT", n: number, desde = 0, pref = "") => Array.from({ length: n }, (_, i) => ({ id: `${pref}${sentido[1]}${desde + i}`, direction: sentido, timestamp: new Date(T0 - (desde + i) * 60_000).toISOString() }));
const TOPES = { ENTRY: POR_SENTIDO, EXIT: POR_SENTIDO };
const ids = (l: { id: string; direction?: string | null }[], s: string) => l.filter((x) => x.direction === s).map((x) => x.id);

test("cada sentido tiene su lugar: las salidas no dejan sin filas a las entradas", () => {
    const r = unirLecturas([], [...tanda("ENTRY", POR_SENTIDO), ...tanda("EXIT", POR_SENTIDO)], TOPES);
    assert.equal(ids(r, "ENTRY").length, POR_SENTIDO);
    assert.equal(ids(r, "EXIT").length, POR_SENTIDO);
    // Y van juntas en orden de hora: la más nueva arriba.
    for (let i = 1; i < r.length; i++) assert.ok(new Date(r[i - 1].timestamp) >= new Date(r[i].timestamp));
});

test("lo que el servidor ya no devuelve dentro de su tramo, sale (se juntó, se descartó o no cumple el filtro)", () => {
    const antes = tanda("EXIT", POR_SENTIDO);
    const ahora = antes.filter((x) => x.id !== "X3");
    assert.ok(!unirLecturas(antes, ahora, TOPES).some((x) => x.id === "X3"));
});

test("las anteriores que la persona trajo se conservan, mientras la cabeza venga llena", () => {
    const cabeza = tanda("EXIT", POR_SENTIDO), viejas = tanda("EXIT", POR_SENTIDO, POR_SENTIDO);
    const topes = { ENTRY: POR_SENTIDO, EXIT: POR_SENTIDO * 2 };
    const r = unirLecturas([...cabeza, ...viejas], cabeza, topes);
    assert.equal(r.length, POR_SENTIDO * 2);
    // Con el tope de siempre no se acumulan: quedan las más nuevas.
    assert.equal(unirLecturas([...cabeza, ...viejas], cabeza, TOPES).length, POR_SENTIDO);
    // Cabeza corta: el servidor no tiene nada más viejo, lo que hubiera era de otra pregunta.
    const corta = tanda("EXIT", 4);
    assert.deepEqual(ids(unirLecturas([...cabeza, ...viejas], corta, topes), "EXIT"), corta.map((x) => x.id));
});

test("lo que entró por el vivo mientras el pedido viajaba no parpadea", () => {
    const cabeza = tanda("ENTRY", 5, 1);
    const delVivo = { id: "nueva", direction: "ENTRY", timestamp: new Date(T0 + 1000).toISOString() };
    const r = unirLecturas([delVivo, ...cabeza], cabeza, TOPES, new Set(["nueva"]));
    assert.equal(r[0].id, "nueva");
    // Si no llegó durante el pedido, es una que el servidor ya no tiene: sale.
    assert.ok(!unirLecturas([delVivo, ...cabeza], cabeza, TOPES).some((x) => x.id === "nueva"));
});

test("el vivo suma arriba sin duplicar y respeta el tope de cada sentido", () => {
    const previas = [...tanda("ENTRY", POR_SENTIDO), ...tanda("EXIT", POR_SENTIDO)];
    const nuevas = Array.from({ length: 5 }, (_, i) => ({ id: `n${i}`, direction: "EXIT", timestamp: new Date(T0 + (i + 1) * 1000).toISOString() }));
    const r = sumarDelVivo(previas, [...nuevas, previas[0]], TOPES);
    assert.equal(ids(r, "EXIT").length, POR_SENTIDO, "cinco salidas nuevas sacan cinco salidas viejas");
    assert.equal(ids(r, "ENTRY").length, POR_SENTIDO, "y ninguna entrada");
    assert.equal(new Set(r.map((x) => x.id)).size, r.length);
    assert.equal(r[0].id, "n4");
});

const hace = (ms: number) => new Date(T0 - ms).toISOString();
const A = (e: Parameters<typeof atencionDe>[0], x: Parameters<typeof atencionDe>[1] = {}) => atencionDe(e, { ahora: T0, ...x });

test("una chapa que no es de nadie pasando NO pide atención: es 7 de cada 10 filas", () => {
    assert.equal(A({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(1000) }).nivel, null);
    assert.equal(A({ decision: "GRANT", plateDetected: "SBC1234", timestamp: hace(1000), user: { id: "u1" } }).nivel, null);
    assert.equal(A({ decision: "GRANT", plateDetected: "SBC1234", timestamp: hace(1000), watch: { category: "WHITELISTED" } }).nivel, null, "la autorizada tampoco");
});

test("la lista negra y la búsqueda son alerta, antes que cualquier otra cosa", () => {
    assert.deepEqual(A({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(1000), watch: { category: "BLACKLISTED" } }), { nivel: "alerta", motivo: "En la lista negra" });
    assert.equal(A({ decision: "GRANT", plateDetected: "SBC1234", timestamp: hace(1000), user: { id: "u" }, watch: { category: "SEARCH" } }).nivel, "alerta");
});

test("piden que alguien mire: del padrón y denegada, proveedor fuera de horario, parecida a una del padrón", () => {
    assert.equal(A({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(1000), user: { id: "u1" } }).motivo, "Es del padrón y no se le permitió");
    assert.equal(A({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(1000), details: "Proveedor del lote 12: fuera de horario" }).motivo, "Proveedor fuera de su horario");
    assert.equal(A({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(1000) }, { parecida: true }).motivo, "Se parece a una del padrón");
    // Una permitida no «se parece» a nadie: ya es de alguien.
    assert.equal(A({ decision: "GRANT", plateDetected: "SBC1234", timestamp: hace(1000), user: { id: "u" } }, { parecida: true }).nivel, null);
});

test("una sin lectura recién llegada espera a OmniVision; después, o con su respuesta, se mira", () => {
    const e = (ms: number) => ({ decision: "DENY", plateDetected: "NO_LEIDA", timestamp: hace(ms) });
    assert.equal(A(e(2000)).nivel, null, "OmniVision tarda 2 s de mediana: todavía la está mirando");
    assert.equal(A(e(ESPERA_RELECTURA_MS + 1000)).motivo, "Sin lectura");
    assert.equal(A(e(2000), { relectura: { estado: "LEIDA", plate: "SBC1234" } }).motivo, "Sin lectura: OmniVision propone una");
    assert.equal(A(e(2000), { relectura: { estado: "SIN_CHAPA", plate: null } }).motivo, "Sin lectura: OmniVision tampoco la leyó");
    for (const p of [null, "", "unknown", "S/P", "no_leida"]) assert.ok(esSinLeer(p), String(p));
    assert.ok(!esSinLeer("SBC1234"));
});

test("el resultado se dice en castellano, y sólo «Denegada» a alguien del padrón va en rojo", () => {
    assert.deepEqual(resultadoDe({ decision: "GRANT", plateDetected: "SBC1234", timestamp: hace(0) }), { texto: "Permitida", tono: "bien" });
    assert.deepEqual(resultadoDe({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(0) }), { texto: "No registrada", tono: "quieto" });
    assert.deepEqual(resultadoDe({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(0), user: { id: "u" } }), { texto: "Denegada", tono: "mal" });
    assert.deepEqual(resultadoDe({ decision: "DENY", plateDetected: "NO_LEIDA", timestamp: hace(0) }), { texto: "Sin lectura", tono: "aviso" });
    assert.equal(resultadoDe({ decision: "DENY", plateDetected: "SBC1234", timestamp: hace(0), details: "Proveedor del lote 4 fuera de horario" }).texto, "Fuera de horario");
});

test("el recorte de la chapa sale del detalle que escribió la cámara", () => {
    assert.equal(recorteDeCamara("Marca: X, Color: Y, PlateRect: 1/2/3/4, PlateCrop: lpr/2026/11/30/abc_crop.jpg"), "lpr/2026/11/30/abc_crop.jpg");
    assert.equal(recorteDeCamara("PlateCrop: a/b.jpg, Source: Camera"), "a/b.jpg");
    assert.equal(recorteDeCamara("Marca: X"), null);
    assert.equal(recorteDeCamara(null), null);
});

// La foto de la fila (10/12): medido en el lab, lo que la cámara manda cuando NO leyó es el vehículo.
import { fotosDeFila } from "@/lib/monitor-lpr";
const CAM_CHAPA = "/api/files/lpr-lab/plate_ABC1234_1765300000000.jpg";
const CAM_VEHICULO = "/api/files/lpr-lab/plate_NO_LEIDA_1765300000000.jpg";
const OMNI = { chapa: "/api/vision/imagen/relectura/2026-12-10/e1-c.jpg", recorte: "/api/vision/imagen/relectura/2026-12-10/e1-v.jpg" };

test("la cámara leyó: va su recorte, y el de OmniVision queda de respaldo", () => {
    const f = fotosDeFila({ plateDetected: "ABC1234", details: `Marca: X, PlateCrop: ${CAM_CHAPA}` }, OMNI);
    assert.deepEqual(f.chapas, [CAM_CHAPA, OMNI.chapa]);
    assert.equal(f.vehiculo, null);
    // Sin relectura todavía, la fila ya tiene su chapa.
    assert.deepEqual(fotosDeFila({ plateDetected: "ABC1234", details: `PlateCrop: ${CAM_CHAPA}` }, null).chapas, [CAM_CHAPA]);
});

test("sólo leyó OmniVision: la chapa es la suya, y lo de la cámara es el vehículo", () => {
    const f = fotosDeFila({ plateDetected: "NO_LEIDA", details: `PlateCrop: ${CAM_VEHICULO}` }, OMNI);
    assert.deepEqual(f.chapas, [OMNI.chapa]);
    assert.equal(f.vehiculo, CAM_VEHICULO);
});

test("OmniVision la validó o el guardia la cargó: el evento ya tiene chapa, pero la imagen de la cámara sigue siendo el vehículo", () => {
    const f = fotosDeFila({ plateDetected: "ABC1234", details: `PlateCrop: ${CAM_VEHICULO} | Leída por OmniVision (la cámara no leyó): ABC1234` }, OMNI);
    assert.deepEqual(f.chapas, [OMNI.chapa]);
    assert.equal(f.vehiculo, CAM_VEHICULO);
});

test("nadie leyó: no se muestra un vehículo como si fuera una chapa", () => {
    const sinChapa = fotosDeFila({ plateDetected: "NO_LEIDA", details: `PlateCrop: ${CAM_VEHICULO}` }, { chapa: null, recorte: OMNI.recorte });
    assert.deepEqual(sinChapa.chapas, []);
    assert.equal(sinChapa.vehiculo, CAM_VEHICULO);
    // Sin imagen de la cámara, queda el vehículo que recortó OmniVision; y sin nada, la fila cae a la captura.
    assert.equal(fotosDeFila({ plateDetected: "NO_LEIDA", details: "Marca: X" }, { chapa: null, recorte: OMNI.recorte }).vehiculo, OMNI.recorte);
    assert.deepEqual(fotosDeFila({ plateDetected: null, details: null }, null), { chapas: [], vehiculo: null });
});

// ───────── Frecuentes sin registrar ─────────
import { conIgnorada, fraseDeFrecuencia, leerIgnoradas, normalizarChapa, TOPE_IGNORADAS } from "@/lib/monitor-lpr";

test("la frecuencia se dice en días, que es como se cuenta", () => {
    assert.equal(fraseDeFrecuencia(4), "4 de los últimos 7 días");
    assert.equal(fraseDeFrecuencia(7), "los 7 días de la última semana");
});

test("«no es de acá»: la lista se guarda normalizada, sin repetidos, y aguanta basura", () => {
    assert.deepEqual(leerIgnoradas('["sbc 1234","SBC1234","x",null,123456]'), ["SBC1234", "123456"]);
    assert.deepEqual(leerIgnoradas("no es json"), []);
    assert.deepEqual(leerIgnoradas('{"a":1}'), []);
    assert.deepEqual(leerIgnoradas(null), []);
    assert.equal(normalizarChapa(" sbc-12.34 "), "SBC1234");
});

test("«no es de acá» suma una vez y «volver a mostrar» la saca; con el tope salen las más viejas", () => {
    let l = conIgnorada([], "sbc 1234", true);
    l = conIgnorada(l, "SBC1234", true);
    assert.deepEqual(l, ["SBC1234"]);
    assert.deepEqual(conIgnorada(l, "SBC-1234", false), []);
    assert.deepEqual(conIgnorada(l, "x", true), l, "una chapa que no es chapa no entra");
    const llena = Array.from({ length: TOPE_IGNORADAS }, (_, i) => `AAA${1000 + i}`);
    const r = conIgnorada(llena, "ZZZ9999", true);
    assert.equal(r.length, TOPE_IGNORADAS);
    assert.equal(r[r.length - 1], "ZZZ9999");
    assert.ok(!r.includes("AAA1000"));
});
