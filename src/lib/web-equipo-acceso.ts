/**
 * Con qué se entra a la web de un equipo (30/11). Nico: «en abrir la web debo poder indicar el
 * puerto, y debe recordar todos los datos de acceso web».
 *
 * Cada equipo puede tener sus datos de acceso web (AccesoWebEquipo): puerto, usuario y clave. Lo que
 * no tenga se toma de la ficha. Se guardan en el servidor y se recuerdan: la próxima vez entra solo.
 * Las reglas (qué gana, qué se guarda, qué pasa a la ficha) son puras y están en
 * lib/web-equipo-reglas.ts; acá va lo que toca la base.
 *
 * Van en una tabla aparte y no en Device: la ficha se lee y se emite en decenas de lugares, y una
 * segunda clave ahí es una segunda cosa que cuidar en cada uno. Esta tabla la lee sólo este archivo.
 *
 * LA CLAVE NO VUELVE AL NAVEGADOR. Lo que la pantalla sabe es si hay una guardada y de dónde sale (la
 * del acceso web o la de la ficha), nunca cuál es.
 *
 * «También en la ficha»: si se pide, cuando el equipo ACEPTA un ingreso con estos datos se copian a
 * la ficha —que es con lo que OmniAccess le lee matrículas y salud—. Recién ahí y no al guardar: una
 * clave mal escrita en la ficha hace que OmniAccess gaste intentos contra el equipo hasta bloquearse.
 */
import { prisma } from "@/lib/prisma";
import type { EquipoWeb } from "@/lib/web-equipo";
import { type CambioDeAcceso, type DatosDeAcceso, loPropio, paraLaFicha, resolverAcceso } from "@/lib/web-equipo-reglas";

const SELECCION = { id: true, name: true, ip: true, httpPort: true, brand: true, username: true, password: true, accesoWeb: true } as const;

export type AccesoWeb = { /** Lo que usa el intermediario. */ equipo: EquipoWeb; marca: string; /** Para mostrar: sin la clave. */ datos: DatosDeAcceso };

/** El equipo con sus datos de acceso web resueltos. null si no existe o no tiene dirección. */
export async function accesoWebDe(deviceId: string): Promise<AccesoWeb | null> {
    if (!deviceId) return null;
    const d = await prisma.device.findUnique({ where: { id: deviceId }, select: SELECCION });
    if (!d?.ip) return null;
    const r = resolverAcceso({ ip: d.ip, httpPort: d.httpPort, username: d.username, password: d.password }, d.accesoWeb);
    return { equipo: { id: d.id, name: d.name, ip: d.ip, httpPort: r.puerto, username: r.usuario, password: r.clave }, marca: String(d.brand), datos: r.datos };
}

/** Guarda los datos de acceso web del equipo. */
export async function guardarAccesoWeb(deviceId: string, c: CambioDeAcceso): Promise<void> {
    const d = await prisma.device.findUnique({ where: { id: deviceId }, select: { httpPort: true, username: true } });
    if (!d) throw new Error("El equipo no existe.");
    const data = loPropio(d, c);
    await prisma.accesoWebEquipo.upsert({ where: { deviceId }, update: data, create: { deviceId, ...data } });
}

/** Volver a los datos de la ficha: se olvida lo propio del acceso web. */
export async function olvidarAccesoWeb(deviceId: string): Promise<void> {
    await prisma.accesoWebEquipo.deleteMany({ where: { deviceId } });
}

/**
 * El equipo aceptó un ingreso: si se había pedido, los datos con los que entró pasan a la ficha. No
 * tira: es un favor, no puede romper el ingreso que acaba de salir bien. Devuelve si copió algo.
 */
export async function copiarALaFichaSiSePidio(deviceId: string): Promise<boolean> {
    try {
        const a = await prisma.accesoWebEquipo.findUnique({ where: { deviceId } });
        const data = paraLaFicha(a);
        if (!data) return false;
        const antes = await prisma.device.findUnique({ where: { id: deviceId }, select: { ip: true, httpPort: true } });
        if (Object.keys(data).length) await prisma.device.update({ where: { id: deviceId }, data });
        // Ya están en la ficha: lo propio del acceso web deja de hacer falta.
        await prisma.accesoWebEquipo.delete({ where: { deviceId } });
        const { olvidarPuertosHttp, hostHttp } = await import("@/lib/host-http");
        olvidarPuertosHttp();
        /* La ficha quedó con datos que el equipo acaba de aceptar: si OmniAccess se venía frenando con
           este equipo porque le rechazaba la clave vieja (lib/equipo-rechazo), ese freno ya no vale. */
        if (antes?.ip) {
            const { limpiarRechazo } = await import("@/lib/equipo-rechazo");
            limpiarRechazo(await hostHttp(antes.ip, antes.httpPort));
            limpiarRechazo(await hostHttp(antes.ip, data.httpPort ?? antes.httpPort));
        }
        console.log(`[web-equipo] los datos de acceso web pasaron a la ficha del equipo ${deviceId} (${Object.keys(data).join(", ") || "nada que cambiar"})`);
        return Object.keys(data).length > 0;
    } catch (e) { console.error("[web-equipo] no se pudieron copiar los datos a la ficha:", (e as Error)?.message || e); return false; }
}
