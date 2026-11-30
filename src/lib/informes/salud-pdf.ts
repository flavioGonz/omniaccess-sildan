/**
 * El informe mensual de lectura de matrículas, en PDF (A4 vertical), para la administración (30/11).
 *
 * Nico: «informe mensual para la administración». Quien lo lee no instala cámaras: quiere saber si
 * las lectoras están leyendo, cuál hay que mandar a revisar y si el mes fue mejor o peor que el
 * anterior. Por eso:
 *   · la primera hoja de adentro lo dice en palabras, antes que en números;
 *   · cada número lleva al lado sobre qué se calculó («de 12.480 vehículos»);
 *   · «para revisar» viene con qué revisar;
 *   · al final se explica cómo se mide, en cuatro renglones, para que no haya que creerlo.
 *
 * La misma tapa y las mismas reglas que los otros informes: el color dice cómo está algo, no adorna.
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { COLOR, rgb, suave, fuentesOutfit, isotipoPng, type Marca } from "@/lib/informes/marca";
import { EN_TAPA } from "@/lib/informes/paleta";
import { dibujarTapa } from "@/lib/informes/tapa";
import { ESTADO_DICE, mesEnPalabras, quienSeEquivoca, type EstadoSalud } from "@/lib/salud-lectura";
import type { CamaraSalud, InformeMensual } from "@/lib/salud-lectura-servidor";

const W = 210, H = 297, M = 16;
const ZONA = "America/Montevideo";
const TONO: Record<EstadoSalud, string> = { bien: COLOR.bien, regular: COLOR.avisoTexto, mal: COLOR.mal, "sin-datos": COLOR.gris };
const miles = (n: number) => new Intl.NumberFormat("es-UY").format(n);
const p0 = (n: number | null) => (n == null ? "—" : `${Math.round(n)} %`);

/** El total de un mes, sumando sus cámaras: para la tapa y la comparación. */
function totalDe(camaras: CamaraSalud[]) {
    const s = camaras.reduce((a, c) => ({ cap: a.cap + c.total.capturas, sin: a.sin + c.total.sinLectura, comp: a.comp + c.total.comparadas, ac: a.ac + c.total.acuerdo, corr: a.corr + c.total.corregidas, compl: a.compl + c.total.completadas }), { cap: 0, sin: 0, comp: 0, ac: 0, corr: 0, compl: 0 });
    return { ...s, leidasPct: s.cap ? ((s.cap - s.sin) / s.cap) * 100 : null, acuerdoPct: s.comp >= 20 ? (s.ac / s.comp) * 100 : null };
}

/** Qué conviene hacer con una cámara que no está bien, en una oración. */
function queHacer(c: CamaraSalud): string {
    const noche = c.noche.sinLecturaPct, dia = c.dia.sinLecturaPct;
    if (c.total.acuerdoPct != null && c.total.acuerdoPct < 95) return "Pedir que revisen el foco, la limpieza del lente y el ajuste del lector de la cámara.";
    if (noche != null && dia != null && noche - dia >= 15) return "Lee peor de noche: pedir que revisen el infrarrojo y la limpieza del lente.";
    return "Pedir que revisen el encuadre, la distancia a la matrícula y la limpieza del lente.";
}

export async function saludPdf(inf: InformeMensual, marca: Marca, generadoPor: string): Promise<Buffer> {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    const f = await fuentesOutfit();
    doc.addFileToVFS("Outfit-Regular.ttf", f.regular); doc.addFont("Outfit-Regular.ttf", "Outfit", "normal");
    doc.addFileToVFS("Outfit-Bold.ttf", f.negrita); doc.addFont("Outfit-Bold.ttf", "Outfit", "bold");
    doc.setFont("Outfit", "normal");
    const mesDice = mesEnPalabras(inf.mes);
    doc.setProperties({ title: `Lectura de matrículas · ${mesDice}`, subject: marca.empresa, author: marca.empresa, creator: "OmniAccess" });

    const color = (hex: string, que: "texto" | "relleno" | "linea" = "texto") => {
        const [a, b, c] = rgb(hex);
        if (que === "texto") doc.setTextColor(a, b, c); else if (que === "relleno") doc.setFillColor(a, b, c); else doc.setDrawColor(a, b, c);
    };
    const texto = (t: string, x: number, y: number, o: { tam?: number; negrita?: boolean; col?: string; alinear?: "left" | "right" | "center"; espaciado?: number; ancho?: number } = {}) => {
        doc.setFont("Outfit", o.negrita ? "bold" : "normal"); doc.setFontSize(o.tam || 9.5); color(o.col || COLOR.texto);
        const lineas: string[] = o.ancho ? doc.splitTextToSize(t, o.ancho) : [t];
        doc.text(lineas, x, y, { align: o.alinear || "left", charSpace: o.espaciado || 0, lineHeightFactor: 1.4 });
        return lineas.length;
    };
    const fecha = (iso: string, conHora = false) => new Intl.DateTimeFormat("es-UY", { timeZone: ZONA, day: "2-digit", month: "2-digit", ...(conHora ? { year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}) }).format(new Date(iso));
    const emitido = fecha(inf.generado, true);
    const isoTinta = await isotipoPng(COLOR.tinta, 256);

    const cams = inf.actual.camaras, t = totalDe(cams), ant = totalDe(inf.anterior.camaras);
    const hayAnterior = ant.cap >= 100;
    const paraRevisar = cams.filter((c) => c.estado === "mal"), paraMirar = cams.filter((c) => c.estado === "regular");
    const enCurso = inf.actual.hasta < `${inf.mes}-28`;

    /* ══ LA TAPA ══ */
    await dibujarTapa(doc, {
        producto: "OMNIACCESS", linea: "Lectura de matrículas", rotulo: "Informe mensual",
        titulo: marca.empresa,
        debajo: `${cams.length} ${cams.length === 1 ? "lectora" : "lectoras"} de matrículas`,
        periodo: mesDice.charAt(0).toUpperCase() + mesDice.slice(1) + (enCurso ? ` (hasta el ${fecha(`${inf.actual.hasta}T12:00:00Z`)})` : ""),
        contenido: cams.slice(0, 7).map((c) => ({ titulo: c.nombre, valor: ESTADO_DICE[c.estado].rotulo, apagado: c.estado === "sin-datos" })),
        cifras: [
            { v: miles(t.cap), que: "vehículos pasaron por las lectoras" },
            { v: p0(t.leidasPct), que: "con la matrícula leída", tono: t.leidasPct != null && t.leidasPct < 75 ? EN_TAPA.mal : t.leidasPct != null && t.leidasPct < 90 ? EN_TAPA.aviso : undefined },
            { v: String(paraRevisar.length), que: paraRevisar.length === 1 ? "lectora para revisar" : "lectoras para revisar", tono: paraRevisar.length ? EN_TAPA.mal : undefined },
            { v: String(inf.avisos.length), que: inf.avisos.length === 1 ? "aviso de lectura en el mes" : "avisos de lectura en el mes", tono: inf.avisos.length ? EN_TAPA.aviso : undefined },
        ],
        pie: "Cada lectora se compara contra sí misma: lo que lee este mes contra lo que leía.",
        emitido, por: generadoPor, marca,
    });

    /* ══ EL MES, EN PALABRAS ══ */
    doc.addPage();
    let y = 26;
    const salto = (alto: number) => { if (y + alto > H - 18) { doc.addPage(); y = 26; } };
    const titulo = (s: string, bajada?: string) => {
        salto(26);
        texto(s, M, y, { tam: 14, negrita: true, col: COLOR.tinta });
        y += 5.5;
        if (bajada) y += texto(bajada, M, y, { tam: 9, col: COLOR.gris, ancho: W - M * 2 }) * 4.4;
        y += 3;
    };
    titulo("El mes, en pocas palabras");
    const frases: string[] = [];
    if (!t.cap) frases.push("En este mes no hay vehículos registrados por las lectoras.");
    else {
        frases.push(`Por las lectoras pasaron ${miles(t.cap)} vehículos y se leyó la matrícula de ${p0(t.leidasPct)} de ellos (${miles(t.cap - t.sin)}).`);
        if (hayAnterior && ant.leidasPct != null && t.leidasPct != null) {
            const dif = Math.round(t.leidasPct - ant.leidasPct);
            frases.push(dif === 0 ? "Es lo mismo que el mes anterior." : `El mes anterior había sido ${p0(ant.leidasPct)}: ${Math.abs(dif)} ${Math.abs(dif) === 1 ? "punto" : "puntos"} ${dif > 0 ? "mejor" : "peor"} este mes.`);
        }
        if (t.compl) frases.push(t.compl === 1 ? "De las que las cámaras no leyeron, una la completó OmniVision mirando la foto." : `De las que las cámaras no leyeron, ${miles(t.compl)} las completó OmniVision mirando la foto.`);
        if (t.acuerdoPct != null) frases.push(`Cuando OmniVision releyó la foto de una matrícula ya leída, coincidió con la cámara en ${p0(t.acuerdoPct)} de los casos.`);
        if (t.corr) frases.push(t.corr === 1 ? "Se corrigió una matrícula mal leída." : `Se corrigieron ${miles(t.corr)} matrículas mal leídas.`);
        frases.push(paraRevisar.length ? `${paraRevisar.length === 1 ? "Hay una lectora" : `Hay ${paraRevisar.length} lectoras`} para revisar: ${paraRevisar.map((c) => c.nombre).join(", ")}.` : paraMirar.length ? `Ninguna lectora está mal; ${paraMirar.length === 1 ? "una conviene mirarla" : `${paraMirar.length} conviene mirarlas`}: ${paraMirar.map((c) => c.nombre).join(", ")}.` : "Todas las lectoras leen bien.");
    }
    y += texto(frases.join(" "), M, y, { tam: 10.5, ancho: W - M * 2, col: COLOR.texto }) * 5.2 + 5;

    /* ── Cada lectora, en un renglón ── */
    titulo("Cada lectora", "Los vehículos que pasaron, cuántos quedaron sin leer de día y de noche, y cuánto coincide la cámara con la relectura de OmniVision.");
    const antPor = new Map(inf.anterior.camaras.map((c) => [c.deviceId, c]));
    autoTable(doc, {
        startY: y, margin: { left: M, right: M, top: 24, bottom: 18 },
        head: [["Lectora", "Estado", "Vehículos", "Sin leer", "De día", "De noche", "Coincide", "Mes anterior"]],
        body: cams.map((c) => {
            const a = antPor.get(c.deviceId);
            const dif = a && a.total.capturas >= 100 && a.total.sinLecturaPct != null && c.total.sinLecturaPct != null ? Math.round(c.total.sinLecturaPct - a.total.sinLecturaPct) : null;
            return [c.nombre, ESTADO_DICE[c.estado].rotulo, miles(c.total.capturas), p0(c.total.sinLecturaPct), p0(c.dia.sinLecturaPct), p0(c.noche.sinLecturaPct), p0(c.total.acuerdoPct),
                dif == null ? "sin datos" : dif === 0 ? "igual" : `${Math.abs(dif)} ${Math.abs(dif) === 1 ? "pt" : "pts"} ${dif > 0 ? "peor" : "mejor"}`];
        }),
        styles: { font: "Outfit", fontSize: 8.6, cellPadding: { top: 2.2, bottom: 2.2, left: 2, right: 2 }, textColor: rgb(COLOR.texto), lineWidth: 0 },
        headStyles: { font: "Outfit", fontStyle: "bold", fillColor: rgb(COLOR.tinta), textColor: [255, 255, 255], fontSize: 7.8 },
        alternateRowStyles: { fillColor: rgb("#f7f8fa") },
        columnStyles: { 0: { cellWidth: 42, fontStyle: "bold" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        didParseCell: (d: any) => {
            if (d.section !== "body") return;
            const c = cams[d.row.index];
            if (d.column.index === 1) { d.cell.styles.textColor = rgb(TONO[c.estado]); d.cell.styles.fontStyle = "bold"; }
            if (d.column.index === 7 && /peor/.test(String(d.cell.raw))) d.cell.styles.textColor = rgb(COLOR.avisoTexto);
            if (d.column.index === 7 && /mejor/.test(String(d.cell.raw))) d.cell.styles.textColor = rgb(COLOR.bien);
        },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = (doc as any).lastAutoTable.finalY + 9;

    /* ── Qué conviene hacer ── */
    const conProblema = [...paraRevisar, ...paraMirar];
    if (conProblema.length) {
        titulo("Qué conviene hacer");
        for (const c of conProblema) {
            const alto = 21;
            salto(alto + 3);
            color(suave(TONO[c.estado], 0.92), "relleno"); doc.roundedRect(M, y, W - M * 2, alto, 2, 2, "F");
            color(TONO[c.estado], "relleno"); doc.rect(M, y, 1.2, alto, "F");
            texto(c.nombre, M + 5, y + 6, { tam: 10.5, negrita: true, col: COLOR.tinta });
            texto(ESTADO_DICE[c.estado].rotulo.toUpperCase(), W - M - 4, y + 6, { tam: 7, negrita: true, col: TONO[c.estado], alinear: "right", espaciado: 0.3 });
            const n = texto(c.porque, M + 5, y + 11, { tam: 8.8, ancho: W - M * 2 - 10, col: COLOR.texto });
            texto(queHacer(c), M + 5, y + 11 + n * 4.2, { tam: 8.8, negrita: true, ancho: W - M * 2 - 10, col: COLOR.tinta });
            y += alto + 3;
        }
        y += 4;
    }

    /* ── Los avisos del mes ── */
    titulo("Avisos de lectura del mes", inf.avisos.length ? "Cada vez que una lectora empezó a leer peor que lo habitual en ella." : undefined);
    if (!inf.avisos.length) { texto("No hubo ninguno: ninguna lectora leyó peor que lo habitual en ella.", M, y, { tam: 9.5, col: COLOR.gris }); y += 10; }
    else {
        autoTable(doc, {
            startY: y, margin: { left: M, right: M, top: 24, bottom: 18 },
            head: [["Lectora", "Empezó", "Terminó", "Qué pasó"]],
            body: inf.avisos.map((a) => [a.camara, fecha(a.desde), a.hasta ? fecha(a.hasta) : "sigue", a.mensaje]),
            styles: { font: "Outfit", fontSize: 8.2, cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }, textColor: rgb(COLOR.texto), lineWidth: 0, overflow: "linebreak" },
            headStyles: { font: "Outfit", fontStyle: "bold", fillColor: rgb(COLOR.tinta), textColor: [255, 255, 255], fontSize: 7.8 },
            alternateRowStyles: { fillColor: rgb("#f7f8fa") },
            columnStyles: { 0: { cellWidth: 36, fontStyle: "bold" }, 1: { cellWidth: 18 }, 2: { cellWidth: 18 } },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            didParseCell: (d: any) => { if (d.section === "body" && d.column.index === 2 && d.cell.raw === "sigue") { d.cell.styles.textColor = rgb(COLOR.mal); d.cell.styles.fontStyle = "bold"; } },
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        y = (doc as any).lastAutoTable.finalY + 9;
    }

    /* ══ CADA LECTORA, DÍA POR DÍA ══ */
    doc.addPage(); y = 26;
    titulo("Día por día", "Qué parte de los vehículos quedó sin leer cada día del mes. Una barra más alta es un día peor; un día sin barra tuvo muy pocos vehículos para juzgarlo.");
    for (const c of cams) {
        const alto = 55;
        salto(alto + 6);
        texto(c.nombre, M, y + 4, { tam: 11, negrita: true, col: COLOR.tinta });
        // El estado va a la derecha y los números en su propio renglón: en uno solo se pisaban con un nombre largo.
        texto(ESTADO_DICE[c.estado].rotulo.toUpperCase(), W - M, y + 4, { tam: 7, negrita: true, col: TONO[c.estado], alinear: "right", espaciado: 0.3 });
        const partes = [`${miles(c.total.capturas)} vehículos`, `${p0(c.total.sinLecturaPct)} sin leer`, c.total.acuerdoPct != null ? `coincide con OmniVision en ${p0(c.total.acuerdoPct)}` : "", c.total.completadas ? `${miles(c.total.completadas)} ${c.total.completadas === 1 ? "completada" : "completadas"} por OmniVision` : "", c.total.corregidas ? `${c.total.corregidas} ${c.total.corregidas === 1 ? "corregida" : "corregidas"}` : ""].filter(Boolean);
        texto(partes.join("  ·  "), M, y + 8.8, { tam: 8, col: COLOR.gris });
        // El gráfico: una barra por día, de 0 al máximo redondeado de esa cámara (mínimo 20 %).
        const gx = M + 9, gw = W - M * 2 - 9, gy = y + 14, gh = 28;
        const valores = c.serie.map((s) => s.sinLecturaPct);
        const tope = Math.max(20, Math.ceil(Math.max(0, ...valores.filter((v): v is number => v != null)) / 10) * 10);
        color(COLOR.linea, "linea"); doc.setLineWidth(0.15);
        for (const k of [0, 0.5, 1]) { const ly = gy + gh - gh * k; doc.line(gx, ly, gx + gw, ly); texto(`${Math.round(tope * k)} %`, gx - 1.5, ly + 1, { tam: 6.4, col: COLOR.grisClaro, alinear: "right" }); }
        const paso = gw / Math.max(1, c.serie.length), ancho = Math.min(4.2, paso - 0.9);
        c.serie.forEach((s, i) => {
            const x = gx + i * paso + (paso - ancho) / 2;
            if (s.sinLecturaPct != null) {
                const h = Math.max(0.4, (Math.min(tope, s.sinLecturaPct) / tope) * gh);
                color(s.sinLecturaPct > 25 ? COLOR.mal : s.sinLecturaPct > 10 ? COLOR.aviso : COLOR.accion, "relleno");
                doc.rect(x, gy + gh - h, ancho, h, "F");
            }
            const d = Number(s.dia.slice(8));
            if (d === 1 || d % 5 === 0) texto(String(d), x + ancho / 2, gy + gh + 3.6, { tam: 6.4, col: COLOR.grisClaro, alinear: "center" });
        });
        const quien = quienSeEquivoca(c.total);
        const pie = [`De día ${p0(c.dia.sinLecturaPct)} sin leer, de noche ${p0(c.noche.sinLecturaPct)}.`, quien || ""].filter(Boolean).join(" ");
        texto(pie, M, gy + gh + 9, { tam: 8, col: COLOR.gris, ancho: W - M * 2 });
        y += alto + 6;
    }

    /* ── Cómo se mide ── */
    salto(58);
    y += 2;
    titulo("Cómo se mide");
    const defs: [string, string][] = [
        ["Vehículos", "Cada aviso de la lectora con un vehículo delante. Cuando la cámara avisa dos veces del mismo vehículo —una sin matrícula y otra leída, a un segundo— cuenta una sola vez."],
        ["Sin leer", "La cámara vio el vehículo y no pudo leer la matrícula. Si después la completó OmniVision mirando la foto, para la cámara sigue contando como no leída."],
        ["Coincide", "OmniVision relee, por su cuenta, la foto de las matrículas que la cámara leyó. Este número dice en cuántas leyeron lo mismo. Sólo se cuentan las relecturas en las que OmniVision está segura."],
        ["De día / de noche", "De día es de 7 a 19; de noche, de 19 a 7. Una diferencia grande entre las dos suele ser el infrarrojo."],
        ["Estado", "Lee bien: deja sin leer hasta 1 de cada 10 y coincide en 95 % o más. Para revisar: deja sin leer más de 1 de cada 4, o coincide en menos de 88 %. Para mirar: lo que queda en el medio."],
    ];
    for (const [k, v] of defs) {
        salto(12);
        texto(k, M, y, { tam: 8.6, negrita: true, col: COLOR.tinta });
        y += texto(v, M + 34, y, { tam: 8.6, col: COLOR.texto, ancho: W - M * 2 - 34 }) * 4.1 + 1.6;
    }

    /* ── La cabecera y el pie de cada hoja de adentro ── */
    const paginas = doc.getNumberOfPages();
    for (let i = 2; i <= paginas; i++) {
        doc.setPage(i);
        if (isoTinta) doc.addImage(isoTinta, "PNG", M, 9.4, 5.6, 5.6);
        texto("OMNIACCESS", M + (isoTinta ? 7.4 : 0), 13.5, { tam: 7.6, negrita: true, col: COLOR.tinta, espaciado: 0.5 });
        texto(`Lectura de matrículas  ·  ${marca.empresa}  ·  ${mesDice}`, W - M, 13.5, { tam: 7.4, col: COLOR.gris, alinear: "right" });
        color(COLOR.linea, "linea"); doc.setLineWidth(0.25); doc.line(M, 17, W - M, 17);
        doc.line(M, H - 12, W - M, H - 12);
        texto(`${marca.pie}${marca.contacto ? `  ·  ${marca.contacto}` : ""}`, M, H - 7.5, { tam: 7, col: COLOR.grisClaro });
        texto(`Emitido el ${emitido} por ${marca.preparadoPor || generadoPor}  ·  Página ${i} de ${paginas}`, W - M, H - 7.5, { tam: 7, col: COLOR.grisClaro, alinear: "right" });
    }
    return Buffer.from(doc.output("arraybuffer"));
}

