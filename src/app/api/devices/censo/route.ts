/**
 * El censo del parque (3/12, lib/censo-equipo.ts).
 *
 *   GET  → lo que se sabe de cada equipo: su número, si acepta la clave guardada, lo que se leyó
 *          de él y cómo conviene catalogarlo. No le pregunta nada a ningún equipo.
 *   POST { ids: string[], forzar?: boolean }
 *        → les pregunta AHORA a esos equipos (hasta 8 por pedido: la pantalla manda tandas y va
 *          mostrando el avance). Sólo lecturas, y un solo intento con clave por equipo.
 *   PUT  { accion: "numero", ids: string[] }
 *        → escribe el número de inventario en esos equipos, como su «N.º de dispositivo».
 *   PUT  { accion: "catalogar", cambios: { id, modo }[] }
 *        → guarda el modo de esas cámaras (intrusión o sólo video). No toca las cámaras.
 *
 * Quién puede: todo pide «Editar dispositivos». Saber qué equipo rechaza su clave, preguntarles
 * con las claves guardadas y cambiarles un dato es de quien administra el parque; a quien sólo
 * mira Dispositivos el cajón no se le ofrece. Las escrituras quedan en Auditoría.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";
import { prisma } from "@/lib/prisma";
import { asegurarNumeros } from "@/lib/numero-equipo-db";
import { censarVarios, escribirNumero, type EscrituraNumero } from "@/lib/censo-equipo-servidor";
import { propuestaDeModo, type Leido } from "@/lib/censo-equipo";
import { esModoIntrusion } from "@/lib/modo-camara";
import { vistaDe } from "@/lib/vista-equipo";
import { cabeEnElEquipo } from "@/lib/numero-equipo";
import { esSoloLectura } from "@/lib/solo-lectura";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POR_TANDA = 8;

async function quien(): Promise<{ nombre: string } | NextResponse> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- la sesión es el JWT crudo
    const s: any = await getSession().catch(() => null);
    if (!s) return NextResponse.json({ ok: false, error: "Hace falta iniciar sesión." }, { status: 401 });
    if (!permisosDeSesion(s).includes("dispositivos.editar")) return NextResponse.json({ ok: false, error: "Hace falta el permiso Editar dispositivos.", permiso: ["dispositivos.editar"] }, { status: 403 });
    return { nombre: String(s?.name || s?.sub || "panel") };
}

/** Las filas del censo: lo guardado de cada equipo y lo que se propone. Sin claves ni usuarios. */
async function filas() {
    await asegurarNumeros().catch(() => 0);
    const ds = await prisma.device.findMany({
        select: { id: true, numero: true, name: true, deviceType: true, brand: true, deviceModel: true, ip: true, trackAcceso: true, intrusionModo: true, password: true, claveEstado: true, claveVista: true, censo: true },
        orderBy: { numero: "asc" },
    });
    return ds.map((d) => {
        const leido = (d.censo as Leido | null) ?? null;
        const tipo = String(d.deviceType);
        return {
            id: d.id, numero: d.numero, nombre: d.name, tipo, grupo: vistaDe({ deviceType: tipo, trackAcceso: d.trackAcceso, intrusionModo: d.intrusionModo }),
            marca: String(d.brand), modelo: d.deviceModel, ip: d.ip, modo: d.intrusionModo, tieneClave: !!d.password,
            estado: d.claveEstado, vistoEl: d.claveVista ? d.claveVista.toISOString() : null, leido,
            propuesta: d.claveEstado === "ok" ? propuestaDeModo(tipo, d.intrusionModo, leido?.analiticas) : null,
            /** Se le puede escribir el número: Hikvision, aceptó la clave, el número entra y no es de sólo lectura. */
            numeroEscribible: String(d.brand) === "HIKVISION" && d.claveEstado === "ok" && cabeEnElEquipo(d.numero) && !esSoloLectura(d.ip),
        };
    });
}

export async function GET() {
    const q = await quien();
    if (q instanceof NextResponse) return q;
    return NextResponse.json({ ok: true, equipos: await filas(), porTanda: POR_TANDA });
}

export async function POST(req: NextRequest) {
    const q = await quien();
    if (q instanceof NextResponse) return q;
    const b = await req.json().catch(() => ({}));
    const ids: string[] = Array.isArray(b?.ids) ? b.ids.map(String).slice(0, POR_TANDA) : [];
    if (!ids.length) return NextResponse.json({ ok: false, error: "Faltan los equipos." }, { status: 400 });
    const hechas = await censarVarios(ids, { forzar: b?.forzar === true });
    const todas = await filas();
    return NextResponse.json({ ok: true, hechas: hechas.map((f) => ({ id: f.id, estado: f.estado, sinProbar: !!f.sinProbar })), equipos: todas.filter((f) => ids.includes(f.id)) });
}

export async function PUT(req: NextRequest) {
    const q = await quien();
    if (q instanceof NextResponse) return q;
    const b = await req.json().catch(() => ({}));

    if (b?.accion === "numero") {
        const ids: string[] = Array.isArray(b?.ids) ? b.ids.map(String).slice(0, POR_TANDA) : [];
        if (!ids.length) return NextResponse.json({ ok: false, error: "Faltan los equipos." }, { status: 400 });
        // De a uno: es una escritura, y un fallo no tiene que tapar a los demás.
        const res: EscrituraNumero[] = [];
        for (const id of ids) res.push(await escribirNumero(id));
        const nombres = new Map((await prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
        for (const r of res) {
            await prisma.accionSistema.create({ data: { quien: q.nombre, accion: "equipos.numero", objetivo: nombres.get(r.id) || r.id, ok: r.ok, detalle: r.ok ? `N.º de dispositivo ${r.numero} escrito en el equipo` : `no se escribió el ${r.numero ?? "—"}: ${r.error}` } }).catch(() => { });
        }
        return NextResponse.json({ ok: true, resultados: res, equipos: (await filas()).filter((f) => ids.includes(f.id)) });
    }

    if (b?.accion === "catalogar") {
        const cambios: { id: string; modo: string }[] = Array.isArray(b?.cambios) ? b.cambios.slice(0, 300) : [];
        const validos = cambios.filter((c) => c && typeof c.id === "string" && esModoIntrusion(c.modo));
        if (!validos.length) return NextResponse.json({ ok: false, error: "No hay cambios para guardar." }, { status: 400 });
        const ds = await prisma.device.findMany({ where: { id: { in: validos.map((c) => c.id) }, deviceType: "CAMERA" }, select: { id: true, name: true, intrusionModo: true } });
        const de = new Map(ds.map((d) => [d.id, d]));
        let hechos = 0;
        for (const c of validos) {
            const d = de.get(c.id);
            if (!d || d.intrusionModo === c.modo) continue;
            /* Sólo el modo. A propósito NO pasa por aplicarModoCamara: ése, al poner «Sólo video»,
               además prende el análisis de OmniVision en la cámara, y catalogar cincuenta de una vez
               le pondría cincuenta cámaras a un motor que anda cómodo con treinta. */
            await prisma.device.update({ where: { id: c.id }, data: { intrusionModo: c.modo } });
            await prisma.accionSistema.create({ data: { quien: q.nombre, accion: "equipos.catalogar", objetivo: d.name, ok: true, detalle: `modo: ${d.intrusionModo || "sin elegir"} → ${c.modo}` } }).catch(() => { });
            hechos++;
        }
        return NextResponse.json({ ok: true, hechos, equipos: await filas() });
    }

    return NextResponse.json({ ok: false, error: "Acción desconocida." }, { status: 400 });
}
