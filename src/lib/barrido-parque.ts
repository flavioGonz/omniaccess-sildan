/**
 * El barrido de presencia y el recordatorio diario: la parte que habla con la red y con la base
 * de lib/caida-conjunta (ahí está el porqué y lo que se prueba).
 *
 * Lo llama el tick de salud, una vez por minuto; cada cosa decide sola si le toca.
 *
 * (No confundir con lib/presencia, que es otra cosa: quién está ADENTRO del barrio.)
 */
import { prisma } from "@/lib/prisma";
import { respondeWebMedido } from "@/lib/equipo-responde";
import { avisarDeVarios, ensureAlert, resolveAlert, seMuestrea } from "@/lib/device-health";
import {
    armarRecordatorio, BARRIDO_CADA_MIN, JUNTOS_MIN, juzgarBarrido, MISMO_CORTE_MS, muestrasDelBarrido, parquePorRed, RECORDATORIO_HORA, redDe, textoDeCaida, textoDeVuelta, tocaRecordar,
    type EstadoPresencia, type FilaDeRed, type RespuestaBarrido,
} from "@/lib/caida-conjunta";

const AJUSTE_PRESENCIA = "PRESENCIA_PARQUE";
const AJUSTE_RECORDATORIO = "AVISOS_RECORDATORIO";
/** `no` lo apaga; un número de 0 a 23 cambia la hora. Sin ajuste, RECORDATORIO_HORA. */
const AJUSTE_HORA = "AVISOS_RECORDATORIO_HORA";
/** De a cuántos equipos se pregunta a la vez. */
const TANDA = 24;
const TEXTO_SIN_RED = "Error de conexión: no se llega al equipo por la red";
/** Los tipos de alerta que se recuerdan: los de salud del equipo. Las de cuentas y sesiones tienen su cajón. */
const TIPOS_QUE_SE_RECUERDAN = ["offline", "clave", "disk", "vca", "silencio", "drift", "lectura", "imagen"];

type Equipo = { id: string; name: string; ip: string; httpPort: number | null; deviceType: string; brand: string | null };

async function leerAjuste<T>(key: string, vacio: T): Promise<T> {
    const s = await prisma.setting.findUnique({ where: { key } }).catch(() => null);
    try { return s ? (JSON.parse(s.value) as T) : vacio; } catch { return vacio; }
}
const guardarAjuste = (key: string, valor: unknown) => prisma.setting.upsert({ where: { key }, update: { value: JSON.stringify(valor) }, create: { key, value: JSON.stringify(valor) } }).catch(() => null);

/** Los equipos a los que se les puede preguntar: con una IPv4, y que no estén apagados a propósito. */
async function equiposDelParque(): Promise<Equipo[]> {
    const { equiposApagados } = await import("@/lib/apagado");
    const [todos, apagados] = await Promise.all([
        prisma.device.findMany({ select: { id: true, name: true, ip: true, httpPort: true, deviceType: true, brand: true } }),
        equiposApagados(),
    ]);
    return todos.filter((d) => !apagados.has(d.id) && !!redDe(d.ip)).map((d) => ({ ...d, ip: String(d.ip), brand: d.brand ? String(d.brand) : null, deviceType: String(d.deviceType) }));
}

/** La pregunta corta, sin usuario ni clave, a cada uno. Con el detalle (colgada, cuánto tardó) para la historia. */
async function preguntarConDetalle(equipos: Equipo[]): Promise<Record<string, RespuestaBarrido>> {
    const out: Record<string, RespuestaBarrido> = {};
    for (let i = 0; i < equipos.length; i += TANDA) {
        await Promise.all(equipos.slice(i, i + TANDA).map(async (e) => {
            const x = await respondeWebMedido(e.ip, e.httpPort).catch(() => null);
            out[e.id] = !x ? { ok: false } : x.r.ok ? { ok: true, ms: x.ms } : { ok: false, colgada: x.r.colgada };
        }));
    }
    return out;
}
const soloSiContesto = (d: Record<string, RespuestaBarrido>): Record<string, boolean> => Object.fromEntries(Object.entries(d).map(([id, r]) => [id, r.ok]));
const preguntar = async (equipos: Equipo[]) => soloSiContesto(await preguntarConDetalle(equipos));

/**
 * Para el aviso de una caída que detectó el tick: de los que contestaban hace un rato, cuántos
 * callan AHORA, por red. Pregunta ya, sin tocar lo guardado (el barrido sigue a su ritmo).
 */
export async function contarAhora(): Promise<FilaDeRed[]> {
    const [equipos, previo] = await Promise.all([equiposDelParque(), leerAjuste<{ t: number; equipos: EstadoPresencia }>(AJUSTE_PRESENCIA, { t: 0, equipos: {} })]);
    return parquePorRed(equipos, previo.equipos, await preguntar(equipos), Date.now());
}

/** Una vuelta del barrido, si ya pasaron los minutos. */
export async function barrerSiToca(): Promise<{ barrio: boolean; cayeron: number; volvieron: number }> {
    const guardado = await leerAjuste<{ t: number; equipos: EstadoPresencia }>(AJUSTE_PRESENCIA, { t: 0, equipos: {} });
    const ahora = Date.now();
    // 20 s de margen: el tick llega cada minuto, no en el segundo exacto.
    if (ahora - guardado.t < BARRIDO_CADA_MIN * 60_000 - 20_000) return { barrio: false, cayeron: 0, volvieron: 0 };
    const equipos = await equiposDelParque();
    const detalle = await preguntarConDetalle(equipos);
    const contesto = soloSiContesto(detalle);
    const v = juzgarBarrido(guardado.equipos, contesto, ahora);
    await guardarAjuste(AJUSTE_PRESENCIA, { t: ahora, equipos: v.estado });
    /* La historia de conexión de los que la salud de cada minuto no mira (30/12, caida-conjunta ›
       muestrasDelBarrido). Va a la misma tabla que las demás, así el cajón de Salud y la poda de 14
       días son los mismos. Si no se puede guardar, el barrido sigue: lo que avisa no depende de esto. */
    const muestras = muestrasDelBarrido(equipos, detalle, seMuestrea);
    if (muestras.length) await prisma.deviceHealthSample.createMany({ data: muestras.map((m) => ({ ...m, ts: new Date(ahora) })) }).catch(() => null);
    const de = new Map(equipos.map((e) => [e.id, e]));

    // ── Caídas: sólo se avisan cuando son varias. Una cámara de intrusión que cae sola no avisaba antes y no avisa ahora.
    let abiertas = 0;
    if (v.cayeron.length >= JUNTOS_MIN) {
        const nuevos: Equipo[] = [];
        for (const id of v.cayeron) {
            const e = de.get(id); if (!e) continue;
            // Las lectoras y los grabadores ya tienen su alerta por el tick de cada minuto (y ya se avisó): acá se abren las del resto.
            if (await ensureAlert(e.id, e.name, "offline", "critical", TEXTO_SIN_RED, { sinAviso: true })) nuevos.push(e);
        }
        abiertas = nuevos.length;
        if (nuevos.length) {
            const yaAvisados = await prisma.deviceAlert.count({ where: { active: true, type: "offline", openedAt: { gte: new Date(ahora - MISMO_CORTE_MS) }, deviceId: { notIn: nuevos.map((n) => n.id) } } }).catch(() => 0);
            await avisarDeVarios(nuevos.map((n) => n.id), textoDeCaida(nuevos.map((n) => n.name), parquePorRed(equipos, guardado.equipos, contesto, ahora), yaAvisados));
        }
    }

    // ── Vueltas: las alertas «sin respuesta» de los equipos que el tick no mira se cierran acá, cuando contestan.
    const noMuestreados = equipos.filter((e) => !seMuestrea(e) && contesto[e.id]);
    const cerradas: { nombre: string; id: string; desde: Date }[] = [];
    if (noMuestreados.length) {
        const activas = await prisma.deviceAlert.findMany({ where: { active: true, type: "offline", deviceId: { in: noMuestreados.map((e) => e.id) } }, select: { deviceId: true } }).catch(() => []);
        for (const a of activas) {
            const e = de.get(a.deviceId); if (!e) continue;
            const c = await resolveAlert(e.id, e.name, "offline", { silencioso: true });
            if (c) cerradas.push({ nombre: e.name, id: e.id, desde: c.openedAt });
        }
    }
    if (cerradas.length === 1) await avisarDeVarios([cerradas[0].id], `🟢 <b>NORMALIZADO · ${cerradas[0].nombre}</b>\nVolvió a responder`);
    else if (cerradas.length > 1) await avisarDeVarios(cerradas.map((c) => c.id), textoDeVuelta(cerradas.map((c) => c.nombre), ahora - Math.min(...cerradas.map((c) => c.desde.getTime()))));
    return { barrio: true, cayeron: abiertas, volvieron: cerradas.length };
}

/** El recordatorio de lo que sigue abierto: una vez por día, a la hora. */
export async function recordarSiToca(): Promise<boolean> {
    const zona = process.env.NEXT_PUBLIC_TZ || "America/Montevideo";
    const ahora = new Date();
    const horaAjuste = (await prisma.setting.findUnique({ where: { key: AJUSTE_HORA } }).catch(() => null))?.value?.trim().toLowerCase();
    if (horaAjuste === "no") return false;
    const hora = horaAjuste && /^\d{1,2}$/.test(horaAjuste) && Number(horaAjuste) < 24 ? Number(horaAjuste) : RECORDATORIO_HORA;
    const horaLocal = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zona, hour: "2-digit", hour12: false }).format(ahora)) % 24;
    const diaLocal = new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
    const ultimo = await leerAjuste<{ dia: string | null }>(AJUSTE_RECORDATORIO, { dia: null });
    if (!tocaRecordar(horaLocal, diaLocal, ultimo.dia, hora)) return false;
    // Se anota ANTES de mandar: si el envío falla, mañana sale de nuevo; lo que no puede pasar es que salga cada minuto.
    await guardarAjuste(AJUSTE_RECORDATORIO, { dia: diaLocal });
    const { equiposApagados } = await import("@/lib/apagado");
    const [alertas, apagados] = await Promise.all([
        prisma.deviceAlert.findMany({ where: { active: true, type: { in: TIPOS_QUE_SE_RECUERDAN } }, select: { deviceId: true, type: true, message: true, openedAt: true } }),
        equiposApagados(),
    ]);
    const vivas = alertas.filter((a) => !apagados.has(a.deviceId));
    if (!vivas.length) return false;
    const nombres = new Map((await prisma.device.findMany({ where: { id: { in: [...new Set(vivas.map((a) => a.deviceId))] } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
    // Una alerta de un equipo que ya no existe no se recuerda.
    const texto = armarRecordatorio(vivas.filter((a) => nombres.has(a.deviceId)).map((a) => ({ ...a, nombre: nombres.get(a.deviceId)! })), ahora.getTime());
    if (!texto) return false;
    await avisarDeVarios([...nombres.keys()], texto);
    return true;
}
