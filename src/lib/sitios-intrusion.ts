import { prisma } from "@/lib/prisma";
import { leerClientes } from "@/lib/bandeja";
import { estadoArmado, armadoEsPropio, type EstadoArmado } from "@/lib/armado";
import { leerSilencios, type Silencio } from "@/lib/silencios";

/**
 * Cómo está cada cliente AHORA, para la tira de sitios del monitor de intrusión (11/12, Mauricio:
 * «manipular mejor la activación de alarmas de un cliente, poder silenciarlo fácilmente»):
 * armado o desarmado (por su horario propio o por el general), silenciado o no, y cuántas
 * detecciones tiene sin atender. Una sola cuenta para la pared y para el panel.
 */
export type Sitio = {
    id: string; nombre: string; color: string | null;
    armado: EstadoArmado;
    /** Tiene horario propio: se arma y desarma solo él. Si no, sigue al general. */
    propio: boolean;
    /** El silencio que lo alcanza entero (el suyo o «todo»); null si avisa. */
    silencio: Silencio | null;
    /** Cuántos silencios más finos tiene adentro (cámaras, áreas, grabadores). */
    silenciosAdentro: number;
    pendientes: number;
};
/** `camarasSilenciadas`: las cámaras calladas una por una (para la ficha de cada cámara en la pared). */
export type EstadoSitios = { general: EstadoArmado; silencioTodo: Silencio | null; sitios: Sitio[]; camarasSilenciadas: { id: string; hasta: number | null }[] };

export async function estadoDeSitios(pendientesPorEquipo: string[] = []): Promise<EstadoSitios> {
    const [clientes, silencios, general] = await Promise.all([leerClientes().catch(() => [] as any[]), leerSilencios().catch(() => [] as Silencio[]), estadoArmado()]);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const L = require("../../lib-clientes.js");
    const { padre, equipoArea } = await L.mapa(prisma);
    const todo = silencios.find((s) => s.alcance === "todo") || null;
    // De qué cliente es cada equipo con algo pendiente, y cada cosa silenciada.
    const cuenta: Record<string, number> = {};
    for (const id of pendientesPorEquipo) { const c = await L.clienteDe(prisma, id).catch(() => null); if (c) cuenta[c.id] = (cuenta[c.id] || 0) + 1; }
    const clienteDeArea = (a: string | null | undefined) => { for (let x = a, n = 0; x && n < 25; x = padre[x], n++) { const c = clientes.find((k: any) => (k.areas || []).includes(x)); if (c) return c.id as string; } return null; };
    const adentro: Record<string, number> = {};
    for (const s of silencios) {
        const de = s.alcance === "area" ? clienteDeArea(s.id) : s.alcance === "grabador" || s.alcance === "camara" ? ((await L.clienteDe(prisma, s.id).catch(() => null))?.id as string | undefined) || clienteDeArea(equipoArea[s.id]) : null;
        if (de) adentro[de] = (adentro[de] || 0) + 1;
    }
    const sitios: Sitio[] = [];
    for (const c of clientes) {
        const propio = await armadoEsPropio(c.id).catch(() => false);
        sitios.push({
            id: c.id, nombre: c.nombre, color: (c as any).color || null,
            armado: propio ? await estadoArmado(c.id) : general, propio,
            silencio: todo || silencios.find((s) => s.alcance === "cliente" && s.id === c.id) || null,
            silenciosAdentro: adentro[c.id] || 0, pendientes: cuenta[c.id] || 0,
        });
    }
    return { general, silencioTodo: todo, sitios, camarasSilenciadas: silencios.filter((s) => s.alcance === "camara").map((s) => ({ id: s.id, hasta: s.hasta })) };
}
