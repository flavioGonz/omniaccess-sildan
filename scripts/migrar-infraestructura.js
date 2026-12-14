// Copia los puntos relevados del mapa (BARRIO_MAP.puntos) a la tabla PuntoInstalacion (14/12).
// Idempotente: se puede correr de nuevo. No toca el JSON, que queda como respaldo.
// Imprime sólo conteos (nada de posiciones ni nombres).
//
//   node scripts/migrar-infraestructura.js            (aplica)
//   node scripts/migrar-infraestructura.js --ensayo   (sólo dice qué haría)
//   ... --sincronizar   además trae del JSON lo editado en el mapa viejo, sólo en los puntos que
//                       nadie tocó todavía en la tabla (ver planSincronizacion)
//   ... --cerrar        deja anotado que la migración terminó (Setting INFRA_PUNTOS_MIGRADOS).
//                       Después de eso el script no corre salvo con --forzar: con el mapa ya
//                       leyendo la tabla, volver a copiar del JSON resucitaría puntos borrados.

"use strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PrismaClient } = require("@prisma/client");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { planMigracion, planSincronizacion } = require("../lib-migrar-puntos.js");

async function main() {
    const ensayo = process.argv.includes("--ensayo");
    const prisma = new PrismaClient();
    try {
        const cerrada = await prisma.setting.findUnique({ where: { key: "INFRA_PUNTOS_MIGRADOS" } });
        if (cerrada && !process.argv.includes("--forzar")) {
            console.log(JSON.stringify({ cerrada: true, desde: cerrada.value, nota: "la migración ya terminó; no se copia nada (usar --forzar sólo sabiendo lo que hace)" }));
            return;
        }
        const row = await prisma.setting.findUnique({ where: { key: "BARRIO_MAP" } });
        let puntos = [];
        try { puntos = row ? (JSON.parse(row.value).puntos || []) : []; } catch { puntos = []; }
        const [ya, admins] = await Promise.all([
            prisma.puntoInstalacion.findMany({ select: { id: true, n: true } }),
            prisma.administracion.findMany({ select: { id: true } }),
        ]);
        const plan = planMigracion(puntos, { ids: ya.map((x) => x.id), numeros: ya.map((x) => x.n), administraciones: admins.map((a) => a.id) });
        if (!ensayo && plan.crear.length) await prisma.puntoInstalacion.createMany({ data: plan.crear, skipDuplicates: true });
        let sinc = null;
        if (process.argv.includes("--sincronizar")) {
            const filas = await prisma.puntoInstalacion.findMany({ select: { id: true, lat: true, lng: true, administracionId: true, nota: true, createdAt: true, updatedAt: true } });
            const tabla = filas.map((f) => ({ ...f, sinTocar: f.updatedAt.getTime() - f.createdAt.getTime() < 1000 }));
            sinc = planSincronizacion(puntos, tabla, admins.map((a) => a.id));
            // SQL directo a propósito: no mueve updatedAt (Prisma lo pone del lado del cliente), así el
            // punto sigue contando como «sin tocar en el sistema nuevo» para una próxima sincronización.
            // Y la condición sobre updatedAt deja afuera al que alguien editó entre la lectura y esto.
            if (!ensayo) for (const u of sinc.actualizar) {
                const f = filas.find((x) => x.id === u.id);
                await prisma.$executeRaw`UPDATE "PuntoInstalacion" SET lat = ${u.lat}, lng = ${u.lng}, "administracionId" = ${u.administracionId}, nota = ${u.nota} WHERE id = ${u.id} AND "updatedAt" = ${f.updatedAt}`;
            }
        }
        if (!ensayo && process.argv.includes("--cerrar")) {
            await prisma.setting.upsert({ where: { key: "INFRA_PUNTOS_MIGRADOS" }, update: { value: new Date().toISOString() }, create: { key: "INFRA_PUNTOS_MIGRADOS", value: new Date().toISOString() } });
        }
        const total = await prisma.puntoInstalacion.count();
        console.log(JSON.stringify({
            ensayo, enElJson: Array.isArray(puntos) ? puntos.length : 0, creados: ensayo ? 0 : plan.crear.length,
            porCrear: plan.crear.length, yaEstaban: plan.yaEstaban, invalidos: plan.invalidos,
            adminDesconocida: plan.adminDesconocida, enlacesPendientesDeNumero: plan.enlacesPendientes, enLaTabla: total,
            ...(sinc ? { sincronizados: ensayo ? 0 : sinc.actualizar.length, porSincronizar: sinc.actualizar.length, editadosEnLaTabla: sinc.editadosEnLaTabla, iguales: sinc.iguales } : {}),
        }));
    } finally {
        await prisma.$disconnect();
    }
}

main().catch(() => { console.error("migrar-infraestructura: falló (sin detalle: puede traer datos de conexión)"); process.exit(1); });
