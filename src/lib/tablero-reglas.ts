/** Cuentas del tablero de supervisor (colas de operadores, etapa 4), sin base de datos. */

/** El percentil `p` (0–100) de una lista de números; `null` si está vacía: sin datos no se inventa un tiempo. */
export function percentil(valores: readonly number[], p: number): number | null {
    const v = valores.filter((x) => Number.isFinite(x)).slice().sort((a, b) => a - b);
    if (!v.length) return null;
    const i = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
    return v[i];
}

/** «45 s», «3 min», «1 h 20 min»: cuánto se tardó, para leer de un vistazo. */
export function duracion(seg: number | null | undefined): string {
    if (seg === null || seg === undefined || !Number.isFinite(seg)) return "—";
    if (seg < 60) return `${Math.round(seg)} s`;
    const min = Math.round(seg / 60);
    if (min < 60) return `${min} min`;
    return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Lo que hizo cada operador hoy, a partir de la bitácora de gestión. */
export function resumenPorOperador(filas: readonly { por: string | null; accion: string; n: number }[]): { operador: string; tomo: number; reales: number; falsas: number; paso: number }[] {
    const m = new Map<string, { operador: string; tomo: number; reales: number; falsas: number; paso: number }>();
    for (const f of filas) {
        if (!f.por) continue;
        const x = m.get(f.por) || { operador: f.por, tomo: 0, reales: 0, falsas: 0, paso: 0 };
        if (f.accion === "TOMO") x.tomo += f.n;
        else if (f.accion === "CONFIRMO_REAL" || f.accion === "MARCO_REAL") x.reales += f.n;
        else if (f.accion === "MARCO_FALSA" || f.accion === "ERA_FALSA") x.falsas += f.n;
        else if (f.accion === "PASO") x.paso += f.n;
        m.set(f.por, x);
    }
    return [...m.values()].sort((a, b) => (b.reales + b.falsas) - (a.reales + a.falsas) || a.operador.localeCompare(b.operador));
}
