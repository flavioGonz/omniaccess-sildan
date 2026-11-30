/** Los carriles, zonas y líneas del calibrador para las lecturas de la cámara (lib-geometria-anpr.js, 30/11). */
/* eslint-disable @typescript-eslint/no-explicit-any -- la base de mentira recibe las consultas tal como vienen */
import test from "node:test";
import assert from "node:assert/strict";
import { fraseDelPorque } from "@/lib/porque-lpr";

type Caja = { x: number; y: number; w: number; h: number; s?: number | null };
type Geometria = { v: number; cajas: Caja[]; camara: string | null; indice: number | null; veredicto?: any };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const A = require("../lib-geometria-anpr.js") as {
    AR: number; MAX_CAJAS: number;
    cajaDeCamara(r: any): Caja | null;
    inicial(o: { rect: any; direction?: any; indice?: any }): Geometria | null;
    juzgar(geo: any, g: any): any;
    movimientoDe(g: any): { dx: number; dy: number } | null;
    haciaDonde(m: any): string | null;
    paraElVivo(o: any): any;
    repeticion(prisma: any, eventoId: string | null, rect: any, s: number): Promise<any>;
    probar(geo: any, lecturas: any[]): { lecturas: number; conMovimiento: number; fuera: number; contramano: number; elementos: { id: string; tipo: string; nombre: string; n: number; movidas: number }[] };
    leer(crudo: any): any;
};

const rect = (x: number, y: number, w = 40, h = 20) => ({ x, y, w, h });
/** Dos carriles, uno por mitad de la imagen: el izquierdo entra (flecha hacia la derecha), el derecho sale (hacia la izquierda). */
const GEO = A.leer({
    v: 1, activa: true, rebote: 30, zonas: [], lineas: [],
    carriles: [
        { id: "c1", nombre: "Entrada", sentido: "entra", puntos: [{ x: 0, y: 0.3 }, { x: 0.5, y: 0.3 }, { x: 0.5, y: 0.9 }, { x: 0, y: 0.9 }], flecha: { a: { x: 0.1, y: 0.6 }, b: { x: 0.4, y: 0.6 } } },
        { id: "c2", nombre: "Salida", sentido: "sale", puntos: [{ x: 0.5, y: 0.3 }, { x: 1, y: 0.3 }, { x: 1, y: 0.9 }, { x: 0.5, y: 0.9 }], flecha: { a: { x: 0.9, y: 0.6 }, b: { x: 0.6, y: 0.6 } } },
    ],
});

test("el recuadro de la cámara viene en milésimas y se guarda en fracciones del cuadro", () => {
    assert.deepEqual(A.cajaDeCamara(rect(512, 430, 22, 12)), { x: 0.512, y: 0.43, w: 0.022, h: 0.012 });
    // Pegado al borde: el ancho no se sale del cuadro.
    assert.equal(A.cajaDeCamara(rect(990, 500, 40, 20))!.w, 0.01);
});

test("un recuadro que no está en milésimas no se adivina", () => {
    assert.equal(A.cajaDeCamara(rect(1500, 800, 120, 60)), null); // píxeles
    assert.equal(A.cajaDeCamara(rect(100, 100, 0, 20)), null);
    assert.equal(A.cajaDeCamara({ x: "a", y: 1, w: 1, h: 1 }), null);
    assert.equal(A.cajaDeCamara(null), null);
});

test("lo que se guarda al abrir el evento: el recuadro, lo que dijo la cámara y su contador", () => {
    const g = A.inicial({ rect: rect(200, 600), direction: "reverse", indice: 4711 })!;
    assert.deepEqual(g, { v: 1, cajas: [{ x: 0.2, y: 0.6, w: 0.04, h: 0.02, s: 0 }], camara: "reverse", indice: 4711 });
    // «unknown» no es un sentido: no se guarda como si lo fuera.
    assert.equal(A.inicial({ rect: rect(200, 600), direction: "unknown" })!.camara, null);
    assert.equal(A.inicial({ rect: rect(200, 600) })!.indice, null);
});

test("un aviso sin recuadro (el que llega sin matrícula) no guarda nada", () => {
    assert.equal(A.inicial({ rect: null, direction: "forward", indice: 1 }), null);
});

test("sin nada dibujado no hay veredicto", () => {
    assert.equal(A.juzgar(null, A.inicial({ rect: rect(200, 600) })), null);
    assert.equal(A.juzgar(A.leer({ v: 1, activa: false, carriles: GEO.carriles }), A.inicial({ rect: rect(200, 600) })), null);
});

test("con un solo aviso se sabe en qué carril estaba, no hacia dónde iba", () => {
    const v = A.juzgar(GEO, A.inicial({ rect: rect(200, 600) }));
    assert.deepEqual(v, { pasa: true, motivo: "carril", elemento: "c1", nombre: "Entrada", sentido: "entra" });
    assert.equal(A.juzgar(GEO, A.inicial({ rect: rect(700, 600) })).nombre, "Salida");
});

test("fuera de lo dibujado", () => {
    const v = A.juzgar(GEO, A.inicial({ rect: rect(200, 100) }));
    assert.equal(v.pasa, false);
    assert.equal(v.motivo, "fuera");
});

test("con dos avisos de la misma pasada se sabe hacia dónde iba", () => {
    const g = A.inicial({ rect: rect(150, 600) })!;
    g.cajas.push({ ...A.cajaDeCamara(rect(350, 600))!, s: 8 });
    assert.equal(A.haciaDonde(A.movimientoDe(g)), "derecha");
    const v = A.juzgar(GEO, g);
    assert.equal(v.nombre, "Entrada");
    assert.equal(v.mov, "derecha");
});

test("a contramano: está en el carril pero se mueve contra su flecha", () => {
    const g = A.inicial({ rect: rect(350, 600) })!;
    g.cajas.push({ ...A.cajaDeCamara(rect(120, 600))!, s: 9 });
    const v = A.juzgar(GEO, g);
    assert.deepEqual({ pasa: v.pasa, motivo: v.motivo, nombre: v.nombre, mov: v.mov }, { pasa: false, motivo: "contramano", nombre: "Entrada", mov: "izquierda" });
});

test("dos avisos casi en el mismo lugar no son un movimiento", () => {
    const g = A.inicial({ rect: rect(200, 600) })!;
    g.cajas.push({ ...A.cajaDeCamara(rect(203, 601))!, s: 3 });
    assert.equal(A.movimientoDe(g), null);
    assert.equal(A.juzgar(GEO, g).mov, undefined);
});

test("el vivo del calibrador: la confianza va de 0 a 1 y la pasada identifica al evento", () => {
    const g = A.inicial({ rect: rect(200, 600) })!;
    const e = A.paraElVivo({ deviceId: "cam1", plate: "ABC1234", confianza: 93, cajas: g.cajas, veredicto: A.juzgar(GEO, g), hayGeometria: true, foto: "lpr/x.jpg", pasada: "ev1" });
    assert.equal(e.fuente, "anpr");
    assert.equal(e.confianza, 0.93);
    assert.deepEqual(e.trayectoria, [{ x: 0.2, y: 0.6, w: 0.04, h: 0.02 }]);
    assert.deepEqual(e.veredicto, { pasa: true, motivo: "carril", nombre: "Entrada", sentido: "entra", geometria: true });
    assert.equal(e.pasada, "ev1");
    // Sin nada dibujado: «sin carriles: todo el cuadro».
    assert.deepEqual(A.paraElVivo({ deviceId: "cam1", plate: "ABC1234", cajas: g.cajas }).veredicto, { pasa: true, motivo: "sin", nombre: null, sentido: null, geometria: false });
});

/** Una base de mentira: el evento, el equipo y las dos consultas que escriben en el porqué. */
function base(porque: any, lprGeometria: string | null) {
    const ev = { id: "ev1", deviceId: "cam1", plateDetected: "ABC1234", snapshotPath: "lpr/x.jpg", porque };
    const consultas: string[] = [];
    return {
        ev, consultas,
        prisma: {
            $queryRawUnsafe: async (sql: string, id: string, cajas: string) => {
                consultas.push("caja");
                const g = ev.porque?.geometria;
                if (id !== ev.id || !g || !Array.isArray(g.cajas) || g.cajas.length >= A.MAX_CAJAS) return [];
                g.cajas = [...g.cajas, ...JSON.parse(cajas)];
                return [{ deviceId: ev.deviceId, plateDetected: ev.plateDetected, snapshotPath: ev.snapshotPath, g: structuredClone(g) }];
            },
            $executeRawUnsafe: async (sql: string, id: string, v: string) => { consultas.push("veredicto"); ev.porque.geometria.veredicto = JSON.parse(v); return 1; },
            device: { findUnique: async () => ({ lprGeometria }) },
        },
    };
}

test("un aviso repetido suma su recuadro al evento y el veredicto se vuelve a mirar, ya con movimiento", async () => {
    const g = A.inicial({ rect: rect(150, 600) })!;
    g.veredicto = A.juzgar(GEO, g);
    const b = base({ v: 1, regla: "padron", camino: "ANPR", antirrebote: { pasada: 1 }, geometria: g }, JSON.stringify(GEO));
    const r = await A.repeticion(b.prisma, "ev1", rect(380, 600), 7.26);
    assert.equal(b.ev.porque.geometria.cajas.length, 2);
    assert.equal(b.ev.porque.geometria.cajas[1].s, 7.3);
    assert.equal(b.ev.porque.geometria.veredicto.mov, "derecha");
    // El antirrebote que otro camino está sumando en el mismo instante no se pisa: no se reescribe el porqué entero.
    assert.deepEqual(b.ev.porque.antirrebote, { pasada: 1 });
    assert.deepEqual(b.consultas, ["caja", "veredicto"]);
    assert.equal(r.cajas.length, 2);
    assert.equal(r.veredicto.nombre, "Entrada");
    assert.equal(r.hayGeometria, true);
});

test("sin geometría dibujada el recuadro se guarda igual, sin veredicto", async () => {
    const b = base({ v: 1, regla: "padron", camino: "ANPR", geometria: A.inicial({ rect: rect(150, 600) }) }, null);
    const r = await A.repeticion(b.prisma, "ev1", rect(380, 600), 5);
    assert.equal(b.ev.porque.geometria.cajas.length, 2);
    assert.equal(b.ev.porque.geometria.veredicto, undefined);
    assert.deepEqual(b.consultas, ["caja"]);
    assert.equal(r.veredicto, null);
});

test("un evento anterior a esto (sin geometría en el porqué) no se toca", async () => {
    const b = base({ v: 1, regla: "padron", camino: "ANPR" }, JSON.stringify(GEO));
    assert.equal(await A.repeticion(b.prisma, "ev1", rect(380, 600), 5), null);
    assert.equal(b.ev.porque.geometria, undefined);
});

test("no se guardan más recuadros que el tope, y una falla de la base no tira", async () => {
    const g = A.inicial({ rect: rect(100, 600) })!;
    for (let i = 1; i < A.MAX_CAJAS; i++) g.cajas.push({ ...g.cajas[0], x: 0.1 + i * 0.01, s: i });
    const b = base({ v: 1, regla: "padron", camino: "ANPR", geometria: g }, null);
    assert.equal(await A.repeticion(b.prisma, "ev1", rect(900, 600), 30), null);
    assert.equal(b.ev.porque.geometria.cajas.length, A.MAX_CAJAS);
    const rota = { $queryRawUnsafe: async () => { throw new Error("sin base"); } };
    const ruido = console.error; console.error = () => { };
    try { assert.equal(await A.repeticion(rota, "ev1", rect(900, 600), 30), null); } finally { console.error = ruido; }
    assert.equal(await A.repeticion(b.prisma, null, rect(900, 600), 30), null);
    assert.equal(await A.repeticion(b.prisma, "ev1", null, 30), null);
});

test("probar un dibujo contra lecturas ya hechas: cuántas toma cada carril y cuántas quedan fuera", () => {
    const una = (x: number, y: number, x2?: number) => { const g = A.inicial({ rect: rect(x, y) })!; if (x2 != null) g.cajas.push({ ...A.cajaDeCamara(rect(x2, y))!, s: 5 }); return g; };
    const r = A.probar(GEO, [una(100, 600), una(200, 500), una(150, 600, 380), una(700, 600), una(380, 600, 120), una(500, 100), { cajas: [] }]);
    assert.equal(r.lecturas, 6); // la que no tiene recuadro no cuenta
    assert.equal(r.conMovimiento, 2);
    assert.equal(r.fuera, 1);
    assert.equal(r.contramano, 1);
    assert.deepEqual(r.elementos.map((e) => [e.nombre, e.n, e.movidas]), [["Entrada", 3, 1], ["Salida", 1, 0]]);
    // Sin dibujo no hay nada que probar.
    assert.equal(A.probar(null, [una(100, 600)]).lecturas, 0);
});

test("la ficha dice en qué carril estaba, y que está en prueba", () => {
    const g = A.inicial({ rect: rect(150, 600) })!;
    g.cajas.push({ ...A.cajaDeCamara(rect(380, 600))!, s: 7 });
    g.veredicto = A.juzgar(GEO, g);
    const f = fraseDelPorque({ v: 1, regla: "padron", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, geometria: g });
    assert.equal(f.geometria, "La matrícula estaba en el carril «Entrada», que es de entrada. La cámara avisó 2 veces en la pasada y la matrícula se movió hacia la derecha en la imagen. Está en prueba: no cambió nada de este evento.");
    const fuera = A.inicial({ rect: rect(200, 100) })!; fuera.veredicto = A.juzgar(GEO, fuera);
    assert.match(fraseDelPorque({ v: 1, regla: "desconocida", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, geometria: fuera }).geometria!, /fuera de lo dibujado/);
});

test("sin nada dibujado la ficha no dice nada del lugar", () => {
    const f = fraseDelPorque({ v: 1, regla: "padron", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, geometria: A.inicial({ rect: rect(150, 600) }) });
    assert.equal(f.geometria, null);
    assert.equal(fraseDelPorque({ v: 1, regla: "padron", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null }).geometria, null);
});
