/**
 * Averiguar por qué no abre un vivo (lib/vivo-motivo), con el menor número de ingresos posible, y
 * si se puede, arreglarlo.
 *
 *  · Se le pregunta a go2rtc con qué RTSP tiene registrado el stream y se abre UNA vez con ffprobe:
 *    un solo ingreso, contra los dos que hace go2rtc por cada pedido del navegador.
 *  · SI EL DIRECTO NO ABRE Y LA CÁMARA GRABA EN UN NVR, EL VIVO SE TOMA DEL NVR (4/12, Nico: «si la
 *    cámara no entrega flujo directo porque sus credenciales no andan, ¿el video no debería irse a
 *    buscar al NVR?»). Eso ya se hacía, pero sólo al guardar la cámara, y nunca si tenía un RTSP
 *    propio cargado: Perimetral 36 quedó con el directo y la clave rechazada, con el video
 *    disponible en su grabador. Ver go2rtc-sync: vivoPorNvr.
 *  · Lo averiguado se guarda en memoria, y vale para todos los que miran esa cámara: diez pantallas
 *    con la misma cámara no son diez pruebas.
 *  · Dos pedidos a la vez por el mismo stream comparten la misma prueba.
 * No escribe en la base ni en la cámara.
 */
import { origenDe } from "@/lib/go2rtc-fuentes";
import { probarRtsp } from "@/lib/rtsp-prueba";
import { vivoPorNvr } from "@/lib/go2rtc-sync";
import { anotarMotivo, motivoGuardado, olvidarMotivo, ultimaPrueba } from "@/lib/vivo-motivo-memoria";
import type { MotivoVivo } from "@/lib/vivo-motivo";
import { prisma } from "@/lib/prisma";

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";
const FORZAR_CADA_MS = 60_000;

const enCurso = new Map<string, Promise<MotivoVivo | null>>();

/** El RTSP con que go2rtc tiene registrado el stream; null si no lo tiene o no es RTSP. */
async function rtspDe(stream: string): Promise<string | null> {
    try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 4000);
        const r = await fetch(`${GO2RTC}/api/streams?src=${encodeURIComponent(stream)}`, { cache: "no-store", signal: c.signal });
        clearTimeout(t);
        if (!r.ok) return null;
        return origenDe(await r.json());
    } catch { return null; }
}

/** El equipo de un stream `lpr_<id>` o `lpr_<id>_hd`. Un canal de NVR que no es equipo (`nvrch-…`) ya sale del grabador. */
function equipoDe(stream: string): string | null {
    const m = stream.match(/^lpr_(.+?)(?:_hd)?$/);
    return m && !m[1].startsWith("nvrch-") ? m[1] : null;
}

/**
 * `sabido`: sólo lo que ya se averiguó (o se está averiguando ahora); no sale a probar nada.
 *           `undefined` si no se sabe.
 * `probar`: lo guardado si sigue vigente; si no, una prueba.
 * `forzar`: una prueba nueva aunque haya algo guardado (alguien apretó «Probar de nuevo»).
 */
export async function motivoDeStream(stream: string, modo: "sabido" | "probar" | "forzar"): Promise<MotivoVivo | null | undefined> {
    // «Probar de nuevo» apretado varias veces seguidas no son varias pruebas: una por minuto como mucho.
    const antes = ultimaPrueba(stream);
    if (modo !== "forzar" || (antes != null && Date.now() - antes < FORZAR_CADA_MS)) { const g = motivoGuardado(stream); if (g) return g.motivo; }
    const corriendo = enCurso.get(stream);
    if (corriendo) return corriendo;
    if (modo === "sabido") return undefined;
    const p = (async () => {
        const url = await rtspDe(stream);
        let motivo: MotivoVivo | null = url ? await probarRtsp(url) : "otro";
        // El directo no abre: si la cámara graba en un NVR que sí entrega, el vivo pasa a salir de ahí.
        const equipo = motivo && url ? equipoDe(stream) : null;
        if (equipo && (await vivoPorNvr(equipo, url).catch(() => null)) === "ok") { olvidarMotivo(stream); motivo = null; }
        anotarMotivo(stream, motivo);
        enCurso.delete(stream);
        return motivo;
    })();
    enCurso.set(stream, p);
    return p;
}

/**
 * La dirección del equipo de un stream —la cámara, o el grabador si es un canal de NVR—, para poder
 * decir «no se llega por la red a tal IP» (4/12). Sale de la ficha del equipo, no de la dirección del
 * video, que lleva la clave.
 */
export async function ipDeStream(stream: string): Promise<string | null> {
    const canal = stream.match(/^lpr_nvrch-(.+)-\d+(?:_hd)?$/);
    const id = canal ? canal[1] : equipoDe(stream);
    if (!id) return null;
    const d = await prisma.device.findUnique({ where: { id }, select: { ip: true } }).catch(() => null);
    return d?.ip || null;
}
