// La red de cámaras sólo viaja a quien tiene «Infraestructura de cámaras» (14/12).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

const RAIZ = path.join(__dirname, "..");
const poner = (modulo: string, exports: unknown) => {
    const a = require.resolve(path.join(RAIZ, "src", modulo));
    require.cache[a] = { id: a, filename: a, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module;
};

function rutas(permisos: string[] | null) {
    const PUEDE = { ver: ["mapa", "mapa.editar", "mapa.infraestructura"], editar: ["mapa.editar"], red: ["mapa.infraestructura"] } as Record<string, string[]>;
    poner("lib/infraestructura-acceso.ts", {
        accesoInfra: async () => (permisos ? { quien: "prueba", permisos } : null),
        puede: (a: { permisos: string[] } | null, que: string) => !!a && PUEDE[que].some((c) => a.permisos.includes(c)),
        MENSAJE_SIN_PERMISO: { ver: "sin ver", editar: "sin editar", red: "sin red" },
    });
    poner("lib/infraestructura-servidor.ts", {
        leerPuntosYCamaras: async () => ({ puntos: [{ id: "p1" }], camaras: [] }),
        leerRed: async () => ({ cajas: [{ id: "c07" }], enlaces: [] }),
    });
    for (const r of ["app/api/infraestructura/route.ts", "app/api/infraestructura/red/route.ts"]) delete require.cache[require.resolve(path.join(RAIZ, "src", r))];
    return {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        todo: require(path.join(RAIZ, "src", "app/api/infraestructura/route.ts")) as { GET: () => Promise<Response> },
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        red: require(path.join(RAIZ, "src", "app/api/infraestructura/red/route.ts")) as { GET: () => Promise<Response> },
    };
}

test("sin sesión: 401 en las dos", async () => {
    const r = rutas(null);
    assert.equal((await r.todo.GET()).status, 401);
    assert.equal((await r.red.GET()).status, 401);
});

test("guardia con el mapa: ve puntos y cámaras, la red no viaja y /red da 403", async () => {
    const r = rutas(["mapa"]);
    const res = await r.todo.GET();
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.puntos.length, 1);
    assert.equal(j.red, null);
    assert.deepEqual(j.puede, { editar: false, red: false });
    assert.equal((await r.red.GET()).status, 403);
});

test("técnico con infraestructura: viaja la red", async () => {
    const r = rutas(["mapa", "mapa.editar", "mapa.infraestructura"]);
    const j = await (await r.todo.GET()).json();
    assert.equal(j.red.cajas[0].id, "c07");
    assert.equal((await r.red.GET()).status, 200);
});

test("sin ver el mapa: 403", async () => {
    assert.equal((await rutas(["visitas"]).todo.GET()).status, 403);
});
