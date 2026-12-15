/**
 * El manifiesto de procesos contra lo que corre (15/12).
 *
 * `ecosystem.config.json` dice qué procesos tiene OmniAccess; PM2 dice cuáles corren. Cuando no
 * coinciden, nadie se entera hasta el día en que hay que rearmar el servidor desde el manifiesto:
 * el 15/12 `camara-log` llevaba dos meses corriendo «a mano» sin estar declarado (un servidor nuevo
 * habría salido sin él), y `telegram-bot` estaba declarado y parado sin que constara por qué.
 *
 * Sin disco ni PM2: quien llama trae las dos listas. Así se prueba solo.
 */
export type Desfase = {
    /** Corren en PM2 y el manifiesto no los nombra: un servidor rearmado saldría sin ellos. */
    sinDeclarar: string[];
    /** Declarados y sin correr (no existen en PM2, o están detenidos). */
    sinCorrer: string[];
};

export function desfaseDelManifiesto(declarados: string[], pm2: { nombre: string; vivo: boolean }[]): Desfase {
    const dec = new Set(declarados);
    const vivos = new Set(pm2.filter((p) => p.vivo).map((p) => p.nombre));
    return {
        sinDeclarar: pm2.map((p) => p.nombre).filter((n) => !dec.has(n)).sort(),
        sinCorrer: declarados.filter((n) => !vivos.has(n)).sort(),
    };
}

/** Los nombres que declara un ecosystem.config.json ya leído. Lo que no se entiende, lista vacía. */
export function declaradosEn(ecosystem: unknown): string[] {
    const apps = (ecosystem as { apps?: unknown })?.apps;
    if (!Array.isArray(apps)) return [];
    return apps.map((a) => (a as { name?: unknown })?.name).filter((n): n is string => typeof n === "string" && !!n);
}
