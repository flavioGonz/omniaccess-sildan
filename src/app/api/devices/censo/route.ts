/**
 * El censo del parque (3/12, lib/censo-equipo.ts).
 *
 *   GET  → lo que se sabe de cada equipo: su número, si acepta la clave guardada, lo que se leyó
 *          de él y cómo conviene catalogarlo. No le pregunta nada a ningún equipo.
 *   POST { ids: string[], forzar?: boolean }
 *        → les pregunta AHORA a esos equipos (hasta 8 por pedido: la pantalla manda tandas y va
 *          mostrando el avance). Sólo lecturas, y un solo intento con clave por equipo.
 *   POST { accion: "probar-claves", ids: string[], claves?: string[] }
 *        → en esos equipos (hasta 3 por pedido) prueba las claves que ya usa el parque, más las de
 *          `claves`, de a una y mirando el contador del equipo para no bloquearlo; si una entra, la
 *          deja guardada en la ficha (lib/censo-equipo-servidor). `claves` no se registra ni se
 *          devuelve: sólo se usa para probar.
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
import { censarVarios, escribirNumero, probarClavesVarios, clavesDelParque, type EscrituraNumero } from "@/lib/censo-equipo-servidor";
import { propuestaDeModo, type Leido } from "@/lib/censo-equipo";
import { esModoIntrusion } from "@/lib/modo-camara";
import { vistaDe } from "@/lib/vista-equipo";
import { cabeEnElEquipo } from "@/lib/numero-equipo";
import { esSoloLectura } from "@/lib/solo-lectura";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POR_TANDA = 8;
/** Probar claves habla varias veces con cada equipo: menos por tanda que una lectura simple. */
const POR_TANDA_CLAVES = 3;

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
    // Cuántas claves distintas hay para probar en el parque (sólo el total, nunca las claves).
    const clavesParque = (await clavesDelParque().catch(() => [])).length;
    return NextResponse.json({ ok: true, equipos: await filas(), porTanda: POR_TANDA, porTandaClaves: POR_TANDA_CLAVES, clavesParque });
}

export async function POST(req: NextRequest) {
    const q = await quien();
    if (q instanceof NextResponse) return q;
    const b = await req.json().catch(() => ({}));

    if (b?.accion === "probar-claves") {
        const ids: string[] = Array.isArray(b?.ids) ? b.ids.map(String).slice(0, POR_TANDA_CLAVES) : [];
        if (!ids.length) return NextResponse.json({ ok: false, error: "Faltan los equipos." }, { status: 400 });
        // Las del parque (las más usadas primero) y, delante, las que cargó quien administra.
        const extra: string[] = Array.isArray(b?.claves) ? b.claves.map((x: unknown) => String(x)).filter(Boolean).slice(0, 50) : [];
        const candidatas = [...extra, ...(await clavesDelParque())];
        if (!candidatas.length) return NextResponse.json({ ok: false, error: "No hay ninguna clave para probar: el parque no tiene claves confirmadas y no cargaste ninguna." }, { status: 400 });
        const res = await probarClavesVarios(ids, candidatas, { de: POR_TANDA_CLAVES });
        const nombres = new Map((await prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
        for (const f of res) {
            if (f.claveRecuperada) await prisma.accionSistema.create({ data: { quien: q.nombre, accion: "equipos.clave-recuperada", objetivo: nombres.get(f.id) || f.id, ok: true, detalle: `se encontró y guardó la clave entre las del parque (probó ${f.probadas})` } }).catch(() => { });
        }
        const recuperadas = res.filter((f) => f.claveRecuperada).length;
        const todas = await filas();
        return NextResponse.json({ ok: true, recuperadas, hechas: res.map((f) => ({ id: f.id, estado: f.estado, claveRecuperada: !!f.claveRecuperada, probadas: f.probadas ?? 0 })), equipos: todas.filter((f) => ids.includes(f.id)) });
    }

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
