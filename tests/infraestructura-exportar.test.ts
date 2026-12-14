// La planilla de una administración trae lo suyo y nada de las demás (14/12).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import ExcelJS from "exceljs";

const RAIZ = path.join(__dirname, "..");
const poner = (modulo: string, exports: unknown) => {
    const a = require.resolve(path.join(RAIZ, "src", modulo));
    require.cache[a] = { id: a, filename: a, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module;
};

function ruta(permisos: string[]) {
    poner("lib/infraestructura-acceso.ts", {
        accesoInfra: async () => ({ quien: "prueba", permisos }),
        puede: (a: { permisos: string[] }, que: string) => (que === "red" ? a.permisos.includes("mapa.infraestructura") : true),
        MENSAJE_SIN_PERMISO: { ver: "sin ver", editar: "sin editar", red: "sin red" },
    });
    poner("lib/prisma.ts", { prisma: { administracion: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "a6" ? { id: "a6", nombre: "6ª Etapa", sigla: "6ª" } : where.id === "a7" ? { id: "a7", nombre: "7ª Etapa", sigla: "7ª" } : null) } } });
    poner("lib/infraestructura-servidor.ts", {
        leerPuntosYCamaras: async () => ({
            puntos: [{ id: "p1", n: 1, tipo: "poste", lat: -34.86, lng: -56.07, administracionId: "a6", nota: null }, { id: "p2", n: 2, tipo: "poste", lat: -34.85, lng: -56.07, administracionId: "a7", nota: null }],
            camaras: [{ id: "c10", numero: 10, puntoId: "p1", administracionId: "a6", deviceId: null, deviceName: null, rumbo: 90, fov: null, alcance: null, orden: 0, nota: null },
                { id: "c20", numero: 20, puntoId: "p2", administracionId: "a7", deviceId: "d", deviceName: "Equipo 7ª", rumbo: null, fov: null, alcance: null, orden: 0, nota: null }],
        }),
        leerRed: async () => ({
            cajas: [{ id: "k1", nombre: "C-01", material: "plastica", puntoId: "p1", lat: null, lng: null, administracionId: "a6", cabecera: true, nota: null, equipos: [{ id: "e", tipo: "switch", marca: null, modelo: "X8", puertos: 8, cantidad: 1, nota: null }] },
                { id: "k2", nombre: "C-02", material: "metalica", puntoId: null, lat: -34.85, lng: -56.06, administracionId: "a7", cabecera: false, nota: null, equipos: [] }],
            enlaces: [{ id: "t1", tipo: "fibra", administracionId: "a6", desdeTipo: "caja", desdeId: "k1", hastaTipo: "camara", hastaId: "c10", vertices: [], nota: null }],
        }),
    });
    const a = require.resolve(path.join(RAIZ, "src", "app/api/infraestructura/exportar/route.ts"));
    delete require.cache[a];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(a) as { GET: (r: { nextUrl: URL }) => Promise<Response> };
}
const pedir = (id: string) => ({ nextUrl: new URL(`http://x/api/infraestructura/exportar?administracionId=${encodeURIComponent(id)}`) });

test("la planilla de la 6ª trae sus puntos, cámaras, cajas y tramos, y nada de la 7ª", async () => {
    const res = await ruta(["mapa", "mapa.infraestructura"]).GET(pedir("a6"));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition") || "", /Infraestructura-6-\d{4}-\d{2}-\d{2}\.xlsx/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const valores = (h: string) => { const ws = wb.getWorksheet(h)!; const out: unknown[] = []; ws.eachRow((r, n) => { if (n > 1) out.push((r.values as unknown[])[1]); }); return out; };
    assert.deepEqual(valores("Puntos"), [1]);
    assert.deepEqual(valores("Cámaras"), [10]);
    assert.deepEqual(valores("Cajas"), ["C-01"]);
    assert.deepEqual(valores("Tramos"), ["Fibra"]);
    const link = wb.getWorksheet("Puntos")!.getCell("E2").value as { hyperlink: string };
    assert.match(link.hyperlink, /^https:\/\/www\.google\.com\/maps\?q=-34\.86,-56\.07/);
});

test("sin el permiso de la red, 403; una administración inventada, 404", async () => {
    assert.equal((await ruta(["mapa"]).GET(pedir("a6"))).status, 403);
    assert.equal((await ruta(["mapa.infraestructura"]).GET(pedir("nada"))).status, 404);
});
