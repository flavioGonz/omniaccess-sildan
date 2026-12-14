// Acciones de la infraestructura de CCTV (14/12), contra una base de mentira.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Prisma } from "@prisma/client";

const RAIZ = path.join(__dirname, "..");
const poner = (modulo: string, exports: unknown) => {
    const a = require.resolve(path.join(RAIZ, "src", modulo));
    require.cache[a] = { id: a, filename: a, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module;
};
const choque = (campo: string) => new Prisma.PrismaClientKnownRequestError("único", { code: "P2002", clientVersion: "5", meta: { target: [campo] } });

type Cam = { id: string; numero: number; puntoId: string; administracionId: string | null; deviceId: string | null };

function preparar(permisos: string[]) {
    const puntos = [{ id: "p12", n: 12, administracionId: "etapas45" }, { id: "p14", n: 14, administracionId: null }];
    const camaras: Cam[] = [{ id: "c41", numero: 41, puntoId: "p12", administracionId: "etapas45", deviceId: "dev-costanera" }];
    const prisma = {
        administracion: { findUnique: async ({ where }: { where: { id: string } }) => (["etapas45", "sexta"].includes(where.id) ? { id: where.id } : null) },
        device: { findUnique: async ({ where }: { where: { id: string } }) => (where.id.startsWith("dev-") ? { id: where.id } : null) },
        puntoInstalacion: {
            findUnique: async ({ where }: { where: { id: string } }) => {
                const p = puntos.find((x) => x.id === where.id); if (!p) return null;
                const cams = camaras.filter((c) => c.puntoId === p.id);
                return { ...p, _count: { camaras: cams.length }, camaras: cams.map((c) => ({ id: c.id })), cajas: [] };
            },
        },
        camaraInstalada: {
            findUnique: async ({ where }: { where: { numero?: number; deviceId?: string; id?: string } }) => {
                const c = camaras.find((x) => (where.numero !== undefined ? x.numero === where.numero : where.deviceId !== undefined ? x.deviceId === where.deviceId : x.id === where.id));
                return c ? { ...c, punto: { n: puntos.find((p) => p.id === c.puntoId)!.n } } : null;
            },
            create: async ({ data }: { data: Cam }) => {
                if (camaras.some((c) => c.numero === data.numero)) throw choque("numero");
                if (data.deviceId && camaras.some((c) => c.deviceId === data.deviceId)) throw choque("deviceId");
                const c = { ...data, id: `c${data.numero}` }; camaras.push(c); return { id: c.id };
            },
            updateMany: async ({ where, data }: { where: { id: string }; data: Partial<Cam> }) => {
                const c = camaras.find((x) => x.id === where.id); if (!c) return { count: 0 };
                Object.assign(c, data); return { count: 1 };
            },
        },
        galeriaItem: { count: async () => 4 },
        enlace: { count: async () => 1 },
    };
    poner("lib/prisma.ts", { prisma });
    poner("lib/galeria-servidor.ts", { borrarGaleriaDelPunto: async () => 0 });
    const PUEDE = { ver: ["mapa", "mapa.editar", "mapa.infraestructura"], editar: ["mapa.editar"], red: ["mapa.infraestructura"] } as Record<string, string[]>;
    poner("lib/infraestructura-acceso.ts", {
        accesoInfra: async () => ({ quien: "prueba", permisos }),
        puede: (a: { permisos: string[] } | null, que: string) => !!a && PUEDE[que].some((c) => a.permisos.includes(c)),
        MENSAJE_SIN_PERMISO: { ver: "sin ver", editar: "sin editar", red: "sin red" },
    });
    delete require.cache[require.resolve(path.join(RAIZ, "src", "app/actions/infraestructura.ts"))];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const acciones = require(path.join(RAIZ, "src", "app/actions/infraestructura.ts")) as typeof import("@/app/actions/infraestructura");
    return { acciones, camaras };
}

test("un número repetido se rechaza diciendo en qué punto está la otra cámara", async () => {
    const { acciones } = preparar(["mapa.editar"]);
    const r = await acciones.crearCamara({ puntoId: "p14", numero: 41 });
    assert.deepEqual(r, { ok: false, error: "La cámara 41 ya existe, en el punto #12." });
});

test("un equipo ya enlazado a otra cámara no se enlaza dos veces", async () => {
    const { acciones } = preparar(["mapa.editar"]);
    await acciones.crearCamara({ puntoId: "p14", numero: 52 });
    const r = await acciones.enlazarEquipoCamara("c52", "dev-costanera");
    assert.deepEqual(r, { ok: false, error: "Ese equipo ya es la cámara 41." });
    const alta = await acciones.crearCamara({ puntoId: "p14", numero: 53, deviceId: "dev-costanera" });
    assert.deepEqual(alta, { ok: false, error: "Ese equipo ya es la cámara 41." });
});

test("la cámara hereda la administración del poste, salvo que se diga otra", async () => {
    const { acciones, camaras } = preparar(["mapa.editar"]);
    assert.equal((await acciones.crearCamara({ puntoId: "p12", numero: 60 })).ok, true);
    assert.equal(camaras.find((c) => c.numero === 60)!.administracionId, "etapas45");
    assert.equal((await acciones.crearCamara({ puntoId: "p12", numero: 61, administracionId: "sexta" })).ok, true);
    assert.equal(camaras.find((c) => c.numero === 61)!.administracionId, "sexta");
    assert.deepEqual(await acciones.crearCamara({ puntoId: "p12", numero: 62, administracionId: "inventada" }), { ok: false, error: "Esa administración no existe." });
});

test("cambiar de poste conserva el número", async () => {
    const { acciones, camaras } = preparar(["mapa.editar"]);
    assert.equal((await acciones.editarCamara("c41", { puntoId: "p14" })).ok, true);
    assert.deepEqual([camaras[0].numero, camaras[0].puntoId], [41, "p14"]);
});

test("antes de borrar un poste se sabe qué se pierde", async () => {
    const { acciones } = preparar(["mapa.editar"]);
    assert.deepEqual(await acciones.queSePierdeConPunto("p12"), { ok: true, data: { camaras: 1, cajas: 0, archivos: 4, enlaces: 1 } });
});

test("sin permiso no se toca nada, y la red pide el suyo", async () => {
    const { acciones } = preparar(["mapa"]);
    assert.deepEqual(await acciones.crearCamara({ puntoId: "p12", numero: 70 }), { ok: false, error: "sin editar" });
    const tecnicoSinRed = preparar(["mapa", "mapa.editar"]).acciones;
    assert.deepEqual(await tecnicoSinRed.crearCaja({ lat: -34.86, lng: -56.07 }), { ok: false, error: "sin red" });
    assert.deepEqual(await tecnicoSinRed.crearEnlace({ tipo: "fibra", desde: { tipo: "caja", id: "a" }, hasta: { tipo: "caja", id: "b" } }), { ok: false, error: "sin red" });
});

test("números inválidos y rumbos fuera de rango", async () => {
    const { acciones, camaras } = preparar(["mapa.editar"]);
    assert.equal((await acciones.crearCamara({ puntoId: "p12", numero: 0 })).ok, false);
    assert.equal((await acciones.crearCamara({ puntoId: "p12", numero: 71, rumbo: -45 })).ok, true);
    assert.equal((camaras.find((c) => c.numero === 71) as unknown as { rumbo: number }).rumbo, 315);
});
