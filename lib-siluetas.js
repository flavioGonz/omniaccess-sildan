/**
 * Las SILUETAS de lo que detectó OmniVision, dibujadas sobre la foto que sale en los avisos
 * (13/12/2026, Mauricio, con una captura de Telegram: «¿podés dibujar las siluetas de detecciones sobre
 * la imagen que enviás? Así se ve más simple qué detectó»).
 *
 * Sin base de datos: recibe los objetos de `Detection.verifAnalisis` (caja y silueta normalizadas 0–1)
 * y devuelve un SVG del tamaño de la foto para componer encima. Sólo se dibuja lo que OmniVision vio:
 * si la foto no fue analizada, no hay nada que dibujar y la foto sale como siempre (no se inventa un recuadro).
 */
"use strict";
const COLOR = { persona: "#ff3b5c", vehiculo: "#ffb020", animal: "#34d399" };
const OTRO = "#38bdf8";
const MAX_OBJETOS = 12, CONFIANZA_MIN = 0.3;
const xml = (t) => String(t == null ? "" : t).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]));
const n = (v) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : null);
/** El grupo de un objeto dicho de una sola manera (los modelos lo nombran distinto). */
function grupoDe(o) {
    const t = `${o.grupo || ""} ${o.clase || ""} ${o.nombre || ""}`.toLowerCase();
    if (/person|human/.test(t)) return "persona";
    if (/vehic|veh[ií]c|car\b|auto|cami[oó]n|truck|moto|bus|bici/.test(t)) return "vehiculo";
    if (/animal|perro|gato|dog|cat|bird|p[aá]jaro|caballo|vaca|oveja/.test(t)) return "animal";
    return "otro";
}

/** Los objetos que vale la pena dibujar: con caja o silueta válidas, de más a menos seguros, hasta el tope. */
function dibujables(objetos) {
    return (Array.isArray(objetos) ? objetos : [])
        .filter((o) => o && (o.confianza == null || o.confianza >= CONFIANZA_MIN) && ((Array.isArray(o.caja) && o.caja.length === 4 && o.caja.every((v) => n(v) != null)) || (Array.isArray(o.silueta) && o.silueta.length)))
        .sort((a, b) => (b.confianza || 0) - (a.confianza || 0)).slice(0, MAX_OBJETOS);
}

/** El SVG (ancho × alto en píxeles) con cada objeto: su silueta —o su recuadro si no tiene— y su nombre. Null si no hay nada. */
function svgDeObjetos(objetos, ancho, alto) {
    const lista = dibujables(objetos);
    if (!lista.length || !(ancho > 0) || !(alto > 0)) return null;
    const trazo = Math.max(2, Math.round(ancho / 420)), letra = Math.max(13, Math.round(ancho / 62));
    const partes = [];
    for (const o of lista) {
        const color = COLOR[grupoDe(o)] || OTRO;
        const poligonos = (Array.isArray(o.silueta) ? o.silueta : []).map((p) => (Array.isArray(p) ? p : []).map((q) => [n(q && q[0]), n(q && q[1])]).filter((q) => q[0] != null && q[1] != null)).filter((p) => p.length >= 3);
        let x0, y0;
        if (poligonos.length) {
            for (const p of poligonos) partes.push(`<polygon points="${p.map(([x, y]) => `${(x * ancho).toFixed(1)},${(y * alto).toFixed(1)}`).join(" ")}" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="${trazo}" stroke-linejoin="round"/>`);
            const todos = poligonos.flat(); x0 = Math.min(...todos.map((q) => q[0])) * ancho; y0 = Math.min(...todos.map((q) => q[1])) * alto;
        } else {
            const [a, b, c, d] = o.caja.map(n); const x = Math.min(a, c) * ancho, y = Math.min(b, d) * alto, w = Math.abs(c - a) * ancho, h = Math.abs(d - b) * alto;
            if (w < 2 || h < 2) continue;
            partes.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${trazo * 2}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="${trazo}"/>`);
            x0 = x; y0 = y;
        }
        const rotulo = `${o.nombre || o.clase || "Objeto"}${o.confianza != null ? ` ${Math.round(o.confianza * 100)}%` : ""}`.slice(0, 28);
        const w = Math.round(rotulo.length * letra * 0.68 + letra * 0.8), h = Math.round(letra * 1.5);
        const lx = Math.max(0, Math.min(ancho - w, x0)), ly = y0 - h - 2 >= 0 ? y0 - h - 2 : y0 + 2;
        partes.push(`<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${w}" height="${h}" rx="${Math.round(h / 4)}" fill="${color}"/>`);
        partes.push(`<text x="${(lx + letra * 0.4).toFixed(1)}" y="${(ly + h * 0.72).toFixed(1)}" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${letra}" fill="#0b0b0f">${xml(rotulo)}</text>`);
    }
    if (!partes.length) return null;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}">${partes.join("")}</svg>`;
}

module.exports = { svgDeObjetos, dibujables, grupoDe, MAX_OBJETOS, CONFIANZA_MIN };
