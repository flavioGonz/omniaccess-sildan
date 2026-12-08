/**
 * El único camino del servidor web para pedirle un cuadro a go2rtc (8/12).
 *
 * Había nueve copias de este pedido (foto de la baldosa, diagnóstico de imagen, estacionamiento,
 * OmniVision, verificación de alarmas…), cada una con su tiempo de espera y ninguna sabiendo que la
 * cámara no contesta. Con el barrio caído dos días eso dejó cientos de pedidos colgados en go2rtc
 * (ver lib-go2rtc.js, que es donde vive la lógica y lo medido).
 *
 * Acá sólo está la instancia: UNA por proceso, colgada de `global` porque Next arma un paquete por
 * ruta y un módulo con estado se duplicaría (cada ruta tendría su propio freno y no servirían).
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const G = require("../../lib-go2rtc.js") as {
    crearPortero: (o: { pedir: (src: string, ms: number) => Promise<Buffer | null>; maxALaVez?: number }) => Portero;
    crearFreno: () => Freno;
    pedirPorHttp: (base: string) => (src: string, ms: number) => Promise<Buffer | null>;
};

type Freno = { puede(k: string): boolean; fallo(k: string): { fallos: number; hasta: number }; ok(k: string): void; abiertos(): number };
export type EstadoPortero = { pedidos: number; compartidos: number; frenados: number; fallos: number; ok: number; enUso: number; enCola: number; frenadosAhora: number };
type Portero = { cuadro(src: string, o?: { timeoutMs?: number; forzar?: boolean }): Promise<Buffer | null>; estado(): EstadoPortero };

export const GO2RTC_API = (process.env.GO2RTC_API || "http://127.0.0.1:1984").replace(/\/$/, "");

declare global {
    var __omniPorteroGo2rtc: Portero | undefined;
    var __omniFrenoFotos: Freno | undefined;
}

function portero(): Portero {
    if (!global.__omniPorteroGo2rtc) global.__omniPorteroGo2rtc = G.crearPortero({ pedir: G.pedirPorHttp(GO2RTC_API), maxALaVez: 6 });
    return global.__omniPorteroGo2rtc;
}

/**
 * Un cuadro JPEG del stream `src` (lpr_<id>, lpr_<id>_hd, nvrch-…), o null.
 * `forzar`: para el pedido que hace una persona a propósito («probar la cámara»): pregunta aunque
 * el stream esté frenado por fallos anteriores.
 */
export function cuadroGo2rtc(src: string, o: { timeoutMs?: number; forzar?: boolean } = {}): Promise<Buffer | null> {
    return portero().cuadro(src, o);
}

/** El primero que dé cuadro, en el orden pedido (baja y alta, o al revés). */
export async function primerCuadro(fuentes: string[], o: { timeoutMs?: number; forzar?: boolean } = {}): Promise<Buffer | null> {
    for (const src of fuentes) { const b = await cuadroGo2rtc(src, o); if (b) return b; }
    return null;
}

/** Cómo viene el portero (pedidos, compartidos, frenados…): para CCTV Flow y el diagnóstico. */
export const estadoPortero = (): EstadoPortero => portero().estado();

/**
 * El freno de la FOTO entera de un equipo (cámara → grabador → go2rtc), por id de equipo. Lo usa
 * /api/snapshot: una cámara que no dio foto por ningún camino no se vuelve a recorrer hasta que
 * venza la espera, lo pida una baldosa o diez.
 */
export function frenoFotos(): Freno {
    if (!global.__omniFrenoFotos) global.__omniFrenoFotos = G.crearFreno();
    return global.__omniFrenoFotos;
}
