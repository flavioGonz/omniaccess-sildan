import { prisma } from "@/lib/prisma";
import { enqueueDispatch } from "@/lib/dispatch-queue";
import { hora } from "@/lib/fechas";

/*
 * El FRENO de los avisos de intrusión por WhatsApp/Telegram (3/12, Mauricio: «que lleguen los
 * eventos al grupo sin spam»).
 *
 * Medido en SST ese día: entre 50 y 160 detecciones por hora, de 39 cámaras. El antirrebote por
 * cámara (un aviso por episodio, src/lib/reglas-notificacion.ts) deja eso en decenas de avisos por
 * hora: un grupo que suena cada dos minutos es un grupo que se silencia, y ahí se pierde el que
 * importa. Tres niveles:
 *
 *  1. POR CÁMARA: una misma cámara avisa como mucho una vez cada `porCamaraMin` minutos.
 *  2. RUIDOSA: una cámara que pasa de `ruidosaPorHora` episodios en una hora se calla
 *     `silencioMin` minutos (se avisa una vez que se calló). Suele ser una analítica mal calibrada,
 *     una lámpara, una bandera, o gente trabajando.
 *  3. TOPE GENERAL: no más de `maxPorVentana` avisos cada `ventanaMin` minutos entre todas las cámaras.
 *
 * Lo que el freno no deja salir NO se pierde: el evento está en la bandeja, y al cerrar cada ventana
 * sale UN resumen con lo que se juntó («8 eventos más: Portón ×3, Fondo ×2…»).
 *
 * Ajuste AVISOS_FRENO (JSON) con los cinco números; sin él, los valores de abajo.
 */
export type Freno = { activo: boolean; porCamaraMin: number; ruidosaPorHora: number; silencioMin: number; maxPorVentana: number; ventanaMin: number };
export const FRENO_DEFECTO: Freno = { activo: true, porCamaraMin: 5, ruidosaPorHora: 6, silencioMin: 60, maxPorVentana: 6, ventanaMin: 10 };

let cache: { t: number; f: Freno } = { t: 0, f: FRENO_DEFECTO };
export async function leerFreno(): Promise<Freno> {
    if (Date.now() - cache.t < 30_000) return cache.f;
    let f = FRENO_DEFECTO;
    try {
        const j = JSON.parse((await prisma.setting.findUnique({ where: { key: "AVISOS_FRENO" } }))?.value || "{}");
        const n = (v: any, min: number, max: number, def: number) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= min ? Math.min(max, x) : def; };
        f = {
            activo: j.activo !== false,
            porCamaraMin: n(j.porCamaraMin, 1, 120, FRENO_DEFECTO.porCamaraMin),
            ruidosaPorHora: n(j.ruidosaPorHora, 2, 100, FRENO_DEFECTO.ruidosaPorHora),
            silencioMin: n(j.silencioMin, 5, 720, FRENO_DEFECTO.silencioMin),
            maxPorVentana: n(j.maxPorVentana, 1, 100, FRENO_DEFECTO.maxPorVentana),
            ventanaMin: n(j.ventanaMin, 1, 120, FRENO_DEFECTO.ventanaMin),
        };
    } catch { }
    cache = { t: Date.now(), f };
    return f;
}

type Destino = { canal: string; destino: string | null };
/** Por regla: lo enviado en la ventana, lo juntado para el resumen, y las cámaras calladas. */
type Estado = {
    enviados: number[];
    juntados: Map<string, { nombre: string; n: number; desde: number; hasta: number }>;
    episodios: Map<string, number[]>;
    calladas: Map<string, number>;
    destinos: Destino[];
    nombreRegla: string;
    reloj: ReturnType<typeof setTimeout> | null;
};
const estados = new Map<string, Estado>();
const estadoDe = (id: string): Estado => {
    let e = estados.get(id);
    if (!e) { e = { enviados: [], juntados: new Map(), episodios: new Map(), calladas: new Map(), destinos: [], nombreRegla: "", reloj: null }; estados.set(id, e); }
    return e;
};

/**
 * ¿Este episodio de esta cámara sale como aviso propio? Si no, queda juntado para el resumen.
 * Se llama DESPUÉS del antirrebote por episodio (o sea, una vez por episodio de cada cámara).
 * `destinos`: a dónde iría el aviso (para mandar ahí el resumen).
 */
export async function pasaElFreno(p: { reglaId: string; reglaNombre: string; camara: string; nombre: string; destinos: Destino[]; ahora: Date }): Promise<boolean> {
    const f = await leerFreno();
    if (!f.activo) return true;
    const e = estadoDe(p.reglaId); const t = p.ahora.getTime();
    e.destinos = p.destinos; e.nombreRegla = p.reglaNombre;

    // Episodios de la cámara en la última hora (cuenten o no como aviso).
    const eps = (e.episodios.get(p.camara) || []).filter((x) => t - x < 3_600_000); eps.push(t); e.episodios.set(p.camara, eps);

    const juntar = (porque: string) => {
        const j = e.juntados.get(p.camara) || { nombre: p.nombre, n: 0, desde: t, hasta: t };
        j.n++; j.hasta = t; e.juntados.set(p.camara, j);
        programarResumen(p.reglaId, f);
        void porque;
        return false;
    };

    // 2. Ruidosa: callada un rato; se dice una sola vez.
    const hasta = e.calladas.get(p.camara) || 0;
    if (hasta > t) return juntar("callada");
    if (eps.length > f.ruidosaPorHora) {
        e.calladas.set(p.camara, t + f.silencioMin * 60_000);
        await mandarTexto(e, `🔇 *${p.nombre}* está disparando mucho (${eps.length} veces en una hora).\nLa silencio ${f.silencioMin} min: sus eventos se siguen guardando y van al resumen.\n_Revisá la regla de esa cámara en el calibrador._`);
        return juntar("ruidosa");
    }
    // 3. Tope general de la ventana.
    e.enviados = e.enviados.filter((x) => t - x < f.ventanaMin * 60_000);
    if (e.enviados.length >= f.maxPorVentana) return juntar("tope");
    e.enviados.push(t);
    return true;
}

/** El antirrebote por cámara del freno (nivel 1), en segundos. */
export async function esperaPorCamaraSeg(): Promise<number> { const f = await leerFreno(); return f.activo ? f.porCamaraMin * 60 : 0; }

function programarResumen(reglaId: string, f: Freno) {
    const e = estadoDe(reglaId);
    if (e.reloj) return;
    e.reloj = setTimeout(() => { e.reloj = null; void mandarResumen(reglaId, f); }, f.ventanaMin * 60_000);
    (e.reloj as any).unref?.();
}
async function mandarResumen(reglaId: string, f: Freno) {
    const e = estadoDe(reglaId);
    if (!e.juntados.size) return;
    const filas = [...e.juntados.values()].sort((a, b) => b.n - a.n);
    e.juntados.clear();
    const total = filas.reduce((s, x) => s + x.n, 0);
    const ahora = Date.now();
    const calladas = [...e.calladas.entries()].filter(([, h]) => h > ahora).length;
    const texto = [
        `📦 *Resumen · últimos ${f.ventanaMin} min*`,
        `${total} evento${total === 1 ? "" : "s"} más que no avisé uno por uno:`,
        "",
        ...filas.slice(0, 12).map((x) => `• ${x.nombre}${x.n > 1 ? ` ×${x.n}` : ""} _(${hora(new Date(x.desde))}${x.hasta - x.desde > 60_000 ? `–${hora(new Date(x.hasta))}` : ""})_`),
        filas.length > 12 ? `• y ${filas.length - 12} cámaras más` : "",
        calladas ? `\n🔇 ${calladas} cámara${calladas === 1 ? "" : "s"} silenciada${calladas === 1 ? "" : "s"} por exceso` : "",
        "",
        "Escribí *pendientes* para verlos con sus botones.",
    ].filter((x) => x !== "").join("\n").replace("\n\nEscribí", "\n\nEscribí");
    await mandarTexto(e, texto);
}
async function mandarTexto(e: Estado, texto: string) {
    for (const d of e.destinos) {
        if (d.canal !== "whatsapp" && d.canal !== "telegram") continue;
        const t = d.canal === "telegram" ? texto.replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/_([^_\n]+)_/g, "<i>$1</i>") : texto;
        await enqueueDispatch({ type: "ALERT", channel: d.canal, delayMs: 0, ruleId: null, deviceId: null, payload: { modulo: "INTRUSION", evento: "RESUMEN", ruleName: e.nombreRegla, asunto: "Resumen de eventos", text: t, ...(d.destino ? { to: d.destino, chatId: d.destino } : {}) } } as any).catch(() => { });
    }
}

/** Para el bot y el panel: qué cámaras están calladas ahora. */
export function camarasCalladas(): { camara: string; hasta: number }[] {
    const out: { camara: string; hasta: number }[] = []; const t = Date.now();
    for (const e of estados.values()) for (const [c, h] of e.calladas) if (h > t) out.push({ camara: c, hasta: h });
    return out;
}
/** Volver a escuchar una cámara (o todas). */
export function desCallar(camara?: string) { for (const e of estados.values()) { if (camara) e.calladas.delete(camara); else e.calladas.clear(); } }
