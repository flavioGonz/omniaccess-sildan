// Copia los puntos relevados del mapa (BARRIO_MAP.puntos) a la tabla PuntoInstalacion (14/12).
// Idempotente: se puede correr de nuevo. No toca el JSON, que queda como respaldo.
// Imprime sólo conteos (nada de posiciones ni nombres).
//
//   node scripts/migrar-infraestructura.js            (aplica)
//   node scripts/migrar-infraestructura.js --ensayo   (sólo dice qué haría)

"use strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PrismaClient } = require("@prisma/client");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { planMigracion } = require("../lib-migrar-puntos.js");

async function main() {
    const ensayo = process.argv.includes("--ensayo");
    const prisma = new PrismaClient();
    try {
        const row = await prisma.setting.findUnique({ where: { key: "BARRIO_MAP" } });
        let puntos = [];
        try { puntos = row ? (JSON.parse(row.value).puntos || []) : []; } catch { puntos = []; }
        const [ya, admins] = await Promise.all([
            prisma.puntoInstalacion.findMany({ select: { id: true, n: true } }),
            prisma.administracion.findMany({ select: { id: true } }),
        ]);
        const plan = planMigracion(puntos, { ids: ya.map((x) => x.id), numeros: ya.map((x) => x.n), administraciones: admins.map((a) => a.id) });
        if (!ensayo && plan.crear.length) await prisma.puntoInstalacion.createMany({ data: plan.crear, skipDuplicates: true });
        const total = await prisma.puntoInstalacion.count();
        console.log(JSON.stringify({
            ensayo, enElJson: Array.isArray(puntos) ? puntos.length : 0, creados: ensayo ? 0 : plan.crear.length,
            porCrear: plan.crear.length, yaEstaban: plan.yaEstaban, invalidos: plan.invalidos,
            adminDesconocida: plan.adminDesconocida, enlacesPendientesDeNumero: plan.enlacesPendientes, enLaTabla: total,
        }));
    } finally {
        await prisma.$disconnect();
    }
}

main().catch(() => { console.error("migrar-infraestructura: falló (sin detalle: puede traer datos de conexión)"); process.exit(1); });
