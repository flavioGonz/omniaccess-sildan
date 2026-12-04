"use server";
/**
 * Guardar los rótulos de texto de la escena de una cámara (lib/rotulos-escena). Los escribe quien
 * puede editar el seguimiento visual de esa misma escena: es el mismo tipo de dato (una marca sobre
 * el cuadro, para todos los que miren la cámara) y pide lo mismo (lib/permisos-acciones).
 */
import { prisma } from "@/lib/prisma";
import { AJUSTE_ROTULOS, limpiarRotulos, rotulosDeAjuste, type RotuloEscena } from "@/lib/rotulos-escena";

export async function guardarRotulosEscena(idCanal: string, rotulos: RotuloEscena[]): Promise<{ ok: true; rotulos: RotuloEscena[] } | { ok: false; error: string }> {
    // Una acción del servidor se puede llamar desde afuera de la pantalla: sin sesión no se escribe.
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession().catch(() => null))) return { ok: false, error: "Hay que entrar al panel para guardar rótulos." };
    if (typeof idCanal !== "string" || !/^[\w-]{1,100}$/.test(idCanal)) return { ok: false, error: "Ese canal no existe." };
    try {
        const limpios = limpiarRotulos(rotulos);
        const fila = await prisma.setting.findUnique({ where: { key: AJUSTE_ROTULOS } });
        const todos = rotulosDeAjuste(fila?.value);
        if (limpios.length) todos[idCanal] = limpios; else delete todos[idCanal];
        const value = JSON.stringify(todos);
        await prisma.setting.upsert({ where: { key: AJUSTE_ROTULOS }, update: { value }, create: { key: AJUSTE_ROTULOS, value } });
        return { ok: true, rotulos: limpios };
    } catch { return { ok: false, error: "No se pudieron guardar los rótulos. Probá de nuevo." }; }
}
