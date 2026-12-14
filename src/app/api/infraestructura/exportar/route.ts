/**
 * GET /api/infraestructura/exportar?administracionId=<id|sin> → .xlsx con lo de UNA administración
 * (14/12): sus puntos, sus cámaras con número físico, sus cajas con sus equipos y sus tramos. Cada
 * posición lleva su enlace a Google Maps. Es para entregarle a cada administración lo suyo y nada
 * de las demás: el filtro va acá, en el servidor.
 */
import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { accesoInfra, puede, MENSAJE_SIN_PERMISO } from "@/lib/infraestructura-acceso";
import { leerPuntosYCamaras, leerRed } from "@/lib/infraestructura-servidor";
import { metrosTramo, ROTULO_EQUIPO, ROTULO_MATERIAL, ROTULO_TIPO_PUNTO, type TipoEquipo, type MaterialCaja, type TipoPunto } from "@/lib/infraestructura";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}&z=19`;

export async function GET(req: NextRequest) {
    const a = await accesoInfra();
    if (!a) return NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 });
    if (!puede(a, "red")) return NextResponse.json({ ok: false, error: MENSAJE_SIN_PERMISO.red }, { status: 403 });
    const pedido = req.nextUrl.searchParams.get("administracionId") || "";
    const adm = pedido && pedido !== "sin" ? await prisma.administracion.findUnique({ where: { id: pedido }, select: { id: true, nombre: true, sigla: true } }) : null;
    if (pedido !== "sin" && !adm) return NextResponse.json({ ok: false, error: "Esa administración no existe." }, { status: 404 });
    const esDe = (id: string | null) => (adm ? id === adm.id : !id);

    try {
        const [{ puntos, camaras }, red] = await Promise.all([leerPuntosYCamaras(), leerRed()]);
        const misPuntos = puntos.filter((p) => esDe(p.administracionId));
        const misCamaras = camaras.filter((c) => esDe(c.administracionId));
        const misCajas = red.cajas.filter((k) => esDe(k.administracionId));
        const misTramos = red.enlaces.filter((e) => esDe(e.administracionId));
        const nDe = new Map(puntos.map((p) => [p.id, p]));
        const posCaja = (k: (typeof red.cajas)[number]) => (k.lat != null && k.lng != null ? [k.lat, k.lng] as [number, number] : (k.puntoId && nDe.get(k.puntoId) ? [nDe.get(k.puntoId)!.lat, nDe.get(k.puntoId)!.lng] as [number, number] : null));
        const nombreExtremo = (t: string, id: string) => t === "punto" ? `Punto #${nDe.get(id)?.n ?? "?"}` : t === "camara" ? `Cámara ${camaras.find((c) => c.id === id)?.numero ?? "?"}` : `Caja ${red.cajas.find((k) => k.id === id)?.nombre ?? "?"}`;
        const posExtremo = (t: string, id: string): [number, number] | null => {
            if (t === "punto") { const p = nDe.get(id); return p ? [p.lat, p.lng] : null; }
            if (t === "camara") { const c = camaras.find((x) => x.id === id); const p = c && nDe.get(c.puntoId); return p ? [p.lat, p.lng] : null; }
            const k = red.cajas.find((x) => x.id === id); return k ? posCaja(k) : null;
        };

        const wb = new ExcelJS.Workbook();
        wb.creator = "OmniAccess";
        const titulo = adm ? `${adm.nombre} (${adm.sigla})` : "Sin administración";
        const hoja = (nombre: string, cols: { header: string; key: string; width: number }[]) => {
            const ws = wb.addWorksheet(nombre);
            ws.columns = cols;
            ws.getRow(1).font = { bold: true };
            ws.views = [{ state: "frozen", ySplit: 1 }];
            return ws;
        };
        const enlace = (ws: ExcelJS.Worksheet, fila: number, col: string, lat: number, lng: number) => {
            ws.getCell(`${col}${fila}`).value = { text: "Abrir en Google Maps", hyperlink: mapsUrl(lat, lng) };
            ws.getCell(`${col}${fila}`).font = { color: { argb: "FF0A63B8" }, underline: true };
        };

        const wsP = hoja("Puntos", [{ header: "#", key: "n", width: 6 }, { header: "Tipo", key: "tipo", width: 10 }, { header: "Latitud", key: "lat", width: 13 }, { header: "Longitud", key: "lng", width: 13 }, { header: "Google Maps", key: "maps", width: 22 }, { header: "Cámaras", key: "cams", width: 18 }, { header: "Nota", key: "nota", width: 30 }]);
        for (const p of misPuntos) {
            const r = wsP.addRow({ n: p.n, tipo: ROTULO_TIPO_PUNTO[p.tipo as TipoPunto] || p.tipo, lat: p.lat, lng: p.lng, cams: camaras.filter((c) => c.puntoId === p.id).map((c) => c.numero).join(", "), nota: p.nota || "" });
            enlace(wsP, r.number, "E", p.lat, p.lng);
        }
        const wsC = hoja("Cámaras", [{ header: "N° físico", key: "numero", width: 10 }, { header: "Punto", key: "punto", width: 8 }, { header: "Equipo en el sistema", key: "equipo", width: 32 }, { header: "Rumbo (°)", key: "rumbo", width: 10 }, { header: "Google Maps", key: "maps", width: 22 }, { header: "Nota", key: "nota", width: 30 }]);
        for (const c of [...misCamaras].sort((x, y) => x.numero - y.numero)) {
            const p = nDe.get(c.puntoId);
            const r = wsC.addRow({ numero: c.numero, punto: p ? `#${p.n}` : "", equipo: c.deviceName || "Sin equipo en el sistema", rumbo: c.rumbo ?? "", nota: c.nota || "" });
            if (p) enlace(wsC, r.number, "E", p.lat, p.lng);
        }
        const wsK = hoja("Cajas", [{ header: "Caja", key: "nombre", width: 9 }, { header: "Material", key: "material", width: 10 }, { header: "Montada en", key: "punto", width: 11 }, { header: "Cabecera", key: "cabecera", width: 9 }, { header: "Equipos", key: "equipos", width: 46 }, { header: "Google Maps", key: "maps", width: 22 }, { header: "Nota", key: "nota", width: 30 }]);
        for (const k of misCajas) {
            const pos = posCaja(k);
            const r = wsK.addRow({
                nombre: k.nombre, material: ROTULO_MATERIAL[k.material as MaterialCaja] || k.material, punto: k.puntoId ? `#${nDe.get(k.puntoId)?.n ?? "?"}` : "Suelta",
                cabecera: k.cabecera ? "Sí" : "", nota: k.nota || "",
                equipos: k.equipos.map((e) => `${e.cantidad > 1 ? `${e.cantidad}× ` : ""}${ROTULO_EQUIPO[e.tipo as TipoEquipo] || e.tipo}${e.modelo ? ` ${e.modelo}` : ""}${e.puertos ? ` (${e.puertos} p.)` : ""}`).join("; "),
            });
            if (pos) enlace(wsK, r.number, "F", pos[0], pos[1]);
        }
        const wsT = hoja("Tramos", [{ header: "Tipo", key: "tipo", width: 10 }, { header: "Desde", key: "desde", width: 14 }, { header: "Hasta", key: "hasta", width: 14 }, { header: "Metros aprox.", key: "m", width: 13 }, { header: "Nota", key: "nota", width: 30 }]);
        for (const e of misTramos) {
            const a1 = posExtremo(e.desdeTipo, e.desdeId), b1 = posExtremo(e.hastaTipo, e.hastaId);
            wsT.addRow({ tipo: e.tipo === "fibra" ? "Fibra" : "Ethernet", desde: nombreExtremo(e.desdeTipo, e.desdeId), hasta: nombreExtremo(e.hastaTipo, e.hastaId), m: a1 && b1 ? Math.round(metrosTramo([a1, ...e.vertices, b1])) : "", nota: e.nota || "" });
        }
        wb.title = `Infraestructura de cámaras · ${titulo}`;

        const buf = await wb.xlsx.writeBuffer();
        const fecha = new Date().toISOString().slice(0, 10);
        const archivo = `Infraestructura-${(adm?.sigla || "sin-administracion").replace(/[^A-Za-z0-9-]+/g, "")}-${fecha}.xlsx`;
        return new NextResponse(Buffer.from(buf as ArrayBuffer), {
            headers: {
                "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "Content-Disposition": `attachment; filename="${archivo}"`,
                "Cache-Control": "no-store",
            },
        });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo armar la planilla." }, { status: 500 });
    }
}
