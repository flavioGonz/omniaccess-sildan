import { prisma } from "@/lib/prisma";
import { SIN_REINICIO, desdeCuando, diaYNoche, intentosDeRafagas, leerReinicio, pct, peoresHoras, sugerencias, type Hora, type ReinicioTasa, type Sugerencia } from "@/lib/tasa-lectura";

/**
 * Medir la tasa de lectura de cada cámara (26/11): la pantalla y el Excel salen de acá.
 *
 * Dos grupos, cada uno con SU denominador (ver la ruta /api/lpr/read-rate):
 *  · Accesos — las LPR de barrera (entrada y salida): capturas del ANPR, leídas vs. NO_LEIDA. Se suma
 *    cuántas de las que la cámara no leyó leyó después OmniVision: es la mejor pista de un ANPR mal
 *    ajustado.
 *  · Interiores — lo que lee OmniVision (la pasarela) y las LPR de sentido Interior que leen con su
 *    propio ANPR. En la pasarela el intento es la ráfaga que tenía una chapa nueva para leer (1/12,
 *    `intentosDeRafagas`): las que no tenían ninguna a la vista y las que sólo releyeron un
 *    estacionado se muestran aparte y no bajan la tasa. Va con lo que explica una tasa baja: escena,
 *    cuota, reconexiones.
 * Una cámara puede aparecer dos veces (ANPR y OmniVision): son dos mediciones distintas.
 */
export type CamaraTasa = {
    deviceId: string | null; name: string; metodo: "anpr" | "omnivision"; direction: string | null;
    total: number; read: number; unread: number; ratePct: number | null;
    horas: Hora[]; peores: Hora[]; dia: number | null; noche: number | null;
    recuperadas?: number; fueraDeLinea?: number; frenados?: number; descartes?: number; minutosEscenaPct?: number | null; reconexiones?: number;
    /** OmniVision: todas las ráfagas abiertas y en qué terminaron. `sinDesglose` son las anteriores al
     *  1/12, que no guardaron la clase y se cuentan como antes (lecturas sobre ráfagas abiertas). */
    rafagas?: number; vacias?: number; releidas?: number; utiles?: number; fallidas?: number; sinDesglose?: number;
    lecturasUnicas?: number; ultima: string | null; sugerencias: Sugerencia[];
    /** Si un reinicio recorta lo que se cuenta de esta cámara: desde cuándo (ISO) y si es el suyo o el de todas. */
    reinicio?: string | null; reinicioPropio?: boolean;
};
export type GrupoTasa = { overall: { total: number; read: number; unread: number; ratePct: number | null }; camaras: CamaraTasa[]; perHour: Hora[]; hayDatos: boolean };
export type Tasas = {
    days: number; desde: string; generado: string; accesos: GrupoTasa; interiores: GrupoTasa;
    /** El reinicio guardado (lib/tasa-lectura) y si esta medición lo aplicó (`todo` = se pidió ver también lo anterior). */
    reinicio: ReinicioTasa; todo: boolean;
    /** El reinicio de todas recorta el período elegido (si el período empieza después, no cambia nada). */
    recortado: boolean;
};

const CLAVE_REINICIO = "TASA_LECTURA_REINICIO";
/** El reinicio guardado. Si no se puede leer, se mide todo: un ajuste roto no puede esconder datos. */
export async function reinicioGuardado(): Promise<ReinicioTasa> {
    try { return leerReinicio((await prisma.setting.findUnique({ where: { key: CLAVE_REINICIO } }))?.value); } catch { return leerReinicio(null); }
}
export async function guardarReinicio(r: ReinicioTasa): Promise<void> {
    const value = JSON.stringify(r);
    await prisma.setting.upsert({ where: { key: CLAVE_REINICIO }, update: { value }, create: { key: CLAVE_REINICIO, value } });
}

const vacias = (): Hora[] => Array.from({ length: 24 }, (_, h) => ({ hour: h, total: 0, read: 0, ratePct: null }));
const cerrar = (hs: Hora[]) => hs.map((h) => ({ ...h, ratePct: pct(h.read, h.total) }));

function grupo(camaras: CamaraTasa[]): GrupoTasa {
    const perHour = vacias();
    for (const c of camaras) for (const h of c.horas) { perHour[h.hour].total += h.total; perHour[h.hour].read += h.read; }
    const total = camaras.reduce((s, c) => s + c.total, 0), read = camaras.reduce((s, c) => s + c.read, 0);
    return { overall: { total, read, unread: total - read, ratePct: pct(read, total) }, camaras: camaras.sort((a, b) => (a.ratePct ?? 101) - (b.ratePct ?? 101)), perHour: cerrar(perHour), hayDatos: camaras.length > 0 };
}

export async function medirTasas(days: number, { todo = false }: { /** Contar también lo anterior al reinicio. */ todo?: boolean } = {}): Promise<Tasas> {
    const periodo = new Date(Date.now() - days * 86_400_000);
    const ahora = Date.now();
    const reinicio = await reinicioGuardado();
    const aplicado = todo ? SIN_REINICIO : reinicio;
    /* Desde cuándo se cuenta: el comienzo del período o el reinicio de todas, lo que sea más reciente;
       y cada cámara con reinicio propio, desde el suyo (`marcas`, que las consultas cruzan por cámara).
       Los instantes van como texto ISO y se pasan a hora UTC sin zona DENTRO de la consulta, que es
       como está guardada la columna. Con la fecha de JavaScript directa, la base comparaba la columna
       como si fuera hora del barrio y la ventana empezaba tres horas antes: en 7 días no se notaba;
       en un reinicio «desde ahora» dejaba adentro las tres horas que se querían sacar. */
    const since = desdeCuando(aplicado, null, periodo).desde.toISOString();
    const marcas = JSON.stringify(aplicado.camaras);

    // ── ANPR (barrera e interiores con ANPR propio), por cámara y por hora ──
    const anpr: { deviceId: string | null; name: string | null; direction: string | null; hr: number; total: number; read: number; ultima: Date | null }[] = await prisma.$queryRaw`
        SELECT e."deviceId" AS "deviceId", d."name" AS name, d."direction"::text AS direction,
               -- La base guarda UTC sin zona: hay que decirlo antes de pasar a la hora del barrio. Hasta el
               -- 30/11 se convertía directo y daba la hora UTC: «de noche» y «las peores horas» salían corridas tres horas.
               EXTRACT(HOUR FROM ((e."timestamp" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Montevideo'))::int AS hr,
               COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE e."plateDetected" IS NOT NULL AND e."plateDetected" NOT IN ('NO_LEIDA','unknown','UNKNOWN','S/P',''))::int AS read,
               MAX(e."timestamp") AS ultima
        FROM "AccessEvent" e LEFT JOIN "Device" d ON d."id" = e."deviceId"
             LEFT JOIN jsonb_each_text(${marcas}::jsonb) k ON k.key = e."deviceId"
        WHERE e."accessType" = 'PLATE' AND e."sinVehiculo" = false
          AND e."timestamp" >= GREATEST((${since}::timestamptz AT TIME ZONE 'UTC'), COALESCE((k.value::timestamptz AT TIME ZONE 'UTC'), '-infinity'::timestamp))
          -- Las que escribe la pasarela por una interior que mira un acceso no son capturas del ANPR.
          AND COALESCE(e.details, '') NOT LIKE '%RTSP Detect%'
        GROUP BY e."deviceId", d."name", d."direction", hr`;
    const recuperadas: { deviceId: string | null; n: number }[] = await prisma.$queryRaw`
        SELECT e."deviceId" AS "deviceId", COUNT(*)::int AS n
        FROM "AccessEvent" e JOIN "Relectura" r ON r."accessEventId" = e.id
             LEFT JOIN jsonb_each_text(${marcas}::jsonb) k ON k.key = e."deviceId"
        WHERE e."accessType" = 'PLATE' AND e."sinVehiculo" = false
          AND e."timestamp" >= GREATEST((${since}::timestamptz AT TIME ZONE 'UTC'), COALESCE((k.value::timestamptz AT TIME ZONE 'UTC'), '-infinity'::timestamp))
          AND r.estado IN ('LEIDA', 'DUDOSA') AND COALESCE((r.candidatos->>'doble')::boolean, false) = false
        GROUP BY e."deviceId"`;
    const recPor = new Map(recuperadas.map((r) => [r.deviceId, Number(r.n)]));

    const porCam = new Map<string, CamaraTasa & { _ultima: Date | null }>();
    for (const r of anpr) {
        // Una cámara que ya no existe no se puede corregir: sus capturas viejas no van a la lista.
        if (!r.name) continue;
        const k = `anpr:${r.deviceId}`;
        let c = porCam.get(k);
        if (!c) { c = { deviceId: r.deviceId, name: r.name || "Cámara borrada", metodo: "anpr", direction: r.direction, total: 0, read: 0, unread: 0, ratePct: null, horas: vacias(), peores: [], dia: null, noche: null, ultima: null, sugerencias: [], recuperadas: recPor.get(r.deviceId) || 0, _ultima: null }; porCam.set(k, c); }
        c.total += Number(r.total); c.read += Number(r.read);
        c.horas[Number(r.hr)].total += Number(r.total); c.horas[Number(r.hr)].read += Number(r.read);
        if (r.ultima && (!c._ultima || r.ultima > c._ultima)) c._ultima = r.ultima;
    }

    // ── OmniVision (la pasarela), por cámara y por hora ──
    const ov: { deviceId: string; name: string | null; direction: string | null; hr: number; disparos: number; descartes: number; fuera: number; frenados: number; reconexiones: number; minutos: number; escena: number; ultima: Date | null; utiles: number; fallidas: number; vacias: number; releidas: number; viejas: number; viejasLeidas: number }[] = await prisma.$queryRaw`
        SELECT m."deviceId" AS "deviceId", COALESCE(d."name", MAX(m."nombre")) AS name, d."direction"::text AS direction,
               EXTRACT(HOUR FROM ((m."momento" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Montevideo'))::int AS hr,
               SUM(m."disparos")::int AS disparos, SUM(m."descartes")::int AS descartes,
               -- En qué terminó cada ráfaga (1/12). Las filas anteriores no lo tienen (NULL): van aparte,
               -- con sus ráfagas abiertas y sus lecturas, para contarlas como se contaba.
               COALESCE(SUM(m."utiles"), 0)::int AS utiles, COALESCE(SUM(m."fallidas"), 0)::int AS fallidas,
               COALESCE(SUM(m."vacias"), 0)::int AS vacias, COALESCE(SUM(m."releidas"), 0)::int AS releidas,
               COALESCE(SUM(m."disparos") FILTER (WHERE m."utiles" IS NULL), 0)::int AS viejas,
               COALESCE(SUM(m."lecturas") FILTER (WHERE m."utiles" IS NULL), 0)::int AS "viejasLeidas",
               SUM(m."fueraDeLinea")::int AS fuera, SUM(m."frenados")::int AS frenados, SUM(m."reconexiones")::int AS reconexiones,
               COUNT(*)::int AS minutos, COUNT(*) FILTER (WHERE m."modo" = 'escena')::int AS escena,
               MAX(m."momento") FILTER (WHERE m."lecturas" > 0) AS ultima
        FROM "TrackingCamaraMuestra" m LEFT JOIN "Device" d ON d."id" = m."deviceId"
             LEFT JOIN jsonb_each_text(${marcas}::jsonb) k ON k.key = m."deviceId"
        WHERE m."momento" >= GREATEST((${since}::timestamptz AT TIME ZONE 'UTC'), COALESCE((k.value::timestamptz AT TIME ZONE 'UTC'), '-infinity'::timestamp))
        GROUP BY m."deviceId", d."name", d."direction", hr`;
    const unicas: { deviceId: string; n: number }[] = await prisma.$queryRaw`
        SELECT s."deviceId", COUNT(DISTINCT s.plate)::int AS n FROM "PlateSighting" s
             LEFT JOIN jsonb_each_text(${marcas}::jsonb) k ON k.key = s."deviceId"
        WHERE s.source = 'TRACK' AND s."deviceId" IS NOT NULL
          AND s.timestamp >= GREATEST((${since}::timestamptz AT TIME ZONE 'UTC'), COALESCE((k.value::timestamptz AT TIME ZONE 'UTC'), '-infinity'::timestamp))
        GROUP BY s."deviceId"`;
    const unPor = new Map(unicas.map((u) => [u.deviceId, Number(u.n)]));
    const minutos = new Map<string, { tot: number; escena: number }>();
    for (const r of ov) {
        const k = `ov:${r.deviceId}`;
        let c = porCam.get(k);
        if (!c) { c = { deviceId: r.deviceId, name: r.name || "Cámara borrada", metodo: "omnivision", direction: r.direction, total: 0, read: 0, unread: 0, ratePct: null, horas: vacias(), peores: [], dia: null, noche: null, ultima: null, sugerencias: [], fueraDeLinea: 0, frenados: 0, descartes: 0, reconexiones: 0, rafagas: 0, vacias: 0, releidas: 0, utiles: 0, fallidas: 0, sinDesglose: 0, lecturasUnicas: unPor.get(r.deviceId) || 0, _ultima: null }; porCam.set(k, c); }
        const it = intentosDeRafagas({ utiles: Number(r.utiles), fallidas: Number(r.fallidas), viejas: Number(r.viejas), viejasLeidas: Number(r.viejasLeidas) });
        c.total += it.total; c.read += it.read;
        c.rafagas! += Number(r.disparos); c.vacias! += Number(r.vacias); c.releidas! += Number(r.releidas); c.utiles! += Number(r.utiles); c.fallidas! += Number(r.fallidas); c.sinDesglose! += Number(r.viejas);
        c.descartes! += Number(r.descartes); c.fueraDeLinea! += Number(r.fuera); c.frenados! += Number(r.frenados); c.reconexiones! += Number(r.reconexiones);
        c.horas[Number(r.hr)].total += it.total; c.horas[Number(r.hr)].read += it.read;
        const m = minutos.get(k) || { tot: 0, escena: 0 }; m.tot += Number(r.minutos); m.escena += Number(r.escena); minutos.set(k, m);
        if (r.ultima && (!c._ultima || r.ultima > c._ultima)) c._ultima = r.ultima;
    }

    /* Una cámara recién reiniciada no tiene capturas todavía y desaparecería de la lista: no habría
       dónde ver que está reiniciada ni dónde quitarle el reinicio. Se la deja, en cero. */
    const reiniciadas = Object.keys(aplicado.camaras).filter((id) => !porCam.has(`anpr:${id}`) && !porCam.has(`ov:${id}`));
    if (reiniciadas.length) {
        const equipos = await prisma.device.findMany({ where: { id: { in: reiniciadas } }, select: { id: true, name: true, deviceType: true, direction: true } });
        for (const d of equipos) {
            const omni = d.deviceType !== "LPR_CAMERA";
            porCam.set(`${omni ? "ov" : "anpr"}:${d.id}`, { deviceId: d.id, name: d.name, metodo: omni ? "omnivision" : "anpr", direction: d.direction, total: 0, read: 0, unread: 0, ratePct: null, horas: vacias(), peores: [], dia: null, noche: null, ultima: null, sugerencias: [], _ultima: null });
        }
    }

    const accesos: CamaraTasa[] = [], interiores: CamaraTasa[] = [];
    for (const [k, c0] of porCam) {
        const { _ultima, ...c } = c0;
        c.unread = c.total - c.read; c.ratePct = pct(c.read, c.total); c.horas = cerrar(c.horas);
        c.peores = peoresHoras(c.horas); const dn = diaYNoche(c.horas); c.dia = dn.dia; c.noche = dn.noche;
        c.ultima = _ultima ? _ultima.toISOString() : null;
        if (c.metodo === "omnivision") { const m = minutos.get(k); c.minutosEscenaPct = m && m.tot ? pct(m.escena, m.tot) : null; }
        // Sin capturas desde el reinicio no hay nada que sugerir: «no lee» sería falso, todavía no pasó nadie.
        c.sugerencias = c.total ? sugerencias({ ...c, silencioMin: _ultima ? Math.round((ahora - _ultima.getTime()) / 60000) : null }) : [];
        const dc = desdeCuando(aplicado, c.deviceId, periodo);
        c.reinicio = dc.reinicio; c.reinicioPropio = dc.propio;
        (c.metodo === "omnivision" || c.direction === "INTERIOR" ? interiores : accesos).push(c);
    }
    return { days, desde: since, generado: new Date().toISOString(), accesos: grupo(accesos), interiores: grupo(interiores), reinicio, todo, recortado: !!desdeCuando(aplicado, null, periodo).reinicio };
}
