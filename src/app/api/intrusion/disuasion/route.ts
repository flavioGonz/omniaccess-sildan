import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { prisma } from "@/lib/prisma";
import { leerConfig, altavoces, altavocesDeCamara, disuadir, vocear, volumenDe, fijarVolumenDe, guardarAuto, parar, agregarMensaje, quitarMensaje, elegirPorDefecto, guardarCobertura, probar } from "@/lib/disuasion";

export const dynamic = "force-dynamic";

/**
 * GET ?camara=<id> — para el botón «Disuadir» de un evento: qué altavoces la cubren y qué mensajes hay.
 * GET ?altavoz=<id> — para la ficha del altavoz: su cobertura, los mensajes y las cámaras para elegir.
 * Siempre con `puede`, para que la pantalla no ofrezca lo que se va a rechazar.
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
    const puede = { disuadir: !auth.pantalla && tieneAlguno(perms, "intrusion.disuadir"), configurar: !auth.pantalla && tieneAlguno(perms, "intrusion.reglas") };
    const c = await leerConfig();
    const mensajes = c.mensajes.map((m) => ({ id: m.id, nombre: m.nombre, seg: m.seg, porDefecto: m.id === c.porDefecto }));
    // ?mapa=1 — qué cámaras tienen altavoz, de una sola vez: la pared de cámaras lo usa para dibujar
    // el ícono de disuadir sólo en los canales cubiertos, sin preguntar por cada uno.
    if (req.nextUrl.searchParams.get("mapa")) {
        const ids = new Set((await altavoces()).map((a) => a.id));
        const cubren = Object.entries(c.altavoces).filter(([id]) => ids.has(id)).map(([, cob]) => cob);
        return NextResponse.json({ ok: true, puede, todas: cubren.some((x) => x.todas), camaras: [...new Set(cubren.flatMap((x) => x.camaras))] });
    }
    const altavozId = req.nextUrl.searchParams.get("altavoz");
    if (altavozId) {
        const camaras = await prisma.device.findMany({ where: { deviceType: { in: ["CAMERA", "LPR_CAMERA", "LPR_INTERIOR"] as any } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
        return NextResponse.json({ ok: true, puede, mensajes, cobertura: c.altavoces[altavozId] || { camaras: [], todas: false }, camaras, volumen: await volumenDe(altavozId).catch(() => null), auto: c.auto });
    }
    const camara = req.nextUrl.searchParams.get("camara");
    const lista = camara ? await altavocesDeCamara(camara) : await altavoces();
    return NextResponse.json({ ok: true, puede, mensajes, altavoces: lista.map((a) => ({ id: a.id, nombre: a.name })) });
}

export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no hace sonar el altavoz.");
    const s: any = await getSession().catch(() => null);
    const por = s?.name || s?.username || auth.userId || null;

    // Subir un mensaje viaja como formulario (trae el archivo).
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
        const f = await req.formData();
        // El voceo: lo grabado por el micrófono, que sale por el altavoz. Pide el mismo permiso que disuadir.
        const voz = f.get("voz");
        if (voz instanceof File) {
            const no = await rechazoPorPermiso("intrusion.disuadir", "hablar por el altavoz"); if (no) return no;
            const camara = String(f.get("camara") || "") || null, altavoz = String(f.get("altavoz") || "") || null, clave = String(f.get("clave") || "");
            if (!camara && !altavoz) return NextResponse.json({ ok: false, error: "Falta la cámara o el altavoz." }, { status: 400 });
            const tipo = voz.type || "";
            return NextResponse.json(await vocear({ camaraId: camara, altavozId: altavoz, audio: Buffer.from(await voz.arrayBuffer()), extension: /ogg/.test(tipo) ? "ogg" : /mp4|aac|m4a/.test(tipo) ? "m4a" : /wav/.test(tipo) ? "wav" : "webm",
                clave: /^[a-z]+:[A-Za-z0-9_-]{6,60}$/.test(clave) ? clave : null, por }));
        }
        const no = await rechazoPorPermiso("intrusion.reglas", "mensajes de disuasión"); if (no) return no;
        const archivo = f.get("archivo");
        if (!(archivo instanceof File)) return NextResponse.json({ ok: false, error: "Falta el archivo de audio." }, { status: 400 });
        const r = await agregarMensaje(String(f.get("nombre") || archivo.name.replace(/\.[^.]+$/, "")), Buffer.from(await archivo.arrayBuffer()), (archivo.name.split(".").pop() || "bin"));
        return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }

    const b: any = await req.json().catch(() => ({}));
    if (b?.accion === "sonar") {
        const no = await rechazoPorPermiso("intrusion.disuadir", "disuadir por altavoz"); if (no) return no;
        if (!b.camara && !b.altavoz) return NextResponse.json({ ok: false, error: "Falta la cámara o el altavoz." }, { status: 400 });
        return NextResponse.json(await disuadir({ camaraId: b.camara || null, altavozId: b.altavoz || null, mensajeId: b.mensaje || null, clave: typeof b.clave === "string" && /^[a-z]+:[A-Za-z0-9_-]{6,60}$/.test(b.clave) ? b.clave : null, por }));
    }
    if (b?.accion === "parar" && (b.camara || b.altavoz)) {
        const no = await rechazoPorPermiso("intrusion.disuadir", "parar el altavoz"); if (no) return no;
        return NextResponse.json(await parar({ camaraId: b.camara || null, altavozId: b.altavoz || null, por }));
    }
    if (b?.accion === "auto") {
        const no = await rechazoPorPermiso("intrusion.reglas", "la disuasión automática"); if (no) return no;
        const r = await guardarAuto({ activo: !!b.activo, mensaje: typeof b.mensaje === "string" ? b.mensaje : undefined, clase: b.clase, esperaSeg: b.esperaSeg });
        if (r.ok) console.log(`[disuasion] regla automática ${b.activo ? "prendida" : "apagada"} por ${por || "?"}`);
        return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    // El volumen lo puede mover quien puede disuadir: en medio de un evento no hay tiempo de pedirlo.
    if (b?.accion === "volumen" && b.altavoz) {
        const no = await rechazoPorPermiso("intrusion.disuadir", "cambiar el volumen del altavoz"); if (no) return no;
        const n = Number(b.volumen); if (!Number.isFinite(n) || n < 0 || n > 10) return NextResponse.json({ ok: false, error: "El volumen va de 0 a 10." }, { status: 400 });
        const r = await fijarVolumenDe(String(b.altavoz), n);
        if (r.ok) console.log(`[disuasion] volumen del altavoz ${b.altavoz} a ${n} por ${por || "?"}`);
        return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    const no = await rechazoPorPermiso("intrusion.reglas", "configurar la disuasión"); if (no) return no;
    if (b?.accion === "cobertura" && b.altavoz) { await guardarCobertura(String(b.altavoz), { camaras: Array.isArray(b.camaras) ? b.camaras : [], todas: !!b.todas }); return NextResponse.json({ ok: true }); }
    if (b?.accion === "quitar" && b.mensaje) { await quitarMensaje(String(b.mensaje)); return NextResponse.json({ ok: true }); }
    if (b?.accion === "porDefecto" && b.mensaje) { await elegirPorDefecto(String(b.mensaje)); return NextResponse.json({ ok: true }); }
    if (b?.accion === "probar" && b.altavoz) return NextResponse.json(await probar(String(b.altavoz)));
    return NextResponse.json({ ok: false, error: "No entendí el pedido." }, { status: 400 });
}
