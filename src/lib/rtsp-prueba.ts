/**
 * Abrir un RTSP una sola vez y decir qué pasó (lib/vivo-motivo: clave, sin flujo, ocupada, sin
 * conexión…; null si trae video). Es lo que usan el visor para saber por qué no abre un vivo y
 * go2rtc-sync para saber si el canal del grabador sirve de reemplazo.
 * La salida de ffprobe trae la dirección con su clave: de acá sale sólo la categoría.
 */
import { spawn } from "child_process";
import { clasificarFfprobe, type MotivoVivo } from "@/lib/vivo-motivo";

const PRUEBA_MS = 8000;

export function probarRtsp(url: string, ms = PRUEBA_MS): Promise<MotivoVivo | null> {
    return new Promise((resolve) => {
        let salida = "", listo = false;
        const fin = (vencio: boolean) => { if (listo) return; listo = true; try { p.kill("SIGKILL"); } catch { } resolve(clasificarFfprobe(salida, vencio)); };
        const p = spawn("ffprobe", ["-v", "error", "-rtsp_transport", "tcp", "-select_streams", "v:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", "-i", url], { stdio: ["ignore", "pipe", "pipe"] });
        const t = setTimeout(() => fin(true), ms);
        const junta = (d: Buffer) => { if (salida.length < 4000) salida += d.toString(); };
        p.stdout.on("data", junta); p.stderr.on("data", junta);
        p.on("close", () => { clearTimeout(t); fin(false); });
        p.on("error", () => { clearTimeout(t); fin(false); });
    });
}
