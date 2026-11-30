/** El aviso doble de la lectora: un vehículo, dos avisos, una sola fila — y sólo con prueba (lib-aviso-doble.js, 30/11). */
/* eslint-disable @typescript-eslint/no-explicit-any -- la base de mentira recibe los filtros de Prisma tal como vienen */
import test from "node:test";
import assert from "node:assert/strict";
import { fraseDelPorque } from "@/lib/porque-lpr";

type Ev = { id: string; deviceId: string | null; timestamp: Date; plateDetected: string | null; plateNumber?: string | null; sinVehiculo: boolean; porque: any; details: string | null; userId?: string | null; credentialId?: string | null; decision?: string };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const L = require("../lib-aviso-doble.js") as {
    origen(ev: Partial<Ev>): { sinLeer: boolean; camara: string | null; completada: boolean };
    gemeloDe(sinLeer: Ev, omni: string, vecinos: Ev[]): Ev | null;
    mismaChapa(a: string, b: string): boolean;
    juntarSinLeer(prisma: unknown, id: string, omni?: string): Promise<{ dobleId: string; gemeloId: string; seg: number } | null>;
    juntarLeida(prisma: unknown, id: string): Promise<{ dobleId: string; gemeloId: string; seg: number }[]>;
    VENTANA_MS: number;
};

const T0 = new Date("2026-11-30T15:00:00.000Z").getTime();
const ev = (id: string, seg: number, plate: string | null, o: Partial<Ev> = {}): Ev => ({ id, deviceId: "cam1", timestamp: new Date(T0 + seg * 1000), plateDetected: plate, plateNumber: plate, sinVehiculo: false, porque: { v: 1, regla: plate && plate !== "NO_LEIDA" ? "desconocida" : "sin-lectura", camino: "ANPR" }, details: "Metodo: ANPR", userId: null, credentialId: null, decision: "DENY", ...o });
/** Un evento que la cámara mandó sin matrícula y OmniVision completó: tiene matrícula, pero no la leyó la cámara. */
const completada = (id: string, seg: number, plate: string) => ev(id, seg, plate, { porque: { v: 1, regla: "padron", camino: "RELECTURA" }, details: "Metodo: ANPR | Leída por OmniVision (la cámara no leyó): x. Computada como válida.", userId: "u1", credentialId: "c1", decision: "GRANT" });

/** Una base de mentira con lo justo: los eventos, las relecturas y la consulta que anota la repetición. */
function base(eventos: Ev[], relecturas: { accessEventId: string; estado: string; plate: string | null }[] = []) {
    const anotadas: { id: string; capa: string }[] = [];
    const dentro = (e: Ev, w: any) => (!w.deviceId || e.deviceId === w.deviceId) && (!w.id?.not || e.id !== w.id.not) && (!w.timestamp || (+e.timestamp >= +w.timestamp.gte && +e.timestamp <= +w.timestamp.lte));
    return {
        eventos, anotadas,
        prisma: {
            accessEvent: {
                findUnique: async ({ where }: any) => eventos.find((e) => e.id === where.id) || null,
                findMany: async ({ where }: any) => eventos.filter((e) => dentro(e, where)),
                updateMany: async ({ where, data }: any) => { const t = eventos.filter((e) => e.id === where.id && e.sinVehiculo === where.sinVehiculo); t.forEach((e) => Object.assign(e, data)); return { count: t.length }; },
            },
            relectura: {
                findUnique: async ({ where }: any) => relecturas.find((r) => r.accessEventId === where.accessEventId) || null,
                findMany: async ({ where }: any) => relecturas.filter((r) => where.accessEventId.in.includes(r.accessEventId)),
            },
            $executeRawUnsafe: async (_sql: string, id: string, capa: string) => { anotadas.push({ id, capa }); return 1; },
        },
    };
}

test("aviso doble: de dónde salió la matrícula de un evento", () => {
    assert.deepEqual(L.origen(ev("a", 0, "NO_LEIDA")), { sinLeer: true, completada: false, camara: null });
    assert.deepEqual(L.origen(ev("a", 0, "SBA 1234")), { sinLeer: false, completada: false, camara: "SBA1234" });
    assert.deepEqual(L.origen(completada("a", 0, "SBA1234")), { sinLeer: true, completada: true, camara: null }, "la completó OmniVision: la cámara no la leyó");
    // Corregida por OmniVision: la cámara SÍ había leído, y lo suyo es lo original.
    assert.equal(L.origen(ev("a", 0, "SBA1234", { porque: { camino: "RELECTURA", corregida: { leida: "SBA1Z34", a: "SBA1234", por: "omnivision" } } })).camara, "SBA1Z34");
    // Cargada a mano por el guardia: no es ni una lectura de la cámara ni una sin leer. No se toca.
    assert.deepEqual(L.origen(ev("a", 0, "SBA1234", { porque: { camino: "MANUAL" } })), { sinLeer: false, camara: null, completada: false });
});

test("aviso doble: el gemelo es la lectura más cercana con la misma matrícula, y sólo esa", () => {
    const sin = ev("s", 0, "NO_LEIDA");
    assert.equal(L.gemeloDe(sin, "SBA1234", [ev("a", 3, "SBA1234")])?.id, "a");
    assert.equal(L.gemeloDe(sin, "SBA1234", [ev("a", -4, "SBA1Z34")])?.id, "a", "a una letra: la cámara y OmniVision no siempre leen idéntico");
    assert.equal(L.gemeloDe(sin, "SBA1234", [ev("a", 1, "SCB9876")]), null, "pegado en el tiempo y con OTRA matrícula: es otro vehículo (medido: 1 de cada 6 a 1 de cada 3)");
    assert.equal(L.gemeloDe(sin, "SBA1234", [ev("a", 21, "SBA1234")]), null, "pasados los 20 s ya no es la misma pasada");
    assert.equal(L.gemeloDe(sin, "SBA1234", [ev("lejos", 9, "SBA1234"), ev("cerca", -2, "SBA1234")])?.id, "cerca");
    assert.equal(L.gemeloDe(sin, "SBA1234", [completada("a", 1, "SBA1234")]), null, "otra sin leer que completó OmniVision no es una lectura de la cámara");
    assert.equal(L.gemeloDe(sin, "SBA1234", [ev("a", 1, "SBA1234", { sinVehiculo: true })]), null);
    assert.equal(L.gemeloDe(sin, "", [ev("a", 1, "SBA1234")]), null, "sin lo que leyó OmniVision no hay prueba, y sin prueba no se junta");
});

test("aviso doble: cuando OmniVision relee el aviso sin matrícula y es la lectura vecina, se oculta y se anota", async () => {
    const b = base([ev("leida", 0, "SBA1234", { porque: { v: 1, regla: "padron", camino: "ANPR" } }), ev("sin", 3, "NO_LEIDA")], [{ accessEventId: "sin", estado: "DUDOSA", plate: "SBA 1234" }]);
    const j = await L.juntarSinLeer(b.prisma, "sin");
    assert.deepEqual(j, { dobleId: "sin", gemeloId: "leida", seg: -3 });
    const sin = b.eventos.find((e) => e.id === "sin")!;
    assert.equal(sin.sinVehiculo, true, "se oculta por el camino del disparo sin vehículo: no se borra");
    assert.equal(sin.plateDetected, "NO_LEIDA");
    assert.deepEqual(sin.porque.doble, { de: "leida", seg: -3 });
    assert.deepEqual(b.anotadas, [{ id: "leida", capa: "doble" }], "al que queda se le anota que absorbió un aviso");
    assert.equal(b.eventos.find((e) => e.id === "leida")!.sinVehiculo, false);
    // La segunda vez no hace nada: ya está oculto.
    assert.equal(await L.juntarSinLeer(b.prisma, "sin"), null);
    assert.equal(b.anotadas.length, 1);
});

test("aviso doble: sin prueba no se toca nada", async () => {
    const eventos = () => [ev("leida", 0, "SBA1234"), ev("sin", 1, "NO_LEIDA")];
    for (const [por, rel] of [["OmniVision leyó otra matrícula", { estado: "LEIDA", plate: "SCB9876" }], ["no leyó ninguna", { estado: "SIN_CHAPA", plate: null }], ["no vio vehículo", { estado: "SIN_VEHICULO", plate: null }]] as const) {
        const b = base(eventos(), [{ accessEventId: "sin", ...rel }]);
        assert.equal(await L.juntarSinLeer(b.prisma, "sin"), null, por);
        assert.equal(b.eventos.find((e) => e.id === "sin")!.sinVehiculo, false, por);
    }
    const sinRelectura = base(eventos());
    assert.equal(await L.juntarSinLeer(sinRelectura.prisma, "sin"), null, "todavía no la releyó");
    // De otra cámara: no es vecino.
    const otra = base([ev("leida", 0, "SBA1234", { deviceId: "cam2" }), ev("sin", 1, "NO_LEIDA")], [{ accessEventId: "sin", estado: "LEIDA", plate: "SBA1234" }]);
    assert.equal(await L.juntarSinLeer(otra.prisma, "sin"), null);
});

test("aviso doble: si la lectura llega después, junta al revés — y deshace lo que OmniVision había completado", async () => {
    const b = base([
        completada("completada", 0, "SBA1234"),            // sin matrícula; OmniVision la completó antes de que llegara la lectura
        ev("sinLeer", 2, "NO_LEIDA"),                       // otro aviso sin matrícula del mismo vehículo, ya releído
        ev("otro", 4, "NO_LEIDA"),                          // otro vehículo, pegado: OmniVision leyó otra matrícula
        ev("leida", 5, "SBA1234", { porque: { v: 1, regla: "padron", camino: "ANPR" } }),
    ], [{ accessEventId: "completada", estado: "LEIDA", plate: "SBA1234" }, { accessEventId: "sinLeer", estado: "DUDOSA", plate: "SBA1Z34" }, { accessEventId: "otro", estado: "LEIDA", plate: "AAB4321" }]);
    const hechos = await L.juntarLeida(b.prisma, "leida");
    assert.deepEqual(hechos.map((h) => h.dobleId).sort(), ["completada", "sinLeer"]);
    const c = b.eventos.find((e) => e.id === "completada")!;
    assert.deepEqual([c.sinVehiculo, c.plateDetected, c.plateNumber, c.userId, c.credentialId, c.decision, c.porque.regla], [true, "NO_LEIDA", "NO_LEIDA", null, null, "DENY", "sin-lectura"], "la matrícula, la persona y la decisión son del evento que queda");
    assert.deepEqual(c.porque.doble, { de: "leida", seg: 5 });
    assert.equal(b.eventos.find((e) => e.id === "otro")!.sinVehiculo, false, "el otro vehículo sigue ahí: es una sin lectura de verdad");
    assert.equal(b.anotadas.filter((a) => a.id === "leida" && a.capa === "doble").length, 2);
    // Una sin leer no junta nada por su cuenta desde este lado.
    assert.deepEqual(await L.juntarLeida(b.prisma, "otro"), []);
});

test("aviso doble: la ficha lo dice en los dos eventos", () => {
    const doble = fraseDelPorque({ v: 1, regla: "sin-lectura", camino: "ANPR", de: null, camara: null, barrera: { que: "no-corresponde", detalle: null }, parecida: null, doble: { de: "x", seg: -3 } });
    assert.equal(doble.frase, "Es el mismo vehículo que la lectura de 3 s antes: la cámara avisó dos veces, y en este aviso no leyó la matrícula. OmniVision la leyó en la foto y es la misma. No cuenta como un paso aparte.");
    const queda = fraseDelPorque({ v: 1, regla: "padron", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, antirrebote: { doble: 1, hasta: "2026-11-30T15:00:03.000Z" } });
    assert.equal(queda.antirrebote, "La cámara avisó otra vez de este vehículo sin leerle la matrícula: OmniVision la leyó en esa foto y es la misma, así que no se cuenta aparte.");
    const todo = fraseDelPorque({ v: 1, regla: "padron", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, antirrebote: { pasada: 2, doble: 1, hasta: "2026-11-30T15:00:03.000Z" } });
    assert.match(todo.antirrebote!, /^Este evento absorbió 2 lecturas repetidas.*La última, a las \d+:\d+\. La cámara avisó otra vez de este vehículo/);
});
