/**
 * Averiguar por qué no abre un vivo (lib/vivo-motivo), con el menor número de ingresos posible.
 *
 *  · Se le pregunta a go2rtc con qué RTSP tiene registrado el stream y se abre UNA vez con ffprobe:
 *    un solo ingreso, contra los dos que hace go2rtc por cada pedido del navegador.
 *  · Lo averiguado se guarda en memoria, y vale para todos los que miran esa cámara: diez pantallas
 *    con la misma cámara no son diez pruebas.
 *  · Dos pedidos a la vez por el mismo stream comparten la misma prueba.
 * No escribe en la base ni en la cámara.
 */
import { spawn } from "child_process";
import { origenDe } from "@/lib/go2rtc-fuentes";
import { clasificarFfprobe, VIGENCIA_MS, type MotivoVivo } from "@/lib/vivo-motivo";

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";
const PRUEBA_MS = 8000;
const FORZAR_CADA_MS = 60_000;

type Guardado = { motivo: MotivoVivo | null; t: number };
const guardados = new Map<string, Guardado>();
const enCurso = new Map<string, Promise<MotivoVivo | null>>();

const vigente = (g: Guardado | undefined): g is Guardado => !!g && Date.now() - g.t < VIGENCIA_MS[g.motivo || "ok"];

/** Abre el RTSP una vez y clasifica lo que pasó. La salida de ffprobe (trae la clave) no sale de acá. */
function probar(url: string): Promise<MotivoVivo | null> {
    return new Promise((resolve) => {
        let salida = "", listo = false;
        const fin = (vencio: boolean) => { if (listo) return; listo = true; try { p.kill("SIGKILL"); } catch { } resolve(clasificarFfprobe(salida, vencio)); };
        const p = spawn("ffprobe", ["-v", "error", "-rtsp_transport", "tcp", "-select_streams", "v:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", "-i", url], { stdio: ["ignore", "pipe", "pipe"] });
        const t = setTimeout(() => fin(true), PRUEBA_MS);
        const junta = (d: Buffer) => { if (salida.length < 4000) salida += d.toString(); };
        p.stdout.on("data", junta); p.stderr.on("data", junta);
        p.on("close", () => { clearTimeout(t); fin(false); });
        p.on("error", () => { clearTimeout(t); fin(false); });
    });
}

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

/** La alta calidad y el subflujo de una cámara van con la misma clave: si uno la tiene rechazada, el otro también. */
const hermano = (stream: string) => (stream.endsWith("_hd") ? stream.slice(0, -3) : `${stream}_hd`);
function guardadoDe(stream: string): Guardado | undefined {
    const g = guardados.get(stream);
    if (vigente(g)) return g;
    const h = guardados.get(hermano(stream));
    return vigente(h) && h.motivo === "clave" ? h : undefined;
}

/**
 * `sabido`: sólo lo que ya se averiguó (o se está averiguando ahora); no sale a probar nada.
 *           `undefined` si no se sabe.
 * `probar`: lo guardado si sigue vigente; si no, una prueba.
 * `forzar`: una prueba nueva aunque haya algo guardado (alguien apretó «Probar de nuevo»).
 */
export async function motivoDeStream(stream: string, modo: "sabido" | "probar" | "forzar"): Promise<MotivoVivo | null | undefined> {
    // «Probar de nuevo» apretado varias veces seguidas no son varias pruebas: una por minuto como mucho.
    const reciente = guardados.get(stream);
    if (modo !== "forzar" || (reciente && Date.now() - reciente.t < FORZAR_CADA_MS)) { const g = guardadoDe(stream); if (g) return g.motivo; }
    const corriendo = enCurso.get(stream);
    if (corriendo) return corriendo;
    if (modo === "sabido") return undefined;
    const p = (async () => {
        const url = await rtspDe(stream);
        const motivo = url ? await probar(url) : "otro";
        guardados.set(stream, { motivo, t: Date.now() });
        enCurso.delete(stream);
        return motivo;
    })();
    enCurso.set(stream, p);
    return p;
}

/** El stream se registró de nuevo (la cámara se guardó, quizá con otra clave): lo averiguado ya no vale. */
export function olvidarMotivo(stream: string) { guardados.delete(stream); guardados.delete(hermano(stream)); }

/** Para las pruebas: empezar sin nada averiguado. */
export function olvidarMotivos() { guardados.clear(); enCurso.clear(); }
