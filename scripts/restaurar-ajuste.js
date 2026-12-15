#!/usr/bin/env node
/**
 * Volver un ajuste de la base a una version guardada por el guardian (lib-guardian-config.js).
 *
 *   node scripts/restaurar-ajuste.js                      los ajustes que tienen versiones
 *   node scripts/restaurar-ajuste.js BARRIO_MAP           las versiones de ese ajuste (fecha y tamano)
 *   node scripts/restaurar-ajuste.js BARRIO_MAP 2 --aplicar   restaura la 2.a de la lista
 *
 * Sin --aplicar no cambia nada. Antes de restaurar guarda como version nueva lo que hay ahora:
 * restaurar tambien se puede deshacer. No imprime el contenido de ningun ajuste.
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const fs = require("fs");
const path = require("path");
const G = require("../lib-guardian-config.js");

const base = G.carpetaBase(path.join(__dirname, ".."));
const [clave, cual, bandera] = process.argv.slice(2);
const fecha = (al) => `${al.slice(6, 8)}/${al.slice(4, 6)}/${al.slice(0, 4)} ${al.slice(9, 11)}:${al.slice(11, 13)} UTC`;

(async () => {
    const raiz = path.join(base, "ajustes");
    if (!clave) {
        const claves = fs.existsSync(raiz) ? fs.readdirSync(raiz).sort() : [];
        if (!claves.length) return console.log(`No hay versiones guardadas todavia en ${raiz}.`);
        for (const k of claves) console.log(`${k}  (${G.copiasDe(base, path.join("ajustes", k)).length} versiones)`);
        return;
    }
    const copias = G.copiasDe(base, path.join("ajustes", G.nombreSeguro(clave)));
    if (!copias.length) { console.error(`No hay versiones guardadas de ${clave}.`); process.exit(1); }
    if (!cual) {
        copias.forEach((c, i) => console.log(`${String(i + 1).padStart(2)}. ${fecha(c.al)}  ${String(fs.statSync(c.archivo).size).padStart(8)} bytes${i === 0 ? "  (la mas nueva)" : ""}`));
        console.log(`\nPara restaurar una: node scripts/restaurar-ajuste.js ${clave} <numero> --aplicar`);
        return;
    }
    const elegida = copias[Number(cual) - 1];
    if (!elegida) { console.error(`No hay version ${cual}: hay ${copias.length}.`); process.exit(1); }
    const valor = fs.readFileSync(elegida.archivo, "utf8");
    if (bandera !== "--aplicar") return console.log(`Restauraria ${clave} a la version del ${fecha(elegida.al)} (${valor.length} bytes). Agrega --aplicar para hacerlo.`);

    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    try {
        const actual = await prisma.setting.findUnique({ where: { key: clave } });
        if (actual) G.guardarCopia(base, path.join("ajustes", G.nombreSeguro(clave)), actual.value, G.VERSIONES_MAX);
        await prisma.setting.upsert({ where: { key: clave }, create: { key: clave, value: valor }, update: { value: valor } });
        console.log(`${clave} restaurado a la version del ${fecha(elegida.al)}. Lo que habia quedo guardado como version nueva.`);
    } finally { await prisma.$disconnect(); }
})().catch((e) => { console.error("No se pudo:", e.message); process.exit(1); });
