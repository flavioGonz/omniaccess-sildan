/** El portero de cuadros y la salud de go2rtc (lib-go2rtc.js, 8/12). */
import test from "node:test";
import assert from "node:assert/strict";

type Estado = { pedidos: number; compartidos: number; frenados: number; fallos: number; ok: number; enUso: number; enCola: number; frenadosAhora: number };
type Salud = { consumidores: number; navegadores: number; productores: number; colgados: number; streamsColgados: number; juzgado: boolean; siguiente: { al: number; bytes: Record<string, number>; cons: Record<string, number> } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const G = require("../lib-go2rtc.js") as {
    esperaDeCuadro: (n: number) => number;
    crearFreno: (o?: { ahora?: () => number }) => { puede(k: string): boolean; fallo(k: string): { fallos: number; hasta: number }; ok(k: string): void; abiertos(): number };
    crearPortero: (o: { pedir: (src: string, ms: number) => Promise<Buffer | null>; freno?: unknown; maxALaVez?: number }) => { cuadro(src: string, o?: { timeoutMs?: number; forzar?: boolean }): Promise<Buffer | null>; estado(): Estado };
    saludDeStreams: (s: unknown, previo: Salud["siguiente"] | null, ahora: number, o?: { minSeparacionMs?: number }) => Salud;
    decidirReinicio: (o: { salud: Partial<Salud>; proceso: { rssMB: number; hilos: number } | null; ultimoReinicioMs?: number; ahoraMs: number }) => { degradado: boolean; reiniciar: boolean; motivo: string };
};

const FOTO = Buffer.alloc(2000, 1);
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("la espera crece y se queda en cinco minutos", () => {
    assert.equal(G.esperaDeCuadro(1), 3000);
    assert.equal(G.esperaDeCuadro(4), 60_000);
    assert.equal(G.esperaDeCuadro(6), 300_000);
    assert.equal(G.esperaDeCuadro(500), 300_000);
    assert.equal(G.esperaDeCuadro(0), 3000);
});

test("el freno no deja pasar hasta que vence, y un acierto lo suelta", () => {
    const reloj = { t: 1000 };
    const f = G.crearFreno({ ahora: () => reloj.t });
    assert.equal(f.puede("a"), true);
    f.fallo("a");
    assert.equal(f.puede("a"), false);
    assert.equal(f.abiertos(), 1);
    reloj.t += 3000;
    assert.equal(f.puede("a"), true);
    f.fallo("a"); // segundo fallo seguido: 8 s
    reloj.t += 7999;
    assert.equal(f.puede("a"), false);
    f.ok("a");
    assert.equal(f.puede("a"), true);
    assert.equal(f.abiertos(), 0);
});

test("dos pedidos del mismo stream a la vez son un solo pedido a go2rtc", async () => {
    let llamadas = 0;
    const p = G.crearPortero({ pedir: async () => { llamadas++; await pausa(20); return FOTO; } });
    const [a, b, c] = await Promise.all([p.cuadro("lpr_x"), p.cuadro("lpr_x"), p.cuadro("lpr_x")]);
    assert.equal(llamadas, 1);
    assert.equal(a, FOTO); assert.equal(b, FOTO); assert.equal(c, FOTO);
    assert.equal(p.estado().compartidos, 2);
});

test("una cámara que no contesta deja de recibir pedidos, y forzar la pregunta igual", async () => {
    let llamadas = 0;
    const p = G.crearPortero({ pedir: async () => { llamadas++; return null; } });
    assert.equal(await p.cuadro("lpr_caida"), null);
    assert.equal(llamadas, 1);
    // Diez baldosas pidiendo la foto en los próximos segundos: ninguna llega a go2rtc.
    for (let i = 0; i < 10; i++) assert.equal(await p.cuadro("lpr_caida"), null);
    assert.equal(llamadas, 1);
    assert.equal(p.estado().frenados, 10);
    // El «probar la cámara» de una persona sí pregunta.
    assert.equal(await p.cuadro("lpr_caida", { forzar: true }), null);
    assert.equal(llamadas, 2);
    // Otra cámara no está frenada por la primera.
    await p.cuadro("lpr_otra");
    assert.equal(llamadas, 3);
});

test("un pedido que tira cuenta como fallo y no rompe al que llama", async () => {
    const p = G.crearPortero({ pedir: async () => { throw new Error("timeout"); } });
    assert.equal(await p.cuadro("lpr_x"), null);
    assert.equal(p.estado().fallos, 1);
    assert.equal(p.estado().enUso, 0);
});

test("nunca hay más pedidos a la vez que el tope", async () => {
    let ahora = 0, pico = 0;
    const p = G.crearPortero({ maxALaVez: 2, pedir: async () => { ahora++; pico = Math.max(pico, ahora); await pausa(15); ahora--; return FOTO; } });
    await Promise.all(["a", "b", "c", "d", "e"].map((s) => p.cuadro(s)));
    assert.equal(pico, 2);
    assert.equal(p.estado().ok, 5);
});

// ── salud ──
const consumidor = (ua = "node") => ({ user_agent: ua });
const stream = (bytes: number | null, cons: number, ua = "node") => ({
    producers: bytes == null ? [{ url: "rtsp://x" }] : [{ bytes_recv: bytes }],
    consumers: Array.from({ length: cons }, () => consumidor(ua)),
});

test("sin vuelta anterior no se juzga a nadie", () => {
    const s = G.saludDeStreams({ a: stream(100, 3) }, null, 1000);
    assert.equal(s.colgados, 0);
    assert.equal(s.juzgado, false);
    assert.equal(s.consumidores, 3);
});

test("consumidores sobre un stream que no recibe nada entre dos vueltas están colgados", () => {
    const v1 = G.saludDeStreams({ muda: stream(5000, 160), sana: stream(1000, 2, "Mozilla/5.0 Chrome") }, null, 0);
    const v2 = G.saludDeStreams({ muda: stream(5000, 165), sana: stream(9000, 2, "Mozilla/5.0 Chrome") }, v1.siguiente, 30_000);
    assert.equal(v2.juzgado, true);
    assert.equal(v2.colgados, 160); // el menor de los dos: los 5 nuevos pueden estar arrancando
    assert.equal(v2.streamsColgados, 1);
    assert.equal(v2.navegadores, 2);
});

test("un stream recién pedido no cuenta como colgado", () => {
    const v1 = G.saludDeStreams({ otra: stream(100, 1) }, null, 0);
    const v2 = G.saludDeStreams({ otra: stream(900, 1), nueva: stream(null, 4) }, v1.siguiente, 30_000);
    assert.equal(v2.colgados, 0);
});

test("vueltas demasiado pegadas no se juzgan", () => {
    const v1 = G.saludDeStreams({ a: stream(100, 3) }, null, 0);
    const v2 = G.saludDeStreams({ a: stream(100, 3) }, v1.siguiente, 2000);
    assert.equal(v2.juzgado, false);
    assert.equal(v2.colgados, 0);
});

test("sano no se reinicia", () => {
    const d = G.decidirReinicio({ salud: { colgados: 3, navegadores: 0 }, proceso: { rssMB: 60, hilos: 30 }, ahoraMs: 1e9 });
    assert.deepEqual(d, { degradado: false, reiniciar: false, motivo: "" });
});

test("degradado sin nadie mirando se reinicia; con gente mirando se espera", () => {
    const base = { proceso: { rssMB: 636, hilos: 865 }, ahoraMs: 1e9 };
    assert.equal(G.decidirReinicio({ ...base, salud: { colgados: 0, navegadores: 0 } }).reiniciar, true);
    const conGente = G.decidirReinicio({ ...base, salud: { colgados: 0, navegadores: 2 } });
    assert.equal(conGente.degradado, true);
    assert.equal(conGente.reiniciar, false);
    assert.match(conGente.motivo, /mirando/);
});

test("severo se reinicia aunque haya gente mirando", () => {
    const d = G.decidirReinicio({ salud: { colgados: 848, navegadores: 3 }, proceso: { rssMB: 100, hilos: 50 }, ahoraMs: 1e9 });
    assert.equal(d.reiniciar, true);
    assert.match(d.motivo, /848 pedidos colgados/);
});

test("no se reinicia dos veces dentro del enfriamiento", () => {
    const d = G.decidirReinicio({ salud: { colgados: 848, navegadores: 0 }, proceso: null, ultimoReinicioMs: 1e9 - 10 * 60_000, ahoraMs: 1e9 });
    assert.equal(d.degradado, true);
    assert.equal(d.reiniciar, false);
});

// ── El archivo de configuración ─────────────────────────────────────────────────
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const C = require("../lib-go2rtc.js") as {
    guardarConfig: (f: typeof fs, ruta: string, texto: string, o?: { mantener?: number; ahora?: number }) => { borrados: number };
    podarRespaldos: (f: typeof fs, ruta: string, mantener?: number) => number;
    configLegible: (texto: string, doc: unknown) => boolean;
};
const carpeta = () => fs.mkdtempSync(path.join(os.tmpdir(), "go2rtc-cfg-"));

test("guardarConfig: reemplaza el archivo entero, deja respaldo y no deja el temporal", () => {
    const dir = carpeta(), ruta = path.join(dir, "go2rtc.yaml");
    fs.writeFileSync(ruta, "streams:\n  a: [x]\n", { mode: 0o640 });
    C.guardarConfig(fs, ruta, "streams:\n  a: [x]\n  b: [y]\n", { ahora: 1000 });
    assert.equal(fs.readFileSync(ruta, "utf8"), "streams:\n  a: [x]\n  b: [y]\n");
    assert.equal(fs.readFileSync(`${ruta}.bak.auto.1000`, "utf8"), "streams:\n  a: [x]\n", "el respaldo es lo que había");
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes(".tmp.")), [], "no queda el temporal");
    assert.equal(fs.statSync(ruta).mode & 0o777, 0o640, "conserva los permisos que tenía");
    fs.rmSync(dir, { recursive: true });
});

test("guardarConfig: se queda con los últimos respaldos y borra los viejos (había 512 en el lab)", () => {
    const dir = carpeta(), ruta = path.join(dir, "go2rtc.yaml");
    fs.writeFileSync(ruta, "streams: {}\n");
    for (let i = 1; i <= 30; i++) fs.writeFileSync(`${ruta}.bak.auto.${i}`, `v${i}`);
    fs.writeFileSync(`${ruta}.bak.manual`, "a mano"); // lo que no es respaldo automático no se toca
    const r = C.guardarConfig(fs, ruta, "streams:\n  a: [x]\n", { mantener: 10, ahora: 31 });
    const quedan = fs.readdirSync(dir).filter((n) => n.includes(".bak.auto.")).map((n) => Number(n.split(".").pop())).sort((a, b) => a - b);
    assert.deepEqual(quedan, [22, 23, 24, 25, 26, 27, 28, 29, 30, 31], "los diez más nuevos");
    assert.equal(r.borrados, 21);
    assert.ok(fs.existsSync(`${ruta}.bak.manual`));
    fs.rmSync(dir, { recursive: true });
});

test("guardarConfig: no escribe una configuración vacía, y el archivo queda como estaba", () => {
    const dir = carpeta(), ruta = path.join(dir, "go2rtc.yaml");
    fs.writeFileSync(ruta, "streams:\n  a: [x]\n");
    assert.throws(() => C.guardarConfig(fs, ruta, "   \n"));
    assert.equal(fs.readFileSync(ruta, "utf8"), "streams:\n  a: [x]\n");
    fs.rmSync(dir, { recursive: true });
});

test("configLegible: un archivo con contenido que no dio un objeto se leyó mal, y no se guarda encima", () => {
    assert.equal(C.configLegible("", {}), true, "sin archivo se empieza de cero");
    assert.equal(C.configLegible("streams:\n  a: [x]\n", { streams: { a: ["x"] } }), true);
    assert.equal(C.configLegible("streams:\n  a: [x", null), false);
    assert.equal(C.configLegible("cualquier cosa", "cualquier cosa"), false);
    assert.equal(C.configLegible("- a\n- b\n", ["a", "b"]), false);
});
