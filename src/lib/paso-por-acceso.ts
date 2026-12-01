import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { avisarPorSocket } from "@/lib/avisar";
import { notificarEvento } from "@/lib/reglas-notificacion";
import { alLeerMatricula } from "@/lib/visitas/motor";
import { abrirPorLectura } from "@/lib/barrera-omnivision";
import { anotarRepeticion, barreraDeServidor, evaluar } from "@/lib/decision-lpr";

/**
 * Una lectura del contenedor en una cámara que mira un ACCESO se convierte en un evento
 * de acceso — el mismo registro que deja una lectora de barrera.
 *
 * Por qué existe: la cámara de la entrada de San Nicolás (.86) no tiene ANPR; la lee el
 * contenedor por RTSP y sus lecturas quedaban como avistamientos del seguimiento. Para
 * el guardia eso era una entrada que no figuraba en el monitor LPR, ni en el historial,
 * ni en el reporte, ni en el `ultimo` del bot. Un acceso es un acceso venga de donde
 * venga: la diferencia entre ANPR y lectura por RTSP se anota en el evento (Metodo) para
 * que se sepa cómo se leyó, y la confianza del OCR va al lado, porque una lectura al 62 %
 * no vale lo mismo que una al 97 %.
 *
 * La decisión NO se toma acá: la toma la regla única (lib-decision-lpr.js, 30/11), la misma que
 * usa la lectora. Antes este archivo tenía su propia copia —lista negra, padrón y modo, sin
 * proveedores ni invitados— y el jardinero que la lectora dejaba pasar acá quedaba denegado.
 * Mientras el ajuste DECISION_LPR_UNICA esté apagado se escribe la decisión de antes y el porqué
 * anota cuál sería la nueva (etapa de sombra).
 *
 * Por defecto esta cámara no abre nada: "permitido" acá significa "vehículo conocido", igual
 * que en la barrera cuando la decide el servidor y no la cámara. Desde el 14/10 se puede elegir
 * que abra (modo «Lectura OmniVision» con «Abre la barrera», ver lib/barrera-omnivision.ts), y
 * lo que pasó con la barrera queda escrito en el evento: en `details`, como siempre, y como dato
 * en el porqué.
 */

/** Cómo se leyó la chapa; aparece en `details` como `Metodo: …`. */
export const METODO_RTSP = "RTSP Detect";
export const METODO_ANPR = "ANPR";

/**
 * Dos lecturas de la misma chapa en la misma cámara dentro de esta ventana son el mismo
 * paso: el contenedor puede volver a leer al auto que espera en la barrera. Dos minutos
 * es más que lo que tarda un auto en entrar y menos que lo que tarda en salir y volver.
 */
const ANTIRREBOTE_ACCESO_MIN = 2;

type Lectura = {
    sightingId: string;
    plate: string;
    deviceId: string | null | undefined;
    eventType: string | null | undefined;
    confidence: number | null | undefined;
    reads: number | null | undefined;
    snapshotUrl: string | null | undefined;
    timestamp: Date;
    /** Cómo salió la lectura de la ráfaga (cuadros, caracteres en duda, corregidos por la forma): va al porqué. */
    voto?: { cuadros?: number | null; dudas?: unknown; molde?: unknown } | null;
};

/** Devuelve el id del AccessEvent creado, o null si no correspondía. Nunca lanza. */
export async function registrarPasoPorAcceso(l: Lectura): Promise<string | null> {
    try {
        if (!l.deviceId || (l.eventType !== "ENTRY" && l.eventType !== "EXIT")) return null;
        const device = await prisma.device.findUnique({ where: { id: l.deviceId } });
        if (!device || !device.trackAcceso) return null;

        const desde = new Date(l.timestamp.getTime() - ANTIRREBOTE_ACCESO_MIN * 60 * 1000);
        const repetido = await prisma.accessEvent.findFirst({
            where: { deviceId: device.id, plateDetected: l.plate, timestamp: { gte: desde } },
            select: { id: true },
        });
        if (repetido) {
            // No abre un evento nuevo: queda anotado en el que ya estaba que el antirrebote actuó.
            void anotarRepeticion(prisma, repetido.id, "pasada", l.timestamp);
            return repetido.id;
        }

        const d = await evaluar(prisma, {
            chapa: l.plate, instante: l.timestamp, camino: "RTSP",
            // Con qué se leyó: va al porqué, además del texto de `details`.
            lectura: { lector: "omnivision", confianza: l.confidence != null ? Math.round(Number(l.confidence) * 100) : null, lecturas: l.reads, cuadros: l.voto?.cuadros, dudas: l.voto?.dudas, molde: l.voto?.molde },
        });
        const { decision, credencial: credential, negra } = d;

        // Antes de escribir: el auto está esperando frente a la barrera.
        const barrera = await abrirPorLectura(device.id, decision).catch((e) => `no se pudo abrir: ${e?.message || e}`);
        const porque = { ...d.porque, barrera: barreraDeServidor(decision, barrera) };

        const confianza = l.confidence != null ? Math.round(Number(l.confidence) * 100) : null;
        const details = [
            d.textos.negra,
            // Sólo con la regla única prendida: quién es el proveedor o el invitado al que se le permitió.
            d.textos.proveedor, d.textos.invitado,
            `Metodo: ${METODO_RTSP}`,
            confianza != null ? `Confianza: ${confianza}%` : null,
            l.reads != null ? `Lecturas: ${l.reads}` : null,
            barrera ? `Barrera: ${barrera}` : null,
            "Source: Server",
        ].filter(Boolean).join(", ");

        const event = await prisma.accessEvent.create({
            data: {
                deviceId: device.id,
                credentialId: credential?.id || null,
                userId: credential?.user?.id || null,
                timestamp: l.timestamp,
                accessType: "PLATE",
                direction: l.eventType,
                decision,
                porque: porque as unknown as Prisma.InputJsonValue,
                snapshotPath: l.snapshotUrl || null,
                plateNumber: l.plate,
                plateDetected: l.plate,
                details,
            },
        });
        await prisma.plateSighting.update({ where: { id: l.sightingId }, data: { accessEventId: event.id, decision } }).catch(() => null);

        // La misma forma que emite server.js para las lectoras: el monitor no distingue.
        const watch = negra.watch ? { label: negra.watch.label, category: negra.watch.category, color: negra.watch.color, source: negra.watch.origen === "rol" ? "role" : "manual", motivo: negra.watch.motivo } : null;
        avisarPorSocket("access_event", { ...event, device, user: credential?.user || null, direction: event.direction, watch, guest: null, proveedor: d.proveedor });
        notificarEvento({
            modulo: "LPR",
            // El tipo de evento sale de la regla, no de si hay credencial: un invitado permitido es
            // ALLOW y no «desconocido» (en sombra, como antes).
            evento: d.evento,
            deviceId: device.id, deviceName: device.name,
            plate: l.plate, direction: event.direction, snapshotPath: event.snapshotPath,
            instante: l.timestamp.getTime(),
        }).catch(() => 0);
        // Visitas y patrones (cámara interior / de acceso del contenedor). Sin await, como arriba.
        void alLeerMatricula({ modulo: "LPR", evento: d.evento, deviceId: device.id, deviceName: device.name, plate: l.plate, direction: event.direction, instante: l.timestamp.getTime(), accessEventId: event.id });
        if (negra.watch && (negra.watch.category === "BLACKLISTED" || negra.watch.category === "SEARCH")) {
            notificarEvento({
                modulo: "LPR", evento: "WATCHLIST", deviceId: device.id, deviceName: device.name,
                plate: l.plate, direction: event.direction, snapshotPath: event.snapshotPath,
                instante: l.timestamp.getTime(),
                extra: { categoria: negra.watch.category, motivo: negra.motivo, origen: negra.origen },
            } as any).catch(() => 0);
        }
        return event.id;
    } catch (e) {
        console.error("[paso-por-acceso] no se pudo registrar el acceso:", (e as any)?.message);
        return null;
    }
}
