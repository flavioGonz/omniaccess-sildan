export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { conMismaFuente } from "@/lib/go2rtc-fuentes";
import { spawn } from "child_process";
import { NextRequest, NextResponse } from "next/server";
import { autorizarMonitor } from "@/lib/monitor/servidor";
import { prisma } from "@/lib/prisma";
import { GRUPO_PROPIO, UMBRAL_PANTALLA_DEFECTO } from "@/lib/detector-propio";
import { conChapa, conEstadia, type EstadiaAbierta, type LugarVehiculo } from "@/lib/vision-estadia";
import { leerRecuadro } from "@/lib/deteccion";
import { REQUERIDA_POLICIA, esRequerida } from "@/lib/min-interior";
import { ALERTA_AMARILLA } from "@/lib/vision-capa";
import { sostenedor, CONFIANZA_SIGUE } from "@/lib/siluetas-sosten";
import sharp from "sharp";
import { leerChapas } from "@/lib/lector-chapas";
import { CARA_MIN_FRAC, TIPOS_CARA, carasDelCuadro, caraMinDe, claveCaraMin, type CaraVista } from "@/lib/caras-vivo";
import { contradiceALaEstadia, memoriaDeChapas, type LecturaEnVivo } from "@/lib/chapas-en-vivo";

/**
 * GET /api/monitor/camaras/siluetas?stream=<nombre> → text/event-stream con lo que OmniVision ve
 * en el canal, varias veces por segundo: las siluetas para dibujar sobre el vivo de la ficha.
 *
 * Cómo, y lo que cuesta (medido el 15/10 en San Nicolás, RTX 3050 compartida con omni-lpr):
 *  · Un ffmpeg lee el subflujo desde go2rtc (640×360, H.265) y saca CUADROS_POR_SEG cuadros JPEG
 *    por segundo: 2,6 % de un núcleo. No se usa /api/frame.jpeg de go2rtc, que arranca un
 *    ffmpeg por cada cuadro.
 *  · Cada cuadro va a omni-vision /detectar con tarea=segmentar: ~45 ms (27 ms de inferencia,
 *    rfdetr-small). A 3 por segundo son ~135 ms de cada segundo de omni-vision.
 *  · Si omni-vision todavía no contestó el cuadro anterior, el nuevo se descarta: nunca se le
 *    encolan pedidos (omni-vision atiende de a uno y comparte la GPU con el lector de chapas).
 *  · Hay un tope de SESIONES_MAX canales a la vez en todo el servidor, sumando todas las
 *    pantallas. Sólo se pide con la ficha de un canal abierta, no para la pared entera.
 *  · Una sesión dura a lo sumo SESION_MAX_MS: si la ficha sigue abierta, el navegador se vuelve a
 *    conectar solo (EventSource), y si quedó una pestaña olvidada, se corta.
 *
 * 13/11 (Nico: «lo veo aún un poco lento cuadro a cuadro el seguimiento de siluetas»). Medido en el
 * lab sobre «03 - Entrada Proveedores 2» de Otto, con 8 vehículos en escena:
 *  · El «subflujo» de ese canal no es de 640×360: es de 2688×1520. Cada cuadro salía como un JPEG
 *    de 726 KB y omni-vision tardaba 75–80 ms en contestarlo. Achicado a 960 px de ancho antes de
 *    mandarlo pesa 106 KB y tarda 34 ms, con las mismas siluetas (el modelo mira a menos que eso).
 *  · Con eso entran hasta 10 cuadros por segundo donde antes entraban 3. El ritmo ya no es fijo:
 *    se toma el cuadro siguiente recién cuando pasó ESPERA_POR_MS veces lo que tardó el anterior,
 *    por la cantidad de fichas abiertas: entre todas nunca ocupan más de la mitad del tiempo de
 *    omni-vision. En una GPU más lenta, o con omni-vision ocupado, baja sola.
 *  · Los cuadros no llegan parejos (ese canal viene por una VPN: de a ráfagas, con huecos de hasta
 *    0,8 s). Descartando el que llega «antes de tiempo» se perdía la mitad y quedaba en 5 por
 *    segundo, medido. Ahora el último que llegó se guarda y se analiza apenas se puede: 8,7 a 9,3
 *    por segundo, uno cada 86 ms de mediana. ffmpeg entrega más cuadros (FFMPEG_POR_SEG) de los
 *    que se analizan, para que el siguiente permitido nunca quede lejos.
 */

const VISION = (process.env.OMNI_VISION_URL || "http://127.0.0.1:8010").replace(/\/$/, "");
/** El RTSP de go2rtc (en el mismo CT). */
const GO2RTC_RTSP = process.env.GO2RTC_RTSP || "rtsp://127.0.0.1:8554";
/** Lo máximo que se analiza por segundo. El ritmo real lo pone lo que tarda omni-vision (ESPERA_POR_MS). */
const CUADROS_POR_SEG = 10;
/** El cuadro siguiente se toma cuando pasó esto por lo que tardó el anterior (y por las fichas abiertas): 2 = a lo sumo la mitad del tiempo de omni-vision. */
const ESPERA_POR_MS = 2;
/** Los cuadros que saca ffmpeg por segundo: más que los que se analizan, para tener siempre uno reciente a mano. */
const FFMPEG_POR_SEG = 15;
/** Ancho al que se achica el cuadro antes de analizarlo (nunca se agranda). */
const ANCHO_ANALISIS = 960;
const SESIONES_MAX = 2;
const SESION_MAX_MS = 10 * 60_000;
/**
 * «propio»: lo que encuentra el detector entrenado en OmniVision › Entrenar › Objetos nuevos
 * (basurero, cono…), cuando hay uno activo. Antes se pedían sólo los tres grupos de fábrica y lo
 * entrenado quedaba afuera aunque omni-vision lo estuviera viendo (15/10, Nico: «¿no debería
 * detectar también mis entrenamientos?»). Sale como caja (el detector propio no segmenta).
 */
const GRUPOS = "persona,vehiculo,animal,propio";
/** Puntos por silueta que viajan al navegador: más no se distingue a este tamaño. */
const PUNTOS_SILUETA_MAX = 60;
const NOMBRE_STREAM = /^(lpr|face)_[\w-]{1,100}$/;

let sesiones = 0;

/*
 * ¿Hay OmniVision en este servidor? Se pregunta antes de abrir nada y se recuerda un minuto. Sin
 * esto, en una instalación sin el servicio (SST, sin GPU) la ficha reabría el flujo para siempre
 * y la consola se llenaba de 502.
 */
let visionHay: { ok: boolean; t: number } | null = null;
async function hayVision(): Promise<boolean> {
    if (visionHay && Date.now() - visionHay.t < 60_000) return visionHay.ok;
    let ok = false;
    try { const r = await fetch(`${VISION}/`, { signal: AbortSignal.timeout(1500) }); ok = r.status < 500; } catch { ok = false; }
    visionHay = { ok, t: Date.now() };
    return ok;
}

/** ¿La alta calidad de este canal es el mismo flujo que su subflujo? (lib/go2rtc-fuentes). Se pregunta a go2rtc, a lo sumo una vez por minuto. */
const GO2RTC_API = (process.env.GO2RTC_API || "http://127.0.0.1:1984").replace(/\/$/, "");
let fuentes: { al: number; iguales: Set<string> } = { al: 0, iguales: new Set() };
async function esUnSoloFlujo(stream: string): Promise<boolean> {
    if (Date.now() - fuentes.al > 60_000) {
        try {
            const c = new AbortController(); const t = setTimeout(() => c.abort(), 3000);
            const r = await fetch(`${GO2RTC_API}/api/streams`, { cache: "no-store", signal: c.signal });
            clearTimeout(t);
            fuentes = { al: Date.now(), iguales: r.ok ? conMismaFuente(await r.json()) : fuentes.iguales };
        } catch { fuentes = { ...fuentes, al: Date.now() - 50_000 }; }
    }
    return fuentes.iguales.has(stream);
}

/**
 * Matrículas en el vivo (`?chapas=1`; el porqué, lo medido y las reglas: lib/chapas-en-vivo).
 *
 * Cómo: otro ffmpeg lee la ALTA calidad del canal y entrega sólo sus cuadros clave (uno cada
 * tanto, sin decodificar el resto: casi no cuesta). De cada uno se recorta cada vehículo que el
 * análisis tiene a la vista y se le pasa al lector, de a uno. El navegador lo pide sólo cuando ya
 * está mirando la alta calidad: así no se le abre al enlace de la cámara un flujo que nadie ve.
 */
/** Entre una vuelta de lectura y la siguiente, como poco. */
const CHAPAS_CADA_MS = 1500;
/** Cuánto se agranda el recorte del vehículo hacia cada lado: la caja a veces deja la chapa en el borde. */
const MARGEN_RECORTE = 0.06;

const r4 = (v: number) => Math.round(v * 10000) / 10000;
function aligerar(poli: number[][]): number[][] {
    if (poli.length <= PUNTOS_SILUETA_MAX) return poli;
    const paso = poli.length / PUNTOS_SILUETA_MAX;
    return Array.from({ length: PUNTOS_SILUETA_MAX }, (_, i) => poli[Math.floor(i * paso)]);
}

/**
 * Lo que cada clase entrenada tiene configurado para la pantalla: desde qué confianza se dibuja y
 * con qué ícono. Se lee de la base a lo sumo cada AJUSTES_MS (el vivo manda tres cuadros por
 * segundo): un cambio en Entrenar › Objetos se ve en el vivo en ese tiempo, sin volver a abrirlo.
 */
type AjustePantalla = { umbral: number; icono: string | null };
const AJUSTES_MS = 15_000;
const PREFIJO_PROPIO = "propio:";
let ajustes: { al: number; porClase: Map<string, AjustePantalla> } = { al: 0, porClase: new Map() };
async function ajustesDePantalla(): Promise<Map<string, AjustePantalla>> {
    if (Date.now() - ajustes.al < AJUSTES_MS) return ajustes.porClase;
    try {
        const cs = await prisma.clasePropia.findMany({ select: { id: true, icono: true, umbralPantalla: true } });
        ajustes = { al: Date.now(), porClase: new Map(cs.map((c) => [`${PREFIJO_PROPIO}${c.id}`, { umbral: c.umbralPantalla, icono: c.icono }])) };
    } catch {
        // Sin base un momento: se sigue con lo último que se leyó, y se vuelve a intentar en la próxima.
        ajustes = { ...ajustes, al: Date.now() - AJUSTES_MS + 2000 };
    }
    return ajustes.porClase;
}

/**
 * Los vehículos que están en su lugar y desde cuándo, por cámara: lo publica vision-worker cada
 * 15 s (VISION_LUGARES, ver lib-lugares-vehiculos.js). Se lee a lo sumo cada LUGARES_MS. Es lo que
 * permite escribir «2 h 05» sobre un auto sin pedirle nada a la GPU.
 */
const CLAVE_LUGARES = "VISION_LUGARES";
const LUGARES_MS = 5000;
/** Una publicación más vieja que esto no se usa: el worker está parado y los relojes mentirían. */
const LUGARES_VIEJOS_MS = 3 * 60_000;
let lugares: { al: number; camaras: Record<string, LugarVehiculo[]> } = { al: 0, camaras: {} };
async function lugaresDe(camara: string): Promise<LugarVehiculo[] | undefined> {
    if (Date.now() - lugares.al > LUGARES_MS) {
        try {
            const j = JSON.parse((await prisma.setting.findUnique({ where: { key: CLAVE_LUGARES } }))?.value || "null");
            lugares = { al: Date.now(), camaras: j?.t && Date.now() - Date.parse(j.t) < LUGARES_VIEJOS_MS ? j.camaras || {} : {} };
        } catch { lugares = { al: Date.now(), camaras: {} }; }
    }
    return lugares.camaras[camara];
}
/**
 * Las estadías abiertas de una cámara (PlateSighting ESTACIONADO sin cerrar): la matrícula de cada
 * auto estacionado y dónde quedó su chapa en el cuadro. Las lleva el seguimiento de matrículas;
 * acá sólo se leen, a lo sumo cada ESTADIAS_MS por cámara, mientras alguien mira el vivo.
 */
const ESTADIAS_MS = 5000;
const estadias = new Map<string, { al: number; lista: EstadiaAbierta[] }>();
async function estadiasDe(camara: string): Promise<EstadiaAbierta[]> {
    const e = estadias.get(camara);
    if (e && Date.now() - e.al < ESTADIAS_MS) return e.lista;
    let lista: EstadiaAbierta[] = e?.lista || [];
    try {
        const filas = await prisma.plateSighting.findMany({
            where: { deviceId: camara, estado: "ESTACIONADO", estCerrada: false, bbox: { not: null } },
            select: { plate: true, bbox: true, estDesde: true }, orderBy: { timestamp: "desc" }, take: 30,
        });
        lista = filas.map((f) => ({ plate: f.plate, chapa: leerRecuadro(f.bbox), desde: f.estDesde ? f.estDesde.getTime() : null }))
            .filter((x): x is EstadiaAbierta => !!x.chapa && !!x.plate);
    } catch { /* sin base un momento: lo último que se leyó */ }
    estadias.set(camara, { al: Date.now(), lista });
    if (estadias.size > 200) for (const [k, v] of estadias) if (Date.now() - v.al > 60_000) estadias.delete(k);
    return lista;
}

/**
 * Las matrículas vigiladas y cómo nombrar a cada una sobre el vivo: «Requerida por la policía» si
 * la confirmó el Ministerio, «Lista negra», o «Alerta Amarilla» si está en seguimiento. Se lee a
 * lo sumo cada VIGILADAS_MS; el vehículo se pinta entero del color de su lista (ver `alerta` y
 * `alertaTono` en lib/vision-capa).
 *
 * La amarilla llegó el 16/11 (Nico): antes el vivo sólo miraba la negra, así que una chapa en
 * seguimiento pasaba por delante de la cámara sin que la pantalla dijera nada.
 */
const VIGILADAS_MS = 15_000;
type Vigilada = { texto: string; tono: "mal" | "aviso" };
let vigiladas: { al: number; porChapa: Map<string, Vigilada> } = { al: 0, porChapa: new Map() };
async function chapasVigiladas(): Promise<Map<string, Vigilada>> {
    if (Date.now() - vigiladas.al < VIGILADAS_MS) return vigiladas.porChapa;
    try {
        const filas = await prisma.plateWatch.findMany({ where: { active: true, category: { in: ["BLACKLISTED", "SEARCH"] } }, select: { plate: true, label: true, motivo: true, category: true } });
        // Si una chapa está en las dos listas manda la negra: es la que hay que atender.
        const m = new Map<string, Vigilada>();
        for (const f of filas) {
            const k = f.plate.toUpperCase().replace(/[^A-Z0-9]/g, "");
            if (f.category === "BLACKLISTED") m.set(k, { texto: esRequerida(f.label, f.motivo) ? REQUERIDA_POLICIA : "Lista negra", tono: "mal" });
            else if (!m.has(k)) m.set(k, { texto: ALERTA_AMARILLA, tono: "aviso" });
        }
        vigiladas = { al: Date.now(), porChapa: m };
    } catch { vigiladas = { ...vigiladas, al: Date.now() - VIGILADAS_MS + 2000 }; }
    return vigiladas.porChapa;
}
/** A los vehículos cuya chapa está vigilada se les pone su alerta. */
function conAlerta<T extends { chapa?: { plate: string } }>(objetos: T[], porChapa: Map<string, Vigilada>): T[] {
    if (!porChapa.size) return objetos;
    return objetos.map((o) => { const a = o.chapa ? porChapa.get(o.chapa.plate.toUpperCase().replace(/[^A-Z0-9]/g, "")) : undefined; return a ? { ...o, alerta: a.texto, alertaTono: a.tono } : o; });
}

/** `lpr_<id>` o `face_<id>` → el id de la cámara, que es como la conoce vision-worker. */
const camaraDeStream = (stream: string) => stream.replace(/^(lpr|face)_/, "");

/**
 * ¿Este canal es de un portero o un control de acceso? Ahí lo que importa es la CARA, no el
 * cuerpo, y además se dibuja el recuadro mínimo que el motor necesita para poder comparar
 * (lib/caras-vivo). Se pregunta una vez por sesión: el tipo de un equipo no cambia mientras
 * alguien mira su vivo.
 */
async function equipoDeCara(camara: string): Promise<{ si: boolean; caraMin: number }> {
    try {
        const d = await prisma.device.findFirst({
            where: { OR: [{ id: camara }, { name: camara }] },
            select: { id: true, deviceType: true },
        });
        if (!d || !TIPOS_CARA.includes(String(d.deviceType) as never)) return { si: false, caraMin: CARA_MIN_FRAC };
        const v = await prisma.setting.findUnique({ where: { key: claveCaraMin(d.id) } }).catch(() => null);
        return { si: true, caraMin: caraMinDe(v?.value) };
    } catch { return { si: false, caraMin: CARA_MIN_FRAC }; }
}

/**
 * Lo que viaja al navegador de lo que vio omni-vision, para el vivo (GET) y la grabación (POST).
 * Lo del detector entrenado acá sólo desde el umbral de pantalla de su clase: se decide cuadro a
 * cuadro, así que el recuadro aparece cuando lo supera y se va cuando baja. Lo de fábrica
 * (personas, vehículos, animales) no cambia: ya sale con el umbral de omni-vision.
 */
function paraPantalla(objetos: any[] | undefined, porClase: Map<string, AjustePantalla>) {
    return (objetos || [])
        .filter((o) => o.grupo !== GRUPO_PROPIO || o.confianza >= (porClase.get(o.clase)?.umbral ?? UMBRAL_PANTALLA_DEFECTO))
        .map((o) => ({
            clase: o.clase, nombre: o.nombre, grupo: o.grupo, confianza: Math.round(o.confianza * 1000) / 1000,
            caja: (o.caja_norm || []).map(r4),
            ...(Array.isArray(o.silueta) ? { silueta: o.silueta.map((q: number[][]) => aligerar(q).map(([x, y]) => [r4(x), r4(y)])) } : {}),
            ...(o.grupo === GRUPO_PROPIO && porClase.get(o.clase)?.icono ? { icono: porClase.get(o.clase)!.icono } : {}),
        }));
}

export async function GET(req: NextRequest) {
    const p = await autorizarMonitor("/api/monitor/camaras/siluetas");
    if (p.error) return p.error;
    const stream = req.nextUrl.searchParams.get("stream") || "";
    const conChapas = req.nextUrl.searchParams.get("chapas") === "1";
    if (!NOMBRE_STREAM.test(stream) || stream.endsWith("_hd")) return NextResponse.json({ error: "stream inválido" }, { status: 400 });
    if (!(await hayVision())) {
        return new Response(`event: sin-vision\ndata: {}\n\n`, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
    }
    // Sin lugar se contesta igual con un flujo de eventos que dice «ocupado» y se cierra: un 429 no
    // lo puede leer EventSource, que sólo reintentaría para siempre.
    if (sesiones >= SESIONES_MAX) {
        return new Response(`event: ocupado\ndata: ${JSON.stringify({ max: SESIONES_MAX })}\n\n`, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
    }
    sesiones++;
    const unSoloFlujo = conChapas ? await esUnSoloFlujo(stream) : false;

    const enc = new TextEncoder();
    let cerrado = false;
    let ff: ReturnType<typeof spawn> | null = null;
    /** El de la alta calidad, para las matrículas (sólo con `chapas=1`). */
    let ffHd: ReturnType<typeof spawn> | null = null;
    let fin: ReturnType<typeof setTimeout> | null = null;
    /** El aviso para analizar el cuadro guardado cuando llegue su momento. */
    let reloj: ReturnType<typeof setTimeout> | null = null;

    const body = new ReadableStream({
        start(controller) {
            const enviar = (evento: string, datos: unknown) => { if (!cerrado) try { controller.enqueue(enc.encode(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`)); } catch { } };
            const cerrar = () => {
                if (cerrado) return; cerrado = true; sesiones = Math.max(0, sesiones - 1);
                if (fin) clearTimeout(fin);
                if (reloj) clearTimeout(reloj);
                try { ff?.kill("SIGKILL"); } catch { }
                try { ffHd?.kill("SIGKILL"); } catch { }
                try { controller.close(); } catch { }
            };
            req.signal.addEventListener("abort", cerrar);
            fin = setTimeout(cerrar, SESION_MAX_MS);

            // Sin búfer de entrada: lo que se analiza es lo más reciente que entregó la cámara, no lo de hace un rato.
            ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-fflags", "nobuffer", "-flags", "low_delay", "-rtsp_transport", "tcp", "-i", `${GO2RTC_RTSP}/${stream}`,
                "-an", "-vf", `fps=${FFMPEG_POR_SEG},scale='min(${ANCHO_ANALISIS},iw)':-2`, "-q:v", "5", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
            ff.on("close", cerrar);
            ff.on("error", cerrar);

            let buf = Buffer.alloc(0);
            let ocupado = false;
            let descartados = 0;
            // Cuándo se puede tomar el próximo cuadro (ver ESPERA_POR_MS).
            let proximo = 0;
            // El último cuadro que llegó y todavía no se pudo analizar. Uno solo: si llega otro, lo reemplaza.
            let pendiente: { jpeg: Buffer; t: number } | null = null;
            const camara = camaraDeStream(stream);
            // Entra con la confianza de fábrica y sigue con menos: en una escena llena, el corte fijo prendía y apagaba a los del fondo (lib/siluetas-sosten).
            const sostener = sostenedor<ReturnType<typeof paraPantalla>[number]>((o) => o.grupo !== GRUPO_PROPIO);
            // Las matrículas: qué se le leyó a cada vehículo quieto, y los vehículos del último análisis.
            const chapas = conChapas ? memoriaDeChapas() : null;
            let vehiculos: number[][] = [];
            /** Analiza el cuadro guardado si omni-vision está libre y ya pasó la espera; si falta, se avisa solo. */
            const intentar = () => {
                if (cerrado || ocupado || !pendiente) return;
                const falta = proximo - Date.now();
                if (falta > 0) { if (!reloj) reloj = setTimeout(() => { reloj = null; intentar(); }, falta); return; }
                const p = pendiente; pendiente = null;
                void analizar(p.jpeg, p.t);
            };
            /**
             * Las matrículas de cada vehículo: la de la estadía abierta de su lugar y la leída en vivo. Gana
             * la estadía, salvo que lo que se ve ahora la contradiga (lib/chapas-en-vivo): entonces ese
             * vehículo queda como venía —sin la matrícula ni el reloj de una estadía que es de otro— y
             * con lo leído ahora.
             */
            const conMatriculas = async <T extends { grupo: string; caja: number[] }>(objetos: T[]) => {
                vehiculos = objetos.filter((o) => o.grupo === "vehiculo" && o.caja.length === 4).map((o) => o.caja);
                const conEstadias = conChapa(objetos, await estadiasDe(camara));
                if (!chapas) return conEstadias;
                return conEstadias.map((o, i) => {
                    const viva = o.grupo === "vehiculo" ? chapas.de(o.caja) : null;
                    if (!viva) return o;
                    if (!o.chapa) return { ...o, chapa: viva };
                    return contradiceALaEstadia(o.chapa, viva) ? { ...objetos[i], chapa: viva } : o;
                });
            };
            /** Si es un portero, el cuadro va también al detector de rostros (ver lib/caras-vivo). */
            let cara: { si: boolean; caraMin: number } | null = null;
            /* El tamaño del cuadro que entrega ffmpeg (ANCHO_ANALISIS por el alto que toque): hace
               falta para normalizar las cajas de CompreFace, que vienen en píxeles. Se mide una
               vez: no cambia mientras dure el stream. */
            let dim: { w: number; h: number } | null = null;
            /*
             * Quién es cada sujeto que devuelve el motor, y si está REGISTRADO (atado a una
             * persona del padrón) o es una identidad que el sistema fundó solo (R-0007). El
             * recuadro lo dice en vivo y no se puede ir a la base en cada cuadro: se resuelve una
             * vez por sujeto mientras dure la sesión.
             */
            const quien = new Map<string, { nombre: string; registrado: boolean }>();
            const resolver = async (caras: CaraVista[] | null) => {
                if (!caras?.length) return caras;
                for (const c of caras) {
                    const s0 = c.nombre;
                    if (!s0 || quien.has(s0)) continue;
                    const r = await prisma.rostro.findUnique({ where: { sujeto: s0 }, select: { apodo: true, numero: true, userId: true } }).catch(() => null);
                    const persona = r?.userId ? await prisma.user.findUnique({ where: { id: r.userId }, select: { name: true } }).catch(() => null) : null;
                    quien.set(s0, r
                        ? { nombre: persona?.name || r.apodo || `R-${String(r.numero).padStart(4, "0")}`, registrado: !!persona }
                        : { nombre: s0, registrado: false });
                }
                return caras.map((c) => (c.nombre && quien.has(c.nombre)
                    ? { ...c, nombre: quien.get(c.nombre)!.nombre, registrado: quien.get(c.nombre)!.registrado }
                    : c));
            };
            const analizar = async (jpeg: Buffer, t: number) => {
                ocupado = true;
                const inicio = Date.now();
                try {
                    if (!cara) cara = await equipoDeCara(camara);
                    if (cara.si && !dim) {
                        const m = await sharp(jpeg).metadata().catch(() => null);
                        dim = { w: m?.width || ANCHO_ANALISIS, h: m?.height || Math.round(ANCHO_ANALISIS * 9 / 16) };
                    }
                    /* Las dos consultas salen juntas: omni-vision mira el cuerpo y CompreFace la
                       cara sobre el MISMO cuadro. En serie, el ritmo del vivo se partía al medio. */
                    const [r, caras] = await Promise.all([
                        fetch(`${VISION}/detectar?tarea=segmentar&grupos=${GRUPOS}&umbral=${CONFIANZA_SIGUE}`, { method: "POST", body: new Uint8Array(jpeg), headers: { "content-type": "image/jpeg" }, signal: AbortSignal.timeout(5000) }),
                        cara.si ? carasDelCuadro(jpeg, dim?.w || ANCHO_ANALISIS, dim?.h || 0) : Promise.resolve(null as CaraVista[] | null),
                    ]);
                    const j: any = await r.json().catch(() => ({}));
                    proximo = inicio + Math.max(1000 / CUADROS_POR_SEG - 15, (Date.now() - inicio) * ESPERA_POR_MS * Math.max(1, sesiones));
                    if (!r.ok) { enviar("error", { error: j.error || `omni-vision respondió ${r.status}` }); return; }
                    enviar("cuadro", {
                        t, ms: Date.now() - t, descartados,
                        analisis: {
                            ancho: j.ancho, alto: j.alto, tarea: "segmentar",
                            // El tiempo en el lugar sólo en el vivo: en la grabación el cuadro es de otro momento.
                            objetos: conAlerta(await conMatriculas(conEstadia(sostener(paraPantalla(j.objetos, await ajustesDePantalla()), Date.now()), await lugaresDe(camara))), await chapasVigiladas()),
                            ...(cara.si ? { caras: (await resolver(caras)) ?? undefined, caraMin: cara.caraMin } : {}),
                        },
                    });
                    descartados = 0;
                } catch (e: any) {
                    enviar("error", { error: e?.message || "omni-vision no contestó" });
                } finally { ocupado = false; intentar(); }
            };
            // Los JPEG llegan pegados por el pipe: se cortan por sus marcas de inicio y fin.
            ff.stdout?.on("data", (d: Buffer) => {
                buf = Buffer.concat([buf, d]);
                for (;;) {
                    const ini = buf.indexOf(Buffer.from([0xff, 0xd8]));
                    if (ini < 0) { buf = Buffer.alloc(0); break; }
                    const fin2 = buf.indexOf(Buffer.from([0xff, 0xd9]), ini + 2);
                    if (fin2 < 0) { if (ini > 0) buf = buf.subarray(ini); break; }
                    const jpeg = buf.subarray(ini, fin2 + 2);
                    buf = buf.subarray(fin2 + 2);
                    if (pendiente) descartados++;
                    pendiente = { jpeg: Buffer.from(jpeg), t: Date.now() };
                    intentar();
                }
            });
            if (chapas) {
                let leyendo = false, ultima = 0, bufHd = Buffer.alloc(0);
                const vuelta = async (cuadro: Buffer) => {
                    if (cerrado || leyendo || Date.now() - ultima < CHAPAS_CADA_MS) return;
                    const pendientes = chapas.pendientes(vehiculos, Date.now());
                    if (!pendientes.length) return;
                    leyendo = true; ultima = Date.now();
                    try {
                        const m = await sharp(cuadro).metadata();
                        const W = m.width || 0, H = m.height || 0;
                        if (!W || !H) return;
                        for (const v of pendientes) {
                            if (cerrado) break;
                            const mx = (v[2] - v[0]) * MARGEN_RECORTE, my = (v[3] - v[1]) * MARGEN_RECORTE;
                            const left = Math.max(0, Math.round((v[0] - mx) * W)), top = Math.max(0, Math.round((v[1] - my) * H));
                            const width = Math.min(W - left, Math.round((v[2] - v[0] + 2 * mx) * W)), height = Math.min(H - top, Math.round((v[3] - v[1] + 2 * my) * H));
                            if (width < 40 || height < 40) { chapas.anotar(v, null); continue; }
                            const recorte = await sharp(cuadro).extract({ left, top, width, height }).jpeg({ quality: 90 }).toBuffer();
                            const leidas = await leerChapas(recorte);
                            const x = leidas[0];
                            const lectura: LecturaEnVivo | null = x?.caja
                                ? { texto: x.texto, confianza: x.confianza, caja: [(left + x.caja.x1) / W, (top + x.caja.y1) / H, (left + x.caja.x2) / W, (top + x.caja.y2) / H] } : null;
                            chapas.anotar(v, lectura);
                        }
                    } catch { /* el lector no contestó o el cuadro vino roto: la próxima vuelta */ }
                    finally { leyendo = false; }
                };
                // Sólo los cuadros clave de la alta calidad: llegan cada uno o dos segundos y son los únicos que se decodifican.
                // Si la alta calidad es el mismo flujo que el subflujo, se lee del que ya está abierto: no se le pide otra sesión a la cámara.
                ffHd = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-rtsp_transport", "tcp", "-skip_frame", "nokey", "-i", `${GO2RTC_RTSP}/${stream}${unSoloFlujo ? "" : "_hd"}`,
                    "-an", "-vsync", "vfr", "-q:v", "3", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
                // Sin alta calidad (el canal no la tiene, o no abre) no hay matrículas; las siluetas siguen.
                ffHd.on("error", () => { });
                ffHd.stdout?.on("data", (d: Buffer) => {
                    bufHd = Buffer.concat([bufHd, d]);
                    if (bufHd.length > 24 * 1024 * 1024) { bufHd = Buffer.alloc(0); return; }
                    for (;;) {
                        const ini = bufHd.indexOf(Buffer.from([0xff, 0xd8]));
                        if (ini < 0) { bufHd = Buffer.alloc(0); break; }
                        const fin2 = bufHd.indexOf(Buffer.from([0xff, 0xd9]), ini + 2);
                        if (fin2 < 0) { if (ini > 0) bufHd = bufHd.subarray(ini); break; }
                        const cuadro = Buffer.from(bufHd.subarray(ini, fin2 + 2));
                        bufHd = bufHd.subarray(fin2 + 2);
                        void vuelta(cuadro);
                    }
                });
            }
            enviar("hola", { cuadrosPorSeg: CUADROS_POR_SEG });
        },
        cancel() {
            if (!cerrado) { cerrado = true; sesiones = Math.max(0, sesiones - 1); if (fin) clearTimeout(fin); if (reloj) clearTimeout(reloj); try { ff?.kill("SIGKILL"); } catch { } try { ffHd?.kill("SIGKILL"); } catch { } }
        },
    });

    return new Response(body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no", Connection: "keep-alive" } });
}

/**
 * POST /api/monitor/camaras/siluetas (cuerpo image/jpeg) → lo que OmniVision ve en ESE cuadro.
 *
 * Para la grabación (pedido 15/10: «en playback, ¿no podemos tener detecciones sin perder
 * rendimiento?»). El navegador ya está decodificando la grabación para mostrarla: saca el cuadro
 * que tiene en pantalla, lo achica a 640 px y lo manda. El servidor no decodifica nada (otra
 * sesión de playback contra el NVR y un H.265 de 1080p por CPU serían lo caro); sólo pone los
 * ~40 ms de la GPU. Y como es el cuadro exacto que se ve, las siluetas caen justo, también en
 * pausa, que es cuando más se mira.
 *
 * Tope global de POST_POR_SEG cuadros por segundo entre todas las pantallas: pasado eso,
 * 429 y la pantalla espera. Cuerpo de a lo sumo POST_MAX_BYTES (un 640 px en JPEG pesa ~60 KB).
 */
const POST_POR_SEG = 6;
const POST_MAX_BYTES = 400 * 1024;
let cubeta = { fichas: POST_POR_SEG, t: Date.now() };

export async function POST(req: NextRequest) {
    const p = await autorizarMonitor("/api/monitor/camaras/siluetas");
    if (p.error) return p.error;
    const ahora = Date.now();
    cubeta = { fichas: Math.min(POST_POR_SEG, cubeta.fichas + ((ahora - cubeta.t) / 1000) * POST_POR_SEG), t: ahora };
    if (cubeta.fichas < 1) return NextResponse.json({ error: "Demasiados cuadros a la vez" }, { status: 429, headers: { "Retry-After": "1" } });
    cubeta.fichas -= 1;
    if (!(req.headers.get("content-type") || "").startsWith("image/jpeg")) return NextResponse.json({ error: "Mandá un JPEG" }, { status: 415 });
    const jpeg = Buffer.from(await req.arrayBuffer());
    if (!jpeg.length || jpeg.length > POST_MAX_BYTES) return NextResponse.json({ error: "Cuadro vacío o demasiado grande" }, { status: 413 });
    try {
        const r = await fetch(`${VISION}/detectar?tarea=segmentar&grupos=${GRUPOS}`, { method: "POST", body: new Uint8Array(jpeg), headers: { "content-type": "image/jpeg" }, signal: AbortSignal.timeout(5000) });
        const j: any = await r.json().catch(() => ({}));
        if (!r.ok) return NextResponse.json({ error: j.error || `omni-vision respondió ${r.status}` }, { status: 502 });
        return NextResponse.json({
            ms: Date.now() - ahora,
            analisis: {
                ancho: j.ancho, alto: j.alto, tarea: "segmentar",
                objetos: paraPantalla(j.objetos, await ajustesDePantalla()),
            },
        }, { headers: { "Cache-Control": "no-store" } });
    } catch (e: any) {
        return NextResponse.json({ error: e?.message || "omni-vision no contestó" }, { status: 502 });
    }
}
