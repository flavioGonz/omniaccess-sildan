import { NextRequest, NextResponse } from "next/server";
import { autorizarMonitor, SIN_CACHE } from "@/lib/monitor/servidor";
import { getIntrusionCameras, getAnalyticsGeometryBatch, getRecentDetections, getDetectionHistory, getActiveAlarms, getAttendingIds, geometriaRefrescando } from "@/app/actions/detections";
import { horariosDeTodas, horariosRefrescando } from "@/lib/horarios-camaras";
import { prisma } from "@/lib/prisma";
import { inicioDelDia } from "@/lib/monitor/servidor";
import { verificacionesDe } from "@/lib/verificacion";
import { exigirFuncion } from "@/lib/funcion-servidor";

import { estadoDeSitios } from "@/lib/sitios-intrusion";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
export const dynamic = "force-dynamic";

/**
 * Cuántas detecciones recientes van en la franja lateral. Eran 12 y no se podían mover; con
 * la franja táctil (se desliza y se filtra) doce no alcanzan para que un filtro muestre algo.
 */
const ULTIMAS_EN_FRANJA = 40;
/** La consola de escritorio muestra renglones chicos y agrupa por episodio: le entran más. */
const ULTIMAS_EN_CONSOLA = 60;

/**
 * GET /api/monitor/intrusion → todo lo que la vista Intrusión dibuja: cámaras con su
 * geometría y su armado, última detección por cámara, alarmas pendientes y confirmadas, y
 * las últimas detecciones para la franja. Una sola llamada: la pared la repite cada 30 s.
 */
export async function GET(req: NextRequest) {
    const funcionApagada = await exigirFuncion("FUNC_INTRUSION"); if (funcionApagada) return funcionApagada;
    const p = await autorizarMonitor("/api/monitor/intrusion");
    if (p.error) return p.error;
    const camaras = await getIntrusionCameras();
    const ids = camaras.map((c) => c.id);
    // De qué cliente es cada cámara: para elegir un cliente en la tira y ver sólo lo suyo.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const L = require("../../../../../lib-clientes.js");
    const clienteDeCam: Record<string, string | null> = {};
    for (const c of camaras) clienteDeCam[c.id] = ((await L.clienteDe(prisma, c.id, (c as any).nvrId || null).catch(() => null))?.id as string | undefined) || null;
    /*
     * La consola (?consola=1) pide la cola como la necesita quien decide (11/12): sin lo que llegó con el
     * sitio desarmado —en SST son 9 de cada 10 eventos y dejaban afuera de las últimas 40 a los que sí
     * hay que atender, encima rotulados «real»— y, con ?cliente=<id>, sólo lo de las cámaras de ese cliente.
     */
    const consola = req.nextUrl.searchParams.get("consola") === "1";
    const clientePedido = req.nextUrl.searchParams.get("cliente");
    const deCliente = clientePedido && /^cl_[\w-]{4,40}$/.test(clientePedido) ? camaras.filter((c) => clienteDeCam[c.id] === clientePedido).map((c) => c.id) : null;
    const haceUnaHora = new Date(Date.now() - 3_600_000);
    const hoy = { timestamp: { gte: inicioDelDia() }, type: { not: "MOTION" } };
    const [geom, horarios, recientes, franja, pendientes, atendiendo, hoyTotal, hoyReales, hoyFalsas] = await Promise.all([
        // `rapido`: la geometría (línea/zona) y los horarios se leen de las cámaras por ISAPI (hasta
        // 68 cámaras, 8-12 s de tope cada una). Son overlays secundarios: no se espera el barrido
        // frío —se sirve lo cacheado y se refresca en segundo plano—, así el monitor pinta al toque
        // y lo demás entra en la vuelta siguiente (abajo se avisa `incompleto` para repreguntar pronto).
        getAnalyticsGeometryBatch(ids, false, true).catch(() => ({})),
        horariosDeTodas(false, true).catch(() => ({})),
        getRecentDetections(80, false).catch(() => []),
        getDetectionHistory(consola ? { pageSize: ULTIMAS_EN_CONSOLA, type: "ANALYTIC", sinDesarmado: true, ...(deCliente ? { deviceIds: deCliente } : {}) } : { pageSize: ULTIMAS_EN_FRANJA, type: "ANALYTIC" }).then((r) => r.items).catch(() => []),
        getActiveAlarms().catch(() => []),
        getAttendingIds().catch(() => []),
        // Los contadores de la barra, contados en la base (no sobre la franja cargada).
        prisma.detection.count({ where: hoy }).catch(() => 0),
        prisma.detection.count({ where: { ...hoy, acknowledged: true, ackKind: "real" } }).catch(() => 0),
        prisma.detection.count({ where: { ...hoy, acknowledged: true, ackKind: "false" } }).catch(() => 0),
    ]);
    const ultimaPorCamara: Record<string, any> = {};
    for (const d of recientes) if (d.deviceId && !ultimaPorCamara[d.deviceId]) ultimaPorCamara[d.deviceId] = d;
    // Lo que vio omni-vision en cada captura, con su veredicto (lib/verificacion).
    const verif = await verificacionesDe([...franja.map((d: any) => d.id), ...Object.values(ultimaPorCamara).map((d: any) => d.id)], geom as any).catch(() => new Map());
    const conVerif = (d: any) => (d ? { ...d, verif: verif.get(d.id) || null } : d);
    // Si la geometría o los horarios todavía se están leyendo de las cámaras en segundo plano, se
    // avisa para que el monitor vuelva a preguntar enseguida (y no recién en 15 s) hasta tenerlos.
    // Se mira el barrido en vuelo, no la cuenta de claves: una cámara no-Hikvision no tiene horario
    // y contar claves la daría por «faltante» para siempre.
    const incompleto = (await geometriaRefrescando()) || horariosRefrescando();
    // La tira de sitios: cómo está cada cliente (armado, silenciado, cuánto tiene sin atender).
    const sitiosBase = await estadoDeSitios((pendientes as any[]).map((a) => a.deviceId)).catch(() => null);
    // Qué puede hacer quien mira, para que la tira no ofrezca lo que la ruta va a rechazar (un enlace de pantalla, nada).
    const puedeArmar = !p.auth.pantalla && tieneAlguno(permisosDeSesion((await getSession().catch(() => null)) as any), "intrusion.armar");
    // Editar las analíticas (líneas y zonas) desde la consola pide el permiso de reglas, como el calibrador del panel.
    const puedeReglas = !p.auth.pantalla && tieneAlguno(permisosDeSesion((await getSession().catch(() => null)) as any), "intrusion.reglas");
    const sitios = sitiosBase ? { ...sitiosBase, puede: puedeArmar, puedeReglas } : null;
    // Cuánto disparó cada cámara en la última hora con el sitio armado: para marcar la ruidosa.
    const ruidoFilas = consola ? await prisma.detection.groupBy({ by: ["deviceId"], where: { timestamp: { gte: haceUnaHora }, type: { not: "MOTION" }, OR: [{ ackKind: null }, { ackKind: { not: "desarmado" } }] }, _count: { _all: true } }).catch(() => []) : [];
    // Quién tiene qué (colas de operadores, etapa 1, 14/12): antes de contestar, lo que entró de un cliente
    // tomado pasa a quien lo tiene. Si esto falla la consola igual abre: se dice en el log y no se inventa un dueño.
    const { repartirLoNuevo, clientesTomados } = await import("@/lib/casos-cliente");
    // Etapa 2: primero vuelve a la cola lo de quien se puso en pausa o se desconectó; después se reparte.
    const { revisarOperadores, equipoDeOperadores } = await import("@/lib/operadores");
    await revisarOperadores().catch((e) => console.error("[monitor/intrusion] operadores:", e?.message || e));
    await repartirLoNuevo().catch((e) => console.error("[monitor/intrusion] reparto:", e?.message || e));
    const { operadoresDe } = await import("@/lib/gestion-alarma");
    const sesion: any = p.auth.pantalla ? null : await getSession().catch(() => null);
    const [tomados, ops] = await Promise.all([
        clientesTomados(),
        operadoresDe([...new Set([...franja.map((d: any) => `d:${d.id}`), ...(pendientes as any[]).map((a) => `d:${a.id}`)])]).catch(() => ({} as Record<string, { operador: string | null; desde: string | null }>)),
    ]);
    const operadores: Record<string, string> = {};
    for (const [clave, o] of Object.entries(ops)) if (o?.operador) operadores[clave.slice(2)] = o.operador;
    const ruido: Record<string, number> = {};
    for (const f of ruidoFilas as any[]) if (f.deviceId && f._count._all >= 3) ruido[f.deviceId] = f._count._all;
    return NextResponse.json({
        camaras: camaras.map((c) => ({ ...c, clienteId: clienteDeCam[c.id] || null, geom: (geom as any)[c.id] || null, horarios: (horarios as any)[c.id] || null, ultima: conVerif(ultimaPorCamara[c.id]) || null })),
        pendientes, atendiendo, franja: franja.map(conVerif), ahora: new Date().toISOString(),
        hoy: { total: hoyTotal, reales: hoyReales, falsas: hoyFalsas }, incompleto, sitios, ruido,
        yo: (sesion?.name as string) || (sesion?.sub as string) || null, esAdmin: sesion?.role === "ADMIN", tomados, operadores,
        // Si no se pudo leer el equipo va `null` (no se sabe), no una lista vacía que parecería «no hay nadie».
        // Con los mismos valores de fábrica que el vigía (lib-colas.js), que es quien reparte.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        colas: await prisma.setting.findMany({ where: { key: { in: ["CASOS_REPARTO", "CASOS_ESCALAR"] } } }).then((f) => { const a = require("../../../../../lib-colas.js").ajustesDe(Object.fromEntries(f.map((x) => [x.key, x.value]))); return { reparto: !!a.reparto, escalar: !!a.escalar }; }).catch(() => null),
        equipo: await equipoDeOperadores().catch((e) => { console.error("[monitor/intrusion] equipo:", e?.message || e); return null; }),
    }, { headers: SIN_CACHE });
}
