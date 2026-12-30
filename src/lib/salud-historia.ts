/**
 * El historial de salud de un equipo, listo para dibujar (15/12).
 *
 * La ventana de «Salud» mostraba una línea de latencia sin ejes y las alertas como una pila de
 * cajas iguales. Nico: «reemplazá esto por un drawer premium, con timeline estilizado de cada
 * evento, gráficas mejor tratadas». Lo que hace falta para eso, sin base ni navegador:
 *
 *  · TRAMOS de disponibilidad: cuándo contestó, cuándo no, y cuándo NO SE SABE (no hubo muestra).
 *    Un hueco sin muestras no es «en línea» ni «caído»: se dibuja aparte.
 *  · Cada tramo sin respuesta lleva su CLASE (lib/salud-motivo; mismo día, Nico: «debemos identificar
 *    cuándo es error de conexión, estado, o error de credenciales»): no llegar, rechazar la clave y
 *    andar mal son tres franjas distintas, no una sola roja. Las muestras de antes del 15/12 no
 *    guardaron el motivo: salen como «sin respuesta», sin clase.
 *  · CAÍDAS: cada vez que dejó de contestar, por qué, desde cuándo y cuánto duró.
 *  · La SERIE de una medida (latencia, memoria) achicada a un número fijo de puntos: 10.000
 *    muestras de una semana en 700 px son ruido, no un dibujo.
 *  · La LÍNEA DE TIEMPO: alertas y caídas en un solo orden, cada una con su principio y su fin.
 */

import { claseDe, type ClaseFalla } from "./salud-motivo";

export type Muestra = { ts: string; reachable: boolean; motivo?: string | null; latencyMs: number | null; memPct: number | null };
export type AlertaSalud = { id: string; type: string; severity: string; message: string; openedAt: string; resolvedAt: string | null; active: boolean };

/** Una muestra por minuto (lectoras y grabadores, lib/device-health). Las cámaras de intrusión, una cada 5 (lib/barrido-parque). */
export const CADA_MS = 60_000;
/** Más de tres pasos sin ninguna muestra es un hueco: el servidor no midió. */
export const HUECO_MS = 3 * CADA_MS;

export type Tramo = { desde: number; hasta: number; estado: "bien" | "mal" | "sin-dato"; /** Sólo en `mal`: por qué. null = no se sabe. */ clase: ClaseFalla | null };

/**
 * La franja de disponibilidad entre `desde` y `hasta`, tramo por tramo.
 *
 * `cadaMs` es el ritmo con el que se midió ESE equipo (30/12). Estaba fijo en un minuto: con las
 * muestras de cada cinco de las cámaras de intrusión, cada espacio entre dos muestras pasaba el
 * límite del hueco y la franja salía rayada de «no se sabe» de punta a punta.
 */
export function tramosDe(muestras: Muestra[], desde: number, hasta: number, cadaMs = CADA_MS): Tramo[] {
    const hueco = 3 * cadaMs;
    const out: Tramo[] = [];
    const poner = (a: number, b: number, estado: Tramo["estado"], clase: ClaseFalla | null = null) => {
        if (b <= a) return;
        const ult = out[out.length - 1];
        if (ult && ult.estado === estado && ult.clase === clase && Math.abs(ult.hasta - a) < 1000) ult.hasta = b; else out.push({ desde: a, hasta: b, estado, clase });
    };
    let cursor = desde;
    for (let i = 0; i < muestras.length; i++) {
        const t = Date.parse(muestras[i].ts);
        if (!(t >= desde && t <= hasta)) continue;
        if (t - cursor > hueco) poner(cursor, t, "sin-dato");
        const sig = i + 1 < muestras.length ? Date.parse(muestras[i + 1].ts) : hasta;
        const fin = Math.min(hasta, sig - t > hueco ? t + cadaMs : sig);
        poner(Math.max(cursor, t), fin, muestras[i].reachable ? "bien" : "mal", muestras[i].reachable ? null : claseDe(muestras[i].motivo));
        cursor = fin;
    }
    if (hasta - cursor > hueco || !out.length) poner(cursor, hasta, "sin-dato"); else if (out.length) out[out.length - 1].hasta = hasta;
    return out;
}

export type Caida = { desde: number; hasta: number | null; minutos: number; clase: ClaseFalla | null };
/** Cada tramo sin respuesta. La que llega hasta el final del período sigue abierta (`hasta: null`). */
export function caidasDe(tramos: Tramo[], finDelPeriodo: number): Caida[] {
    return tramos.filter((t) => t.estado === "mal").map((t) => ({
        desde: t.desde, hasta: Math.abs(t.hasta - finDelPeriodo) < 1000 ? null : t.hasta, minutos: Math.max(1, Math.round((t.hasta - t.desde) / 60_000)), clase: t.clase,
    }));
}

const mediana = (xs: number[]) => { if (!xs.length) return null; const o = [...xs].sort((a, b) => a - b); const m = Math.floor(o.length / 2); return o.length % 2 ? o[m] : Math.round((o[m - 1] + o[m]) / 2); };
const percentil = (xs: number[], p: number) => { if (!xs.length) return null; const o = [...xs].sort((a, b) => a - b); return o[Math.min(o.length - 1, Math.floor((p / 100) * o.length))]; };

export type Resumen = {
    muestras: number; disponibilidad: number | null; latenciaMediana: number | null; latenciaP95: number | null;
    caidas: number; caidaMasLarga: number | null; ultima: string | null; enLineaAhora: boolean | null;
};
export function resumenDe(muestras: Muestra[], tramos: Tramo[], fin: number): Resumen {
    const lat = muestras.map((m) => m.latencyMs).filter((v): v is number => v != null);
    const cs = caidasDe(tramos, fin);
    // La disponibilidad se mide sobre el tiempo en que SE MIDIÓ: un hueco no suma ni resta.
    const medido = tramos.filter((t) => t.estado !== "sin-dato").reduce((s, t) => s + (t.hasta - t.desde), 0);
    const bien = tramos.filter((t) => t.estado === "bien").reduce((s, t) => s + (t.hasta - t.desde), 0);
    const ult = muestras[muestras.length - 1];
    return {
        muestras: muestras.length, disponibilidad: medido ? Math.round((bien / medido) * 1000) / 10 : null,
        latenciaMediana: mediana(lat), latenciaP95: percentil(lat, 95),
        caidas: cs.length, caidaMasLarga: cs.length ? Math.max(...cs.map((c) => c.minutos)) : null,
        ultima: ult?.ts || null, enLineaAhora: ult ? ult.reachable : null,
    };
}

export type Punto = { t: number; v: number | null };
/** Una medida en a lo sumo `cuantos` puntos parejos en el tiempo: el promedio de cada casillero, o null si no hubo dato. */
export function serieDe(muestras: Muestra[], elegir: (m: Muestra) => number | null, desde: number, hasta: number, cuantos = 160): Punto[] {
    const paso = (hasta - desde) / cuantos;
    const suma = new Array<number>(cuantos).fill(0), n = new Array<number>(cuantos).fill(0);
    for (const m of muestras) {
        const v = elegir(m); if (v == null) continue;
        const i = Math.min(cuantos - 1, Math.max(0, Math.floor((Date.parse(m.ts) - desde) / paso)));
        suma[i] += v; n[i]++;
    }
    return suma.map((s, i) => ({ t: desde + (i + 0.5) * paso, v: n[i] ? Math.round(s / n[i]) : null }));
}

/** «12 min», «2 h 10 min», «3 días 4 h». */
export function duroLegible(minutos: number): string {
    if (minutos < 60) return `${minutos} min`;
    if (minutos < 1440) { const h = Math.floor(minutos / 60), m = minutos % 60; return m ? `${h} h ${m} min` : `${h} h`; }
    const d = Math.floor(minutos / 1440), h = Math.round((minutos % 1440) / 60);
    return h ? `${d} ${d === 1 ? "día" : "días"} ${h} h` : `${d} ${d === 1 ? "día" : "días"}`;
}

/** Cómo se llama cada tipo de alerta en la línea de tiempo. Lo que no está acá sale con su mensaje. */
export const TITULO_ALERTA: Record<string, string> = {
    offline: "Dejó de responder", clave: "Rechaza la clave", disk: "Disco del grabador con falla", drift: "Reloj desfasado", vca: "Lectura de matrículas apagada",
    silencio: "Dejó de mandar eventos", lectura: "Lee peor que siempre", imagen: "La imagen cambió", mem: "Memoria alta",
};

/** Cómo se llama una caída según su clase. */
export const TITULO_CAIDA: Record<ClaseFalla | "nada", string> = { conexion: "Sin conexión", credenciales: "Rechazó la clave", estado: "Error del equipo", nada: "Sin respuesta" };

export type Hito = {
    id: string; desde: number; hasta: number | null; activa: boolean;
    /** De dónde sale: una alerta que se abrió (y avisó), o una caída que se ve en las muestras. */
    origen: "alerta" | "muestras"; tipo: string;
    tono: "mal" | "aviso" | "bien" | "quieto"; titulo: string; detalle: string | null; minutos: number | null;
};
/**
 * Alertas y caídas en una sola línea, de la más nueva a la más vieja. Una caída que ya tiene su
 * alerta «offline» (se abre a la segunda muestra sin respuesta) no se repite: vale la alerta.
 */
export function lineaDeTiempo(alertas: AlertaSalud[], caidas: Caida[], ahora: number): Hito[] {
    const hitos: Hito[] = alertas.map((a) => {
        const desde = Date.parse(a.openedAt), hasta = a.resolvedAt ? Date.parse(a.resolvedAt) : null;
        return {
            id: a.id, origen: "alerta" as const, tipo: a.type, desde, hasta, activa: a.active, tono: a.active ? (a.severity === "critical" ? "mal" : "aviso") : "quieto",
            titulo: TITULO_ALERTA[a.type] || a.message, detalle: TITULO_ALERTA[a.type] ? a.message : null,
            minutos: Math.max(1, Math.round(((hasta ?? ahora) - desde) / 60_000)),
        };
    });
    /* La alerta que corresponde a una caída es la de SU clase («clave» para credenciales, «offline»
       para el resto) abierta mientras la caída duraba. Se abre a la segunda muestra, pero puede
       tardar más (el aviso estaba apagado y lo prendieron después): por eso no se compara sólo el
       comienzo. */
    const MARGEN = 2 * 60_000;
    const conAlerta = (c: Caida) => alertas.some((a) => {
        if (a.type !== (c.clase === "credenciales" ? "clave" : "offline")) return false;
        const t = Date.parse(a.openedAt);
        return t >= c.desde - MARGEN && t <= (c.hasta ?? ahora) + MARGEN;
    });
    for (const c of caidas) {
        if (conAlerta(c)) continue;
        hitos.push({
            id: `caida-${c.desde}`, origen: "muestras", tipo: c.clase || "sin-respuesta", desde: c.desde, hasta: c.hasta, activa: c.hasta == null,
            tono: c.hasta != null ? "quieto" : c.clase && c.clase !== "conexion" ? "aviso" : "mal", titulo: TITULO_CAIDA[c.clase || "nada"],
            detalle: c.minutos <= 1 ? "Una sola muestra sin respuesta: no llegó a abrir alerta." : null, minutos: c.minutos,
        });
    }
    return hitos.sort((a, b) => b.desde - a.desde);
}
