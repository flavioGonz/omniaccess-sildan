import fs from "fs";
import { spawn } from "child_process";

/**
 * El clip de un evento sacado de la grabación del grabador POR SU CANAL DE REGISTRO (P2P,
 * dahua-registro.js): el servicio lee el tramo del disco del equipo y acá se pasa a un MP4 que
 * cualquier navegador reproduce. No necesita llegar al grabador: sirve para un sitio sin puertos
 * abiertos, y de respaldo cuando el grabador no entrega el corte por RTSP.
 */
const REGISTRO = `http://127.0.0.1:${process.env.DAHUA_REGISTRO_CONTROL || 8557}`;

export async function cortarDesdeRegistro(nvrId: string, ch: number, inicioMs: number, duracionS: number, destino: string, altura = 480): Promise<{ ok: boolean; motivo?: string }> {
    const crudo = `${destino}.dav`;
    try {
        const r = await fetch(`${REGISTRO}/tramo`, { method: "POST", body: JSON.stringify({ deviceId: nvrId, canal: ch, desdeMs: inicioMs, hastaMs: inicioMs + Math.round(duracionS * 1000) }), signal: AbortSignal.timeout(90_000) });
        if (!r.ok) { const j: any = await r.json().catch(() => null); return { ok: false, motivo: j?.error || "el grabador no entregó ese tramo por su canal" }; }
        fs.writeFileSync(crudo, Buffer.from(await r.arrayBuffer()));
        const ok = await new Promise<boolean>((fin) => {
            const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "dhav", "-i", crudo, "-an", "-vf", `scale=-2:${altura}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", destino], { stdio: ["ignore", "ignore", "ignore"] });
            const tope = setTimeout(() => { ff.kill("SIGKILL"); }, 90_000);
            ff.on("error", () => { clearTimeout(tope); fin(false); });
            ff.on("close", (c) => { clearTimeout(tope); fin(c === 0); });
        });
        return ok ? { ok: true } : { ok: false, motivo: "no se pudo convertir la grabación del grabador" };
    } catch (e: any) { return { ok: false, motivo: e?.name === "TimeoutError" ? "el grabador tardó demasiado en entregar el tramo" : "el servicio de registro no contestó" }; }
    finally { try { fs.unlinkSync(crudo); } catch { /* no quedó */ } }
}
