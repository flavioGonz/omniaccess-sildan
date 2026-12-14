/**
 * Importar la planilla de relevamiento de cámaras (14/12): una fila por punto, con hasta N pares
 * «Cámara k» / «N° k» y la «Etapa» (la administración). Lógica pura, sin base ni archivo, para
 * probarla; la ruta /api/infraestructura/importar lee el .xlsx y aplica lo que esto decide.
 *
 *  · Las columnas se buscan por su encabezado, no por su posición: si alguien inserta una columna
 *    en Excel, la importación sigue leyendo lo mismo.
 *  · Una fila con un problema no se aplica ENTERA: a medias, un poste quedaría con una cámara sí y
 *    otra no, y nadie se daría cuenta. Las demás filas sí se pueden aplicar.
 *  · Es idempotente: lo que ya está como dice la planilla sale «sin cambios», así que subirla dos
 *    veces no duplica nada.
 *  · Nunca crea equipos: una cámara que nombra un equipo que no existe es un problema de la fila.
 *    Sin nombre pero con número, es una cámara que existe en el campo y falta en el sistema.
 */
import { normalizarNombre } from "@/lib/infraestructura";

export type FilaPlanilla = { fila: number; n: number | null; etapa: string | null; camaras: { k: number; nombre: string | null; numero: unknown }[] };

export type CtxPlanilla = {
    puntos: { id: string; n: number; administracionId: string | null }[];
    camaras: { id: string; numero: number; puntoId: string; deviceId: string | null }[];
    equipos: { id: string; name: string }[];
    administraciones: { id: string; sigla: string; nombre: string }[];
};

export type AccionPlanilla =
    | { tipo: "crearCamara"; puntoId: string; numero: number; deviceId: string | null; administracionId: string | null }
    | { tipo: "enlazar"; camaraId: string; deviceId: string }
    | { tipo: "adminPunto"; puntoId: string; administracionId: string };

export type FilaPlan = { fila: number; n: number | null; acciones: AccionPlanilla[]; cambios: string[]; problemas: string[]; sinCambios: boolean };
export type PlanPlanilla = { filas: FilaPlan[]; resumen: { filas: number; aCrear: number; aCambiar: number; sinCambios: number; conProblemas: number } };

/** El valor de una celda de exceljs como texto: hipervínculos, fórmulas y texto enriquecido incluidos. */
export function textoDeCelda(v: unknown): string | null {
    if (v == null) return null;
    if (typeof v === "string") return v.trim() || null;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object") {
        const o = v as { result?: unknown; text?: unknown; richText?: { text?: string }[] };
        if (o.richText) return o.richText.map((r) => r.text || "").join("").trim() || null;
        if (o.text !== undefined) return textoDeCelda(o.text);
        if (o.result !== undefined) return textoDeCelda(o.result);
    }
    return null;
}

const claveSigla = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Encuentra la fila de encabezados y lee las filas de datos. `filas` son las celdas, 0 = columna A. */
export function leerFilas(filas: unknown[][]): FilaPlanilla[] | null {
    const enc = filas.findIndex((r) => r.some((c) => textoDeCelda(c) === "#") && r.some((c) => /^etapa$/i.test(textoDeCelda(c) || "")));
    if (enc < 0) return null;
    const cab = filas[enc].map((c) => textoDeCelda(c) || "");
    const col = (re: RegExp) => cab.findIndex((h) => re.test(h));
    const cN = col(/^#$/), cEtapa = col(/^etapa$/i);
    const pares: { k: number; nombre: number; numero: number }[] = [];
    cab.forEach((h, i) => {
        const m = /^c[aá]mara\s*(\d+)$/i.exec(h);
        if (!m) return;
        const k = Number(m[1]);
        const num = cab.findIndex((x) => new RegExp(`^n\\s*[°º.o]?\\s*${k}$`, "i").test(x));
        pares.push({ k, nombre: i, numero: num });
    });
    const out: FilaPlanilla[] = [];
    for (let r = enc + 1; r < filas.length; r++) {
        const fila = filas[r] || [];
        const nTxt = textoDeCelda(fila[cN]);
        const n = nTxt && /^\d+$/.test(nTxt) ? Number(nTxt) : null;
        const camaras = pares.map((p) => ({ k: p.k, nombre: textoDeCelda(fila[p.nombre]), numero: p.numero >= 0 ? textoDeCelda(fila[p.numero]) : null }));
        const etapa = cEtapa >= 0 ? textoDeCelda(fila[cEtapa]) : null;
        if (n == null && !etapa && camaras.every((c) => !c.nombre && !c.numero)) continue; // fila vacía
        out.push({ fila: r + 1, n, etapa, camaras });
    }
    return out;
}

export function planPlanilla(filas: FilaPlanilla[], ctx: CtxPlanilla): PlanPlanilla {
    const puntoPorN = new Map(ctx.puntos.map((p) => [p.n, p]));
    const nPorPuntoId = new Map(ctx.puntos.map((p) => [p.id, p.n]));
    const camPorNumero = new Map(ctx.camaras.map((c) => [c.numero, c]));
    const camPorDevice = new Map(ctx.camaras.filter((c) => c.deviceId).map((c) => [c.deviceId as string, c]));
    const equiposPorClave = new Map<string, { id: string; name: string }[]>();
    for (const e of ctx.equipos) { const k = normalizarNombre(e.name); equiposPorClave.set(k, [...(equiposPorClave.get(k) || []), e]); }
    const admPorSigla = new Map(ctx.administraciones.flatMap((a) => [[claveSigla(a.sigla), a], [claveSigla(a.nombre), a]] as const));
    const numerosEnPlanilla = new Map<number, number>(); // número → fila donde apareció primero
    const equiposEnPlanilla = new Map<string, number>();

    const res: FilaPlan[] = [];
    for (const f of filas) {
        const plan: FilaPlan = { fila: f.fila, n: f.n, acciones: [], cambios: [], problemas: [], sinCambios: false };
        res.push(plan);
        const punto = f.n != null ? puntoPorN.get(f.n) : undefined;
        if (f.n == null) { plan.problemas.push("Falta el número del punto (#)."); continue; }
        if (!punto) { plan.problemas.push(`No hay un punto #${f.n} en el mapa.`); continue; }

        let admin = punto.administracionId;
        if (f.etapa) {
            const a = admPorSigla.get(claveSigla(f.etapa));
            if (!a) plan.problemas.push(`La etapa «${f.etapa}» no es ninguna administración.`);
            else {
                admin = a.id;
                if (a.id !== punto.administracionId) { plan.acciones.push({ tipo: "adminPunto", puntoId: punto.id, administracionId: a.id }); plan.cambios.push(`Pasa a ${a.nombre}`); }
            }
        }

        for (const c of f.camaras) {
            if (!c.nombre && (c.numero == null || c.numero === "")) continue;
            const numTxt = c.numero == null ? "" : String(c.numero).trim();
            if (!numTxt) { plan.problemas.push(`Falta el N° físico de «${c.nombre}» (Cámara ${c.k}).`); continue; }
            if (!/^\d+$/.test(numTxt) || Number(numTxt) < 1) { plan.problemas.push(`El N° «${numTxt}» de la Cámara ${c.k} no es un número.`); continue; }
            const numero = Number(numTxt);
            const antes = numerosEnPlanilla.get(numero);
            if (antes != null && antes !== f.fila) { plan.problemas.push(`El N° ${numero} se repite en la planilla (fila ${antes}).`); continue; }
            numerosEnPlanilla.set(numero, f.fila);

            let deviceId: string | null = null;
            if (c.nombre) {
                const cand = equiposPorClave.get(normalizarNombre(c.nombre)) || [];
                if (cand.length === 0) { plan.problemas.push(`«${c.nombre}» no existe en el sistema.`); continue; }
                if (cand.length > 1) { plan.problemas.push(`Hay ${cand.length} equipos llamados «${c.nombre}»: no se sabe cuál es.`); continue; }
                deviceId = cand[0].id;
                const otraFila = equiposEnPlanilla.get(deviceId);
                if (otraFila != null && otraFila !== f.fila) { plan.problemas.push(`«${c.nombre}» aparece también en la fila ${otraFila}.`); continue; }
                equiposEnPlanilla.set(deviceId, f.fila);
            }

            const existente = camPorNumero.get(numero);
            if (existente) {
                if (existente.puntoId !== punto.id) { plan.problemas.push(`La cámara ${numero} ya existe, en el punto #${nPorPuntoId.get(existente.puntoId)}.`); continue; }
                if (!deviceId || existente.deviceId === deviceId) continue; // ya está como dice la planilla
                if (existente.deviceId) { plan.problemas.push(`La cámara ${numero} ya tiene otro equipo.`); continue; }
                const ocupa = camPorDevice.get(deviceId);
                if (ocupa) { plan.problemas.push(`«${c.nombre}» ya es la cámara ${ocupa.numero}.`); continue; }
                plan.acciones.push({ tipo: "enlazar", camaraId: existente.id, deviceId });
                plan.cambios.push(`Cámara ${numero} ← ${c.nombre}`);
                continue;
            }
            if (deviceId) {
                const ocupa = camPorDevice.get(deviceId);
                if (ocupa) { plan.problemas.push(`«${c.nombre}» ya es la cámara ${ocupa.numero}.`); continue; }
            }
            plan.acciones.push({ tipo: "crearCamara", puntoId: punto.id, numero, deviceId, administracionId: admin });
            plan.cambios.push(`Nueva cámara ${numero}${c.nombre ? ` · ${c.nombre}` : " · sin equipo en el sistema"}`);
        }
        // Una fila con problemas no se aplica entera.
        if (plan.problemas.length) { plan.acciones = []; plan.cambios = []; }
        plan.sinCambios = !plan.problemas.length && !plan.acciones.length;
    }
    const conProblemas = res.filter((r) => r.problemas.length).length;
    return {
        filas: res,
        resumen: {
            filas: res.length,
            aCrear: res.reduce((s, r) => s + r.acciones.filter((a) => a.tipo === "crearCamara").length, 0),
            aCambiar: res.reduce((s, r) => s + r.acciones.filter((a) => a.tipo !== "crearCamara").length, 0),
            sinCambios: res.filter((r) => r.sinCambios).length,
            conProblemas,
        },
    };
}
