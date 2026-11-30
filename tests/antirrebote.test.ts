/** El estado del antirrebote que sobrevive al reinicio (lib-antirrebote.js, 30/11). */
import test from "node:test";
import assert from "node:assert/strict";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { mapaQuePersiste, esperarCarga } = require("../lib-antirrebote.js") as {
    mapaQuePersiste: <V>(nombre: string, ttlMs: number, redis: unknown, o?: { ahora?: () => number; log?: (m: string) => void }) => { get(k: string): V | undefined; set(k: string, v: V): unknown; guardar(k: string): void; delete(k: string): boolean; size: number; cargar(): Promise<number> };
    esperarCarga: (p: Promise<unknown>, ms?: number) => Promise<unknown>;
};

/** Un Redis de mentira con lo justo: set con vencimiento, scan, mget, pttl y del. */
function redisDeMentira(reloj: { t: number }) {
    const datos = new Map<string, { v: string; vence: number }>();
    return {
        datos,
        async set(k: string, v: string, _px: string, ms: number) { datos.set(k, { v, vence: reloj.t + ms }); return "OK"; },
        async scan(_c: string, _m: string, patron: string) { const pre = patron.replace(/\*$/, ""); return ["0", [...datos.keys()].filter((k) => k.startsWith(pre) && datos.get(k)!.vence > reloj.t)]; },
        async mget(ks: string[]) { return ks.map((k) => datos.get(k)?.v ?? null); },
        async pttl(k: string) { const d = datos.get(k); return d ? d.vence - reloj.t : -2; },
        async del(k: string) { datos.delete(k); return 1; },
    };
}
const unMomento = () => new Promise((r) => setImmediate(r));

test("antirrebote: lo que se sabía antes del reinicio vuelve al arrancar", async () => {
    const reloj = { t: 1_000_000 };
    const redis = redisDeMentira(reloj);
    const antes = mapaQuePersiste<{ t: number; eventoId: string | null; n: number }>("pasada", 600_000, redis, { ahora: () => reloj.t });
    antes.set("10.0.0.5|SBA1234", { t: 1, eventoId: null, n: 1 });
    // El id del evento se pone después, sobre el mismo objeto: hay que avisar para que la copia lo tenga.
    antes.get("10.0.0.5|SBA1234")!.eventoId = "ev1";
    antes.guardar("10.0.0.5|SBA1234");
    await unMomento();

    // «Reinicio»: un mapa nuevo, vacío, con el mismo Redis. Pasaron dos minutos.
    reloj.t += 120_000;
    const despues = mapaQuePersiste<{ t: number; eventoId: string | null; n: number }>("pasada", 600_000, redis, { ahora: () => reloj.t });
    assert.equal(despues.get("10.0.0.5|SBA1234"), undefined, "antes de cargar no sabe nada");
    assert.equal(await despues.cargar(), 1);
    assert.deepEqual(despues.get("10.0.0.5|SBA1234"), { t: 1, eventoId: "ev1", n: 1 });
    // Y vence cuando le tocaba vencer, no diez minutos después de cargarlo.
    reloj.t += 480_001;
    assert.equal(despues.get("10.0.0.5|SBA1234"), undefined);
});

test("antirrebote: cada mapa trae sólo lo suyo, y lo que llegó mientras cargaba manda", async () => {
    const reloj = { t: 5_000 };
    const redis = redisDeMentira(reloj);
    mapaQuePersiste<number>("recibida", 10_000, redis, { ahora: () => reloj.t }).set("SBA1234", 111);
    mapaQuePersiste<string>("evento", 10_000, redis, { ahora: () => reloj.t }).set("SBA1234", "evViejo");
    await unMomento();
    const eventos = mapaQuePersiste<string>("evento", 10_000, redis, { ahora: () => reloj.t });
    eventos.set("SBA1234", "evNuevo"); // una lectura llegó antes de que terminara la carga
    assert.equal(await eventos.cargar(), 0);
    assert.equal(eventos.get("SBA1234"), "evNuevo");
    const recibidas = mapaQuePersiste<number>("recibida", 10_000, redis, { ahora: () => reloj.t });
    assert.equal(await recibidas.cargar(), 1);
    assert.equal(recibidas.get("SBA1234"), 111);
});

test("antirrebote: sin Redis, o con Redis caído, anda en memoria y lo dice una sola vez", async () => {
    const solo = mapaQuePersiste<number>("pasada", 1000, null);
    solo.set("a", 1);
    assert.equal(solo.get("a"), 1);
    assert.equal(await solo.cargar(), 0);

    const dichos: string[] = [];
    const roto = { set: async () => { throw new Error("ECONNREFUSED"); }, scan: async () => { throw new Error("ECONNREFUSED"); }, mget: async () => [], pttl: async () => -2, del: async () => 0 };
    const m = mapaQuePersiste<number>("pasada", 1000, roto, { log: (x) => dichos.push(x) });
    m.set("a", 1); m.set("b", 2);
    await unMomento(); await unMomento();
    assert.equal(m.get("a"), 1, "la lectura no depende de Redis");
    assert.equal(await m.cargar(), 0, "cargar no tira");
    assert.equal(dichos.length, 1, "no llena el registro con el mismo error en cada lectura");
});

test("antirrebote: una entrada vencida no se devuelve aunque siga en memoria", () => {
    const reloj = { t: 0 };
    const m = mapaQuePersiste<number>("recibida", 10_000, null, { ahora: () => reloj.t });
    m.set("SBA1234", 7);
    reloj.t = 9_999; assert.equal(m.get("SBA1234"), 7);
    reloj.t = 10_000; assert.equal(m.get("SBA1234"), undefined);
});

test("antirrebote: la primera lectura no se queda esperando a un Redis que no contesta", async () => {
    const t0 = Date.now();
    await esperarCarga(new Promise(() => { /* nunca termina */ }), 60);
    assert.ok(Date.now() - t0 < 1500, "espera lo que se le dijo (60 ms), no para siempre");
});
