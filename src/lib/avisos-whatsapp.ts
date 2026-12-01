/**
 * Los avisos de salud de los equipos, por WhatsApp (30/11). Nico: «debes incorporar WhatsApp a los
 * avisos que ya tenemos implementados».
 *
 * Los avisos de salud (sin respuesta, hora corrida, disco degradado, imagen tapada o movida, lee
 * peor que lo habitual…) salían sólo por Telegram. Por WhatsApp van por la cola de despachos
 * —la misma de las alertas de LPR e intrusión—: quedan en Despachos con su estado, se reintentan
 * solos y los manda el mismo proceso que ya sabe hablar con WhatsApp.
 *
 * A quién: a los números de Ajustes › WhatsApp (DISPATCH_RECIPIENTS, canal whatsapp), los mismos que
 * reciben las alertas. Sin números cargados sale un solo despacho sin destinatario, y el que manda
 * usa el chat por defecto si hay uno; si no, el despacho queda FALLADO y dice por qué.
 *
 * El despacho va SIN cámara a propósito: con cámara, el que manda le pediría un cuadro (o un clip) al
 * equipo, que puede ser justo el que no contesta. Si el aviso trae foto (los de imagen), se sube al
 * almacén y viaja esa.
 */
import { prisma } from "@/lib/prisma";
import { enqueueDispatch } from "@/lib/dispatch-queue";
import { uploadToS3 } from "@/lib/s3";
import { textoParaWhatsApp } from "@/lib/avisos-equipo";

type Destinatario = { channel?: string; address?: string; enabled?: boolean };

/** Los números prendidos de Ajustes › WhatsApp. No tira: sin poder leerlos, ninguno. */
export async function destinatariosWhatsApp(): Promise<string[]> {
    try {
        const s = await prisma.setting.findUnique({ where: { key: "DISPATCH_RECIPIENTS" } });
        const lista = JSON.parse(s?.value || "[]") as Destinatario[];
        return Array.isArray(lista) ? lista.filter((d) => d && d.channel === "whatsapp" && d.enabled !== false && d.address).map((d) => String(d.address)) : [];
    } catch { return []; }
}

/** Encola el aviso para cada número. `html`: el texto como se escribe para Telegram. Devuelve cuántos encoló. */
export async function avisarPorWhatsApp(html: string, jpeg?: Buffer | null): Promise<number> {
    const texto = textoParaWhatsApp(html);
    if (!texto.trim()) return 0;
    let foto: string | null = null;
    if (jpeg) foto = await uploadToS3(jpeg, `aviso-equipo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`, "image/jpeg", "alarmas").catch(() => null) || null;
    const numeros = await destinatariosWhatsApp();
    const objetivos: (string | null)[] = numeros.length ? numeros : [null];
    let n = 0;
    for (const to of objetivos) {
        await enqueueDispatch({
            type: "ALERT", channel: "whatsapp", deviceId: null,
            payload: { modulo: "SALUD", ruleName: "Aviso de equipo", asunto: texto.split("\n")[0].replace(/\*/g, "").slice(0, 120), text: texto, snapshotPath: foto, ...(to ? { to, chatId: to } : {}) },
        });
        n++;
    }
    return n;
}
