import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET, ZONA_SITIO } from "@/lib/timelapse";
import { configTelegramVideo, htmlTg } from "@/lib/telegram-video";
import { estadoSesionWhatsApp, sendOpenWAImage, telefonoWhatsApp } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
const xml = (t: string) => t.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c] as string));
const fecha = (d: Date) => d.toLocaleDateString("es-UY", { timeZone: ZONA_SITIO, weekday: "long", day: "numeric", month: "long", year: "numeric" });

/**
 * EL ANTES Y DESPUÉS, como una imagen para compartir (13/12/2026): dos fotos de la MISMA cámara de un timelapse, una
 * al lado de la otra, cada una con su rótulo y su fecha, y el nombre del timelapse abajo.
 *  GET  ?a=<foto>&b=<foto>[&descargar=1]              → el JPEG.
 *  POST { a, b, canal: "telegram" | "whatsapp", destino? } → lo manda. Pide «Editar timelapses».
 */
async function componer(a: string, b: string): Promise<{ jpeg: Buffer; titulo: string; pie: string } | { error: string; status: number }> {
    const fotos = await prisma.timelapseFoto.findMany({ where: { id: { in: [a, b] }, estado: "OK", clave: { not: null } }, include: { timelapse: { select: { nombre: true } } } });
    const fa = fotos.find((f) => f.id === a), fb = fotos.find((f) => f.id === b);
    if (!fa || !fb) return { error: "Alguna de las dos fotos ya no existe.", status: 404 };
    if (fa.timelapseId !== fb.timelapseId || fa.deviceId !== fb.deviceId) return { error: "Las dos fotos tienen que ser de la misma cámara.", status: 400 };
    const [antes, despues] = fa.instante <= fb.instante ? [fa, fb] : [fb, fa];
    const s3 = await getS3Client(), sharp = (await import("sharp")).default;
    const bajar = async (clave: string) => Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: clave }))).Body!.transformToByteArray());
    try {
        const W = 1600, H = 900, sep = 12, pieH = 96, letra = 34;
        // «fill»: las fotos de subflujo vienen apretadas y la casilla es 16:9, igual que en el video.
        const [ia, ib, cam] = await Promise.all([
            sharp(await bajar(antes.clave!)).resize(W, H, { fit: "fill" }).toBuffer(), sharp(await bajar(despues.clave!)).resize(W, H, { fit: "fill" }).toBuffer(),
            prisma.device.findUnique({ where: { id: antes.deviceId }, select: { name: true } }).catch(() => null),
        ]);
        const rotulo = (x: number, t: string, f: string) => `<rect x="${x}" y="0" width="${W}" height="150" fill="url(#v)"/><text x="${x + 44}" y="62" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${letra}" letter-spacing="6" fill="#fff">${t}</text><text x="${x + 44}" y="104" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" fill="#fff" fill-opacity="0.88">${xml(f)}</text>`;
        const titulo = antes.timelapse.nombre, pie = `${cam?.name || "Cámara"}  ·  ${titulo}`;
        const capa = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W * 2 + sep}" height="${H + pieH}"><defs><linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.62"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>${rotulo(0, "ANTES", fecha(antes.instante))}${rotulo(W + sep, "DESPUÉS", fecha(despues.instante))}<text x="44" y="${H + 60}" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="30" fill="#fff">${xml(pie)}</text></svg>`);
        const jpeg = await sharp({ create: { width: W * 2 + sep, height: H + pieH, channels: 3, background: "#0b0b0f" } })
            .composite([{ input: ia, left: 0, top: 0 }, { input: ib, left: W + sep, top: 0 }, { input: capa, left: 0, top: 0 }]).jpeg({ quality: 88 }).toBuffer();
        return { jpeg, titulo, pie: `${cam?.name || "Cámara"}: ${fecha(antes.instante)} → ${fecha(despues.instante)}` };
    } catch (e) {
        console.error("[timelapse] comparar", (e as Error)?.message || e);
        return { error: "No se pudieron leer las fotos del almacén.", status: 502 };
    }
}

export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const q = req.nextUrl.searchParams;
    const r = await componer(q.get("a") || "", q.get("b") || "");
    if ("error" in r) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
    const h: Record<string, string> = { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" };
    if (q.get("descargar")) h["Content-Disposition"] = `attachment; filename="antes-y-despues-${r.titulo.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(0, 60)}.jpg"`;
    return new NextResponse(new Uint8Array(r.jpeg), { headers: h });
}

export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "enviar el antes y después"); if (no) return no;
    const b = await req.json().catch(() => ({}));
    const canal = b?.canal === "whatsapp" ? "whatsapp" : b?.canal === "telegram" ? "telegram" : null;
    if (!canal) return NextResponse.json({ ok: false, error: "Falta por dónde mandarlo." }, { status: 400 });
    const destino = String(b?.destino || "").trim().slice(0, 60);
    if (canal === "whatsapp") {
        if (!destino) return NextResponse.json({ ok: false, error: "Decí a qué número o grupo de WhatsApp mandarlo." }, { status: 400 });
        const e = await estadoSesionWhatsApp().catch(() => null);
        if (!e?.ok) return NextResponse.json({ ok: false, error: `WhatsApp no está en condiciones de mandar${e?.motivo ? `: ${e.motivo}` : ""}.` }, { status: 409 });
    }
    const tg = canal === "telegram" ? await configTelegramVideo() : null;
    if (canal === "telegram" && (!tg || !tg.grupo)) return NextResponse.json({ ok: false, error: "Telegram no está configurado (falta el bot o el grupo)." }, { status: 409 });
    const r = await componer(String(b?.a || ""), String(b?.b || ""));
    if ("error" in r) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
    try {
        if (canal === "telegram") {
            const f = new FormData();
            f.append("chat_id", tg!.grupo); f.append("photo", new Blob([new Uint8Array(r.jpeg)], { type: "image/jpeg" }), "antes-y-despues.jpg");
            f.append("caption", `🏗️ <b>${htmlTg(r.titulo)}</b>\nAntes y después · ${htmlTg(r.pie)}`); f.append("parse_mode", "HTML");
            const x = await fetch(`https://api.telegram.org/bot${tg!.token}/sendPhoto`, { method: "POST", body: f, signal: AbortSignal.timeout(40_000) });
            const j = await x.json().catch(() => null);
            if (!j?.ok) return NextResponse.json({ ok: false, error: j?.description || `Telegram respondió ${x.status}` }, { status: 502 });
        } else {
            const chat = destino.includes("@") ? destino : `${telefonoWhatsApp(destino)}@c.us`;
            const w = await sendOpenWAImage(chat, { base64: r.jpeg.toString("base64") }, `🏗️ ${r.titulo}\nAntes y después · ${r.pie}`);
            if (!w.success) return NextResponse.json({ ok: false, error: w.error || "WhatsApp no aceptó la imagen." }, { status: 502 });
        }
    } catch (e) {
        console.error("[timelapse] enviar comparación", (e as Error)?.message || e);
        return NextResponse.json({ ok: false, error: "No se pudo enviar." }, { status: 502 });
    }
    return NextResponse.json({ ok: true });
}
