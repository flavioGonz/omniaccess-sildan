// El guardián de configuración (lib-guardian-config.js, 15/12): dañado es roto, no distinto.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const G = require("../lib-guardian-config.js") as {
    revisarEnv: (t: string, antes?: string | null) => { ok: boolean; motivo?: string; faltan: string[] };
    revisarJson: (t: string, c?: (o: unknown) => string | null) => { ok: boolean; motivo?: string };
    revisarYaml: (t: string) => { ok: boolean; motivo?: string };
    revisarArchivos: (o: { dir: string; base: string; memoria: Map<string, unknown>; archivos?: unknown[] }) => { archivos: { nombre: string; estado: string; copias: number; faltan: string[]; motivo: string | null }[]; eventos: string[] };
    versionarAjustes: (o: { base: string; filas: { key: string; value: string }[]; memoria: Map<string, unknown> }) => { guardadas: number; eventos: string[] };
    copiasDe: (base: string, nombre: string) => { archivo: string }[];
    archivosCuidados: (dir: string, env?: Record<string, string>) => { nombre: string; ruta: string }[];
};

const BUENO = ["DATABASE_URL=postgresql://u:x@localhost:5432/base", "JWT_SECRET=0123456789abcdef0123", "PORT=10001", "A=1", "B=2", "C=3", "D=4", "E=5"].join("\n") + "\n";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "guardian-"));

test(".env: vacío, con nulos, o sin lo imprescindible está dañado", () => {
    assert.equal(G.revisarEnv(BUENO).ok, true);
    assert.equal(G.revisarEnv("").ok, false);
    assert.equal(G.revisarEnv("   \n").ok, false);
    assert.equal(G.revisarEnv(BUENO.slice(0, 30) + "\u0000\u0000").ok, false);
    assert.match(G.revisarEnv("JWT_SECRET=0123456789abcdef0123\n").motivo!, /falta DATABASE_URL/);
    assert.match(G.revisarEnv("DATABASE_URL=mysql://x\nJWT_SECRET=0123456789abcdef0123\n").motivo!, /DATABASE_URL/);
    assert.match(G.revisarEnv("DATABASE_URL=postgres://a@b/c\nJWT_SECRET=corto\n").motivo!, /JWT_SECRET/);
});

test(".env: el motivo nunca trae un valor, sólo nombres", () => {
    const r = G.revisarEnv("DATABASE_URL=mysql://usuario:CLAVESECRETA@host/x\nJWT_SECRET=0123456789abcdef0123\n");
    assert.ok(!JSON.stringify(r).includes("CLAVESECRETA"));
});

test(".env: sacar una variable es una decisión (se anota); perder más de la mitad es un archivo cortado", () => {
    const sinUna = BUENO.replace("E=5\n", "");
    const r = G.revisarEnv(sinUna, BUENO);
    assert.deepEqual([r.ok, r.faltan], [true, ["E"]]);
    const cortado = "DATABASE_URL=postgresql://u:x@localhost:5432/base\nJWT_SECRET=0123456789abcdef0123\nPORT=1";
    assert.equal(G.revisarEnv(cortado, BUENO).ok, false);
});

test("JSON y YAML: tiene que poder leerse", () => {
    const apps = (o: unknown) => (Array.isArray((o as { apps?: unknown[] })?.apps) ? null : "sin apps");
    assert.equal(G.revisarJson('{"apps":[{"name":"a"}]}', apps).ok, true);
    assert.equal(G.revisarJson('{"apps":[{"name":"a"}', apps).ok, false);
    assert.equal(G.revisarJson("{}", apps).ok, false);
    assert.equal(G.revisarYaml("streams:\n  a: rtsp://x\n").ok, true);
    assert.equal(G.revisarYaml("streams:\n  a: [sin cerrar\n").ok, false);
    assert.equal(G.revisarYaml("").ok, false);
});

test("un archivo que cambia y sigue sano NO se restaura: se guarda como copia nueva", () => {
    const dir = tmp(), base = path.join(dir, "copias"), memoria = new Map();
    const archivos = G.archivosCuidados(dir, {}).filter((a) => a.nombre === "env");
    fs.writeFileSync(path.join(dir, ".env"), BUENO);
    assert.equal(G.revisarArchivos({ dir, base, memoria, archivos }).archivos[0].estado, "bien");
    fs.writeFileSync(path.join(dir, ".env"), BUENO.replace("E=5\n", "") + "NUEVA=9\n");
    const r = G.revisarArchivos({ dir, base, memoria, archivos });
    assert.deepEqual([r.archivos[0].estado, r.archivos[0].copias, r.archivos[0].faltan, r.eventos], ["bien", 2, ["E"], []]);
    assert.match(fs.readFileSync(path.join(dir, ".env"), "utf8"), /NUEVA=9/);
});

test("dañado dos vueltas seguidas: vuelve la última copia buena, lo roto queda apartado y se avisa", () => {
    const dir = tmp(), base = path.join(dir, "copias"), memoria = new Map();
    const archivos = G.archivosCuidados(dir, {}).filter((a) => a.nombre === "env");
    const ruta = path.join(dir, ".env");
    fs.writeFileSync(ruta, BUENO, { mode: 0o640 });
    G.revisarArchivos({ dir, base, memoria, archivos });
    fs.writeFileSync(ruta, ""); // el corte de luz a mitad de la escritura
    const una = G.revisarArchivos({ dir, base, memoria, archivos });
    assert.deepEqual([una.archivos[0].estado, una.eventos.length], ["dañado", 0]); // una vuelta: todavía puede ser alguien editando
    assert.equal(fs.readFileSync(ruta, "utf8"), "");
    const dos = G.revisarArchivos({ dir, base, memoria, archivos });
    assert.equal(dos.archivos[0].estado, "restaurado");
    assert.equal(dos.eventos.length, 1);
    assert.equal(fs.readFileSync(ruta, "utf8"), BUENO);
    assert.equal(fs.statSync(ruta).mode & 0o777, 0o640);
    assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith(".env.danado-")).length, 1);
    assert.ok(!dos.eventos[0].includes("postgresql://"));
    assert.equal(G.revisarArchivos({ dir, base, memoria, archivos }).archivos[0].estado, "bien");
});

test("dañado y sin copia buena: se avisa una vez, no se inventa nada", () => {
    const dir = tmp(), base = path.join(dir, "copias"), memoria = new Map();
    const archivos = G.archivosCuidados(dir, {}).filter((a) => a.nombre === "env");
    fs.writeFileSync(path.join(dir, ".env"), "PORT=1\n");
    const eventos = [1, 2, 3, 4].flatMap(() => G.revisarArchivos({ dir, base, memoria, archivos }).eventos);
    assert.equal(eventos.length, 1);
    assert.match(eventos[0], /no hay una copia buena/);
    assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "PORT=1\n");
});

test("un archivo opcional que nunca existió no aparece", () => {
    const dir = tmp();
    const r = G.revisarArchivos({ dir, base: path.join(dir, "c"), memoria: new Map(), archivos: G.archivosCuidados(dir, {}).filter((a) => a.nombre === "go2rtc") });
    assert.deepEqual(r, { archivos: [], eventos: [] });
});

test("ajustes: se versiona lo que cambia; el estado de los procesos y lo que cambia siempre, no", () => {
    const dir = tmp(), memoria = new Map();
    const mapa = JSON.stringify({ cameras: Array.from({ length: 80 }, (_, i) => ({ deviceId: `d${i}`, lat: -34.85, lng: -56.07 })) });
    let r = G.versionarAjustes({ base: dir, memoria, filas: [{ key: "BARRIO_MAP", value: mapa }, { key: "VIGIA_ESTADO", value: "{}" }] });
    assert.equal(r.guardadas, 1);
    assert.equal(G.versionarAjustes({ base: dir, memoria, filas: [] }).guardadas, 0);
    // Un guardado que deja el mapa casi vacío: se guarda igual, y se avisa.
    r = G.versionarAjustes({ base: dir, memoria, filas: [{ key: "BARRIO_MAP", value: '{"cameras":[]}' }] });
    assert.equal(r.guardadas, 1);
    assert.match(r.eventos[0], /BARRIO_MAP se achicó/);
    assert.equal(G.copiasDe(dir, path.join("ajustes", "BARRIO_MAP")).length, 2);
    // Algo que cambia en cada mirada es estado: a la tercera se deja de versionar.
    const m2 = new Map();
    const n = [1, 2, 3, 4, 5].map((i) => G.versionarAjustes({ base: dir, memoria: m2, filas: [{ key: "CONTADOR", value: String(i) }] }).guardadas);
    assert.deepEqual(n, [1, 1, 0, 0, 0]);
});
