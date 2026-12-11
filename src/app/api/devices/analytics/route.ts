/**
 * /api/devices/analytics?deviceId=...
 *
 *  GET  → { support, lineas: { max, reglas[] }, zonas: { max, reglas[] }, limites, edita, line, field }
 *         `lineas` / `zonas`: TODAS las reglas de la cámara (Hikvision trae hasta 4 de cada una),
 *         con su id, si está prendida, su geometría y sus ajustes (lib/analitica-xml.ts).
 *         `line` / `field`: la primera regla prendida, para las pantallas que dibujan una sola.
 *
 *  POST → { lineas?: CambioRegla[], zonas?: CambioRegla[], lineasActivas?: boolean, zonasActivas?: boolean }
 *         Cada cambio nombra su id y dice qué cambia (geometría, sentido, sensibilidad, objetivo,
 *         tiempo) o `borrar`. `…Activas` prende o apaga todas las de un tipo (la cámara no deja
 *         apagar una sola: ver lib/analitica-xml.ts). Se escribe todo un tipo en un solo PUT, se vuelve a leer la
 *         cámara y se devuelven las `diferencias` entre lo pedido y lo guardado: vacío = quedó así.
 *         Corre en segundo plano y contesta { enCurso: true }; el resultado, en GET …&estado=1.
 *       → { kind:"line"|"field", enabled, points, direction }  (forma vieja: la primera regla)
 *
 * Coordenadas 0–1000 origen abajo-izquierda (la pantalla invierte Y).
 *
 * 23/10, Nico: «no puedo eliminar analíticas creadas… intentá tener varias líneas y zonas por
 * dispositivo… que se guarde perfecto». La forma vieja veía una sola línea y una sola zona,
 * prendía la raíz y no el elemento, y no sabía borrar.
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSmartSupport, leerTodas, escribirTodas, writeLine, writeField } from "@/lib/isapi-analytics";
import { writeDahuaField, writeDahuaLine, leerReglasDahua, escribirReglaDahua, conexionDahua } from "@/lib/dahua-ivs";
import { ZONA_MAX, ZONA_MIN, type CambioRegla, type ReglaCam } from "@/lib/analitica-xml";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/** La escritura en curso (o la última) de cada equipo. En globalThis para que sobreviva al recompilar en desarrollo. */
type Trabajo = { estado: "aplicando" | "listo" | "error"; desde: number; hasta?: number; diferencias?: string[]; error?: string };
const TRABAJOS: Map<string, Trabajo> = ((globalThis as any).__analiticaTrabajos ||= new Map());

async function load(id: string) {
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, ip: true, username: true, password: true, authType: true, httpPort: true } });
    return d ? { ...d, authType: d.authType || "DIGEST" } : null;
}

const primera = (reglas: ReglaCam[] | undefined) => {
    const r = reglas?.find((x) => x.enabled) || reglas?.find((x) => !x.vacia);
    return { enabled: !!r?.enabled, points: r?.points || [], direction: r?.direction };
};

/** Un equipo Dahua (canal de grabador o cámara suelta, con dirección o por P2P): TODAS sus líneas y zonas. No se crean ni se borran desde acá. */
async function dahua(dh: NonNullable<Awaited<ReturnType<typeof conexionDahua>>>) {
    const r = await leerReglasDahua(dh.conn, dh.ch);
    const regla = (x: (typeof r.lineas)[number]): ReglaCam => ({
        id: x.id, tipo: x.tipo, enabled: x.enabled, vacia: x.points.length < (x.tipo === "linea" ? 2 : 3), points: x.points,
        sensibilidad: null, objetivo: null, ...(x.tipo === "linea" ? { direction: x.direction } : {}),
    });
    const lineas = r.lineas.length ? { max: r.lineas.length, reglas: r.lineas.map(regla) } : null;
    const zonas = r.zonas.length ? { max: r.zonas.length, reglas: r.zonas.map(regla) } : null;
    return { lineas, zonas, support: { line: r.lineas.length > 0, field: r.zonas.length > 0 }, via: r.via };
}

export async function GET(req: NextRequest) {
    const id = req.nextUrl.searchParams.get("deviceId");
    // Cómo va la última escritura de este equipo (ver POST).
    if (id && req.nextUrl.searchParams.get("estado")) {
        const t = TRABAJOS.get(id);
        return NextResponse.json({ ok: true, ...(t || { estado: "libre" }), segundos: t ? Math.round(((t.hasta || Date.now()) - t.desde) / 1000) : 0 }, { headers: SIN_CACHE });
    }
    const ch = parseInt(req.nextUrl.searchParams.get("ch") || "1") || 1;
    if (!id) return NextResponse.json({ ok: false, error: "deviceId requerido" }, { status: 400 });
    const d = await load(id);
    if (!d) return NextResponse.json({ ok: false, error: "device no existe" }, { status: 404 });
    const limites = { zonaMin: ZONA_MIN, zonaMax: ZONA_MAX };
    const camD = await conexionDahua(id);
    if (camD) {
        try {
            const r = await dahua(camD);
            return NextResponse.json({
                ok: true, marca: "dahua", support: r.support, lineas: r.lineas, zonas: r.zonas, limites,
                edita: { varias: false, borrar: false, ajustes: false, motivo: "Equipo Dahua: se edita cada línea y cada zona que ya tiene. Agregar o quitar una, desde el propio equipo." },
                line: { ...primera(r.lineas?.reglas), supported: r.support.line }, field: { ...primera(r.zonas?.reglas), supported: r.support.field },
            }, { headers: SIN_CACHE });
        } catch (e: any) { return NextResponse.json({ ok: false, error: e?.message || "Dahua IVS error" }, { status: 502 }); }
    }
    try {
        const support = await getSmartSupport(d as any);
        const lineas = support.line ? await leerTodas(d as any, "linea", ch).catch(() => null) : null;
        const zonas = support.field ? await leerTodas(d as any, "zona", ch).catch(() => null) : null;
        const sinXml = (l: typeof lineas) => (l ? { max: l.max, raiz: l.raiz, reglas: l.reglas } : null);
        return NextResponse.json({
            ok: true, marca: "hikvision", support: { line: !!lineas, field: !!zonas }, lineas: sinXml(lineas), zonas: sinXml(zonas), limites,
            edita: { varias: true, borrar: true, ajustes: true },
            line: { ...primera(lineas?.reglas), supported: !!lineas }, field: { ...primera(zonas?.reglas), supported: !!zonas },
        }, { headers: SIN_CACHE });
    } catch (e: any) {
        return NextResponse.json({ ok: false, error: e?.message || "ISAPI error" }, { status: 502 });
    }
}

export async function POST(req: NextRequest) {
    const id = req.nextUrl.searchParams.get("deviceId");
    const ch = parseInt(req.nextUrl.searchParams.get("ch") || "1") || 1;
    if (!id) return NextResponse.json({ ok: false, error: "deviceId requerido" }, { status: 400 });
    const d = await load(id);
    if (!d) return NextResponse.json({ ok: false, error: "device no existe" }, { status: 404 });
    const body = await req.json().catch(() => ({}));
    const camP = await conexionDahua(id);
    const esDahua = !!camP;

    // ── Forma nueva: listas de cambios por tipo ──
    if (Array.isArray(body.lineas) || Array.isArray(body.zonas) || typeof body.lineasActivas === "boolean" || typeof body.zonasActivas === "boolean") {
        const activa = (v: unknown) => (typeof v === "boolean" ? v : undefined);
        const lineas: CambioRegla[] = Array.isArray(body.lineas) ? body.lineas : [];
        const zonas: CambioRegla[] = Array.isArray(body.zonas) ? body.zonas : [];
        if (esDahua) {
            try {
                if ([...lineas, ...zonas].some((c) => c.borrar)) return NextResponse.json({ ok: false, error: "En un equipo Dahua las reglas se quitan desde el propio equipo." }, { status: 400 });
                for (const c of lineas) if (c.points) await escribirReglaDahua(camP!.conn, camP!.ch, "linea", c.id, c.points, c.direction);
                for (const c of zonas) if (c.points) await escribirReglaDahua(camP!.conn, camP!.ch, "zona", c.id, c.points);
                return NextResponse.json({ ok: true, diferencias: [] });
            } catch (e: any) { return NextResponse.json({ ok: false, error: e?.message || "Dahua IVS write error" }, { status: 502 }); }
        }
        // En segundo plano: la cámara tarda (deja de contestar 30–50 s después de cada cambio y hay que
        // esperar a verlo aplicado), y un pedido de un minuto o dos lo corta el proxy. La pantalla
        // consulta `?deviceId=…&estado=1` hasta que termina.
        const previo = TRABAJOS.get(id);
        if (previo?.estado === "aplicando" && Date.now() - previo.desde < 5 * 60_000) return NextResponse.json({ ok: false, error: "La cámara todavía está aplicando el cambio anterior: esperá a que termine." }, { status: 409 });
        const trabajo: Trabajo = { estado: "aplicando", desde: Date.now() };
        TRABAJOS.set(id, trabajo);
        void (async () => {
            try {
                // De a un tipo: si la línea falla, la zona no se toca (y se dice cuál falló).
                const rl = await escribirTodas(d as any, "linea", lineas, ch, activa(body.lineasActivas)).catch((e) => { throw new Error(`Líneas: ${e?.message || e}`); });
                const rz = await escribirTodas(d as any, "zona", zonas, ch, activa(body.zonasActivas)).catch((e) => { throw new Error(`Zonas: ${e?.message || e}`); });
                Object.assign(trabajo, { estado: "listo", diferencias: [...rl.diferencias, ...rz.diferencias], hasta: Date.now() });
            } catch (e: any) {
                Object.assign(trabajo, { estado: "error", error: e?.message || "ISAPI PUT error", hasta: Date.now() });
            }
        })();
        return NextResponse.json({ ok: true, enCurso: true });
    }

    // ── Forma vieja: una línea / una zona ──
    const { kind, enabled, points, direction } = body as { kind: "line" | "field"; enabled: boolean; points: { x: number; y: number }[]; direction?: string };
    if (kind !== "line" && kind !== "field") return NextResponse.json({ ok: false, error: "kind inválido" }, { status: 400 });
    const apagar = enabled === false;
    if (!apagar && (!Array.isArray(points) || points.length < 2)) return NextResponse.json({ ok: false, error: "puntos insuficientes" }, { status: 400 });
    if (esDahua) {
        try {
            const conn = camP!.conn;
            if (apagar) return NextResponse.json({ ok: false, error: "En canales de un NVR Dahua la regla se quita desde el NVR." }, { status: 400 });
            if (kind === "line") await writeDahuaLine(conn, camP!.ch, points as any, direction);
            else await writeDahuaField(conn, camP!.ch, points as any);
            return NextResponse.json({ ok: true });
        } catch (e: any) { return NextResponse.json({ ok: false, error: e?.message || "Dahua IVS write error" }, { status: 502 }); }
    }
    try {
        if (kind === "line") await writeLine(d as any, ch, { enabled: !apagar, points: apagar ? [] : points, direction });
        else await writeField(d as any, ch, { enabled: !apagar, points: apagar ? [] : points });
        return NextResponse.json({ ok: true });
    } catch (e: any) {
        return NextResponse.json({ ok: false, error: e?.message || "ISAPI PUT error" }, { status: 502 });
    }
}
