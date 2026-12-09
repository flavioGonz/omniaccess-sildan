/** El color de cada administración en el mapa (9/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
    COLOR_SIN_ADMINISTRACION, colorDeAdministracion, colorLibre, contraste, esColorDePaleta, PALETA_ADMINISTRACION, tintaSobre,
} from "@/lib/administracion-color";
import { claseDeAccion } from "@/lib/permisos-acciones";

// OKLab y las tres simulaciones de daltonismo (Machado 2009, severidad total), para medir la lista.
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const rgb = (h: string) => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16)));
const oklab = ([r, g, b]: number[]) => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const VISTAS: Record<string, number[][]> = {
    normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
    protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const ver = (m: number[][], v: number[]) => m.map((f) => Math.max(0, Math.min(1, f[0] * v[0] + f[1] * v[1] + f[2] * v[2])));
const distancia = (a: string, b: string, vista: string) => { const x = oklab(ver(VISTAS[vista], rgb(a))), y = oklab(ver(VISTAS[vista], rgb(b))); return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

test("los colores no se confunden entre sí, tampoco con daltonismo", () => {
    const todos = [...PALETA_ADMINISTRACION.map((c) => c.hex), COLOR_SIN_ADMINISTRACION];
    for (const vista of Object.keys(VISTAS)) {
        const piso = vista === "normal" ? 15 : 8;
        for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) {
            const d = distancia(todos[i], todos[j], vista);
            assert.ok(d >= piso, `${todos[i]} y ${todos[j]} se parecen demasiado con vista ${vista}: ${d.toFixed(1)} (piso ${piso})`);
        }
    }
});

test("lo que se escribe encima de cada color se lee", () => {
    for (const c of [...PALETA_ADMINISTRACION.map((x) => x.hex), COLOR_SIN_ADMINISTRACION]) assert.ok(contraste(c, tintaSobre(c)) >= 4.5, `${c}: ${contraste(c, tintaSobre(c)).toFixed(2)}`);
    assert.equal(tintaSobre("#1e3a8a"), "#ffffff");
    assert.equal(tintaSobre("#bef264"), "#0b1220");
});

test("ocho colores, sin repetidos, y ninguno es el gris de «sin administración»", () => {
    const hex = PALETA_ADMINISTRACION.map((c) => c.hex);
    assert.equal(hex.length, 8);
    assert.equal(new Set(hex).size, 8);
    assert.equal(new Set(PALETA_ADMINISTRACION.map((c) => c.nombre)).size, 8);
    assert.equal(hex.includes(COLOR_SIN_ADMINISTRACION), false);
    for (const h of hex) assert.match(h, /^#[0-9a-f]{6}$/);
});

test("una nueva recibe el primero que nadie usa", () => {
    const p = PALETA_ADMINISTRACION.map((c) => c.hex);
    assert.equal(colorLibre([]), p[0]);
    assert.equal(colorLibre([p[0], p[1]]), p[2]);
    assert.equal(colorLibre([p[1], null, undefined]), p[0]);
    assert.equal(colorLibre([p[0].toUpperCase()]), p[1]);
    assert.ok(p.includes(colorLibre(p)), "con las ocho usadas se repite uno de la lista, no se inventa otro");
});

test("sólo se guarda un color de la lista", () => {
    assert.ok(esColorDePaleta("#3b82f6"));
    assert.ok(esColorDePaleta("#3B82F6"));
    for (const malo of ["#ff0000", "red", "", null, undefined, 7, "#3b82f6;background:url(x)"]) assert.equal(esColorDePaleta(malo), false, String(malo));
});

test("el color es de la administración; su lugar en la lista sólo cubre a la que no tiene", () => {
    assert.equal(colorDeAdministracion({ color: "#F97316" }, 5), "#f97316");
    assert.equal(colorDeAdministracion({ color: null }, 2), PALETA_ADMINISTRACION[2].hex);
    assert.equal(colorDeAdministracion({ color: "#ff0000" }, 9), PALETA_ADMINISTRACION[1].hex);
    assert.equal(colorDeAdministracion(null), COLOR_SIN_ADMINISTRACION);
});

test("la migración reparte los mismos colores que la lista, en el mismo orden", () => {
    const sql = readFileSync(join(process.cwd(), "prisma/migrations/20261209020000_color_de_administracion/migration.sql"), "utf8");
    assert.deepEqual([...sql.matchAll(/'(#[0-9a-f]{6})'/g)].map((m) => m[1]), PALETA_ADMINISTRACION.map((c) => c.hex));
});

test("la referencia del mapa la lee cualquiera con sesión", () => {
    assert.equal(claseDeAccion("src/app/actions/barriomap.ts#getAdministracionesDelMapa"), "sesion");
});
