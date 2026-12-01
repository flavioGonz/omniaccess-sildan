/**
 * ¿Hay OmniVision en este servidor? En una instalación sin el servicio (SST: sin GPU) nadie va a
 * verificar una detección, y la ficha no debe decir «Verificando…». Se recuerda un minuto.
 */
const VISION = (process.env.OMNI_VISION_URL || "http://127.0.0.1:8010").replace(/\/$/, "");
let visto: { ok: boolean; t: number } | null = null;
export async function hayVision(): Promise<boolean> {
    if (visto && Date.now() - visto.t < 60_000) return visto.ok;
    let ok = false;
    try { const r = await fetch(`${VISION}/`, { signal: AbortSignal.timeout(1500) }); ok = r.status < 500; } catch { ok = false; }
    visto = { ok, t: Date.now() };
    return ok;
}
