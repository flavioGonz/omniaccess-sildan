/**
 * /api/devices/lpr-geometria?deviceId=…  — carriles, zonas de captura y líneas de cruce de la
 * lectura de OmniVision (26/11, lib-geometria-lpr.js).
 *
 *  GET → { ok, geometria, roi, linea, puntos }
 *        `puntos`: dónde cayeron las chapas leídas en las últimas 48 h (centro del recuadro), para
 *        dibujar los carriles encima de donde de verdad pasan los autos. `roi` y `linea`: la zona
 *        y la línea del calibrador de lectura, para que se vea con qué conviven.
 *  PUT { geometria } → la guarda normalizada. El worker la toma en el minuto (sin reiniciar).
 *
 * LA LECTORA DE LA CÁMARA (ANPR, 30/11). El mismo dibujo vale para una cámara que lee con su propia
 * lectora (lib-geometria-anpr.js): se guarda en el mismo campo y, en prueba, el servidor de avisos
 * anota en cada evento qué elemento tomó la lectura. Para esas cámaras:
 *  · `puntos` sale de los eventos (el recuadro que mandó la cámara), no de los avistamientos;
 *  · POST { geometria } → { ok, lecturas, prueba }: qué habría dicho ESE dibujo —guardado o no— de
 *    las lecturas de las últimas 48 h. No guarda nada. Es lo que muestra «Con este dibujo».
 * Nada de esto le escribe ni le pregunta a la cámara.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const geo = require("../../../../../lib-geometria-lpr.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const anpr = require("../../../../../lib-geometria-anpr.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { sinLectura } = require("../../../../../lib-decision-lpr.js");

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };
const VENTANA_MS = 48 * 3600_000, MAX_PUNTOS = 500;

const json = <T,>(s: string | null | undefined): T | null => { try { return s ? JSON.parse(s) as T : null; } catch { return null; } };

type Caja = { x: number; y: number; w: number; h: number; s?: number | null };
/**
 * Un punto de lectura para el calibrador: dónde cayó la chapa y, para poder mirar qué tan bien se
 * leyó (4/12, pedido de Nico), qué chapa, con qué confianza (0–100), en cuántos cuadros de la ráfaga
 * y de qué ancho entró la matrícula (fracción del cuadro: una chapa grande se lee mejor que una
 * chiquita). Lo que no se sabe queda en null.
 */
type Punto = { x: number; y: number; quieto: boolean; plate: string | null; conf: number | null; reads: number | null; w: number };
const pct = (n: number) => +n.toFixed(4);

/**
 * Las lecturas de la lectora de una cámara en las últimas 48 h, con dónde estaba la matrícula: los
 * recuadros guardados en el porqué (con los de los avisos repetidos) o, en los eventos anteriores a
 * eso, el «PlateRect: x/y/w/h» que ya quedaba en `details`.
 */
async function lecturasDeLectora(deviceId: string): Promise<{ cajas: Caja[]; quieto: boolean; plate: string | null; conf: number | null; reads: number | null }[]> {
    const filas = await prisma.accessEvent.findMany({
        where: { deviceId, accessType: "PLATE", timestamp: { gte: new Date(Date.now() - VENTANA_MS) }, details: { contains: "PlateRect:" } },
        select: { details: true, porque: true, plateDetected: true }, orderBy: { timestamp: "desc" }, take: MAX_PUNTOS,
    });
    const salida: { cajas: Caja[]; quieto: boolean; plate: string | null; conf: number | null; reads: number | null }[] = [];
    for (const f of filas) {
        const p = f.porque as { geometria?: { cajas?: Caja[] }; lectura?: { confianza?: number; lecturas?: number } } | null;
        let cajas: Caja[] = anpr.cajasDe(p?.geometria);
        if (!cajas.length) {
            const m = String(f.details || "").match(/PlateRect:\s*(\d+)\/(\d+)\/(\d+)\/(\d+)/);
            const c = m ? anpr.cajaDeCamara({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }) : null;
            if (c) cajas = [c];
        }
        if (cajas.length) salida.push({
            cajas, quieto: /Quieto:/.test(String(f.details || "")),
            // Lo que escribe una lectora cuando no leyó («NO_LEIDA», «unknown») no es una matrícula.
            plate: sinLectura(f.plateDetected) ? null : f.plateDetected,
            conf: typeof p?.lectura?.confianza === "number" ? Math.round(p.lectura.confianza) : null,
            reads: typeof p?.lectura?.lecturas === "number" ? p.lectura.lecturas : null,
        });
    }
    return salida;
}

export async function GET(req: NextRequest) {
    if (!(await getSession())) return NextResponse.json({ ok: false, error: "Hace falta una sesión del panel." }, { status: 401 });
    const id = req.nextUrl.searchParams.get("deviceId") || "";
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, deviceType: true, lprGeometria: true, trackRoi: true, trackLine: true, trackTrigger: true } });
    if (!d) return NextResponse.json({ ok: false, error: "El equipo no existe." }, { status: 404 });
    if (d.deviceType === "LPR_CAMERA") {
        const lecturas = await lecturasDeLectora(id);
        return NextResponse.json({
            ok: true, lectora: true,
            geometria: geo.normalizar(json(d.lprGeometria)) || { v: 1, activa: true, rebote: geo.REBOTE_DEF, carriles: [], zonas: [], lineas: [] },
            guardada: !!d.lprGeometria, roi: null, linea: null,
            puntos: lecturas.map((l): Punto => ({ x: pct(l.cajas[0].x + l.cajas[0].w / 2), y: pct(l.cajas[0].y + l.cajas[0].h / 2), quieto: l.quieto, plate: l.plate, conf: l.conf, reads: l.reads, w: pct(l.cajas[0].w) })),
        }, { headers: SIN_CACHE });
    }
    const roi = json<{ x: number; y: number; w: number; h: number }>(d.trackRoi);
    const filas = await prisma.plateSighting.findMany({
        where: { deviceId: id, timestamp: { gte: new Date(Date.now() - VENTANA_MS) }, bbox: { not: null } },
        select: { bbox: true, estado: true, plate: true, confidence: true, reads: true }, orderBy: { timestamp: "desc" }, take: MAX_PUNTOS,
    });
    const puntos = filas.map((f): Punto | null => {
        const b = json<{ x: number; y: number; w: number; h: number; ar?: number }>(f.bbox);
        if (!b || !Number.isFinite(b.x)) return null;
        const r = geo.aCuadroEntero(b, roi);
        return { x: pct(r.x + r.w / 2), y: pct(r.y + r.h / 2), quieto: f.estado !== "PASO",
            plate: f.plate || null, conf: typeof f.confidence === "number" ? Math.round(f.confidence * 100) : null, reads: f.reads ?? null, w: pct(r.w) };
    }).filter(Boolean);
    return NextResponse.json({
        ok: true,
        geometria: geo.normalizar(json(d.lprGeometria)) || { v: 1, activa: true, rebote: geo.REBOTE_DEF, carriles: [], zonas: [], lineas: [] },
        guardada: !!d.lprGeometria,
        roi, linea: d.trackTrigger === "linea" ? json(d.trackLine) : null, puntos,
    }, { headers: SIN_CACHE });
}

export async function PUT(req: NextRequest) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- la sesión es el JWT crudo
    const s: any = await getSession();
    if (!s) return NextResponse.json({ ok: false, error: "Hace falta una sesión del panel." }, { status: 401 });
    const { permisosDeSesion } = await import("@/lib/permisos");
    if (!permisosDeSesion(s).includes("dispositivos.editar")) return NextResponse.json({ ok: false, error: "Hace falta el permiso Editar dispositivos." }, { status: 403 });
    const id = req.nextUrl.searchParams.get("deviceId") || "";
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!d) return NextResponse.json({ ok: false, error: "El equipo no existe." }, { status: 404 });
    const b = await req.json().catch(() => ({}));
    const g = geo.normalizar(b?.geometria);
    if (!g) return NextResponse.json({ ok: false, error: "La geometría no es válida." }, { status: 400 });
    const vacia = !g.carriles.length && !g.zonas.length && !g.lineas.length;
    await prisma.device.update({ where: { id }, data: { lprGeometria: vacia ? null : JSON.stringify(g) } });
    await prisma.accionSistema.create({ data: { quien: String(s.name || s.sub || "panel"), accion: "equipos.lpr-geometria", objetivo: d.name, ok: true,
        detalle: vacia ? "sin geometría: vuelve la compuerta de siempre" : `${g.activa ? "activa" : "apagada"} · ${g.carriles.length} carriles · ${g.zonas.length} zonas · ${g.lineas.length} líneas · rebote ${g.rebote} s` } }).catch(() => { });
    return NextResponse.json({ ok: true, geometria: g, guardada: !vacia }, { headers: SIN_CACHE });
}

/** Probar un dibujo —guardado o no— contra las lecturas de la lectora de la cámara. No guarda nada. */
export async function POST(req: NextRequest) {
    if (!(await getSession())) return NextResponse.json({ ok: false, error: "Hace falta una sesión del panel." }, { status: 401 });
    const id = req.nextUrl.searchParams.get("deviceId") || "";
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, deviceType: true } });
    if (!d) return NextResponse.json({ ok: false, error: "El equipo no existe." }, { status: 404 });
    if (d.deviceType !== "LPR_CAMERA") return NextResponse.json({ ok: false, error: "La prueba del dibujo es para las cámaras que leen con su propia lectora." }, { status: 400 });
    const b = await req.json().catch(() => ({}));
    // La misma lectura que hace el servidor de avisos: apagada o vacía, no hay nada que probar.
    const g = geo.leerGeometria(geo.normalizar(b?.geometria));
    const lecturas = await lecturasDeLectora(id);
    return NextResponse.json({ ok: true, lecturas: lecturas.length, prueba: g ? anpr.probar(g, lecturas) : null }, { headers: SIN_CACHE });
}
