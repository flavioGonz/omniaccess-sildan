/**
 * El inventario de equipos en Excel (26/11): el mismo informe que el PDF, para trabajarlo.
 *
 *  · Portada      — la marca de OmniAccess y del cliente, la ficha y las cifras;
 *  · Equipos      — TODOS de corrido, una fila por equipo, numerados, con filtro y cabecera fija;
 *  · Por área     — los mismos, partidos por área: cada una con su banda y sus filas plegables;
 *  · Por tipo     — los mismos, partidos por tipo;
 *  · Cantidades   — cuántos hay de cada tipo y de cada marca y modelo;
 *  · Grabadores   — cada NVR con su hardware;
 *  · Discos       — cada disco de cada NVR, con su estado;
 *  · Áreas        — el árbol, con cuántos equipos tiene cada una.
 *
 * Qué hojas van lo dicen las partes pedidas (lib/informes/equipos-vistas); la Portada y Áreas van
 * siempre. Sin pedir nada sale lo de siempre: Equipos, Grabadores y Discos.
 *
 * Las claves van sólo si se pidieron, en su columna y marcadas: la hoja «Equipos» queda protegida
 * contra cambios (no es cifrado: quien abre el archivo las lee) y la portada lo advierte.
 */
import ExcelJS from "exceljs";
import { COLOR, suave, isotipoPng, type Marca } from "@/lib/informes/marca";
import { discoBien, estadoDiscoTxt, tiempoPrendido, type Inventario, type EquipoInv } from "@/lib/informes/equipos-datos";
import { cantidades, filasCenso, gruposPorArea, gruposPorTipo, listaCompleta, SECCIONES_POR_DEFECTO, SIN_MODELO, type Grupo, type Seccion } from "@/lib/informes/equipos-vistas";
import { analiticasTxt as analiticasInforme } from "@/lib/censo-equipo";

const argb = (hex: string) => "FF" + hex.replace("#", "").toUpperCase();
const FUENTE = "Outfit";
const ZONA = "America/Montevideo";
const fechaTxt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("es-UY", { timeZone: ZONA, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(",", "") : "");

export async function inventarioExcel(inv: Inventario, marca: Marca, generadoPor: string, secciones: Seccion[] = SECCIONES_POR_DEFECTO.xlsx): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = marca.empresa; wb.company = marca.empresa; wb.title = "Inventario de equipos"; wb.created = new Date(inv.generado);

    const cabecera = (ws: ExcelJS.Worksheet, fila: number, derecha: number[] = []) => {
        const r = ws.getRow(fila); r.height = 28;
        r.eachCell((c, n) => {
            c.font = { name: FUENTE, bold: true, size: 10, color: { argb: "FFFFFFFF" } };
            c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COLOR.tinta) } };
            c.alignment = { vertical: "middle", horizontal: derecha.includes(n) ? "right" : "left", indent: 1, wrapText: true };
        });
    };
    const cuerpo = (ws: ExcelJS.Worksheet, desde: number) => {
        for (let i = desde; i <= ws.rowCount; i++) ws.getRow(i).eachCell({ includeEmpty: true }, (c) => {
            c.font = { name: FUENTE, size: 10, color: { argb: argb(COLOR.texto) }, ...(c.font || {}) };
            c.border = { bottom: { style: "hair", color: { argb: argb(COLOR.linea) } } };
            c.alignment = { vertical: "middle", ...(c.alignment || {}) };
        });
    };
    const tono = (c: ExcelJS.Cell, hex: string) => { c.font = { name: FUENTE, size: 10, bold: true, color: { argb: argb(hex) } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(suave(hex, 0.88)) } }; };
    const banda = (ws: ExcelJS.Worksheet, titulo: string, bajada: string, columnas: number) => {
        ws.mergeCells(1, 1, 1, columnas); ws.mergeCells(2, 1, 2, columnas);
        const a = ws.getCell(1, 1), b = ws.getCell(2, 1);
        a.value = titulo; b.value = bajada;
        a.font = { name: FUENTE, bold: true, size: 15, color: { argb: "FFFFFFFF" } };
        b.font = { name: FUENTE, size: 10, color: { argb: "FFCBD5E1" } };
        for (const c of [a, b]) { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.primario) } }; c.alignment = { vertical: "middle", indent: 1 }; }
        ws.getRow(1).height = 30; ws.getRow(2).height = 20;
        ws.addRow([]);
    };
    const t = inv.totales;

    // ══ Portada ══
    {
        const ws = wb.addWorksheet("Portada", { views: [{ showGridLines: false }] });
        ws.columns = [{ width: 4 }, { width: 34 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 4 }];
        // Un bloque oscuro a sangre, como la tapa del PDF: la marca arriba y el título grande.
        for (let r = 1; r <= 14; r++) { ws.getRow(r).height = r === 7 ? 46 : 20; for (let c = 1; c <= 8; c++) ws.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.primario) } }; }
        for (let c = 1; c <= 8; c++) ws.getCell(1, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COLOR.accion) } };
        ws.getRow(1).height = 5;
        const iso = await isotipoPng("#ffffff", 256);
        if (iso) ws.addImage(wb.addImage({ buffer: iso as unknown as ExcelJS.Buffer, extension: "png" }), { tl: { col: 1, row: 1.6 }, ext: { width: 44, height: 44 } });
        if (marca.logo) ws.addImage(wb.addImage({ buffer: marca.logo.png as unknown as ExcelJS.Buffer, extension: "png" }), { tl: { col: 5.2, row: 1.7 }, ext: { width: Math.min(220, 40 * (marca.logo.w / marca.logo.h)), height: 40 } });
        const put = (r: number, c: number, v: string, f: Partial<ExcelJS.Font>) => { const x = ws.getCell(r, c); x.value = v; x.font = { name: FUENTE, color: { argb: "FFFFFFFF" }, ...f }; x.alignment = { vertical: "middle" }; };
        put(3, 2, "      OMNIACCESS", { bold: true, size: 14 });
        put(4, 2, "      DISPOSITIVOS", { size: 8, color: { argb: "FF94A3B8" }, bold: true });
        put(6, 2, inv.conClaves ? "INVENTARIO DE EQUIPOS · CONFIDENCIAL" : "INVENTARIO DE EQUIPOS", { size: 8, bold: true, color: { argb: "FF7FB6F5" } });
        put(7, 2, marca.empresa, { size: 28, bold: true });
        put(8, 2, `${t.equipos} equipos en ${inv.areas.length} ${inv.areas.length === 1 ? "área" : "áreas"}`, { size: 11, color: { argb: "FF94A3B8" } });
        put(9, 2, `Al ${fechaTxt(inv.generado)}`, { size: 12, bold: true });
        const cifras: [string, string, string?][] = [
            [String(t.equipos), "equipos"], [String(t.enLinea), "en línea"], [String(t.fueraDeLinea), "fuera de línea", t.fueraDeLinea ? "FFFF6B84" : undefined],
            [String(t.nvrs), "grabadores"], [inv.conSalud ? `${t.discos - t.discosMal}/${t.discos}` : "—", "discos bien", t.discosMal ? "FFFF6B84" : undefined],
            [t.retProm != null ? `${t.retProm} d` : "—", "retención prom."],
        ];
        cifras.forEach(([v, q, c], i) => { put(11, 2 + i, v, { size: 18, bold: true, ...(c ? { color: { argb: c } } : {}) }); put(12, 2 + i, q, { size: 9, color: { argb: "FF94A3B8" } }); });
        put(14, 2, `Emitido el ${fechaTxt(inv.generado)} por ${marca.preparadoPor || generadoPor}`, { size: 9, color: { argb: "FFE2E8F0" } });
        ws.addRow([]);
        if (inv.conClaves) {
            const r = ws.addRow(["", "CONFIDENCIAL: este archivo trae usuarios y claves de los equipos. Guardalo como guardarías las llaves."]);
            ws.mergeCells(r.number, 2, r.number, 7); tono(r.getCell(2), COLOR.mal); r.height = 26;
            ws.addRow([]);
        }
        const tc = ws.addRow(["", "Equipos por tipo", "Cantidad"]); cabecera(ws, tc.number, [3]);
        for (let c = 4; c <= 8; c++) ws.getCell(tc.number, c).fill = { type: "pattern", pattern: "none" };
        const i0 = ws.rowCount + 1;
        for (const x of t.porTipo) ws.addRow(["", x.rotulo, x.n]);
        cuerpo(ws, i0);
        ws.addRow([]);
        const nota = ws.addRow(["", [secciones.includes("lista") ? "«Equipos» trae todos de corrido, con filtro en la cabecera." : "", secciones.includes("area") || secciones.includes("tipo") ? "Las hojas partidas por área o por tipo se pliegan con el esquema de la izquierda." : "", secciones.includes("grabadores") ? "«Grabadores» y «Discos» traen el hardware de cada NVR." : ""].filter(Boolean).join(" ")]);
        ws.mergeCells(nota.number, 2, nota.number, 7); nota.getCell(2).font = { name: FUENTE, italic: true, size: 9, color: { argb: argb(COLOR.gris) } };
        ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    }

    // ══ Los equipos: de corrido («Equipos»), por área y por tipo ══
    // La cuenta de cada equipo va sólo para quien puede editarlos: si no vino ninguna, la columna sobra.
    const hayUsuarios = inv.equipos.some((e) => e.usuario);
    /**
     * Una hoja de equipos. Sin `grupos` es la lista de corrido, con filtro en la cabecera. Con
     * `grupos` cada uno lleva su banda con el título y la cantidad, y sus filas quedan plegables (el
     * esquema de Excel, a la izquierda): ahí no hay filtro, porque las bandas lo romperían.
     */
    const hojaEquipos = async (nombre: string, titulo: string, equipos: EquipoInv[], grupos: Grupo[] | null) => {
        const cols: { r: string; w: number; der?: boolean; v: (e: EquipoInv, i: number) => ExcelJS.CellValue }[] = [
            // El número de inventario del equipo (lib/numero-equipo), no el renglón.
            { r: "N.º", w: 6, der: true, v: (e: EquipoInv) => e.numero },
            { r: "Nombre", w: 32, v: (e) => e.nombre }, { r: "Tipo", w: 22, v: (e) => e.rotuloTipo }, { r: "Área", w: 30, v: (e) => e.area },
            { r: "Marca", w: 12, v: (e) => e.marca }, { r: "Modelo", w: 22, v: (e) => e.modelo }, { r: "Firmware", w: 16, v: (e) => e.firmware },
            { r: "IP", w: 15, v: (e) => e.ip }, { r: "Puerto HTTP", w: 11, der: true, v: (e) => e.puertoHttp }, { r: "MAC", w: 19, v: (e) => e.mac },
            { r: "Ubicación", w: 18, v: (e) => e.ubicacion }, { r: "Sentido", w: 10, v: (e) => e.sentido },
            { r: "NVR", w: 24, v: (e) => (e.tipo === "NVR" ? null : e.nvr) }, { r: "Canal", w: 8, der: true, v: (e) => e.canal },
            { r: "Retención (días)", w: 14, der: true, v: (e) => (e.retencion && !e.retencion.error ? e.retencion.dias : null) },
            { r: "Graba", w: 9, v: (e) => (e.retencion ? (e.retencion.grabando === false ? "No" : e.retencion.grabando ? "Sí" : null) : null) },
            { r: "Grabación desde", w: 16, v: (e) => (e.retencion?.desde ? e.retencion.desde.slice(0, 10) : null) },
            ...(hayUsuarios ? [{ r: "Usuario", w: 14, v: (e: EquipoInv) => e.usuario }] : []),
            ...(inv.conClaves ? [{ r: "Clave", w: 18, v: (e: EquipoInv) => e.clave }] : []),
            { r: "Estado", w: 14, v: (e) => (e.enLinea === null ? "sin dato" : e.enLinea ? "En línea" : "Fuera de línea") },
            { r: "Latencia (ms)", w: 12, der: true, v: (e) => e.latenciaMs }, { r: "Alertas abiertas", w: 36, v: (e) => e.alertas.join(" · ") || null },
            { r: "Comprobado", w: 17, v: (e) => fechaTxt(e.comprobado) || null }, { r: "Alta", w: 17, v: (e) => fechaTxt(e.alta) },
        ];
        const col = (r: string) => cols.findIndex((c) => c.r === r) + 1;
        const ws = wb.addWorksheet(nombre, { views: [{ state: "frozen", ySplit: 4, xSplit: 2, showGridLines: false }], properties: { outlineProperties: { summaryBelow: false, summaryRight: false } } });
        ws.columns = cols.map((c) => ({ width: c.w }));
        banda(ws, `${titulo} · ${marca.empresa}`, `${equipos.length} equipos · al ${fechaTxt(inv.generado)}${inv.conClaves ? " · CONFIDENCIAL: incluye claves" : ""}`, cols.length);
        const cab = ws.addRow(cols.map((c) => c.r)); cabecera(ws, cab.number, cols.map((c, i) => (c.der ? i + 1 : 0)).filter(Boolean));
        const i0 = ws.rowCount + 1;
        const bandas: number[] = [];
        const fila = (e: EquipoInv, i: number, plegable: boolean) => {
            const r = ws.addRow(cols.map((c) => c.v(e, i)));
            if (plegable) r.outlineLevel = 1;
            r.getCell(col("Nombre")).font = { name: FUENTE, bold: true, size: 10 };
            r.getCell(1).font = { name: FUENTE, size: 10, color: { argb: argb(COLOR.gris) } };
            const est = r.getCell(col("Estado"));
            if (e.enLinea === false) tono(est, COLOR.mal); else if (e.enLinea) tono(est, COLOR.bien);
            if (e.alertas.length) tono(r.getCell(col("Alertas abiertas")), COLOR.avisoTexto);
            if (e.retencion?.grabando === false) tono(r.getCell(col("Graba")), COLOR.mal);
            if (inv.conClaves) r.getCell(col("Clave")).font = { name: FUENTE, size: 10, color: { argb: argb(COLOR.mal) } };
        };
        if (grupos) for (const g of grupos) {
            const r = ws.addRow([`${g.titulo}  ·  ${g.equipos.length} ${g.equipos.length === 1 ? "equipo" : "equipos"}`]);
            bandas.push(r.number);
            g.equipos.forEach((e, i) => fila(e, i, true));
        } else equipos.forEach((e, i) => fila(e, i, false));
        cuerpo(ws, i0);
        // Las bandas se pintan al final: `cuerpo` les pondría la letra y la línea de una fila común.
        for (const n of bandas) {
            const r = ws.getRow(n); r.height = 24;
            for (let c = 1; c <= cols.length; c++) { const x = r.getCell(c); x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COLOR.superficie) } }; x.border = { top: { style: "thin", color: { argb: argb(COLOR.linea) } } }; }
            r.getCell(1).font = { name: FUENTE, bold: true, size: 11, color: { argb: argb(COLOR.tinta) } };
            r.getCell(1).alignment = { vertical: "middle", indent: 1 };
        }
        if (!grupos && equipos.length) ws.autoFilter = { from: { row: cab.number, column: 1 }, to: { row: cab.number + equipos.length, column: cols.length } };
        if (inv.conClaves) await ws.protect("", { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true, sort: true, formatColumns: true });
        ws.headerFooter.oddFooter = `&L${marca.pie}${inv.conClaves ? " · CONFIDENCIAL" : ""}&RPágina &P de &N`;
        ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    };
    if (secciones.includes("lista")) await hojaEquipos("Equipos", "Equipos", listaCompleta(inv), null);
    if (secciones.includes("area")) await hojaEquipos("Por área", "Equipos por área", inv.equipos, gruposPorArea(inv));
    if (secciones.includes("tipo")) await hojaEquipos("Por tipo", "Equipos por tipo", inv.equipos, gruposPorTipo(inv));

    // ══ Cantidades ══
    if (secciones.includes("cantidades")) {
        const cant = cantidades(inv);
        const ws = wb.addWorksheet("Cantidades", { views: [{ state: "frozen", ySplit: 3, showGridLines: false }] });
        ws.columns = [{ width: 30 }, { width: 14 }, { width: 28 }, { width: 13 }, { width: 4 }, { width: 30 }, { width: 13 }, { width: 13 }, { width: 15 }, { width: 13 }];
        banda(ws, "Cantidades", `Cuántos equipos hay de cada tipo y de cada modelo · ${cant.total} en total · al ${fechaTxt(inv.generado)}`, 10);
        // Dos tablas lado a lado: a la izquierda por marca y modelo (la larga), a la derecha por tipo.
        const f0 = ws.rowCount + 1;
        const celda = (f: number, c: number, v: ExcelJS.CellValue) => { ws.getCell(f, c).value = v; };
        const cabeza = (f: number, c0: number, rotulos: string[], derecha: number[]) => rotulos.forEach((r, i) => {
            const x = ws.getCell(f, c0 + i); x.value = r;
            x.font = { name: FUENTE, bold: true, size: 10, color: { argb: "FFFFFFFF" } };
            x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COLOR.tinta) } };
            x.alignment = { vertical: "middle", horizontal: derecha.includes(i) ? "right" : "left", indent: 1, wrapText: true };
        });
        const total = (f: number, c0: number, valores: ExcelJS.CellValue[]) => valores.forEach((v, i) => {
            const x = ws.getCell(f, c0 + i); x.value = v;
            x.font = { name: FUENTE, bold: true, size: 10, color: { argb: argb(COLOR.tinta) } };
            x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COLOR.superficie) } };
        });
        ws.getRow(f0).height = 28;
        cabeza(f0, 1, ["Tipo", "Marca", "Modelo", "Cantidad"], [3]);
        cant.porModelo.forEach((x, i) => { const f = f0 + 1 + i; celda(f, 1, x.rotulo); celda(f, 2, x.marca); celda(f, 3, x.modelo); celda(f, 4, x.n); if (x.modelo === SIN_MODELO) ws.getCell(f, 3).font = { name: FUENTE, size: 10, italic: true, color: { argb: argb(COLOR.grisClaro) } }; });
        cabeza(f0, 6, ["Tipo", "Cantidad", "En línea", "Fuera de línea", "Sin dato"], [1, 2, 3, 4]);
        cant.porTipo.forEach((x, i) => { const f = f0 + 1 + i; celda(f, 6, x.rotulo); celda(f, 7, x.n); celda(f, 8, x.enLinea); celda(f, 9, x.fuera); celda(f, 10, x.sinDato); if (x.fuera) tono(ws.getCell(f, 9), COLOR.mal); });
        const fin = Math.max(f0 + cant.porModelo.length, f0 + cant.porTipo.length);
        for (let f = f0 + 1; f <= fin; f++) for (const c of [1, 2, 3, 4, 6, 7, 8, 9, 10]) {
            const x = ws.getCell(f, c);
            if (x.value == null) continue;
            x.font = { name: FUENTE, size: 10, color: { argb: argb(COLOR.texto) }, ...(x.font || {}) };
            x.border = { bottom: { style: "hair", color: { argb: argb(COLOR.linea) } } };
            x.alignment = { vertical: "middle" };
        }
        // Los totales son fórmulas: si alguien borra una fila, el total lo acompaña.
        const suma = (letra: string, hasta: number, valor: number) => ({ formula: `SUM(${letra}${f0 + 1}:${letra}${hasta})`, result: valor });
        const fm = f0 + cant.porModelo.length, ft = f0 + cant.porTipo.length;
        if (cant.porModelo.length) total(fm + 1, 1, ["Total", null, null, suma("D", fm, cant.total)]);
        if (cant.porTipo.length) total(ft + 1, 6, ["Total", suma("G", ft, cant.total), suma("H", ft, t.enLinea), suma("I", ft, t.fueraDeLinea), suma("J", ft, cant.total - t.enLinea - t.fueraDeLinea)]);
        ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    }

    // ══ Grabadores ══
    if (secciones.includes("grabadores")) {
        const ws = wb.addWorksheet("Grabadores", { views: [{ state: "frozen", ySplit: 4, showGridLines: false }] });
        const cols = ["Nombre", "Área", "Marca", "Modelo", "Firmware", "IP", "MAC", "Estado", "Latencia (ms)", "Prendido hace", "Memoria (%)", "Discos", "Discos con problema", "Cámaras", ...(hayUsuarios ? ["Usuario"] : []), ...(inv.conClaves ? ["Clave"] : [])];
        ws.columns = cols.map((c) => ({ width: Math.max(12, c.length + 4) })); ws.getColumn(1).width = 28; ws.getColumn(2).width = 26;
        banda(ws, "Grabadores", inv.conSalud ? "Salud preguntada a cada NVR al armar el informe" : "Sin salud en vivo", cols.length);
        const cab = ws.addRow(cols); cabecera(ws, cab.number, [9, 11, 12, 13, 14]);
        const i0 = ws.rowCount + 1;
        for (const n of inv.nvrs) {
            const s = n.salud, d = s?.discos || [];
            const r = ws.addRow([n.nombre, n.area, n.marca, n.modelo, n.firmware, n.ip, n.mac, !inv.conSalud ? "sin consultar" : s?.alcanzable ? "Responde" : "No contesta", s?.latenciaMs ?? null, tiempoPrendido(s?.uptimeSec), s?.memoriaPct ?? null, d.length, d.filter((x) => !discoBien(x.estado)).length, n.camaras, ...(hayUsuarios ? [n.usuario] : []), ...(inv.conClaves ? [n.clave] : [])]);
            r.getCell(1).font = { name: FUENTE, bold: true, size: 10 };
            if (inv.conSalud) tono(r.getCell(8), s?.alcanzable ? COLOR.bien : COLOR.mal);
            if (d.some((x) => !discoBien(x.estado))) tono(r.getCell(13), COLOR.mal);
        }
        cuerpo(ws, i0);
    }

    // ══ Discos ══
    if (secciones.includes("grabadores")) {
        const ws = wb.addWorksheet("Discos", { views: [{ state: "frozen", ySplit: 4, showGridLines: false }] });
        ws.columns = [{ width: 28 }, { width: 14 }, { width: 16 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 28 }];
        banda(ws, "Discos de los grabadores", "Estado, capacidad y ocupación de cada disco", 7);
        const cab = ws.addRow(["NVR", "Disco", "Estado", "Estado (crudo)", "Capacidad (TB)", "Ocupado", "Modelo"]); cabecera(ws, cab.number, [5, 6]);
        const i0 = ws.rowCount + 1;
        for (const n of inv.nvrs) for (const d of n.salud?.discos || []) {
            const r = ws.addRow([n.nombre, d.nombre, estadoDiscoTxt(d.estado), d.estado, d.capacidadGB ? Math.round((d.capacidadGB / 1024) * 10) / 10 : null, d.usadoPct / 100, d.modelo]);
            r.getCell(5).numFmt = "0.0"; r.getCell(6).numFmt = "0%";
            if (!discoBien(d.estado)) tono(r.getCell(3), COLOR.mal); else tono(r.getCell(3), COLOR.bien);
        }
        if (ws.rowCount < i0) ws.addRow([inv.conSalud ? "Ningún grabador informó discos." : "El informe se pidió sin preguntar a los grabadores."]).getCell(1).font = { name: FUENTE, italic: true, color: { argb: argb(COLOR.gris) } };
        cuerpo(ws, i0);
    }

    // ══ Censo del parque ══
    if (secciones.includes("censo")) {
        const ws = wb.addWorksheet("Censo", { views: [{ state: "frozen", ySplit: 4, showGridLines: false }] });
        const cols = ["N.º", "Equipo", "Tipo", "Área", "IP", "Clave guardada", "N.º en el equipo", "Coincide", "Analíticas prendidas"];
        ws.columns = [{ width: 6 }, { width: 30 }, { width: 22 }, { width: 28 }, { width: 15 }, { width: 18 }, { width: 14 }, { width: 10 }, { width: 30 }];
        banda(ws, "Censo del parque", `Si cada equipo acepta la clave guardada, qué número tiene cargado y qué analíticas tiene prendidas · al ${fechaTxt(inv.generado)}`, cols.length);
        const cab = ws.addRow(cols); cabecera(ws, cab.number, [1, 7]);
        const i0 = ws.rowCount + 1;
        const rot: Record<string, { t: string; tono?: string }> = { ok: { t: "Acepta la clave", tono: COLOR.bien }, rechaza: { t: "Rechaza la clave", tono: COLOR.mal }, bloqueado: { t: "Usuario bloqueado", tono: COLOR.mal }, "sin-respuesta": { t: "No contesta", tono: COLOR.avisoTexto }, "sin-clave": { t: "Sin clave", tono: COLOR.avisoTexto }, "no-aplica": { t: "No se le pregunta" }, error: { t: "Error", tono: COLOR.avisoTexto } };
        for (const f of filasCenso(inv, analiticasInforme)) {
            const coincide = f.numeroEquipo != null && f.numero != null ? (f.numeroEquipo === f.numero ? "Sí" : "No") : "";
            const r = ws.addRow([f.numero, f.nombre, f.tipo, f.area, f.ip, f.estado ? (rot[f.estado]?.t || f.estado) : "sin revisar", f.numeroEquipo, coincide, f.analiticasTxt]);
            r.getCell(2).font = { name: FUENTE, bold: true, size: 10 };
            const e = rot[f.estado || ""]; if (e?.tono) tono(r.getCell(6), e.tono);
            if (coincide === "No") tono(r.getCell(8), COLOR.avisoTexto);
        }
        cuerpo(ws, i0);
        ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    }

    // ══ Áreas ══
    {
        const ws = wb.addWorksheet("Áreas", { views: [{ showGridLines: false }] });
        ws.columns = [{ width: 50 }, { width: 12 }, { width: 14 }, { width: 14 }];
        banda(ws, "Áreas", "El árbol de áreas de Dispositivos", 4);
        const cab = ws.addRow(["Área", "Nivel", "Equipos", "En línea"]); cabecera(ws, cab.number, [2, 3, 4]);
        const i0 = ws.rowCount + 1;
        for (const a of inv.areas) {
            const es = inv.equipos.filter((e) => e.areaId === a.id);
            const r = ws.addRow([`${"    ".repeat(a.nivel)}${a.nombre}`, a.nivel + 1, es.length, es.filter((e) => e.enLinea).length]);
            if (a.nivel === 0) r.getCell(1).font = { name: FUENTE, bold: true, size: 10 };
        }
        const sin = inv.equipos.filter((e) => !e.areaId);
        if (sin.length) ws.addRow(["Sin área", null, sin.length, sin.filter((e) => e.enLinea).length]);
        cuerpo(ws, i0);
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
}
