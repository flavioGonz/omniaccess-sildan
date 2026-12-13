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

/** Las piezas SVG de los objetos de OmniVision: su silueta —o su recuadro si no tiene— y su nombre. */
function piezasDeObjetos(objetos, ancho, alto) {
    const lista = dibujables(objetos);
    if (!lista.length || !(ancho > 0) || !(alto > 0)) return [];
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
    return partes;
}
const envolver = (partes, ancho, alto) => (partes.length ? `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}">${partes.join("")}</svg>` : null);
/** El SVG (ancho × alto en píxeles) con los objetos de OmniVision. Null si no hay nada. */
const svgDeObjetos = (objetos, ancho, alto) => envolver(piezasDeObjetos(objetos, ancho, alto), ancho, alto);

/*
 * LO QUE DISPARÓ EL EVENTO, dibujado aunque OmniVision todavía no haya mirado la foto (13/12/2026, Mauricio, con una
 * captura de Telegram: «debes dibujar la silueta de la detección, no se ven; no sé si la captura es correcta para el
 * evento notificado»). Medido ese día: la verificación tardaba 12,8 s de media y el aviso sale antes, así que casi
 * ninguna foto llevaba nada. Pero el evento del equipo YA trae qué lo disparó: la zona o la línea de la regla y, a
 * veces, el recuadro del objeto en el instante del evento (aunque en la foto, sacada después, ya no esté). Eso se
 * dibuja siempre; y encima, si están, las siluetas de OmniVision.
 *  · `dibujo`: lo que guarda el evento (dahua-events.js): { zona: [[x,y]…], linea: [[x,y]…], caja: [x1,y1,x2,y2] }, de 0 a 1.
 *  · `geometria`: la regla cargada en la cámara (Device.intrusionGeometry: line/field/lines/fields con x,y de 0 a 100);
 *    se usa si el evento no trajo dibujo. `tipo` (el del evento) decide si se dibuja la línea o la zona.
 */
const ZONA = "#ff3b5c", LINEA = "#ffb020";
const pt = (q) => (Array.isArray(q) ? [n(q[0]), n(q[1])] : q && typeof q === "object" ? [n(q.x / 100), n(q.y / 100)] : [null, null]);
const puntos = (l) => (Array.isArray(l) ? l.map(pt).filter((q) => q[0] != null && q[1] != null) : []);
function svgDeEvento({ objetos, dibujo, geometria, tipo } = {}, ancho, alto) {
    if (!(ancho > 0) || !(alto > 0)) return null;
    const trazo = Math.max(2, Math.round(ancho / 380)), letra = Math.max(13, Math.round(ancho / 62));
    const P = (l) => l.map(([x, y]) => `${(x * ancho).toFixed(1)},${(y * alto).toFixed(1)}`).join(" ");
    let zonas = [], lineas = [];
    if (dibujo && (dibujo.zona || dibujo.linea)) { zonas = [puntos(dibujo.zona)]; lineas = [puntos(dibujo.linea)]; }
    else if (geometria && typeof geometria === "object") {
        const g = geometria, esLinea = /line|cruce|tripwire/i.test(String(tipo || ""));
        const ls = (Array.isArray(g.lines) && g.lines.length ? g.lines : g.line ? [g.line] : []).map(puntos), zs = (Array.isArray(g.fields) && g.fields.length ? g.fields : g.field ? [g.field] : []).map(puntos);
        // Del evento se sabe si fue un cruce de línea o una zona: se dibuja sólo eso (si no se sabe, lo que haya).
        if (esLinea && ls.some((l) => l.length >= 2)) lineas = ls; else if (zs.some((z) => z.length >= 3)) zonas = zs; else lineas = ls;
    }
    const partes = [];
    for (const z of zonas.filter((x) => x.length >= 3)) partes.push(`<polygon points="${P(z)}" fill="${ZONA}" fill-opacity="0.13" stroke="#000" stroke-opacity="0.35" stroke-width="${trazo + 2}" stroke-linejoin="round"/>`, `<polygon points="${P(z)}" fill="none" stroke="${ZONA}" stroke-width="${trazo}" stroke-dasharray="${trazo * 5} ${trazo * 3}" stroke-linejoin="round"/>`);
    for (const l of lineas.filter((x) => x.length >= 2)) {
        partes.push(`<polyline points="${P(l)}" fill="none" stroke="#000" stroke-opacity="0.4" stroke-width="${trazo + 3}" stroke-linecap="round"/>`, `<polyline points="${P(l)}" fill="none" stroke="${LINEA}" stroke-width="${trazo + 1}" stroke-linecap="round"/>`);
        for (const [x, y] of [l[0], l[l.length - 1]]) partes.push(`<circle cx="${(x * ancho).toFixed(1)}" cy="${(y * alto).toFixed(1)}" r="${trazo * 2.2}" fill="${LINEA}" stroke="#000" stroke-opacity="0.4" stroke-width="2"/>`);
    }
    const piezasIA = piezasDeObjetos(objetos, ancho, alto);
    // El recuadro que dio la cámara en el instante del evento: sólo si OmniVision no marcó nada (si marcó, eso es más exacto).
    const c = dibujo && Array.isArray(dibujo.caja) && dibujo.caja.length === 4 ? dibujo.caja.map(n) : null;
    if (!piezasIA.length && c && c.every((v) => v != null)) {
        const x = Math.min(c[0], c[2]) * ancho, y = Math.min(c[1], c[3]) * alto, w = Math.abs(c[2] - c[0]) * ancho, h = Math.abs(c[3] - c[1]) * alto;
        if (w >= 4 && h >= 4) {
            const rot = "Detección", rw = Math.round(rot.length * letra * 0.68 + letra * 0.8), rh = Math.round(letra * 1.5), lx = Math.max(0, Math.min(ancho - rw, x)), ly = y - rh - 2 >= 0 ? y - rh - 2 : y + 2;
            partes.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${trazo * 2}" fill="${ZONA}" fill-opacity="0.12" stroke="#000" stroke-opacity="0.4" stroke-width="${trazo + 2}"/>`, `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${trazo * 2}" fill="none" stroke="${ZONA}" stroke-width="${trazo}"/>`,
                `<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${rw}" height="${rh}" rx="${Math.round(rh / 4)}" fill="${ZONA}"/>`, `<text x="${(lx + letra * 0.4).toFixed(1)}" y="${(ly + rh * 0.72).toFixed(1)}" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${letra}" fill="#0b0b0f">${rot}</text>`);
        }
    }
    return envolver([...partes, ...piezasIA], ancho, alto);
}

module.exports = { svgDeEvento, svgDeObjetos, dibujables, grupoDe, MAX_OBJETOS, CONFIANZA_MIN };
