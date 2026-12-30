import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { leerClientes } from "@/lib/bandeja";
import { leerAjusteIsup, estadoIsup } from "@/lib/hik-isup";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;
const CLAVE = "DAHUA_REGISTRO";
const CONTROL = `http://127.0.0.1:${process.env.DAHUA_REGISTRO_CONTROL || 8557}`;
const PUERTO_DEFECTO = 7000;

/**
 * El registro automático de Dahua (dahua-registro.js): el grabador llama al centro y por esa
 * conexión llegan sus eventos, sin abrir puertos en el sitio.
 *  GET  → el ajuste, cómo está el servicio y los grabadores Dahua con su ID de registro.
 *  POST { activo, puerto, equipos: { <deviceId>: <ID> } } → guarda; el servicio lo toma solo.
 */
type Ajuste = { activo: boolean; puerto: number; equipos: Record<string, string>; video: boolean };

async function leer(): Promise<Ajuste> {
    const fila = await prisma.setting.findUnique({ where: { key: CLAVE } }).catch(() => null);
    let j: any = {}; try { j = fila ? JSON.parse(fila.value) : {}; } catch { j = {}; }
    const puerto = Number(j.puerto);
    return { activo: !!j.activo, puerto: puerto >= 1024 && puerto <= 65535 ? puerto : PUERTO_DEFECTO, equipos: j.equipos && typeof j.equipos === "object" ? j.equipos : {}, video: j.video === true };
}
async function servicio(ruta = "/estado", metodo = "GET") {
    try { const r = await fetch(`${CONTROL}${ruta}`, { method: metodo, cache: "no-store", signal: AbortSignal.timeout(4000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
/** Un ID por defecto, estable, para un grabador que todavía no tiene uno. */
const idSugerido = (deviceId: string) => `OMNI-${deviceId.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase()}`;

const aseguradas: Set<string> = (globalThis as any).__p2pAseguradas ?? new Set();
(globalThis as any).__p2pAseguradas = aseguradas;

export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    const [ajuste, estado, grabadores, clientes] = await Promise.all([
        leer(), servicio(),
        // Grabadores, y las cámaras sueltas que llaman solas (7/12): las que ya tienen ID o no tienen dirección propia.
        // Las cámaras que son canales de un grabador no van: entran por su grabador.
        prisma.device.findMany({ where: { brand: "DAHUA", OR: [{ deviceType: "NVR" }, { deviceType: "CAMERA", ip: { startsWith: "p2p:" }, NOT: { ip: { contains: "#" } } }, { deviceType: "CAMERA", id: { in: Object.keys((await leer()).equipos || {}) } }] }, select: { id: true, name: true, ip: true, lastOnlinePush: true, deviceType: true }, orderBy: { name: "asc" } }).catch(() => []),
        leerClientes().catch(() => []),
    ]);
    const clienteDe = new Map<string, { id: string; nombre: string; color: string }>();
    for (const c of clientes) for (const g of c.grabadores) clienteDe.set(g, { id: c.id, nombre: c.nombre, color: c.color });
    const vivos = new Map<string, any>((estado?.equipos || []).map((e: any) => [e.deviceId, e]));
    // Una cámara suelta conectada: que tenga su vivo registrado y sus lentes de más (7/12: daba 404 hasta abrir Monitor CCTV).
    // Una vez por cámara y por conexión; no demora la respuesta.
    for (const g of grabadores) {
        const v = vivos.get(g.id);
        if ((g as any).deviceType === "CAMERA" && v?.conectado && String(g.ip || "").startsWith("p2p:")) {
            const k = `${g.id}|${v.desde}`;
            if (!aseguradas.has(k)) { aseguradas.add(k); void import("@/lib/camara-p2p").then((m) => m.asegurarCamaraP2P(g.id)).catch(() => aseguradas.delete(k)); }
        }
    }
    const host = String(req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(":")[0];
    /*
     * Las escuchas P2P (7/12, Mauricio: «podemos incorporar todos los puertos P2P»): una por protocolo.
     * La de Hikvision (ISUP) por ahora es el servicio de prueba: «está» si su puerto contesta.
     */
    const [ajIsup, estIsup] = await Promise.all([leerAjusteIsup(), estadoIsup()]);
    const idsIsup = Object.keys(ajIsup.equipos);
    const deIsup = idsIsup.length ? await prisma.device.findMany({ where: { id: { in: idsIsup }, brand: "HIKVISION" }, select: { id: true, name: true, ip: true, deviceType: true, lastOnlinePush: true }, orderBy: { name: "asc" } }) : [];
    const vivosIsup = new Map<string, any>((estIsup?.equipos || []).map((e: any) => [e.deviceId, e]));
    // Un grabador ISUP conectado: que tenga sus canales como cámaras (una vez por conexión; no demora la respuesta).
    for (const g of deIsup) {
        const v = vivosIsup.get(g.id);
        if (v?.conectado && (v.canales?.length || g.deviceType === "CAMERA")) { const k = `isup|${g.id}|${v.desde}`; if (!aseguradas.has(k)) { aseguradas.add(k); void import("@/lib/hik-isup").then((m) => m.asegurarCanalesIsup(g.id)).catch(() => aseguradas.delete(k)); } }
    }
    const escuchas = [
        { marca: "Dahua", protocolo: "Registro automático", puerto: estado?.puerto || ajuste.puerto, estado: !estado ? "caido" : !ajuste.activo ? "apagado" : estado.error ? "error" : "escuchando" },
        { marca: "Hikvision", protocolo: `ISUP 5.0 · eventos por el ${ajIsup.puertoAlarmas}${estIsup?.error ? " · " + estIsup.error : ""}`, puerto: ajIsup.puerto, estado: !estIsup ? "caido" : !ajIsup.activo ? "apagado" : estIsup.escuchando ? "escuchando" : "error" },
    ];
    /*
     * La conexión de cada equipo en los últimos 7 días (29/12): disponibilidad, cortes y el peor. Sale del historial
     * que anotan los dos registros (lib-cortes.js). `null` mientras no haya desde cuándo medir: no se inventa un 100 %.
     */
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const C = require("../../../../../lib-cortes.js");
    const ahora = Date.now();
    const [marcaCortes, cortes7] = await Promise.all([
        prisma.setting.findUnique({ where: { key: "CORTES_DESDE" } }).catch(() => null),
        prisma.corteConexion.findMany({ where: { OR: [{ fin: null }, { fin: { gte: new Date(ahora - 7 * 864e5) } }] }, select: { deviceId: true, inicio: true, fin: true } }).catch(() => []),
    ]);
    const medidoDesde = marcaCortes ? new Date(marcaCortes.value).getTime() : null;
    const cortesDe = new Map<string, { inicio: Date; fin: Date | null }[]>();
    for (const c of cortes7) { const l = cortesDe.get(c.deviceId) || []; l.push(c); cortesDe.set(c.deviceId, l); }
    const conexionDe = (id: string) => (medidoDesde ? { ...C.resumen(cortesDe.get(id) || [], Math.max(ahora - 7 * 864e5, medidoDesde), ahora), medidoDesde: new Date(medidoDesde).toISOString() } : null);
    const filasIsup = deIsup.map((g) => { const v = vivosIsup.get(g.id); return { id: g.id, nombre: g.name, idRegistro: ajIsup.equipos[g.id] || "", sugerido: "", conectado: !!v?.conectado, ip: v?.ip || null, desde: v?.desde || null, eventos: v?.eventos || 0, ultimoEvento: v?.ultimoEvento || null, suscrito: !!v?.suscrito, rechazo: false,
        ultimoContacto: v?.ultimoContacto || (g.lastOnlinePush ? g.lastOnlinePush.toISOString() : null), cortes: v?.cortes || 0, paraVideo: 0, tipo: g.deviceType === "CAMERA" ? "camara" : "grabador", soloP2P: true, marca: "Hikvision", clase: String(g.deviceType), modelo: v?.modelo || null, cliente: clienteDe.get(g.id) || null, conexion: conexionDe(g.id) }; });
    return NextResponse.json({
        ajuste, host, escuchas, servicio: estado ? { corre: true, escuchando: !!estado.escuchando, puerto: estado.puerto, error: estado.error || null, subidas: estado.subidas?.total || 0 } : { corre: false, escuchando: false, puerto: null, error: null, subidas: 0 },
        grabadores: grabadores.map((g) => { const v = vivos.get(g.id); return { id: g.id, nombre: g.name, idRegistro: ajuste.equipos[g.id] || "", sugerido: idSugerido(g.id), conectado: !!v?.conectado, ip: v?.ip || null, desde: v?.desde || null, eventos: v?.eventos || 0, ultimoEvento: v?.ultimoEvento || null, suscrito: !!v?.suscrito, rechazo: !!v?.rechazo,
            // El último contacto: el del canal si el servicio lo tiene; si no, el que quedó en la ficha del equipo.
            ultimoContacto: v?.ultimoContacto || (ajuste.equipos[g.id] && g.lastOnlinePush ? g.lastOnlinePush.toISOString() : null), cortes: v?.cortes || 0, paraVideo: v?.paraVideo || 0,
            tipo: g.deviceType === "CAMERA" ? "camara" : "grabador", soloP2P: String(g.ip || "").startsWith("p2p:"), marca: "Dahua", clase: String((g as any).deviceType || "NVR"), cliente: clienteDe.get(g.id) || null, conexion: ajuste.equipos[g.id] ? conexionDe(g.id) : null }; }).concat(filasIsup as any),
        clientes: clientes.map((c) => ({ id: c.id, nombre: c.nombre })),
        desconocidos: [...(estado?.desconocidos || []).map((d: any) => ({ ...d, marca: "Dahua" })), ...(estIsup?.desconocidos || [])],
        // Lo que hay que cargar en un equipo Hikvision. La clave del centro sólo la ve quien puede dar de alta equipos.
        isup: { puerto: ajIsup.puerto, puertoAlarmas: ajIsup.puertoAlarmas, clave: auth.role === "OPERATOR" ? null : ajIsup.clave || null },
        seguridad: { rechazadas: estado?.seguridad?.rechazadas || 0, bloqueadas: estado?.seguridad?.bloqueadas || [] },
    }, { headers: SIN_CACHE });
}

/** Vuelve a registrar en go2rtc el vivo de las cámaras de esos grabadores, por el camino que toque ahora. */
async function rearmarVivos(nvrIds: string[]) {
    try {
        const { getChannelMap } = await import("@/lib/nvr-resolve");
        const { syncLprStream } = await import("@/lib/go2rtc-sync");
        const mapa = await getChannelMap();
        const ips = Object.keys(mapa).filter((ip) => mapa[ip].nvrId && nvrIds.includes(mapa[ip].nvrId!));
        if (!ips.length) return;
        await new Promise((ok) => setTimeout(ok, 4500)); // que venza lo recordado del ajuste anterior
        const camaras = await prisma.device.findMany({ where: { ip: { in: ips } } });
        for (const c of camaras) await syncLprStream(c as any).catch(() => { });
        console.log(`[dahua-registro] vivo rearmado en ${camaras.length} cámaras`);
    } catch (e) { console.error("[dahua-registro] rearmar vivos:", (e as any)?.message); }
}

export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    if (auth.role === "OPERATOR") return forbiddenResponse("Tu usuario no puede cambiar los drivers.");
    const b = await req.json().catch(() => ({}));
    const puerto = Number(b?.puerto);
    if (!Number.isInteger(puerto) || puerto < 1024 || puerto > 65535) return NextResponse.json({ error: "El puerto tiene que ser un número entre 1024 y 65535." }, { status: 400 });
    const propios = [10000, 10001, 1984, 8554, 8555, 8556, 8557, 9000, 9001, 5432, 6379];
    if (propios.includes(puerto)) return NextResponse.json({ error: `El puerto ${puerto} ya lo usa otro servicio de OmniAccess.` }, { status: 400 });
    const validos = new Set((await prisma.device.findMany({ where: { deviceType: { in: ["NVR", "CAMERA"] }, brand: "DAHUA" }, select: { id: true } })).map((d) => d.id));
    const equipos: Record<string, string> = {}; const usados = new Set<string>();
    for (const [deviceId, crudo] of Object.entries((b?.equipos && typeof b.equipos === "object" ? b.equipos : {}) as Record<string, unknown>)) {
        const id = String(crudo ?? "").trim();
        if (!id || !validos.has(deviceId)) continue;
        if (!/^[A-Za-z0-9_.-]{3,32}$/.test(id)) return NextResponse.json({ error: `El ID «${id}» no sirve: de 3 a 32 letras, números, guion, punto o guion bajo.` }, { status: 400 });
        if (usados.has(id)) return NextResponse.json({ error: `El ID «${id}» está repetido: cada grabador necesita el suyo.` }, { status: 400 });
        usados.add(id); equipos[deviceId] = id;
    }
    const antes = await leer();
    const video = typeof b?.video === "boolean" ? b.video : antes.video;
    const valor = JSON.stringify({ activo: !!b?.activo, puerto, equipos, video });
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value: valor }, create: { key: CLAVE, value: valor } });
    await servicio("/releer", "POST"); // que lo tome ya, sin esperar su relectura
    // Cambió por dónde va el video: el vivo de cada cámara de esos grabadores se vuelve a armar (en
    // segundo plano: son varias y cada una prueba su camino).
    if (video !== antes.video || !!b?.activo !== antes.activo) void rearmarVivos(Object.keys({ ...antes.equipos, ...equipos }));
    return NextResponse.json({ ok: true });
}
