import { prisma } from "@/lib/prisma";
import { numerosQueFaltan } from "@/lib/numero-equipo";

/**
 * Le da número de inventario a los equipos que todavía no tienen (lib/numero-equipo.ts).
 *
 * Se llama al listar los equipos y al exportar, en vez de en cada camino de alta: hay seis (el
 * formulario, la importación de canales, el barrido de red, el paquete de otra instancia, los GPS
 * que se anotan solos…) y el que se olvidara de numerar dejaba un equipo sin número para siempre.
 * Cuando no falta ninguno es una sola cuenta.
 *
 * Dos pantallas pueden pedirlo a la vez: el candado de Postgres hace que la segunda espere y
 * encuentre el trabajo hecho, en vez de repartir los mismos números.
 */
const CANDADO = 7203120;

export async function asegurarNumeros(): Promise<number> {
    if (!(await prisma.device.count({ where: { numero: null } }))) return 0;
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CANDADO})`;
        const equipos = await tx.device.findMany({ select: { id: true, name: true, numero: true, createdAt: true } });
        const faltan = numerosQueFaltan(equipos);
        for (const f of faltan) await tx.device.update({ where: { id: f.id }, data: { numero: f.numero } });
        return faltan.length;
    });
}
