/**
 * La salud de lectura de las lectoras ANPR, del lado de la base (30/11). Las reglas están en
 * lib/salud-lectura; acá se cuenta, se guarda y se avisa.
 *
 * LA VUELTA (la pide el reloj de salud de equipos, una vez por hora):
 *   1. Cuenta los últimos días, por cámara, día del barrio y franja, y los guarda sumados en
 *      `SaludLecturaDia`. Se guarda porque el acuerdo con OmniVision sale de las relecturas, que se
 *      borran a los 7 días: sin la suma no habría base de dos semanas ni mes para el informe.
 *   2. Compara cada cámara contra su propia base y abre o cierra el aviso «lectura» —el mismo
 *      camino que el resto de los avisos de salud (`ensureAlert`): se apaga por equipo, sale por
 *      Telegram y queda en la lista de alertas—.
 *
 * Qué es «sin lectura»: lo que la CÁMARA no leyó. Un evento que la cámara mandó sin matrícula y
 * OmniVision completó después tiene matrícula en la base, pero para la salud de la cámara sigue
 * siendo una que no leyó (y se cuenta aparte como «completada»).
 *
 * No toca ningún evento.
 */
import { prisma } from "@/lib/prisma";
import { ensureAlert, resolveAlert } from "@/lib/device-health";
import { ZONA } from "@/lib/fechas";
import { FRANJAS, METRICAS, bloqueDe, diaMenos, evaluarDegradacion, fraseDeDegradacion, resumir, estadoDe, type Degradacion, type DiaSalud, type EstadoSalud, type Franja, type Metrica, type ResumenSalud } from "@/lib/salud-lectura";

const CLAVE_BASES = "SALUD_LECTURA_AVISOS";
/** La primera vuelta cuenta esto hacia atrás; las siguientes, sólo lo reciente. */
const PRIMERA_VUELTA_DIAS = 90;
/** Lo reciente: una corrección puede llegar al día siguiente, y la noche de hoy cierra mañana. */
const RECONTAR_DIAS = 3;
/** Pasados estos días la relectura puede haberse borrado: lo comparado que ya se guardó no se pisa. */
const DIAS_CON_RELECTURA = 5;
const SIN_LEER = ["NO_LEIDA", "unknown", "UNKNOWN", "S/P", ""];

export type FilaSalud = DiaSalud & { deviceId: string };

/** El día del barrio de un instante («YYYY-MM-DD»). */
export const diaDelBarrio = (t: Date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);

/** Con cuántas lecturas en noventa días una matrícula es «conocida» aunque no sea del padrón (la regla de lib/prefijos-observados). */
const LECTURAS_CONOCIDA = 5;
/** La ventana del aviso doble: la de «la misma pasada» (lib-aviso-doble.js). */
const DOBLE_SEG = 20;

/**
 * Cuenta los eventos de las lectoras desde `desde`, por cámara, día del barrio y franja.
 *
 * Dos cosas que salieron de medir el lab y que cambian la cuenta:
 *   · EL AVISO DOBLE. La lectora a veces manda dos avisos del mismo vehículo, uno sin matrícula y
 *     otro leído, con segundos de diferencia. No cuentan como captura ni como sin lectura; se
 *     guardan aparte (`dobles`). Es doble SÓLO con prueba: el que marcó lib-aviso-doble.js, o el
 *     que cumple su misma condición (OmniVision leyó en esa foto la matrícula de una lectura de la
 *     misma cámara a menos de 20 s). La primera versión contaba como doble todo aviso sin matrícula
 *     a 3 s de una lectura, y medido eso se equivocaba entre 1 de cada 6 y 1 de cada 3 veces: eran
 *     otro vehículo, pegado al primero, que la cámara de verdad no leyó.
 *   · QUIÉN SE EQUIVOCA. Que la cámara y OmniVision no coincidan no dice cuál leyó mal. Cuando sólo
 *     una de las dos lecturas es una matrícula conocida (del padrón, o leída cinco veces en noventa
 *     días), la equivocada es la otra. En «LPR Salida»: 146 veces la cámara, 87 OmniVision.
 */
export async function contar(desde: Date): Promise<FilaSalud[]> {
    const noventa = new Date(Date.now() - 90 * 86_400_000);
    const filas = await prisma.$queryRaw<(Omit<FilaSalud, "franja"> & { franja: string })[]>`
        WITH conocidas AS (
            SELECT upper(regexp_replace(value, '[^A-Za-z0-9]', '', 'g')) AS p FROM "Credential" WHERE type = 'PLATE'
            UNION SELECT upper(regexp_replace(plate, '[^A-Za-z0-9]', '', 'g')) FROM "Vehicle"
            UNION SELECT upper(regexp_replace("plateDetected", '[^A-Za-z0-9]', '', 'g')) FROM "AccessEvent"
                   WHERE "accessType" = 'PLATE' AND "timestamp" >= ${noventa} AND "plateDetected" IS NOT NULL GROUP BY 1 HAVING COUNT(*) >= ${LECTURAS_CONOCIDA}
        )
        SELECT e."deviceId" AS "deviceId",
               -- La noche de 0 a 6 es la noche del día anterior: así una noche no queda partida en dos.
               to_char(CASE WHEN EXTRACT(HOUR FROM l.loc) < 7 THEN l.loc - interval '1 day' ELSE l.loc END, 'YYYY-MM-DD') AS dia,
               CASE WHEN EXTRACT(HOUR FROM l.loc) >= 19 OR EXTRACT(HOUR FROM l.loc) < 7 THEN 'noche' ELSE 'dia' END AS franja,
               COUNT(*) FILTER (WHERE NOT x.doble)::int AS capturas,
               COUNT(*) FILTER (WHERE x.doble)::int AS dobles,
               COUNT(*) FILTER (WHERE s.sin AND NOT x.doble)::int AS "sinLectura",
               COUNT(*) FILTER (WHERE s.completada AND NOT x.doble)::int AS completadas,
               COUNT(*) FILTER (WHERE x.comparada)::int AS comparadas,
               COUNT(*) FILTER (WHERE x.comparada AND x.omni = x.cam)::int AS acuerdo,
               COUNT(*) FILTER (WHERE y.distinta AND y.omni_conocida AND NOT y.cam_conocida)::int AS "fallaCamara",
               COUNT(*) FILTER (WHERE y.distinta AND y.cam_conocida AND NOT y.omni_conocida)::int AS "fallaOmni",
               COUNT(*) FILTER (WHERE s.corr_omni)::int AS "corregidasOmni",
               COUNT(*) FILTER (WHERE s.corr_mano AND NOT s.corr_omni)::int AS "corregidasMano",
               COALESCE(SUM(s.conf) FILTER (WHERE NOT s.sin AND s.conf BETWEEN 1 AND 100), 0)::int AS "confianzaSuma",
               COUNT(*) FILTER (WHERE NOT s.sin AND s.conf BETWEEN 1 AND 100)::int AS "confianzaN"
          FROM "AccessEvent" e
          JOIN "Device" d ON d.id = e."deviceId" AND d."deviceType" = 'LPR_CAMERA'
          -- La base guarda UTC sin zona: primero se dice que es UTC y recién después se pasa a la hora del barrio.
          CROSS JOIN LATERAL (SELECT (e."timestamp" AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA} AS loc) l
          CROSS JOIN LATERAL (SELECT
                 ((e.porque->>'camino' = 'RELECTURA' AND jsonb_typeof(e.porque->'corregida') IS DISTINCT FROM 'object')
                   OR COALESCE(e.details, '') LIKE '%Leída por OmniVision (la cámara no leyó)%') IS TRUE AS completada,
                 COALESCE(e.porque->'corregida'->>'leida', e."plateDetected") AS original,
                 (e.porque->'corregida'->>'por' = 'omnivision' OR COALESCE(e.details, '') LIKE '%Corregida por OmniVision%') IS TRUE AS corr_omni,
                 (e.porque->'corregida'->>'por' = 'mano' OR COALESCE(e.details, '') LIKE '%la cámara había leído%') IS TRUE AS corr_mano,
                 COALESCE(CASE WHEN e.porque->'lectura'->>'lector' = 'camara' THEN (e.porque->'lectura'->>'confianza')::int END,
                          substring(e.details from 'Confianza: ([0-9]{1,3})%')::int) AS conf) c
          CROSS JOIN LATERAL (SELECT c.completada, c.original, c.corr_omni, c.corr_mano, c.conf,
                 (e."plateDetected" IS NULL OR e."plateDetected" = ANY(${SIN_LEER}) OR c.completada) IS TRUE AS sin) s
          LEFT JOIN "Relectura" r ON r."accessEventId" = e.id
          CROSS JOIN LATERAL (SELECT
                 (jsonb_typeof(e.porque->'doble') = 'object'
                  OR (s.sin AND r.plate IS NOT NULL AND EXISTS (SELECT 1 FROM "AccessEvent" b
                                     WHERE b."deviceId" = e."deviceId" AND b."accessType" = 'PLATE' AND b.id <> e.id AND b."sinVehiculo" = false
                                       AND b."timestamp" BETWEEN e."timestamp" - make_interval(secs => ${DOBLE_SEG}) AND e."timestamp" + make_interval(secs => ${DOBLE_SEG})
                                       AND b."plateDetected" IS NOT NULL AND NOT (b."plateDetected" = ANY(${SIN_LEER}))
                                       AND COALESCE(b.details, '') NOT LIKE '%Leída por OmniVision (la cámara no leyó)%'
                                       AND (b.porque->>'camino' IS DISTINCT FROM 'RELECTURA' OR jsonb_typeof(b.porque->'corregida') = 'object')
                                       AND upper(regexp_replace(COALESCE(b.porque->'corregida'->>'leida', b."plateDetected"), '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(r.plate, '[^A-Za-z0-9]', '', 'g'))))) IS TRUE AS doble,
                 (NOT s.sin AND r.estado = 'LEIDA') IS TRUE AS comparada,
                 upper(regexp_replace(COALESCE(r.plate, ''), '[^A-Za-z0-9]', '', 'g')) AS omni,
                 upper(regexp_replace(COALESCE(s.original, ''), '[^A-Za-z0-9]', '', 'g')) AS cam) x
          -- Sólo se pregunta por las que no coinciden: son las únicas donde importa quién tenía razón.
          CROSS JOIN LATERAL (SELECT
                 (x.comparada AND x.omni <> x.cam AND EXISTS (SELECT 1 FROM conocidas k WHERE k.p = x.omni)) AS omni_conocida,
                 (x.comparada AND x.omni <> x.cam AND EXISTS (SELECT 1 FROM conocidas k WHERE k.p = x.cam)) AS cam_conocida,
                 (x.comparada AND x.omni <> x.cam) AS distinta) y
         -- Los disparos sin vehículo no cuentan; los avisos dobles tampoco, pero se traen para poder decir cuántos fueron.
         WHERE e."accessType" = 'PLATE' AND e."timestamp" >= ${desde} AND (e."sinVehiculo" = false OR jsonb_typeof(e.porque->'doble') = 'object')
           -- Lo que escribe la pasarela por una interior que mira un acceso no es una captura del ANPR.
           AND COALESCE(e.details, '') NOT LIKE '%RTSP Detect%'
         GROUP BY 1, 2, 3`;
    return filas.map((f) => ({ ...f, franja: f.franja === "noche" ? "noche" : "dia" }));
}

/**
 * Lo contado de los últimos `dias` días del barrio, ENTEROS. Se pide un poco más atrás y se tira el
 * primer día, que viene cortado: guardar un día a medio contar le pisaría los totales buenos con
 * los de sus últimas horas (visto en la prueba: el recuento de «tres días» arrancaba a media tarde
 * del tercero y le borraba la mañana).
 */
export async function contarDiasEnteros(dias: number): Promise<FilaSalud[]> {
    const desde = new Date(Date.now() - (dias + 2) * 86_400_000);
    const cortado = diaDelBarrio(desde);
    return (await contar(desde)).filter((f) => f.dia > cortado);
}

/**
 * Guarda lo contado. Un día viejo no pierde lo que ya se había comparado con OmniVision: su
 * relectura puede haberse borrado, y contarlo de nuevo daría cero comparadas.
 */
export async function guardar(filas: FilaSalud[], hoy = diaDelBarrio()): Promise<number> {
    const limite = diaMenos(hoy, DIAS_CON_RELECTURA);
    for (const f of filas) {
        const { deviceId, dia, franja, ...n } = f;
        const { comparadas, acuerdo, fallaCamara, fallaOmni, ...sinRelectura } = n;
        await prisma.saludLecturaDia.upsert({
            where: { deviceId_dia_franja: { deviceId, dia, franja } },
            create: { deviceId, dia, franja, ...n },
            update: dia < limite ? sinRelectura : { ...sinRelectura, comparadas, acuerdo, fallaCamara, fallaOmni },
        });
    }
    return filas.length;
}

/** Lo que se congela al abrir un aviso: la base y los umbrales de ese día (ver `evaluarDegradacion`). */
type Bases = Record<string, { base: number; sostenida: number; golpe: number; desde: string }>;
async function leerBases(): Promise<Bases> {
    try { const v = (await prisma.setting.findUnique({ where: { key: CLAVE_BASES } }))?.value; return v ? JSON.parse(v) as Bases : {}; } catch { return {}; }
}

export type Evaluada = { franja: Franja; metrica: Metrica; d: Degradacion; frase: string | null };

/** Las cuatro miradas de una cámara (día y noche × sin lectura y desacuerdo), contra su base. */
export function evaluarCamara(filas: DiaSalud[], hoy: string, bases: Bases = {}, deviceId = ""): Evaluada[] {
    const out: Evaluada[] = [];
    for (const franja of FRANJAS) for (const metrica of METRICAS) {
        const dias = filas.filter((f) => f.franja === franja).map((f) => ({ dia: f.dia, ...bloqueDe(f, metrica) }));
        const d = evaluarDegradacion(dias, { hoy, congelada: bases[`${deviceId}|${franja}|${metrica}`] || null });
        out.push({ franja, metrica, d, frase: d.estado === "degradada" ? fraseDeDegradacion(d, metrica, franja) : null });
    }
    return out;
}

/** Una vuelta: cuenta lo reciente, lo guarda y abre o cierra el aviso de cada lectora. */
export async function vueltaDeSalud(): Promise<{ contadas: number; primera: boolean; degradadas: number }> {
    const hoy = diaDelBarrio();
    const primera = (await prisma.saludLecturaDia.count()) === 0;
    const contadas = await guardar(await contarDiasEnteros(primera ? PRIMERA_VUELTA_DIAS : RECONTAR_DIAS), hoy);

    const { equiposApagados } = await import("@/lib/apagado");
    const [equipos, apagados, guardadas, bases] = await Promise.all([
        prisma.device.findMany({ where: { deviceType: "LPR_CAMERA" }, select: { id: true, name: true } }),
        equiposApagados(),
        prisma.saludLecturaDia.findMany({ where: { dia: { gte: diaMenos(hoy, 20) } } }),
        leerBases(),
    ]);
    let degradadas = 0, cambio = false;
    for (const e of equipos) {
        if (apagados.has(e.id)) { await resolveAlert(e.id, e.name, "lectura", { silencioso: true }); continue; }
        const filas = guardadas.filter((g) => g.deviceId === e.id).map((g) => ({ ...g, franja: (g.franja === "noche" ? "noche" : "dia") as Franja }));
        const ev = evaluarCamara(filas, hoy, bases, e.id);
        const malas = ev.filter((x) => x.d.estado === "degradada");
        for (const x of ev) {
            const k = `${e.id}|${x.franja}|${x.metrica}`;
            // Se congela la base de cuando empezó: si no, en unos días lo degradado pasa a ser lo habitual.
            if (x.d.estado === "degradada" && !bases[k] && x.d.base != null && x.d.umbrales) { bases[k] = { base: x.d.base, ...x.d.umbrales, desde: hoy }; cambio = true; }
            // Se cierra sólo cuando volvió a lo suyo. Un día sin capturas no es volver: el aviso sigue.
            else if (bases[k] && x.d.estado !== "degradada" && x.d.recuperada) { delete bases[k]; cambio = true; }
        }
        const abiertas = Object.keys(bases).some((k) => k.startsWith(`${e.id}|`));
        if (malas.length) {
            degradadas++;
            const golpe = malas.some((x) => x.d.como === "golpe");
            await ensureAlert(e.id, e.name, "lectura", golpe ? "critical" : "warning", malas.map((x) => x.frase).join(" "));
        } else if (!abiertas) await resolveAlert(e.id, e.name, "lectura");
    }
    if (cambio) await prisma.setting.upsert({ where: { key: CLAVE_BASES }, update: { value: JSON.stringify(bases) }, create: { key: CLAVE_BASES, value: JSON.stringify(bases) } });
    return { contadas, primera, degradadas };
}

/** Cada cuánto se hace la vuelta. El reloj de salud llama cada minuto; esto la deja pasar una vez por hora. */
const CADA_MS = 60 * 60_000;
let ultimaVuelta = 0;
/**
 * La vuelta, si ya pasó una hora de la anterior. Por tiempo transcurrido y no por «el minuto 7»:
 * si justo ese minuto el reloj se saltea, se perdería la hora entera. Al reiniciar la aplicación
 * corre una vez enseguida, que no molesta (medido en el lab: contar sesenta días tarda 0,7 s).
 */
export async function vueltaSiToca(): Promise<void> {
    if (Date.now() - ultimaVuelta < CADA_MS) return;
    ultimaVuelta = Date.now();
    await vueltaDeSalud();
}

/* ── Para la pantalla y el informe ───────────────────────────────────────────────────────────── */

export type CamaraSalud = {
    deviceId: string; nombre: string; direccion: string | null;
    total: ResumenSalud; dia: ResumenSalud; noche: ResumenSalud;
    estado: EstadoSalud; porque: string;
    /** Lo que está peor que lo habitual, en palabras. Vacío: nada. */
    degradaciones: { franja: Franja; metrica: Metrica; frase: string; como: "sostenida" | "golpe" | null; base: number | null; reciente: number | null }[];
    /** Un punto por día (los dos turnos sumados), del más viejo al más nuevo. Null: ese día no hubo muestra. */
    serie: { dia: string; capturas: number; sinLecturaPct: number | null; acuerdoPct: number | null }[];
    /** Lo habitual de la cámara en cada franja, para decir contra qué se compara. */
    bases: { franja: Franja; metrica: Metrica; base: number | null }[];
};
export type SaludLectura = { desde: string; hasta: string; dias: number; calculadoAt: string | null; camaras: CamaraSalud[] };

function armar(equipos: { id: string; name: string; direction: unknown }[], filas: (DiaSalud & { deviceId: string })[], desde: string, hasta: string, hoy: string, bases: Bases, todas: (DiaSalud & { deviceId: string })[]): CamaraSalud[] {
    const dias: string[] = []; for (let d = hasta; d >= desde; d = diaMenos(d, 1)) dias.unshift(d);
    return equipos.map((e) => {
        const mias = filas.filter((f) => f.deviceId === e.id);
        const total = resumir(mias), { estado, porque } = estadoDe(total);
        const ev = evaluarCamara(todas.filter((f) => f.deviceId === e.id), hoy, bases, e.id);
        return {
            deviceId: e.id, nombre: e.name, direccion: e.direction ? String(e.direction) : null,
            total, dia: resumir(mias.filter((f) => f.franja === "dia")), noche: resumir(mias.filter((f) => f.franja === "noche")), estado, porque,
            degradaciones: ev.filter((x) => x.d.estado === "degradada").map((x) => ({ franja: x.franja, metrica: x.metrica, frase: x.frase || "", como: x.d.como, base: x.d.base, reciente: x.d.reciente })),
            serie: dias.map((dia) => { const r = resumir(mias.filter((f) => f.dia === dia)); return { dia, capturas: r.capturas, sinLecturaPct: r.capturas >= 20 ? r.sinLecturaPct : null, acuerdoPct: r.acuerdoPct }; }),
            bases: ev.map((x) => ({ franja: x.franja, metrica: x.metrica, base: x.d.base })),
        };
    }).sort((a, b) => ({ mal: 0, regular: 1, bien: 2, "sin-datos": 3 }[a.estado] - { mal: 0, regular: 1, bien: 2, "sin-datos": 3 }[b.estado]) || a.nombre.localeCompare(b.nombre));
}

const comoFranja = <T extends { franja: string }>(f: T) => ({ ...f, franja: (f.franja === "noche" ? "noche" : "dia") as Franja });

/** La salud de las lectoras entre dos días del barrio (los dos incluidos). */
export async function saludEntre(desde: string, hasta: string): Promise<SaludLectura> {
    const hoy = diaDelBarrio();
    const [equipos, filas, recientes, bases, ultima] = await Promise.all([
        prisma.device.findMany({ where: { deviceType: "LPR_CAMERA" }, select: { id: true, name: true, direction: true } }),
        prisma.saludLecturaDia.findMany({ where: { dia: { gte: desde, lte: hasta } } }),
        prisma.saludLecturaDia.findMany({ where: { dia: { gte: diaMenos(hoy, 20) } } }),
        leerBases(),
        prisma.saludLecturaDia.findFirst({ orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
    ]);
    let n = 0; for (let d = hasta; d >= desde; d = diaMenos(d, 1)) n++;
    return { desde, hasta, dias: n, calculadoAt: ultima?.updatedAt.toISOString() || null, camaras: armar(equipos, filas.map(comoFranja), desde, hasta, hoy, bases, recientes.map(comoFranja)) };
}

/** Los últimos `dias` días, con hoy. Si todavía no hubo ninguna vuelta, hace una. */
export async function saludDeLectura(dias: number): Promise<SaludLectura> {
    if ((await prisma.saludLecturaDia.count()) === 0) await vueltaDeSalud().catch((e) => console.error("[salud-lectura]", e instanceof Error ? e.message : e));
    const hoy = diaDelBarrio();
    return saludEntre(diaMenos(hoy, Math.max(1, dias) - 1), hoy);
}

/* ── El informe mensual ──────────────────────────────────────────────────────────────────────── */

export type AvisoDelMes = { camara: string; desde: string; hasta: string | null; mensaje: string; grave: boolean };
export type InformeMensual = { mes: string; actual: SaludLectura; anterior: SaludLectura; avisos: AvisoDelMes[]; generado: string };

const finDeMes = (mes: string) => { const [a, m] = mes.split("-").map(Number); return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`; };

/** Lo que va al informe de un mes («YYYY-MM»): el mes, el anterior para comparar, y los avisos de lectura que se abrieron en él. */
export async function informeMensual(mes: string): Promise<InformeMensual> {
    const { mesAnterior } = await import("@/lib/salud-lectura");
    const previo = mesAnterior(mes);
    const hoy = diaDelBarrio();
    // Un mes en curso llega hasta hoy: no se inventan los días que faltan.
    const hasta = finDeMes(mes) > hoy ? hoy : finDeMes(mes);
    const [actual, anterior] = await Promise.all([saludEntre(`${mes}-01`, hasta), saludEntre(`${previo}-01`, finDeMes(previo))]);
    // Los avisos se guardan con la hora UTC: se toma el mes con un día de margen a cada lado y se filtra por el día del barrio.
    const desdeT = new Date(`${mes}-01T00:00:00.000Z`).getTime() - 86_400_000, hastaT = new Date(`${finDeMes(mes)}T23:59:59.999Z`).getTime() + 86_400_000;
    const alertas = await prisma.deviceAlert.findMany({ where: { type: "lectura", openedAt: { gte: new Date(desdeT), lte: new Date(hastaT) } }, orderBy: { openedAt: "asc" } });
    const nombre = new Map(actual.camaras.map((c) => [c.deviceId, c.nombre]));
    const avisos = alertas.filter((a) => diaDelBarrio(a.openedAt).startsWith(mes)).map((a) => ({
        camara: nombre.get(a.deviceId) || "Cámara borrada", desde: a.openedAt.toISOString(), hasta: a.resolvedAt ? a.resolvedAt.toISOString() : null, mensaje: a.message, grave: a.severity === "critical",
    }));
    return { mes, actual, anterior, avisos, generado: new Date().toISOString() };
}
