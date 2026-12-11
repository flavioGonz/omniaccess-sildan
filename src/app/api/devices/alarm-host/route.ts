/**
 * /api/devices/alarm-host?deviceId=...
 *  GET  → { hosts, hasOmni } estado del servidor de alarma del equipo
 *  POST → asegura OmniAccess como servidor de alarma (lo agrega si falta)
 *
 * Hikvision: configura un "HTTP Host Notification" (push) en el equipo (ISAPI).
 * Dahua: NO usa push por equipo. OmniAccess se suscribe al NVR por eventManager
 *   (proceso webhooks, pull long-lived). Acá sólo verificamos que el NVR sea
 *   alcanzable y respondamos el estado de esa suscripción — no se escribe nada
 *   en una cámara (que además suele no ser alcanzable directamente).
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { readAlarmHosts, ensureAlarmHost, testAlarmHost, getEventTarget } from "@/lib/isapi-alarmhost";
import { getChannelMap, resolveNvrById } from "@/lib/nvr-resolve";
import { authenticatedRequest } from "@/lib/digest-auth";

export const dynamic = "force-dynamic";

// Registro liviano (Setting ALARM_CONFIGURED_IPS) de qué cámaras tienen el servidor
// de alarma activo → el tile pinta el ícono de alarma. Se actualiza cada vez que se
// consulta/configura el servidor de alarma de un canal.
async function markAlarm(ip: string | null | undefined, on: boolean) {
    if (!ip) return;
    try {
        const row = await prisma.setting.findUnique({ where: { key: "ALARM_CONFIGURED_IPS" } });
        let set: Set<string>; try { set = new Set(JSON.parse(row?.value || "[]")); } catch { set = new Set(); }
        if (on) set.add(ip); else set.delete(ip);
        const value = JSON.stringify([...set]);
        await prisma.setting.upsert({ where: { key: "ALARM_CONFIGURED_IPS" }, update: { value }, create: { key: "ALARM_CONFIGURED_IPS", value } });
    } catch { /* best-effort */ }
}

async function load(id: string) {
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, ip: true, username: true, password: true, authType: true, brand: true, deviceType: true, name: true } });
    return d ? { ...d, authType: d.authType || "DIGEST" } : null;
}

/** Resuelve el NVR dueño de una cámara (o el propio equipo si ya es NVR). */
async function resolveNvr(d: any): Promise<{ id?: string | null; ip: string; name: string; user: string; pass: string } | null> {
    if (String(d.deviceType) === "NVR") {
        return { id: d.id, ip: d.ip, name: d.name || d.ip, user: d.username || "admin", pass: d.password || "" };
    }
    const map = await getChannelMap();
    const entry = d.ip ? map[d.ip] : null;
    const conn = await resolveNvrById(entry?.nvrId);
    if (!conn) return null;
    const nvrDev = conn.nvrId ? await prisma.device.findUnique({ where: { id: conn.nvrId }, select: { name: true } }) : null;
    return { id: conn.nvrId, ip: conn.ip, name: nvrDev?.name || conn.ip, user: conn.user, pass: conn.pass };
}

/** Verifica que el NVR Dahua sea alcanzable y autentique (la suscripción eventManager corre en el proceso webhooks). */
async function dahuaStatus(d: any) {
    const nvr = await resolveNvr(d);
    if (!nvr) return { ok: false, dahua: true, hosts: [], hasOmni: false, error: "No se encontró el NVR dueño de esta cámara." };
    /*
     * Por P2P (11/12): el equipo no tiene dirección («p2p:…»), llama él al centro. Preguntarle por HTTP
     * daba siempre 502 — «Probar aviso» fallaba en toda cámara o grabador por P2P. Lo que hay que mirar
     * es el registro: que esté conectado y que el centro esté suscrito a sus eventos.
     */
    if (String(nvr.ip || "").startsWith("p2p:")) {
        try {
            const { REGISTRO } = await import("@/lib/registro-video");
            const j: any = await (await fetch(`${REGISTRO}/estado`, { cache: "no-store", signal: AbortSignal.timeout(5000) })).json();
            const e = (j?.equipos || []).find((x: any) => x.deviceId === nvr.id);
            const ok = !!e?.conectado && !!e?.suscrito;
            return ok
                ? { ok: true, dahua: true, p2p: true, hosts: [], hasOmni: true, nvr: { ip: "P2P", name: nvr.name, reachable: true }, info: "El equipo está conectado al centro por P2P y OmniAccess está suscrito a sus eventos. No hay nada que configurarle." }
                : { ok: false, dahua: true, p2p: true, hosts: [], hasOmni: false, nvr: { ip: "P2P", name: nvr.name, reachable: !!e?.conectado }, error: !e ? "El registro P2P no conoce este equipo." : !e.conectado ? "El equipo no está conectado por P2P en este momento." : "El equipo está conectado, pero el centro todavía no quedó suscrito a sus eventos." };
        } catch { return { ok: false, dahua: true, p2p: true, hosts: [], hasOmni: false, error: "El registro P2P del servidor no contesta." }; }
    }
    try {
        await authenticatedRequest("GET", "/cgi-bin/magicBox.cgi?action=getSystemInfo",
            { ip: nvr.ip, username: nvr.user, password: nvr.pass, authType: "DIGEST" } as any,
            { responseType: "text", timeout: 8000 });
        return {
            ok: true, dahua: true, hosts: [], hasOmni: true,
            nvr: { ip: nvr.ip, name: nvr.name, reachable: true },
            info: "OmniAccess recibe los eventos de este NVR Dahua por suscripción directa (eventManager). No requiere configurar un servidor de alarma en el equipo.",
        };
    } catch (e: any) {
        return {
            ok: false, dahua: true, hosts: [], hasOmni: false,
            nvr: { ip: nvr.ip, name: nvr.name, reachable: false },
            error: `No se pudo contactar el NVR Dahua (${nvr.ip}): ${e?.code || e?.message || "sin respuesta"}.`,
        };
    }
}

export async function GET(req: NextRequest) {
    const id = req.nextUrl.searchParams.get("deviceId");
    if (!id) return NextResponse.json({ ok: false, error: "deviceId requerido" }, { status: 400 });
    const d = await load(id);
    if (!d) return NextResponse.json({ ok: false, error: "device no existe" }, { status: 404 });
    // Un equipo Hikvision por ISUP ya manda sus eventos al centro por su propio canal: no hay nada que configurarle (y no se le escribe nada).
    if (String(d.ip || "").startsWith("p2p:") && String(d.brand).toUpperCase() === "HIKVISION") {
        const { estadoIsup } = await import("@/lib/hik-isup");
        const id = String(d.ip).slice(4).split("#")[0]; const e = await estadoIsup();
        const v = (e?.equipos || []).find((x: any) => x.idRegistro === id);
        const ok = !!v?.conectado && !!e?.alarmas;
        await markAlarm(d.ip, ok);
        return NextResponse.json({ ok, isup: true, hosts: [], hasOmni: ok, reporting: ok, already: ok, error: ok ? undefined : "El equipo no está conectado por ISUP en este momento." }, { headers: { "Cache-Control": "no-store" } });
    }
    if (String(d.brand).toUpperCase() === "DAHUA") {
        const r = await dahuaStatus(d);
        await markAlarm(d.ip, !!(r as any).ok);
        return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
    }
    const r = await readAlarmHosts(d as any);
    if (r.ok) await markAlarm(d.ip, !!r.hasOmni);
    // El destino real (antes la pantalla mostraba uno escrito a mano, que no era el que se usaba).
    const t = await getEventTarget();
    return NextResponse.json({ ...r, destino: t ? `${t.ip}:${t.port}` : null }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
    const id = req.nextUrl.searchParams.get("deviceId");
    if (!id) return NextResponse.json({ ok: false, error: "deviceId requerido" }, { status: 400 });
    const d = await load(id);
    if (!d) return NextResponse.json({ ok: false, error: "device no existe" }, { status: 404 });
    // Un equipo Hikvision por ISUP ya manda sus eventos al centro por su propio canal: no hay nada que configurarle (y no se le escribe nada).
    if (String(d.ip || "").startsWith("p2p:") && String(d.brand).toUpperCase() === "HIKVISION") {
        const { estadoIsup } = await import("@/lib/hik-isup");
        const id = String(d.ip).slice(4).split("#")[0]; const e = await estadoIsup();
        const v = (e?.equipos || []).find((x: any) => x.idRegistro === id);
        const ok = !!v?.conectado && !!e?.alarmas;
        await markAlarm(d.ip, ok);
        return NextResponse.json({ ok, isup: true, hosts: [], hasOmni: ok, reporting: ok, already: ok, error: ok ? undefined : "El equipo no está conectado por ISUP en este momento." }, { headers: { "Cache-Control": "no-store" } });
    }
    if (String(d.brand).toUpperCase() === "DAHUA") {
        const r: any = await dahuaStatus(d);
        await markAlarm(d.ip, !!r.ok);
        // ambas acciones (ensure/test) sólo verifican la suscripción al NVR
        return NextResponse.json({ ...r, reporting: !!r.ok, already: !!r.ok }, { status: r.ok ? 200 : 502 });
    }
    if (req.nextUrl.searchParams.get("action") === "test") {
        const t = await testAlarmHost(d as any);
        return NextResponse.json(t, { status: t.ok ? 200 : 502 });
    }
    const r = await ensureAlarmHost(d as any);
    if (r.ok) await markAlarm(d.ip, true);
    // El servidor solo no alcanza (26/11): si la regla no tiene «avisar al centro», la cámara detecta
    // y no manda nada. En una de intrusión se agrega también eso, en las reglas que tenga dibujadas.
    let centro: string[] = [];
    if (r.ok && String(d.deviceType) === "CAMERA") {
        const { arreglarIntrusion } = await import("@/lib/intrusion-estado");
        const c = await arreglarIntrusion(id, ["centro"]).catch(() => null);
        centro = c ? [...c.hechos, ...c.errores] : [];
    }
    return NextResponse.json({ ...r, ...(centro.length ? { centro } : {}) }, { status: r.ok ? 200 : 502 });
}
