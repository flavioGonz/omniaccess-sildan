import http from "http";
import https from "https";
import { parseWWWAuthenticate, buildDigestHeader } from "@/lib/digest-auth";

/**
 * Hacer sonar audio en un altavoz Dahua (2/12, SST — disuasión).
 *
 * Es el camino de «hablarle» a un equipo Dahua por HTTP: un POST a audio.cgi que se deja abierto y
 * por el que se va mandando el audio en G.711A (8 kHz, mono), a la velocidad a la que suena. Mandarlo
 * de golpe no sirve: el equipo lo reproduce a medida que llega y descarta lo que le sobra.
 *
 * ESTADO: escrito contra la documentación de la API HTTP de Dahua, SIN PROBAR todavía con el
 * altavoz (VCS-SH30). Lo que falle acá se informa tal cual: no se simula que sonó.
 */
export type Altavoz = { ip: string; puerto?: number | null; usuario?: string | null; clave?: string | null; https?: boolean };

const RUTA = "/cgi-bin/audio.cgi?action=postAudio&httptype=singlepart&channel=1";
const BYTES_POR_SEG = 8000;            // G.711A: un byte por muestra, 8000 muestras por segundo
const TROZO_MS = 100;

/** El desafío de autenticación del equipo (un pedido sin credenciales contesta 401 con lo que hay que firmar). */
function desafio(a: Altavoz): Promise<{ cabecera: string | null; estado: number }> {
    return new Promise((resolve) => {
        const lib = a.https ? https : http;
        const req = lib.request({ host: a.ip, port: a.puerto || (a.https ? 443 : 80), path: "/cgi-bin/magicBox.cgi?action=getDeviceType", method: "GET", timeout: 6000, rejectUnauthorized: false } as any, (res) => {
            res.resume(); resolve({ cabecera: String(res.headers["www-authenticate"] || "") || null, estado: res.statusCode || 0 });
        });
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", () => resolve({ cabecera: null, estado: 0 }));
        req.end();
    });
}

/** ¿Contesta y acepta la credencial? Para «Probar» en su ficha, sin hacer ruido. */
export async function probarAltavoz(a: Altavoz): Promise<{ ok: boolean; error?: string }> {
    const d = await desafio(a);
    if (!d.estado) return { ok: false, error: "no contesta en esa dirección" };
    return { ok: true };
}

/**
 * Manda `audio` (G.711A crudo) y resuelve cuando terminó de sonar, o con el motivo si no se pudo.
 * `alCortar` permite frenarlo a mitad (otro mensaje, o alguien lo detuvo).
 */
export async function sonarEnDahua(a: Altavoz, audio: Buffer, alCortar?: { cortar: boolean }): Promise<{ ok: boolean; error?: string }> {
    if (!audio.length) return { ok: false, error: "el mensaje no tiene audio" };
    const d = await desafio(a);
    if (!d.estado) return { ok: false, error: "el altavoz no contesta en esa dirección" };
    const reto = d.cabecera ? parseWWWAuthenticate(d.cabecera) : null;
    const usuario = a.usuario || "admin", clave = a.clave || "";
    const auth = reto ? buildDigestHeader("POST", RUTA, usuario, clave, reto as any) : `Basic ${Buffer.from(`${usuario}:${clave}`).toString("base64")}`;

    return new Promise((resolve) => {
        let listo = false; let reloj: NodeJS.Timeout | null = null;
        const fin = (r: { ok: boolean; error?: string }) => { if (listo) return; listo = true; if (reloj) clearInterval(reloj); try { req.destroy(); } catch { } resolve(r); };
        const lib = a.https ? https : http;
        const req = lib.request({
            host: a.ip, port: a.puerto || (a.https ? 443 : 80), path: RUTA, method: "POST", rejectUnauthorized: false,
            headers: { Authorization: auth, "Content-Type": "Audio/G.711A", "Content-Length": String(audio.length), Connection: "close" },
        } as any, (res) => {
            // Si contesta antes de que terminemos, es un rechazo (401 clave, 4xx no lo soporta, 5xx ocupado).
            const estado = res.statusCode || 0; res.resume();
            if (estado >= 400) fin({ ok: false, error: estado === 401 ? "el altavoz rechazó el usuario o la contraseña" : estado === 404 ? "este altavoz no acepta audio por HTTP (audio.cgi no existe)" : `el altavoz contestó ${estado}` });
        });
        req.on("error", (e: any) => fin({ ok: false, error: e?.code === "ECONNRESET" ? "el altavoz cortó la conexión" : e?.message || "error de red" }));
        req.setTimeout(15000 + Math.ceil(audio.length / BYTES_POR_SEG) * 1000, () => fin({ ok: false, error: "el altavoz dejó de contestar" }));
        const porTrozo = Math.round(BYTES_POR_SEG * TROZO_MS / 1000);
        let pos = 0; const inicio = Date.now();
        const mandar = () => {
            if (alCortar?.cortar) return fin({ ok: false, error: "se detuvo" });
            // Lo que ya debería haber sonado a esta altura, más un trozo de adelanto.
            const hasta = Math.min(audio.length, Math.round((Date.now() - inicio) / 1000 * BYTES_POR_SEG) + porTrozo * 2);
            if (hasta > pos) { req.write(audio.subarray(pos, hasta)); pos = hasta; }
            if (pos >= audio.length) { if (reloj) clearInterval(reloj); reloj = null; req.end(); setTimeout(() => fin({ ok: true }), 400); }
        };
        reloj = setInterval(mandar, TROZO_MS); mandar();
    });
}
