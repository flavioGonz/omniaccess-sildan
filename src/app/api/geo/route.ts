import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/**
 * Direcciones ↔ coordenadas, para ubicar a un cliente en el mapa (1/12).
 *  GET ?q=Av. Italia 1234, Montevideo   → hasta 6 lugares que coinciden.
 *  GET ?lat=-34.9&lng=-56.1             → la dirección de ese punto.
 * Pregunta a Nominatim (OpenStreetMap) desde el servidor: así el navegador no depende de un
 * tercero y se respeta su límite de uso (una consulta por segundo, con memoria de lo ya pedido).
 */
const BASE = "https://nominatim.openstreetmap.org";
const CABECERAS = { "User-Agent": process.env.GEO_USER_AGENT || "OmniAccess/1.0", "Accept-Language": "es" };
const memoria = new Map<string, { al: number; dato: any }>();
let ultimo = 0;

async function pedir(url: string) {
    const previo = memoria.get(url);
    if (previo && Date.now() - previo.al < 24 * 3600_000) return previo.dato;
    const falta = 1100 - (Date.now() - ultimo); if (falta > 0) await new Promise((r) => setTimeout(r, falta));
    ultimo = Date.now();
    const r = await fetch(url, { headers: CABECERAS, signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const dato = await r.json();
    memoria.set(url, { al: Date.now(), dato }); if (memoria.size > 400) memoria.delete(memoria.keys().next().value as string);
    return dato;
}
/** Una dirección corta y legible: calle y número, barrio o localidad, departamento. */
function corta(a: any, entera: string) {
    if (!a) return entera;
    const calle = [a.road || a.pedestrian || a.path, a.house_number].filter(Boolean).join(" ");
    const zona = a.neighbourhood || a.suburb || a.village || a.town || a.city_district;
    const ciudad = a.city || a.town || a.village || a.municipality;
    const partes = [calle, zona, ciudad !== zona ? ciudad : null, a.state].filter(Boolean);
    return partes.length >= 2 ? [...new Set(partes)].join(", ") : entera;
}

export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const p = req.nextUrl.searchParams;
    try {
        const lat = Number(p.get("lat")), lng = Number(p.get("lng"));
        if (p.get("lat") && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
            const j = await pedir(`${BASE}/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`);
            return NextResponse.json({ direccion: j?.display_name ? corta(j.address, j.display_name) : null });
        }
        const q = String(p.get("q") || "").trim().slice(0, 160);
        if (q.length < 4) return NextResponse.json({ lugares: [] });
        const j = await pedir(`${BASE}/search?format=jsonv2&addressdetails=1&limit=6&countrycodes=uy,br,ar&q=${encodeURIComponent(q)}`);
        const lugares = (Array.isArray(j) ? j : []).map((x: any) => ({ nombre: corta(x.address, x.display_name), entera: x.display_name as string, lat: Number(x.lat), lng: Number(x.lon) })).filter((x: any) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
        return NextResponse.json({ lugares });
    } catch { return NextResponse.json({ error: "El buscador de direcciones no contestó. Se puede marcar el punto a mano en el mapa." }, { status: 502 }); }
}
