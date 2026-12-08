export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { authenticatedRequest } from "@/lib/digest-auth";
import { resolveNvrById } from "@/lib/nvr-resolve";
import { rtspViaNvr } from "@/lib/go2rtc-sync";
import { spawn } from "child_process";

// GET /api/nvr/snapshot?ch=N&nvr=<id> -> JPEG del canal N del NVR (foto para identificar cámaras)
export async function GET(req: NextRequest) {
    const ch = req.nextUrl.searchParams.get("ch");
    if (!ch || !/^\d+$/.test(ch)) return new Response("bad ch", { status: 400 });
    // Un grabador Hikvision por ISUP no tiene dirección: la foto la da el servicio de ISUP, sacada del video del canal.
    {
        const { prisma } = await import("@/lib/prisma"); const { ISUP } = await import("@/lib/hik-isup");
        const n = await prisma.device.findUnique({ where: { id: req.nextUrl.searchParams.get("nvr") || "" }, select: { id: true, ip: true, brand: true } }).catch(() => null);
        if (n && String(n.brand).toUpperCase() === "HIKVISION" && String(n.ip || "").startsWith("p2p:")) {
            try {
                const r = await fetch(`${ISUP}/foto?deviceId=${encodeURIComponent(n.id)}&canal=${ch}`, { signal: AbortSignal.timeout(20000) });
                if (r.ok) return new Response(Buffer.from(await r.arrayBuffer()), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
            } catch { /* cae al error */ }
            return new Response("err", { status: 502 });
        }
    }
    const conn = await resolveNvrById(req.nextUrl.searchParams.get("nvr"));
    if (!conn) return new Response("no nvr", { status: 404 });
    if (conn.brand === "DAHUA") {
        // Conectado por P2P (8/12): la foto sale primero de su video por ese canal. Ir a su dirección, si está caída, son 24 s de espera para nada.
        const nvrId = req.nextUrl.searchParams.get("nvr") || "";
        const { videoPorRegistro, vivoPorRegistro } = await import("@/lib/registro-video");
        if (await videoPorRegistro(nvrId, true)) {
            const { prisma } = await import("@/lib/prisma"); const { getChannelMap } = await import("@/lib/nvr-resolve");
            const ipCam = Object.entries(await getChannelMap()).find(([, v]) => v?.nvrId === nvrId && Number(v.ch) === Number(ch))?.[0];
            const cam = ipCam ? await prisma.device.findFirst({ where: { ip: ipCam }, select: { id: true } }).catch(() => null) : null;
            let b: Buffer | null = null;
            if (cam) { try { const r = await fetch(`http://127.0.0.1:1984/api/frame.jpeg?src=lpr_${cam.id}`, { cache: "no-store", signal: AbortSignal.timeout(7000) }); if (r.ok) { const x = Buffer.from(await r.arrayBuffer()); if (x.length > 1000) b = x; } } catch { /* sigue */ } }
            if (!b) b = await cuadroRtsp(vivoPorRegistro(nvrId, Number(ch), false));
            if (b) return new Response(new Uint8Array(b), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
        }
        for (const a of ["DIGEST", "BASIC"]) {
            try {
                const dev: any = { ip: conn.ip, username: conn.user, password: conn.pass, authType: a };
                const buf = await authenticatedRequest("GET", `/cgi-bin/snapshot.cgi?channel=${ch}`, dev, { responseType: "arraybuffer", accept: "image/jpeg", timeout: 12000 });
                return new Response(Buffer.from(buf), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
            } catch { /* next */ }
        }
        return new Response("err", { status: 502 });
    }
    for (const a of ["DIGEST", "BASIC"]) {
        try {
            const dev: any = { ip: conn.ip, username: conn.user, password: conn.pass, authType: a };
            const buf = await authenticatedRequest("GET", `/ISAPI/Streaming/channels/${ch}01/picture`, dev, { responseType: "arraybuffer", accept: "image/jpeg", timeout: 12000 });
            return new Response(Buffer.from(buf), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
        } catch { /* try next */ }
    }
    // Algunos canales no dan foto por ISAPI (el VPro de Otto Villa contesta «Invalid Operation» en los
    // de cámaras de otra marca o agregadas por otro protocolo): un cuadro de su video, por el NVR.
    const cuadro = await cuadroRtsp(rtspViaNvr(conn, Number(ch), false)) || await cuadroRtsp(rtspViaNvr(conn, Number(ch), true));
    if (cuadro) return new Response(new Uint8Array(cuadro), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
    return new Response("err", { status: 502 });
}

/** Un cuadro JPEG de un RTSP (ffmpeg, con tope). */
const CUADRO_MS = 9000;
function cuadroRtsp(url: string): Promise<Buffer | null> {
    return new Promise((resolve) => {
        const partes: Buffer[] = [];
        let listo = false;
        const fin = (b: Buffer | null) => { if (listo) return; listo = true; try { p.kill("SIGKILL"); } catch { } resolve(b); };
        const p = spawn("ffmpeg", ["-v", "error", ...(url.startsWith("rtsp") ? ["-rtsp_transport", "tcp"] : ["-skip_frame", "nokey"]), "-i", url, "-frames:v", "1", "-vf", "scale='min(960,iw)':-2", "-f", "image2", "-vcodec", "mjpeg", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
        const t = setTimeout(() => fin(null), CUADRO_MS);
        p.stdout.on("data", (d: Buffer) => partes.push(d));
        p.on("close", () => { clearTimeout(t); const b = Buffer.concat(partes); fin(b.length > 1000 ? b : null); });
        p.on("error", () => { clearTimeout(t); fin(null); });
    });
}
