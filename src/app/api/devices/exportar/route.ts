/**
 * POST /api/devices/exportar → el inventario de equipos, para bajar (26/11).
 *
 *   { formato: "pdf" | "xlsx" | "paquete", claves?: boolean, salud?: boolean, frase?: string, secciones?: string[] }
 *
 *  · pdf / xlsx: el informe con tapa (lib/informes/equipos-*). `claves` agrega la clave de cada
 *    equipo; `salud` pregunta ahora a cada NVR por sus discos; `secciones` dice de qué partes se
 *    arma (grabadores, cantidades, lista completa, por área, por tipo: lib/informes/equipos-vistas).
 *    Sin `secciones` sale el informe de siempre.
 *  · paquete: el JSON para llevar los equipos, sus áreas y parámetros a otra instancia
 *    (lib/equipos-paquete). Los secretos van cifrados con `frase`; sin frase, no van.
 *
 * Es POST y no GET para que la frase no quede en una URL (historial, registros del proxy).
 *
 * Quién puede: bajar el inventario es leer, y lo baja quien ve Dispositivos (lib/permisos-api). Las
 * claves, el paquete con secretos y el nombre de la cuenta de cada equipo piden «Editar
 * dispositivos», el mismo permiso que ver la clave de un equipo en su ficha: a quien sólo mira, la
 * columna Usuario le sale vacía. Cada exportación queda en Auditoría, diciendo si llevó claves.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";
import { prisma } from "@/lib/prisma";
import { leerMarca } from "@/lib/informes/marca";
import { armarInventario } from "@/lib/informes/equipos-datos";
import { leerSecciones, ROTULO_SECCION } from "@/lib/informes/equipos-vistas";
import { armarPaquete, FRASE_MIN } from "@/lib/equipos-paquete";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- la sesión es el JWT crudo
    const s: any = await getSession().catch(() => null);
    if (!s) return NextResponse.json({ error: "Hace falta iniciar sesión." }, { status: 401 });
    const b = await req.json().catch(() => ({}));
    const formato = b?.formato === "pdf" ? "pdf" : b?.formato === "paquete" ? "paquete" : "xlsx";
    const claves = !!b?.claves, salud = b?.salud !== false;
    const frase = typeof b?.frase === "string" ? b.frase : "";
    const edita = permisosDeSesion(s).includes("dispositivos.editar");
    if ((claves || (formato === "paquete" && frase)) && !edita) return NextResponse.json({ error: "Para exportar con claves hace falta el permiso Editar dispositivos." }, { status: 403 });
    if (formato === "paquete" && frase && frase.length < FRASE_MIN) return NextResponse.json({ error: `La frase tiene que tener al menos ${FRASE_MIN} caracteres.` }, { status: 400 });
    const quien = String(s?.name || s?.sub || "panel");
    const dia = new Date().toISOString().slice(0, 10);

    let buf: Buffer, tipo: string, nombre: string, detalle: string;
    if (formato === "paquete") {
        const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "omniaccess";
        const p = await armarPaquete({ frase: frase || null, instancia: host });
        buf = Buffer.from(JSON.stringify(p, null, 2), "utf8");
        tipo = "application/json"; nombre = `omniaccess-equipos-${dia}.omniaccess.json`;
        detalle = `paquete · ${p.equipos.length} equipos · ${p.areas.length} áreas · ${p.secretos ? "secretos cifrados con frase" : "sin secretos"}`;
    } else {
        const secciones = leerSecciones(b?.secciones, formato);
        // Sin la parte de grabadores no hay dónde mostrar los discos: no se les pregunta.
        const conSalud = salud && secciones.includes("grabadores");
        const [inv, marca] = await Promise.all([armarInventario({ conClaves: claves, conSalud, conUsuarios: edita }), leerMarca()]);
        if (formato === "pdf") {
            const { inventarioPdf } = await import("@/lib/informes/equipos-pdf");
            buf = await inventarioPdf(inv, marca, quien, secciones); tipo = "application/pdf"; nombre = `inventario-equipos-${dia}.pdf`;
        } else {
            const { inventarioExcel } = await import("@/lib/informes/equipos-excel");
            buf = await inventarioExcel(inv, marca, quien, secciones); tipo = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"; nombre = `inventario-equipos-${dia}.xlsx`;
        }
        detalle = `${formato} · ${inv.equipos.length} equipos · ${claves ? "CON CLAVES" : "sin claves"}${conSalud ? " · salud de NVR en vivo" : ""} · ${secciones.map((x) => ROTULO_SECCION[x].toLowerCase()).join(", ")}`;
    }
    await prisma.accionSistema.create({ data: { quien, accion: "equipos.exportar", objetivo: nombre, ok: true, detalle } }).catch(() => { });
    return new NextResponse(new Uint8Array(buf), {
        headers: { "Content-Type": tipo, "Content-Disposition": `attachment; filename="${nombre}"`, "Cache-Control": "no-store" },
    });
}
