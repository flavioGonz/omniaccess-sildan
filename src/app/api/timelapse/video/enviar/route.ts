import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";
import { configTelegramVideo, enviarVideoTelegram, htmlTg, TELEGRAM_VIDEO_MAX_BYTES } from "@/lib/telegram-video";
import { enviarVideoWaha, estadoSesionWhatsApp } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
/** WhatsApp corta bastante antes que Telegram: por encima de esto el teléfono lo recibe como documento o lo rechaza. */
const WHATSAPP_MAX_BYTES = 15 * 1024 * 1024;

/** Una copia liviana para mandar (720 de alto, compresión fuerte): el original se queda como está en el almacén. */
function achicar(origen: string, destino: string, altoMax: number, crf: number): Promise<boolean> {
    return new Promise((ok) => {
        const h = spawn("nice", ["-n", "19", "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", origen, "-vf", `scale=-2:'min(${altoMax},ih)'`, "-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf), "-threads", "2",
            "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", destino], { stdio: "ignore" });
        const t = setTimeout(() => { try { h.kill("SIGKILL"); } catch { /* ya terminó */ } }, 240_000);
        h.on("error", () => { clearTimeout(t); ok(false); });
        h.on("close", (c) => { clearTimeout(t); ok(c === 0); });
    });
}

/**
 * POST /api/timelapse/video/enviar { id, canal: "telegram" | "whatsapp", destino? } — manda un video ya armado
 * (13/12/2026, Mauricio: «enviar por Telegram o WhatsApp directamente»). Lo dispara una persona con un clic, con
 * el permiso «Editar timelapses». Telegram: al grupo configurado, o al chat que se diga. WhatsApp: al número o
 * grupo que se diga (no hay destinatario por defecto: nunca sale un WhatsApp a alguien que no se eligió).
 * Si el video pesa más de lo que el canal acepta, se manda una copia más liviana y se dice.
 */
export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "enviar videos de timelapse"); if (no) return no;
    const b = await req.json().catch(() => ({}));
    const canal = b?.canal === "whatsapp" ? "whatsapp" : b?.canal === "telegram" ? "telegram" : null;
    if (!canal) return NextResponse.json({ ok: false, error: "Falta por dónde mandarlo." }, { status: 400 });
    const destino = String(b?.destino || "").trim().slice(0, 60);
    const v = await prisma.timelapseVideo.findUnique({ where: { id: String(b?.id || "") }, include: { timelapse: { select: { nombre: true } } } });
    if (!v?.clave || v.estado !== "LISTO") return NextResponse.json({ ok: false, error: "Ese video no existe o todavía no está armado." }, { status: 404 });

    let tg: Awaited<ReturnType<typeof configTelegramVideo>> = null;
    if (canal === "telegram") {
        tg = await configTelegramVideo();
        if (!tg || !(destino || tg.grupo)) return NextResponse.json({ ok: false, error: "Telegram no está configurado (falta el bot o el grupo)." }, { status: 409 });
    } else {
        if (!destino) return NextResponse.json({ ok: false, error: "Decí a qué número o grupo de WhatsApp mandarlo." }, { status: 400 });
        const e = await estadoSesionWhatsApp().catch(() => null);
        if (!e?.ok) return NextResponse.json({ ok: false, error: `WhatsApp no está en condiciones de mandar${e?.motivo ? `: ${e.motivo}` : ""}.` }, { status: 409 });
    }

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "timelapse-envio-"));
    try {
        const original = path.join(dir, "video.mp4");
        try { const o = await (await getS3Client()).send(new GetObjectCommand({ Bucket: BUCKET, Key: v.clave })); fs.writeFileSync(original, Buffer.from(await o.Body!.transformToByteArray())); }
        catch { return NextResponse.json({ ok: false, error: "No se pudo leer el video del almacén." }, { status: 502 }); }
        const tope = canal === "telegram" ? TELEGRAM_VIDEO_MAX_BYTES - 1024 * 1024 : WHATSAPP_MAX_BYTES;
        let archivo = original, liviano = false;
        for (const [alto, crf] of [[1080, 26], [720, 28], [480, 31]] as const) {
            if (fs.statSync(archivo).size <= tope) break;
            const chico = path.join(dir, `liviano-${alto}.mp4`);
            if (!(await achicar(original, chico, alto, crf))) break;
            archivo = chico; liviano = true;
        }
        if (fs.statSync(archivo).size > tope) return NextResponse.json({ ok: false, error: `Aun achicado, el video pesa más de lo que acepta ${canal === "telegram" ? "Telegram (50 MB)" : "WhatsApp"}. Armalo más corto.` }, { status: 413 });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const s: any = await getSession().catch(() => null);
        const titulo = String((v.opciones as { titulo?: string } | null)?.titulo || v.timelapse.nombre);
        const dias = `${v.desde.toLocaleDateString("es-UY", { timeZone: "America/Montevideo", day: "numeric", month: "short" })}${v.hasta.getTime() - v.desde.getTime() > 86_400_000 ? ` al ${new Date(v.hasta.getTime() - 1).toLocaleDateString("es-UY", { timeZone: "America/Montevideo", day: "numeric", month: "short" })}` : ""}`;
        if (canal === "telegram") {
            const r = await enviarVideoTelegram({ token: tg!.token, chatId: destino || tg!.grupo, archivo, nombre: "timelapse.mp4", pie: `🎞️ <b>${htmlTg(titulo)}</b>\nTimelapse · ${htmlTg(dias)}${s?.name ? `\nLo mandó ${htmlTg(s.name)}` : ""}`, segundos: v.segundos || undefined });
            if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 502 });
        } else {
            const r = await enviarVideoWaha({ telefono: destino, urlRelativa: "", base64: async () => fs.readFileSync(archivo).toString("base64"), leyenda: `🎞️ ${titulo}\nTimelapse · ${dias}` });
            if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "WhatsApp no aceptó el video." }, { status: 502 });
        }
        return NextResponse.json({ ok: true, liviano, bytes: fs.statSync(archivo).size });
    } finally {
        // La carpeta temporal es de este pedido (mkdtemp): se va siempre.
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* el sistema limpia /tmp */ }
    }
}
