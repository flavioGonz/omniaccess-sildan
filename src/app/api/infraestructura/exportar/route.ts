/**
 * GET /api/infraestructura/exportar[?administracionId=<id|sin>] → la planilla de relevamiento (15/12).
 *
 * Es la misma planilla de ida y vuelta: la hoja «Puntos» tiene el formato que lee
 * /api/infraestructura/importar (Cámara k / N° k / Etapa), precargada con lo que ya hay, así que
 * completarla y volver a subirla sólo aplica lo nuevo. Además (Nico, 15/12):
 *  · cada posición con su link a Google Maps y su link a OmniAccess (/admin/mapa?punto=N,
 *    ?camara=N, ?caja=C-07);
 *  · las cámaras con su IP, marca, modelo y MAC, y el link a su ficha (/admin/devices?equipo=id);
 *  · hojas para cajas estancas, sus equipos, y la fibra y los tramos, con filas para completar.
 *
 * Con administracionId trae sólo lo de esa administración (el filtro va acá, en el servidor). Lleva
 * IPs de equipos: por eso pide «Infraestructura de cámaras», como la red.
 */
import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { accesoInfra, puede, MENSAJE_SIN_PERMISO } from "@/lib/infraestructura-acceso";
import { leerPuntosYCamaras, leerRed } from "@/lib/infraestructura-servidor";
import { metrosTramo, ROTULO_EQUIPO, ROTULO_MATERIAL, ROTULO_TIPO_PUNTO, type TipoEquipo, type MaterialCaja, type TipoPunto } from "@/lib/infraestructura";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NAVY = "FF002F58", AMARILLO = "FFFFF2CC", AZUL_LINK = "FF0A63B8";
const PARES = 4; // pares Cámara/N° en la hoja Puntos
const FILAS_PARA_COMPLETAR = 40;
const TIPOS_CAMARA = ["LPR_CAMERA", "CAMERA", "LPR_INTERIOR"];

export async function GET(req: NextRequest) {
    const a = await accesoInfra();
    if (!a) return NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 });
    if (!puede(a, "red")) return NextResponse.json({ ok: false, error: MENSAJE_SIN_PERMISO.red }, { status: 403 });
    const pedido = req.nextUrl.searchParams.get("administracionId") || "";
    const adm = pedido && pedido !== "sin" ? await prisma.administracion.findUnique({ where: { id: pedido }, select: { id: true, nombre: true, sigla: true } }) : null;
    if (pedido && pedido !== "sin" && !adm) return NextResponse.json({ ok: false, error: "Esa administración no existe." }, { status: 404 });
    const filtra = !!pedido;
    const esDe = (id: string | null) => (!filtra ? true : adm ? id === adm.id : !id);
    const base = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, "");

    try {
        const [{ puntos, camaras }, red, adms, equipos] = await Promise.all([
            leerPuntosYCamaras(), leerRed(),
            prisma.administracion.findMany({ orderBy: { orden: "asc" }, select: { id: true, nombre: true, sigla: true } }),
            prisma.device.findMany({ where: { deviceType: { in: TIPOS_CAMARA as never[] } }, orderBy: { name: "asc" }, select: { id: true, name: true, ip: true, port: true, mac: true, brand: true, deviceModel: true, deviceType: true } }),
        ]);
        const admDe = new Map(adms.map((x) => [x.id, x]));
        const eqDe = new Map(equipos.map((e) => [e.id, e]));
        const puntoDe = new Map(puntos.map((p) => [p.id, p]));
        const misPuntos = puntos.filter((p) => esDe(p.administracionId));
        const misCamaras = camaras.filter((c) => esDe(c.administracionId));
        const misCajas = red.cajas.filter((k) => esDe(k.administracionId));
        const misTramos = red.enlaces.filter((e) => esDe(e.administracionId));
        const posCaja = (k: (typeof red.cajas)[number]): [number, number] | null => (k.lat != null && k.lng != null ? [k.lat, k.lng] : k.puntoId && puntoDe.get(k.puntoId) ? [puntoDe.get(k.puntoId)!.lat, puntoDe.get(k.puntoId)!.lng] : null);
        const nombreExtremo = (t: string, id: string) => (t === "punto" ? `Punto #${puntoDe.get(id)?.n ?? "?"}` : t === "camara" ? `Cámara ${camaras.find((c) => c.id === id)?.numero ?? "?"}` : `Caja ${red.cajas.find((k) => k.id === id)?.nombre ?? "?"}`);
        const posExtremo = (t: string, id: string): [number, number] | null => {
            if (t === "punto") { const p = puntoDe.get(id); return p ? [p.lat, p.lng] : null; }
            if (t === "camara") { const c = camaras.find((x) => x.id === id); const p = c && puntoDe.get(c.puntoId); return p ? [p.lat, p.lng] : null; }
            const k = red.cajas.find((x) => x.id === id); return k ? posCaja(k) : null;
        };

        const wb = new ExcelJS.Workbook();
        wb.creator = "OmniAccess";
        const titulo = !filtra ? "todas las administraciones" : adm ? `${adm.nombre} (${adm.sigla})` : "sin administración";

        /** Una hoja con título, aclaración y encabezados en la fila 4 (como la planilla original). */
        const hoja = (nombre: string, tituloHoja: string, ayuda: string, cols: { h: string; w: number; editable?: boolean }[]) => {
            const ws = wb.addWorksheet(nombre, { views: [{ state: "frozen", ySplit: 4 }] });
            cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w; });
            ws.getCell("A1").value = tituloHoja; ws.getCell("A1").font = { bold: true, size: 14 };
            ws.getCell("A2").value = ayuda; ws.getCell("A2").font = { italic: true, size: 9, color: { argb: "FF555555" } };
            ws.mergeCells(2, 1, 2, cols.length); ws.getRow(2).height = 30; ws.getCell("A2").alignment = { wrapText: true, vertical: "top" };
            const enc = ws.getRow(4);
            cols.forEach((c, i) => {
                const cell = enc.getCell(i + 1);
                cell.value = c.h; cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.editable ? "FFBF9000" : NAVY } };
                cell.alignment = { horizontal: "center", vertical: "middle" };
            });
            enc.height = 20;
            return ws;
        };
        const link = (ws: ExcelJS.Worksheet, fila: number, col: number, texto: string, url: string) => {
            const c = ws.getRow(fila).getCell(col);
            c.value = { text: texto, hyperlink: url }; c.font = { color: { argb: AZUL_LINK }, underline: true };
        };
        const amarillo = (ws: ExcelJS.Worksheet, fila: number, cols: number[]) => {
            for (const col of cols) ws.getRow(fila).getCell(col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: AMARILLO } };
        };
        const lista = (ws: ExcelJS.Worksheet, fila: number, col: number, formula: string) => {
            ws.getRow(fila).getCell(col).dataValidation = { type: "list", allowBlank: true, formulae: [formula] };
        };
        const maps = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}&z=19`;
        const omni = (q: string) => `${base}/admin/mapa?${q}`;
        const ficha = (id: string) => `${base}/admin/devices?equipo=${encodeURIComponent(id)}`;

        const numeroDeEquipo = new Map(camaras.filter((c) => c.deviceId).map((c) => [c.deviceId as string, c.numero]));
        // La lista desplegable de «Cámara k» apunta a la hoja Equipos (se crea al final; la fórmula no la necesita antes).
        const rangoEquipos = `Equipos!$A$5:$A$${Math.max(5, 4 + equipos.length)}`;

        // ── Puntos (ida y vuelta con la importación) ──
        const colsP = [
            { h: "#", w: 6 }, { h: "Latitud", w: 12 }, { h: "Longitud", w: 12 }, { h: "Google Maps", w: 14 }, { h: "OmniAccess", w: 13 },
            { h: "Nota", w: 26 }, { h: "Tipo", w: 9 }, { h: "Admin. actual", w: 12 },
            ...Array.from({ length: PARES }, (_, k) => [{ h: `Cámara ${k + 1}`, w: 26, editable: true }, { h: `N° ${k + 1}`, w: 7, editable: true }]).flat(),
            { h: "Etapa", w: 9, editable: true },
        ];
        const wsP = hoja("Puntos", `San Nicolás — Puntos de cámara (${titulo})`,
            "Completá las columnas amarillas: por cada cámara del poste, elegí el equipo y escribí su N° físico (sin equipo en el sistema, sólo el N°); Etapa corrige la administración. Lo que ya está precargado es lo que hay hoy en OmniAccess. Volvé a subirla en el mapa → Importar planilla: sólo se aplica lo nuevo.", colsP);
        const colEtapa = colsP.length, siglas = adms.map((x) => x.sigla);
        misPuntos.forEach((p, i) => {
            const f = 5 + i;
            const cams = camaras.filter((c) => c.puntoId === p.id).sort((x, y) => x.orden - y.orden || x.numero - y.numero);
            const fila: (string | number)[] = [p.n, p.lat, p.lng, "", "", p.nota ?? "", ROTULO_TIPO_PUNTO[p.tipo as TipoPunto] || p.tipo, admDe.get(p.administracionId || "")?.sigla ?? ""];
            for (let k = 0; k < PARES; k++) { const c = cams[k]; fila.push(c ? (c.deviceId ? eqDe.get(c.deviceId)?.name ?? "" : "") : "", c ? c.numero : ""); }
            fila.push(admDe.get(p.administracionId || "")?.sigla ?? "");
            wsP.getRow(f).values = fila;
            link(wsP, f, 4, "Abrir en Maps", maps(p.lat, p.lng));
            link(wsP, f, 5, "Ver en el mapa", omni(`punto=${p.n}`));
            amarillo(wsP, f, Array.from({ length: PARES * 2 + 1 }, (_, k) => 9 + k));
            for (let k = 0; k < PARES; k++) lista(wsP, f, 9 + k * 2, rangoEquipos);
            lista(wsP, f, colEtapa, `"${siglas.join(",")}"`);
            if (cams.length > PARES) wsP.getRow(f).getCell(6).value = `${p.nota ? `${p.nota} · ` : ""}+${cams.length - PARES} cámaras más (ver hoja Cámaras)`;
        });

        // ── Cámaras ──
        const colsC = [{ h: "N° físico", w: 9 }, { h: "Punto", w: 8 }, { h: "Equipo", w: 28 }, { h: "IP", w: 15 }, { h: "Marca", w: 12 }, { h: "Modelo", w: 22 }, { h: "MAC", w: 18 }, { h: "Administración", w: 18 }, { h: "Rumbo (°)", w: 9 }, { h: "Estado", w: 18 }, { h: "Ficha del equipo", w: 16 }, { h: "OmniAccess", w: 13 }, { h: "Google Maps", w: 14 }];
        const wsC = hoja("Cámaras", `Cámaras instaladas — ${titulo}`, "Una fila por cámara física, por su N°. Los links abren su ficha en OmniAccess, su lugar en el mapa y su posición en Google Maps.", colsC);
        [...misCamaras].sort((x, y) => x.numero - y.numero).forEach((c, i) => {
            const f = 5 + i, p = puntoDe.get(c.puntoId), e = c.deviceId ? eqDe.get(c.deviceId) : undefined;
            wsC.getRow(f).values = [c.numero, p ? `#${p.n}` : "", e?.name ?? "Sin equipo en el sistema", e?.ip ?? "", e?.brand ?? "", e?.deviceModel ?? "", e?.mac ?? "",
                admDe.get(c.administracionId || "")?.nombre ?? "Sin administración", c.rumbo ?? "", !c.deviceId ? "Falta en el sistema" : c.enLinea == null ? "Sin dato" : c.enLinea ? "En línea" : "Caída"];
            if (c.deviceId) link(wsC, f, 11, "Abrir ficha", ficha(c.deviceId));
            link(wsC, f, 12, "Ver en el mapa", omni(`camara=${c.numero}`));
            if (p) link(wsC, f, 13, "Abrir en Maps", maps(p.lat, p.lng));
        });

        // ── Cajas estancas ──
        const colsK = [{ h: "Caja", w: 9, editable: true }, { h: "Material", w: 11, editable: true }, { h: "Punto # (si va en un poste)", w: 14, editable: true }, { h: "Latitud", w: 12, editable: true }, { h: "Longitud", w: 12, editable: true }, { h: "Cabecera", w: 9, editable: true }, { h: "Nota", w: 28, editable: true }, { h: "Administración", w: 18 }, { h: "Equipos adentro", w: 40 }, { h: "OmniAccess", w: 13 }, { h: "Google Maps", w: 14 }];
        const wsK = hoja("Cajas estancas", `Cajas estancas — ${titulo}`, "Una fila por caja. Si está en un poste, poné su Punto #; si está suelta, su latitud y longitud. Cabecera = la caja a la que llega todo lo de la administración. Lo que hay adentro va en la hoja «Equipos de cajas».", colsK);
        let fk = 5;
        for (const k of misCajas) {
            const pos = posCaja(k);
            wsK.getRow(fk).values = [k.nombre, ROTULO_MATERIAL[k.material as MaterialCaja] || k.material, k.puntoId ? puntoDe.get(k.puntoId)?.n ?? "" : "", k.lat ?? "", k.lng ?? "", k.cabecera ? "Sí" : "No", k.nota ?? "",
                admDe.get(k.administracionId || "")?.nombre ?? "Sin administración",
                k.equipos.map((e) => `${e.cantidad > 1 ? `${e.cantidad}× ` : ""}${ROTULO_EQUIPO[e.tipo as TipoEquipo] || e.tipo}${e.modelo ? ` ${e.modelo}` : ""}${e.puertos ? ` (${e.puertos} p.)` : ""}`).join("; ")];
            link(wsK, fk, 10, "Ver en el mapa", omni(`caja=${encodeURIComponent(k.nombre)}`));
            if (pos) link(wsK, fk, 11, "Abrir en Maps", maps(pos[0], pos[1]));
            fk++;
        }
        for (let i = 0; i < FILAS_PARA_COMPLETAR; i++, fk++) amarillo(wsK, fk, [1, 2, 3, 4, 5, 6, 7]);
        for (let f = 5; f < fk; f++) { lista(wsK, f, 2, '"Metálica,Plástica"'); lista(wsK, f, 6, '"Sí,No"'); }

        // ── Equipos de cajas ──
        const colsQ = [{ h: "Caja", w: 9, editable: true }, { h: "Tipo", w: 16, editable: true }, { h: "Marca", w: 14, editable: true }, { h: "Modelo", w: 22, editable: true }, { h: "Bocas RJ45", w: 10, editable: true }, { h: "Bocas de fibra", w: 12, editable: true }, { h: "Cantidad", w: 9, editable: true }, { h: "Nota", w: 28, editable: true }];
        const wsQ = hoja("Equipos de cajas", `Equipos dentro de las cajas — ${titulo}`, "Una fila por equipo (switch, media converter, fuente). En «Caja» el nombre de la hoja Cajas estancas (C-01, C-02…). Switches y media converters, de a uno.", colsQ);
        let fq = 5;
        for (const k of misCajas) for (const e of k.equipos) {
            wsQ.getRow(fq).values = [k.nombre, ROTULO_EQUIPO[e.tipo as TipoEquipo] || e.tipo, e.marca ?? "", e.modelo ?? "", e.puertos ?? "", "", e.cantidad, e.nota ?? ""];
            fq++;
        }
        for (let i = 0; i < FILAS_PARA_COMPLETAR; i++, fq++) amarillo(wsQ, fq, [1, 2, 3, 4, 5, 6, 7, 8]);
        for (let f = 5; f < fq; f++) lista(wsQ, f, 2, `"${Object.values(ROTULO_EQUIPO).join(",")}"`);

        // ── Fibra y tramos ──
        const colsT = [{ h: "Tipo", w: 10, editable: true }, { h: "Desde", w: 16, editable: true }, { h: "Hasta", w: 16, editable: true }, { h: "Hilos / pelos", w: 11, editable: true }, { h: "Por dónde va", w: 30, editable: true }, { h: "Nota", w: 26, editable: true }, { h: "Metros aprox.", w: 12 }, { h: "Administración", w: 18 }];
        const wsT = hoja("Fibra y tramos", `Fibra y tramos de cable — ${titulo}`, "Una fila por tramo. Desde y Hasta: «Caja C-01», «Punto #12» o «Cámara 41». Metros aprox. sale del dibujo en el mapa.", colsT);
        let ft = 5;
        for (const e of misTramos) {
            const a1 = posExtremo(e.desdeTipo, e.desdeId), b1 = posExtremo(e.hastaTipo, e.hastaId);
            wsT.getRow(ft).values = [e.tipo === "fibra" ? "Fibra" : "Ethernet", nombreExtremo(e.desdeTipo, e.desdeId), nombreExtremo(e.hastaTipo, e.hastaId), "", "", e.nota ?? "",
                a1 && b1 ? Math.round(metrosTramo([a1, ...e.vertices, b1])) : "", admDe.get(e.administracionId || "")?.nombre ?? "Sin administración"];
            ft++;
        }
        for (let i = 0; i < FILAS_PARA_COMPLETAR; i++, ft++) amarillo(wsT, ft, [1, 2, 3, 4, 5, 6]);
        for (let f = 5; f < ft; f++) lista(wsT, f, 1, '"Fibra,Ethernet"');

        // ── Equipos (al final: es la hoja de consulta y la fuente de las listas) ──
        const colsEq = [{ h: "Equipo", w: 30 }, { h: "IP", w: 15 }, { h: "Puerto", w: 8 }, { h: "Marca", w: 12 }, { h: "Modelo", w: 22 }, { h: "MAC", w: 18 }, { h: "Tipo", w: 13 }, { h: "Es la cámara N°", w: 14 }, { h: "Ficha en OmniAccess", w: 20 }];
        const wsE = hoja("Equipos", `Equipos del sistema — ${titulo}`, "Las cámaras dadas de alta en OmniAccess. Los nombres de acá son los que se eligen en «Cámara k» de la hoja Puntos.", colsEq);
        equipos.forEach((e, i) => {
            const f = 5 + i;
            wsE.getRow(f).values = [e.name, e.ip, e.port ?? "", e.brand, e.deviceModel ?? "", e.mac ?? "", e.deviceType === "LPR_CAMERA" ? "LPR" : e.deviceType === "LPR_INTERIOR" ? "LPR interior" : "Cámara", numeroDeEquipo.get(e.id) ?? ""];
            link(wsE, f, 9, "Abrir ficha", ficha(e.id));
        });


        const buf = await wb.xlsx.writeBuffer();
        const fecha = new Date().toISOString().slice(0, 10);
        const archivo = `Infraestructura-${filtra ? (adm?.sigla || "sin-administracion").replace(/[^A-Za-z0-9-]+/g, "") : "San-Nicolas"}-${fecha}.xlsx`;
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
