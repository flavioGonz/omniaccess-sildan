import { prisma } from "@/lib/prisma";
import { limpiarAvisos, limpiarCorreos, limpiarTelegram } from "@/lib/bandeja";
import { esperarVeredicto, anotarAviso, AVISAN } from "@/lib/doble-verificacion";
import { VEREDICTOS, type Veredicto } from "@/lib/vision-capa";
import { enqueueDispatch } from "@/lib/dispatch-queue";
import { pasaElFreno, esperaPorCamaraSeg } from "@/lib/freno-avisos";
import { fecha, hora, ZONA } from "@/lib/fechas";
import { ventanaAlerta } from "@/lib/clip-instante";
import { MARGEN_GRABACION_SEG } from "@/lib/clips";
import { leerChapa, tipoDeChapa } from "@/lib/categoria-chapa";

/** Cuánto dura, como mínimo, el silencio de una cámara después de avisar: lo que el bot llama un episodio. */
const EPISODIO_SEG = 90;
const ultimoPorCamara: Map<string, number> = ((globalThis as any).__oaAvisoPorCamara ||= new Map<string, number>());

/**
 * Motor de reglas de notificación, compartido por los tres modos.
 *
 * Hasta ahora las reglas solo servían para Filas (aforo/entrada/salida) y LPR
 * mandaba un Telegram por su cuenta, salteándose destinatarios, horarios,
 * plantillas y antirrebote. Acá entran los tres por la misma puerta.
 */

export type Modulo = "QUEUE" | "LPR" | "FACE" | "INTRUSION" | "GPS";

export type EventoNotificable = {
    modulo: Modulo;
    /** ALLOW | DENY | UNKNOWN | WATCHLIST — y en INTRUSION: LINECROSS | INTRUSION | REGION_ENTER | REGION_EXIT */
    evento: string;
    /** Intrusión: qué clasificó la cámara (human | vehicle), si lo dijo. */
    clase?: string | null;
    deviceId?: string | null;
    deviceName?: string | null;
    /** Matrícula (LPR) o nombre de la persona (FACE). */
    plate?: string | null;
    personName?: string | null;
    direction?: string | null;
    snapshotPath?: string | null;
    /**
     * Cuándo pasó (ISO o epoch ms). El clip de la alerta se corta alrededor de este momento;
     * si falta se usa el de encolado, que llega tarde lo que tarde el evento en llegar acá.
     */
    instante?: string | number | null;
    extra?: Record<string, any>;
};

type Destinatario = { id: string; name: string; channel: string; address: string; enabled: boolean };
type Plantilla = { id: string; name: string; channel: string; body: string };

async function ajuste<T>(clave: string, porDefecto: T): Promise<T> {
    try {
        const s = await prisma.setting.findUnique({ where: { key: clave } });
        if (!s?.value) return porDefecto;
        return JSON.parse(s.value) as T;
    } catch { return porDefecto; }
}

const ETIQUETA: Record<string, string> = {
    ALLOW: "Acceso permitido",
    DENY: "Acceso denegado",
    UNKNOWN: "No reconocido",
    WATCHLIST: "Vehículo en seguimiento",
    PARKED: "Vehículo estacionó",
    LEFT: "Vehículo se retiró",
    LINECROSS: "Cruce de línea",
    INTRUSION: "Intrusión en zona",
    REGION_ENTER: "Entrada a zona",
    REGION_EXIT: "Salida de zona",
    // Cámaras térmicas (30/12): la detección de fuego y la alarma de calor del equipo.
    FUEGO: "Fuego (cámara térmica)",
    CALOR: "Alarma de calor (cámara térmica)",
    CENTRAL: "Alarma de central",
    // Un evento de central que nadie tomó, o que se tomó y no se trató, a tiempo (lib/centrales/tratamiento).
    CENTRAL_ESCALADO: "Alarma de central sin atender",
    // Los rastreadores GPS (lib-gps-eventos.js): los que avisa el equipo y los que se deducen.
    GPS_SOS: "Botón de pánico (SOS)",
    GPS_CORTE: "Le cortaron la alimentación al rastreador",
    GPS_VIBRACION: "Vibración en el vehículo",
    GPS_VELOCIDAD: "Exceso de velocidad",
    GPS_MOVIMIENTO: "Se mueve con el motor apagado",
    GPS_BATERIA: "Batería del vehículo baja",
    GPS_BATERIA_EQUIPO: "Batería interna del rastreador baja",
    GPS_DESARME: "Desarmaron el rastreador",
    GPS_OTRA: "Alarma del rastreador",
    GPS_GEOCERCA_ENTRA: "Entró a una geocerca",
    GPS_GEOCERCA_SALE: "Salió de una geocerca",
    GPS_SIN_REPORTE: "Dejó de reportar",
    GPS_VOLVIO: "Volvió a reportar",
    GPS_SALTO: "Posición imposible",
    GPS_LPR_LEJOS: "Matrícula leída lejos del rastreador",
    GPS_INHIBIDOR: "Detectó un inhibidor de señal",
    GPS_CHOQUE: "Detectó un choque",
    GPS_TEMPERATURA: "Temperatura del motor alta",
    GPS_FALLA_MOTOR: "El motor guardó un código de falla",
    GPS_FRENADA: "Frenada brusca",
    GPS_ACELERACION: "Aceleración brusca",
    GPS_GIRO: "Giro brusco",
};
const TIPO_CENTRAL: Record<string, string> = { ROBO: "Robo", PANICO: "Pánico", INCENDIO: "Incendio", SABOTAJE: "Sabotaje", COACCION: "Coacción", MEDICA: "Emergencia médica", GAS: "Gas", AGUA: "Pérdida de agua", TEMPERATURA: "Temperatura", GENERAL: "Alarma" };
const CLASE: Record<string, string> = { human: "Persona", vehicle: "Vehículo" };

/** Reemplaza las variables de la plantilla con lo que trae el evento. */
function armarTexto(plantilla: string | null, ev: EventoNotificable, ahora: Date, canal = "") {
    // Negrita según el canal: WhatsApp *así*, Telegram <b>así</b> (va como HTML).
    const b = (x: string) => (canal === "whatsapp" ? `*${x}*` : canal === "telegram" ? `<b>${x}</b>` : x);
    const quien = ev.plate || ev.personName || "—";
    const vars: Record<string, string> = {
        // La alarma de una central dice qué fue (robo, pánico, incendio…): viene en extra.eventType.
        "{evento}": ev.evento === "CENTRAL" ? `${TIPO_CENTRAL[String(ev.extra?.eventType || "")] || "Alarma"} · central de alarma` : ETIQUETA[ev.evento] || ev.evento,
        "{modulo}": ev.modulo,
        "{device}": ev.deviceName || "—",
        "{zone}": ev.deviceName || "—",
        "{channel}": ev.direction === "EXIT" ? "Salida" : "Entrada",
        "{plate}": ev.plate || "—",
        "{persona}": ev.personName || "—",
        "{quien}": quien,
        "{time}": hora(ahora),
        "{date}": fecha(ahora),
        "{clase}": CLASE[String(ev.clase || "")] || "—",
        "{count}": String(ev.extra?.count ?? ""),
        "{threshold}": String(ev.extra?.threshold ?? ""),
        "{wait}": String(ev.extra?.wait ?? ""),
        // Lo que dice la chapa (lib/categoria-chapa): «Ambulancia de Montevideo», «Particular de Canelones».
        "{tipo}": leerChapa(ev.plate)?.frase || "—",
        // Por qué se escaló un evento de central: «Nadie lo tomó en 2 min».
        "{motivo}": String(ev.extra?.motivo ?? ""),
        // Lista Amarilla: cuánto se la vio antes («5.ª lectura en 7 días… · anterior: ayer 22:14 en
        // Portón Sur»). La frase ya viene armada del servidor de eventos (lib-contexto-vigilancia).
        "{contexto}": String(ev.extra?.contexto ?? ""),
        // GPS: lo que acompaña al evento («11,6 V», «32 km/h»), dónde fue y el enlace para abrirlo.
        "{detalle}": String(ev.extra?.detalle ?? ""),
        "{lugar}": String(ev.extra?.lugar ?? ""),
        "{mapa}": String(ev.extra?.mapa ?? ""),
        // Intrusión: «Cliente · Área» del equipo (Intrusión → Clientes, Dispositivos → Áreas).
        "{cliente}": String((ev as any).donde || ""),
    };
    const base = plantilla || (ev.modulo === "GPS"
        /* Un rastreador no tiene «entrada/salida» ni «clase»: tiene un vehículo, un dato y un
           lugar. El enlace al mapa va en el texto porque es lo primero que quiere quien recibe
           «se mueve con el motor apagado»: verlo, sin entrar a ningún panel. */
        ? `📍 {evento}\n{device}${ev.plate ? " · {plate}" : ""}${ev.extra?.detalle ? "\n{detalle}" : ""}${ev.extra?.mapa ? "\n{mapa}" : ""}\n{date} {time}`
        : ev.modulo === "FACE"
        ? "👤 {evento}\n{persona}\n{device} · {channel}\n{date} {time}"
        // Una central no tiene «clase» (persona, vehículo): sin el «· —» que quedaba colgando.
        : ev.modulo === "INTRUSION" && ev.evento === "CENTRAL"
            ? "🚨 {evento}\n{device}\n{date} {time}"
        : ev.modulo === "INTRUSION" && ev.evento === "CENTRAL_ESCALADO"
            ? "⏰ {evento}\n{device}\n{motivo}\n{date} {time}"
        // La tarjeta del aviso de intrusión (3/12): qué, dónde, quién, cuándo; debajo van los botones.
        : ev.modulo === "INTRUSION"
            ? `🚨 ${b("{evento}")}${(ev as any).donde ? `\n🏢 ${b("{cliente}")}` : ""}\n📍 {device}${CLASE[String(ev.clase || "")] ? "\n🔎 {clase}" : ""}\n🕒 {date} · {time}`
            // Una chapa especial dice qué es al lado («SAM1234 · Ambulancia de Montevideo»).
            : tipoDeChapa(ev.plate) ? "🚗 {evento}\n{plate} · {tipo}\n{device} · {channel}\n{date} {time}"
            : "🚗 {evento}\n{plate}\n{device} · {channel}\n{date} {time}");
    // Sin plantilla propia, una lectura de la Lista Amarilla suma su contexto al final. Una
    // plantilla escrita a mano no se toca: quien la quiera, pone {contexto}.
    const conContexto = !plantilla && ev.evento === "WATCHLIST" && ev.extra?.contexto ? `${base}\n📍 {contexto}` : base;
    return Object.entries(vars).reduce((t, [k, v]) => t.split(k).join(v), conContexto);
}

/** ¿La regla está dentro de su ventana de días y horas? */
function enHorario(regla: any, ahora: Date) {
    // En la hora del SITIO, no la del servidor (1/12, SST: el servidor está en UTC y una regla
    // «de 19 a 7» se evaluaba tres horas corrida).
    const p = new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(ahora);
    const v = (t: string) => p.find((x) => x.type === t)?.value || "";
    const dia = ({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 } as Record<string, number>)[v("weekday")] || 1;
    const dias = String(regla.daysOfWeek || "1,2,3,4,5,6,7").split(",").map((d: string) => Number(d.trim()));
    if (!dias.includes(dia)) return false;
    const hhmm = `${v("hour").padStart(2, "0")}:${v("minute").padStart(2, "0")}`;
    const desde = regla.startTime || "00:00";
    const hasta = regla.endTime || "23:59";
    // Una ventana que cruza la medianoche (22:00 a 06:00) también tiene que valer.
    return desde <= hasta ? hhmm >= desde && hhmm <= hasta : hhmm >= desde || hhmm <= hasta;
}

/**
 * Evalúa las reglas del módulo y encola lo que corresponda. Nunca lanza: una
 * notificación que falla no puede frenar un acceso.
 */
export async function notificarEvento(ev: EventoNotificable): Promise<number> {
    try {
        const ahora = new Date();
        const reglas = await prisma.notificationRule.findMany({
            where: { enabled: true, modulo: ev.modulo as any },
        });
        if (reglas.length === 0) return 0;

        // Silenciado (lib-silencios: todo, el cliente, el área, el grabador o la cámara): el evento ya
        // está guardado y a la vista en el monitor; lo único que no pasa es el aviso. Tampoco va al resumen.
        if (ev.modulo === "INTRUSION" && ev.deviceId) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const s = await require("../../lib-silencios.js").deEvento(prisma, { deviceId: ev.deviceId, nvrId: (ev as any).nvrId || null }).catch(() => null);
            if (s) return 0;
        }

        const [destinatarios, plantillas] = await Promise.all([
            ajuste<Destinatario[]>("DISPATCH_RECIPIENTS", []),
            ajuste<Plantilla[]>("DISPATCH_TEMPLATES", []),
        ]);

        let encolados = 0;
        let delCliente: string[] = [];
        /** Los destinos propios del cliente por los otros canales (12/12): correo y Telegram. */
        const delClientePor: Record<string, string[]> = { email: [], telegram: [] };
        let donde = "";
        if (ev.modulo === "INTRUSION" && ev.deviceId) {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const L = require("../../lib-clientes.js");
                const c = await L.clienteDe(prisma, ev.deviceId, (ev as any).nvrId || null);
                delCliente = limpiarAvisos(c?.avisos).map((x) => (x.endsWith("@g.us") ? x : `${x}@c.us`));
                delClientePor.email = limpiarCorreos(c?.avisosCorreo);
                delClientePor.telegram = limpiarTelegram(c?.avisosTelegram);
                // De quién es y dónde queda, para el texto del aviso y su botonera (3/12).
                donde = (await L.ubicacion(prisma, { deviceId: ev.deviceId, nvrId: (ev as any).nvrId || null })).texto || "";
            } catch { /* sin cliente: sólo los generales */ }
        }

        // Con el clip en alertas prendido, WhatsApp y Telegram esperan a que exista el tramo
        // posterior del video (segundos "después" + lo que tarda el NVR en exponerlo). Apagado,
        // salen al instante como siempre. Se calcula una vez por evento.
        const conClip = (await prisma.setting.findUnique({ where: { key: "DISPATCH_ANIMATED" } }).catch(() => null))?.value === "true";
        const demoraClipMs = conClip ? ((await ventanaAlerta()).despues + MARGEN_GRABACION_SEG) * 1000 : 0;
        const instante = ev.instante != null && !Number.isNaN(new Date(ev.instante as any).getTime()) ? new Date(ev.instante as any) : ahora;

        /** Encola los avisos de una regla por todos sus canales y destinatarios. `veredicto`: el de omni-vision, si se esperó. */
        const encolar = async (regla: (typeof reglas)[number], veredicto?: string | null): Promise<number> => {
            let n = 0;
            const canales = String(regla.channels || "telegram").split(",").map((c) => c.trim().toLowerCase()).filter(Boolean);
            /*
             * Los destinos propios de un cliente reciben sus eventos por el canal que eligieron aunque la regla
             * no lo tenga marcado (12/12, Mauricio: «debe permitir correo y Telegram también»): cargarle un correo
             * a un cliente y que no llegara nada porque la regla general sólo dice WhatsApp no se entendía. Por
             * esos canales agregados va SÓLO a los del cliente, no a los destinatarios generales.
             */
            const soloCliente = new Set<string>();
            if (delCliente.length && !canales.includes("whatsapp")) soloCliente.add("whatsapp");
            for (const k of ["email", "telegram"]) if (delClientePor[k].length && !canales.includes(k)) soloCliente.add(k);

            for (const canal of [...canales, ...soloCliente]) {
                const plantilla = plantillas.find((t) => t.channel === canal) || plantillas.find((t) => t.channel === "all");
                // La hora del texto es la del evento, no la de encolado: con el clip la alerta sale unos segundos después.
                // Si se esperó a omni-vision, el aviso lo dice: quien lo recibe sabe que no es una sombra.
                const texto = armarTexto(plantilla?.body || null, { ...ev, donde } as any, instante, canal) + (veredicto && VEREDICTOS[veredicto as Veredicto] ? `\nVerificado por omni-vision: ${VEREDICTOS[veredicto as Veredicto].rotulo.toLowerCase()}` : "");

                // Un despacho por destinatario de ese canal; si no hay ninguno,
                // uno solo y que el worker use el destino por defecto.
                const suyos = destinatarios.filter((d) => d.enabled !== false && d.channel === canal && d.address);
                const generales: (string | null)[] = soloCliente.has(canal) ? [] : suyos.length ? suyos.map((d) => d.address) : [null];
                // Los del CLIENTE de ese equipo (Intrusión → Clientes → Avisos): reciben sólo lo suyo, además de los generales.
                const suyosDelCliente = canal === "whatsapp" ? delCliente : delClientePor[canal] || [];
                const objetivos: (string | null)[] = [...generales, ...suyosDelCliente.filter((x) => !generales.includes(x))];

                for (const destino of objetivos) {
                    await enqueueDispatch({
                        type: "ALERT",
                        channel: canal,
                        /* Un GPS no tiene video: ni se espera al clip ni se le pide una foto. Sin
                           el `deviceId`, el despacho sale como texto en vez de ir a buscarle un
                           cuadro a un equipo que no tiene cámara. */
                        delayMs: ev.modulo !== "GPS" && (canal === "whatsapp" || canal === "telegram") ? Math.max(0, demoraClipMs - (Date.now() - instante.getTime())) : 0,
                        ruleId: regla.id,
                        deviceId: ev.modulo === "GPS" ? null : ev.deviceId || null,
                        payload: {
                            evento: ev.evento,
                            modulo: ev.modulo,
                            ruleName: regla.name,
                            deviceName: ev.deviceName,
                            channelName: ev.modulo === "GPS" ? "GPS" : ev.modulo === "INTRUSION" ? (CLASE[String(ev.clase || "")] || "Intrusión") : (ev.direction === "EXIT" ? "Salida" : "Entrada"),
                            plate: ev.plate || null,
                            persona: ev.personName || null,
                            asunto: `${ETIQUETA[ev.evento] || ev.evento} · ${ev.plate || ev.personName || ev.deviceName || ""}`.trim(),
                            snapshotPath: ev.snapshotPath || null,
                            instante: instante.toISOString(),
                            text: texto,
                            donde: donde || null,
                            ...(destino ? { to: destino, chatId: destino } : {}),
                            ...(ev.extra || {}),
                            ...(veredicto ? { verificacion: veredicto } : {}),
                        },
                    });
                    n++;
                }
            }

            return n;
        };
        const diferidas: (typeof reglas)[number][] = [];

        for (const regla of reglas) {
            // Cámara: null en la regla significa "cualquiera".
            if (regla.deviceId && regla.deviceId !== ev.deviceId) continue;

            // Evento: vacío significa "cualquiera".
            const pedidos = String(regla.eventos || "").split(",").map((e) => e.trim().toUpperCase()).filter(Boolean);
            if (pedidos.length && !pedidos.includes(ev.evento.toUpperCase())) continue;

            // Tipo de chapa (taxi, policía, ambulancia…): vacío significa "cualquiera". Sólo por las
            // letras de la chapa: el aspecto (taxi por OmniVision) llega después, no al leer.
            const tipos = String((regla as any).tiposChapa || "").split(",").map((t) => t.trim()).filter(Boolean);
            if (tipos.length) {
                const tipo = tipoDeChapa(ev.plate);
                if (!tipo || !tipos.includes(tipo)) continue;
            }

            if (!enHorario(regla, ahora)) continue;

            /*
             * Intrusión (1/12, SST): el antirrebote es POR CÁMARA. Con uno solo por regla, la ráfaga
             * de una cámara (una persona que cruza dispara cinco veces en un minuto) callaba a todas
             * las demás durante el enfriamiento, y sin enfriamiento salía un aviso por disparo. Así
             * sale UNO por episodio de cada cámara, y otra cámara avisa enseguida. Como mínimo se
             * espera lo que dura un episodio, aunque la regla diga menos.
             */
            if (ev.modulo === "INTRUSION") {
                const clave = `${regla.id}|${ev.deviceId || ""}`;
                const espera = Math.max(EPISODIO_SEG, regla.cooldownSec || 0, await esperaPorCamaraSeg()) * 1000;
                const ultimo = ultimoPorCamara.get(clave) || 0;
                if (ahora.getTime() - ultimo < espera) { ultimoPorCamara.set(clave, ultimo); continue; }
                ultimoPorCamara.set(clave, ahora.getTime());
                if (ultimoPorCamara.size > 5000) for (const [k, t] of ultimoPorCamara) if (ahora.getTime() - t > 6 * 3_600_000) ultimoPorCamara.delete(k);
                // El freno (src/lib/freno-avisos.ts): cámara ruidosa o tope general → va al resumen.
                const canalesR = String(regla.channels || "").split(",").map((c) => c.trim().toLowerCase()).filter(Boolean);
                const destinos = canalesR.flatMap((canal): { canal: string; destino: string | null }[] => { const suyos = destinatarios.filter((d) => d.enabled !== false && d.channel === canal && d.address); return suyos.length ? suyos.map((d) => ({ canal, destino: d.address })) : [{ canal, destino: null }]; });
                if (!(await pasaElFreno({ reglaId: regla.id, reglaNombre: regla.name, camara: ev.deviceId || ev.deviceName || "?", nombre: `${donde ? donde.split(" · ")[0] + " · " : ""}${ev.deviceName || "Cámara"}`, destinos, ahora }))) continue;
            } else
            // Antirrebote: no repetir la misma regla dentro de su enfriamiento.
            if (regla.cooldownSec > 0 && regla.lastFiredAt) {
                const pasaron = (ahora.getTime() - new Date(regla.lastFiredAt).getTime()) / 1000;
                if (pasaron < regla.cooldownSec) continue;
            }

            // Doble verificación: la regla espera a omni-vision (lib/doble-verificacion), fuera de este pedido.
            if (ev.modulo === "INTRUSION" && (regla as any).verificacion === "confirmada") { diferidas.push(regla); continue; }

            encolados += await encolar(regla);
            await prisma.notificationRule.update({
                where: { id: regla.id },
                data: { lastFiredAt: ahora },
            }).catch(() => { });
        }

        if (diferidas.length) void (async () => {
            const { detectionId, veredicto } = await esperarVeredicto(ev);
            const avisa = veredicto == null || AVISAN.includes(veredicto);
            await anotarAviso(detectionId, veredicto == null ? "SIN_VEREDICTO" : avisa ? "ENVIADO" : "RETENIDO");
            if (!avisa) { console.log(`[reglas] aviso retenido por la doble verificación: ${ev.deviceName || ev.deviceId} · ${veredicto}`); return; }
            for (const regla of diferidas) {
                await encolar(regla, veredicto);
                await prisma.notificationRule.update({ where: { id: regla.id }, data: { lastFiredAt: new Date() } }).catch(() => { });
            }
        })().catch((e) => console.error("[reglas] doble verificación:", e?.message || e));

        return encolados;
    } catch (e: any) {
        console.error("[reglas] fallo evaluando notificaciones:", e?.message || e);
        return 0;
    }
}
