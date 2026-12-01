/**
 * Lo que se le pega a una lectura antes de mostrarla: su vigilancia (lista negra) y la relectura
 * de OmniVision. Vivían adentro de app/actions/history.ts; salieron de ahí el 30/11 para que el
 * pedido liviano del Monitor LPR (app/actions/monitor-lpr.ts) use exactamente lo mismo. No van en
 * un archivo "use server": ahí todo lo exportado queda invocable desde el navegador.
 */
import { prisma } from "@/lib/prisma";
import { relecturasDe, esNoLeida, type RelecturaEvento } from "@/lib/relectura";

/**
 * Pega a cada evento su `watch` (la misma forma que emite server.js por el socket): la fila
 * activa de la lista de vigilancia para esa matrícula, o la derivada del rol BLACKLISTED.
 * Una consulta por página, no por evento.
 */
export async function adjuntarVigilancia<T extends { plateDetected?: string | null; user?: any }>(events: T[]): Promise<(T & { watch?: any })[]> {
    const norm = (p: string | null | undefined) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const plates = [...new Set(events.map((e) => norm(e.plateDetected)).filter(Boolean))];
    if (plates.length === 0) return events;
    let filas: { plate: string; label: string; category: string; color: string | null; motivo: string | null }[] = [];
    try {
        filas = await prisma.plateWatch.findMany({ where: { active: true, plate: { in: plates } }, select: { plate: true, label: true, category: true, color: true, motivo: true } });
    } catch { return events; }
    const porPlaca = new Map(filas.map((f) => [norm(f.plate), f]));
    return events.map((e) => {
        const f = porPlaca.get(norm(e.plateDetected));
        if (f) return { ...e, watch: { label: f.label, category: f.category, color: f.color, source: "manual", motivo: f.motivo } };
        const role = String(e.user?.role || "").toUpperCase();
        if (role === "BLACKLISTED" || role === "WHITELISTED") return { ...e, watch: { label: e.user?.name || "", category: role, color: null, source: "role", motivo: null } };
        return e;
    });
}

/**
 * Pega a cada NO_LEIDA su relectura (lib/relectura): la chapa sugerida, de quién es y si está
 * en la lista negra. Es una sugerencia: el evento sigue siendo NO_LEIDA. Una consulta por página.
 * En el panel los recortes se sirven por /api/vision/imagen (con sesión).
 */
export async function adjuntarRelectura<T extends { id: string; plateDetected?: string | null }>(events: T[]): Promise<(T & { relectura?: RelecturaEvento })[]> {
    // También las lecturas de una cámara con doble verificación (lib/modo-camara.ts).
    const ids = events.filter((e) => esNoLeida(e.plateDetected) || !!(e as any).device?.lprVerifica).map((e) => e.id);
    if (!ids.length) return events;
    try {
        const porEvento = await relecturasDe(ids, (clave) => `/api/vision/imagen/${clave}`);
        return events.map((e) => (porEvento.has(e.id) ? { ...e, relectura: porEvento.get(e.id) } : e));
    } catch { return events; } // sin relectura el monitor anda igual
}
