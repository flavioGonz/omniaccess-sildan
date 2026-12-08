/**
 * Quién está mirando un vivo (8/12, CCTV Flow).
 *
 * Nico: «quién los está mirando». El video no lo sirve OmniAccess sino go2rtc, y a go2rtc todos
 * los navegadores le llegan iguales, por el proxy del panel: sabe que hay un espectador, no quién.
 * Lo único que go2rtc guarda de cada espectador y devuelve en su API es el `User-Agent` del pedido.
 *
 * Entonces: el middleware, que es por donde pasa cada pedido de vivo y que ya sabe de quién es la
 * sesión, le antepone al User-Agent una etiqueta con el usuario, la pantalla desde la que mira y
 * su dirección. CCTV Flow lee esa etiqueta de la lista de go2rtc. No hay tabla nueva ni nada que
 * limpiar: cuando el espectador se va, go2rtc lo saca de su lista y con él se va la etiqueta.
 *
 * La etiqueta la pone SIEMPRE el servidor: si el pedido ya trae una (alguien que quiere hacerse
 * pasar por otro), se le quita antes de poner la verdadera.
 *
 * Este archivo corre también en el middleware (Edge): sin Buffer ni nada de Node.
 */

export type TipoEspectador = "panel" | "guardia" | "pantalla" | "anonimo";
export type Espectador = {
    tipo: TipoEspectador;
    /** El nombre del usuario del panel o del guardia. null en una pantalla o sin sesión. */
    usuario: string | null;
    rol: string | null;
    /** La página desde la que mira (/admin/monitor-cctv). null si el navegador no la dijo. */
    pantalla: string | null;
    ip: string | null;
};

const MARCA = "OmniVivo/1";
const RE_ETIQUETA = /^OmniVivo\/\d+ \(([^)]*)\)\s*/;
const TIPOS: readonly TipoEspectador[] = ["panel", "guardia", "pantalla", "anonimo"];

const a64 = (t: string): string => {
    const b = new TextEncoder().encode(t);
    let bin = "";
    for (const x of b) bin += String.fromCharCode(x);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const de64 = (t: string): string | null => {
    try {
        const bin = atob(t.replace(/-/g, "+").replace(/_/g, "/"));
        return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    } catch { return null; }
};
const corto = (t: string | null | undefined, n: number): string | null => { const s = String(t ?? "").trim(); return s ? s.slice(0, n) : null; };

/** El User-Agent que se le manda a go2rtc: la etiqueta y, atrás, el del navegador (sin etiquetas previas). */
export function etiquetarUa(e: Espectador, uaOriginal: string | null | undefined): string {
    const campos = [`t=${TIPOS.includes(e.tipo) ? e.tipo : "anonimo"}`];
    const u = corto(e.usuario, 60), r = corto(e.rol, 40), p = corto(e.pantalla, 120);
    if (u) campos.push(`u=${a64(u)}`);
    if (r) campos.push(`r=${a64(r)}`);
    if (p) campos.push(`p=${a64(p)}`);
    // La dirección va a la vista: sólo lo que puede ser una dirección (un encabezado no lleva otra cosa).
    const ip = String(e.ip ?? "").trim();
    if (/^[0-9a-fA-F:.]{3,45}$/.test(ip)) campos.push(`ip=${ip}`);
    return `${MARCA} (${campos.join("; ")}) ${uaSinEtiqueta(uaOriginal)}`.trim();
}

/** El User-Agent del navegador, sin la etiqueta (ni las que alguien haya mandado de más). */
export function uaSinEtiqueta(ua: string | null | undefined): string {
    let s = String(ua ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, 400);
    while (RE_ETIQUETA.test(s)) s = s.replace(RE_ETIQUETA, "");
    return s;
}

/** Lo que dice la etiqueta de un User-Agent guardado por go2rtc, o null si no trae. */
export function leerUa(ua: string | null | undefined): (Espectador & { ua: string }) | null {
    const m = String(ua ?? "").match(RE_ETIQUETA);
    if (!m) return null;
    const campos = new Map(m[1].split(";").map((c) => { const i = c.indexOf("="); return [c.slice(0, i).trim(), c.slice(i + 1).trim()] as const; }));
    const tipo = campos.get("t") as TipoEspectador;
    const texto = (k: string) => { const v = campos.get(k); return v ? de64(v) : null; };
    return {
        tipo: TIPOS.includes(tipo) ? tipo : "anonimo",
        usuario: texto("u"), rol: texto("r"), pantalla: texto("p"),
        ip: campos.get("ip") || null,
        ua: uaSinEtiqueta(ua),
    };
}

/** «Chrome · Windows»: el navegador y el sistema, para distinguir la PC de la garita del celular. */
export function navegadorDe(ua: string | null | undefined): string | null {
    const s = uaSinEtiqueta(ua);
    if (!s) return null;
    const nav = /Edg\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /Firefox\//.test(s) ? "Firefox" : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : null;
    const so = /iPhone|iPad/.test(s) ? "iOS" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac OS X/.test(s) ? "macOS" : /Linux/.test(s) ? "Linux" : null;
    return [nav, so].filter(Boolean).join(" · ") || null;
}

/** La página de un Referer, sin dominio, consulta ni ancla (lo único que interesa: desde dónde mira). */
export function pantallaDeReferer(referer: string | null | undefined): string | null {
    if (!referer) return null;
    try { const p = new URL(referer, "http://x").pathname; return p && p.startsWith("/") ? p.slice(0, 120) : null; } catch { return null; }
}
