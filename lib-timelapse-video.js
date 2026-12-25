/**
 * Armar el VIDEO de un timelapse a partir de sus fotos (13/12/2026, openspec timelapse, etapa 1, tarea 4).
 *
 * Sin base de datos ni almacén: recibe las fotos ya bajadas a una carpeta y deja un MP4. Lo usa
 * timelapse-worker.js. La primera versión (reloj y título encima de la imagen, 1080 como tope) duró una
 * hora: Mauricio la vio y pidió «alta calidad, premium, poder editar… mayor resolución con splash animado
 * de intro y de fin», y en su captura los textos pisaban los que ya escribe la cámara. De ahí sale todo esto:
 *  · RESOLUCIÓN de la cámara (hasta 3840 de ancho), al tamaño que más se repite entre las fotos: si
 *    algunas salieron del subflujo, se agrandan ellas y no se achica todo el video.
 *  · La información va en una BARRA PROPIA debajo de la imagen (logo, cámara y título a la izquierda, fecha
 *    y hora de cada foto a la derecha): no pisa nada de lo que la cámara escribe.
 *  · FUNDIDO entre fotos (se llevan a 30 cuadros por segundo mezclando), apertura y cierre animados.
 *  · ENCUADRE (un recorte de la imagen) y FORMATO (original, 16:9, vertical 9:16, cuadrado).
 *  · PRIORIDAD BAJA y dos hilos: el servidor de SST tiene 4 núcleos sin placa y lo que no puede frenarse
 *    es recibir eventos. ffmpeg corre con `nice -n 19`. Un video en 4K tarda; se arma de a uno.
 */
"use strict";
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const { ZONA } = require("./lib-timelapse");

const FPS = 30, FOTOS_MAX = 3000, ANCHO_MAX = 3840, INTRO_SEG = 3.2, FIN_SEG = 2.4, PASE_SEG = 0.6, COLA_SEG = 1;
const DURACION_MIN = 3, DURACION_MAX = 600, DURACION_DEFECTO = 20;
// Varias cámaras (13/12): «recorrido» (una entera y después la otra), «alternado» (el tiempo corre una sola vez y la
// cámara va cambiando cada tantos segundos) o «mosaico» (todas a la vez). De fábrica, de a una: Mauricio, el mismo
// día, al ver el mosaico: «multicámara debe poder ser de a una, no mostrarlas todas a la vez».
const CAMARAS_VIDEO_MAX = 9, DISPOSICIONES = ["recorrido", "alternado", "mosaico"], CAMBIO_DEFECTO = 4;
const esId = (x) => typeof x === "string" && /^[\w-]{6,60}$/.test(x);
const FORMATOS = { original: null, "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };
const FONDO = "0x0b0b0f";
const FUENTES = path.join(__dirname, "src", "lib", "informes", "fuentes");   // Outfit, la letra de la marca
const LOGO = path.join(__dirname, "public", "logo-omniaccess-white.png");
const par = (n) => Math.max(2, Math.round(n / 2) * 2);
const r01 = (v) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : null);
const HORA = new Intl.DateTimeFormat("es-UY", { timeZone: ZONA, hourCycle: "h23", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const MIN = new Intl.DateTimeFormat("en-GB", { timeZone: ZONA, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
const DIA = new Intl.DateTimeFormat("es-UY", { timeZone: ZONA, day: "numeric", month: "long", year: "numeric" });
/** «dom 13/12/2026 14:05», en la hora del sitio. */
const reloj = (ms) => HORA.format(new Date(ms)).replace(",", "").replace(/\./g, "");
const hhmm = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : null);

/** Las opciones de un video, ya acotadas: lo que se guarda con el pedido y lo que usa `armar`. */
function limpiarOpciones(o) {
    o = o && typeof o === "object" ? o : {};
    const rc = o.recorte && typeof o.recorte === "object" ? { x: r01(o.recorte.x), y: r01(o.recorte.y), w: r01(o.recorte.w), h: r01(o.recorte.h) } : null;
    const recorte = rc && Object.values(rc).every((v) => v != null) && rc.w >= 0.1 && rc.h >= 0.1 && !(rc.x < 0.005 && rc.y < 0.005 && rc.w > 0.99 && rc.h > 0.99)
        ? { x: Math.min(rc.x, 1 - rc.w), y: Math.min(rc.y, 1 - rc.h), w: rc.w, h: rc.h } : null;
    const hd = hhmm(o.horaDesde), hh = hhmm(o.horaHasta);
    return {
        titulo: String(o.titulo || "").replace(/[\r\n]+/g, " ").trim().slice(0, 70),
        duracionSeg: Math.min(DURACION_MAX, Math.max(DURACION_MIN, Math.round(Number(o.duracionSeg) || DURACION_DEFECTO))),
        horaDesde: hd && hh && hd < hh ? hd : null, horaHasta: hd && hh && hd < hh ? hh : null,
        barra: o.barra !== false, apertura: o.apertura !== false, marca: o.marca !== false,
        // Los datos van SOBRE la imagen (13/12, Mauricio: «no me gusta la barra inferior negra, deberían ser datos
        // estilizados, un overlay premium»): abajo o arriba, para esquivar lo que escribe cada cámara.
        datosPos: o.datosPos === "arriba" ? "arriba" : "abajo",
        // «Semana 3 · Día 17», contado desde el inicio del proyecto; los hitos que NO van en este video; y cerrar
        // con el antes y después (la primera foto y la última, con un barrido).
        contador: o.contador !== false,
        hitosFuera: [...new Set((Array.isArray(o.hitosFuera) ? o.hitosFuera : []).filter((x) => typeof x === "string" && x.length <= 40))].slice(0, 60),
        comparacion: o.comparacion === true,
        formato: Object.prototype.hasOwnProperty.call(FORMATOS, o.formato) ? o.formato : "original",
        calidad: o.calidad === "1080" ? "1080" : "original",
        recorte,
        // Varias cámaras en un video (13/12, Mauricio: «para que en un solo video se pueda ver el proceso desde distintas
        // perspectivas»): juntas en un mosaico sincronizado, o una después de la otra. Vacío = la cámara del pedido.
        camaras: [...new Set((Array.isArray(o.camaras) ? o.camaras : []).filter(esId))].slice(0, CAMARAS_VIDEO_MAX),
        disposicion: DISPOSICIONES.includes(o.disposicion) ? o.disposicion : "recorrido",
        // En «alternado»: cada cuántos segundos del video cambia la cámara.
        cambioSeg: Math.min(30, Math.max(1, Math.round(Number(o.cambioSeg) || CAMBIO_DEFECTO))),
        // Audio acoplado (un recurso subido): volumen y desde qué segundo de la pista arranca.
        audio: o.audio && esId(o.audio.id) ? { id: o.audio.id, volumen: Math.min(1, Math.max(0, Number.isFinite(Number(o.audio.volumen)) ? Number(o.audio.volumen) : 0.8)), desdeSeg: Math.min(3600, Math.max(0, Math.round(Number(o.audio.desdeSeg) || 0))) } : null,
        // Logos propios (PNG o WebP con transparencia) para la apertura y el cierre. Sin ellos, el de OmniAccess.
        logoApertura: esId(o.logoApertura) ? o.logoApertura : null, logoCierre: esId(o.logoCierre) ? o.logoCierre : null,
    };
}

/** ¿La foto de ese instante entra en la franja del día pedida? (para saltear la noche) */
function enFranja(ms, op) {
    if (!op || !op.horaDesde || !op.horaHasta) return true;
    const t = MIN.format(new Date(ms));
    return t >= op.horaDesde && t <= op.horaHasta;
}

/** Si hay más fotos que el máximo, se toman repartidas parejo (la primera y la última siempre). */
function repartir(lista, max = FOTOS_MAX) {
    if (lista.length <= max) return lista.slice();
    const r = []; for (let i = 0; i < max; i++) r.push(lista[Math.round((i * (lista.length - 1)) / (max - 1))]);
    return r;
}

/** Cuántas fotos por segundo para que N fotos duren lo pedido (entre 1 y 30). */
const ritmoPara = (n, duracionSeg) => Math.min(FPS, Math.max(1, Math.round((n / Math.max(1, duracionSeg)) * 100) / 100));

const t2 = (n) => String(n).padStart(2, "0");
/** Segundos → «H:MM:SS.cc» de ASS. */
const marca = (s) => { const c = Math.round(s * 100); return `${Math.floor(c / 360000)}:${t2(Math.floor(c / 6000) % 60)}:${t2(Math.floor(c / 100) % 60)}.${t2(c % 100)}`; };
const limpio = (x, n = 80) => String(x || "").replace(/[{}\\\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/** El tamaño de un JPEG leyendo su cabecera (marcas SOF), sin abrir nada más. → { ancho, alto } | null */
function tamanoJpeg(b) {
    if (!b || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { alto: b.readUInt16BE(i + 5), ancho: b.readUInt16BE(i + 7) };
        if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
        i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
}

/** El tamaño que más se repite entre las fotos (a igualdad, el más grande). */
function tamanoComun(tamanos) {
    const cuenta = new Map();
    for (const t of tamanos) if (t && t.ancho > 0 && t.alto > 0) { const k = `${t.ancho}x${t.alto}`; cuenta.set(k, (cuenta.get(k) || 0) + 1); }
    let mejor = null;
    for (const [k, n] of cuenta) { const [ancho, alto] = k.split("x").map(Number); if (!mejor || n > mejor.n || (n === mejor.n && ancho * alto > mejor.ancho * mejor.alto)) mejor = { ancho, alto, n }; }
    return mejor ? { ancho: mejor.ancho, alto: mejor.alto } : { ancho: 1280, alto: 720 };
}

/**
 * El tamaño REAL de una foto del subflujo (13/12/2026, Mauricio, con una captura del editor: «las fotos parecen
 * cuadradas… deben ser wide, ¿no?»). Los subflujos CIF y D1 (352×288, 704×576…) guardan una imagen panorámica
 * APRETADA en una grilla casi cuadrada: mostrada tal cual, se ve angosta. Esos tamaños se toman como 16:9. Una
 * cámara 4:3 de verdad con subflujo D1 saldría estirada; hoy no hay ninguna así en las instalaciones.
 */
const APRETADOS = new Set(["352x288", "704x576", "720x576", "352x240", "704x480", "720x480"]);
function tamanoReal(t) {
    if (!t || !(t.ancho > 0) || !(t.alto > 0)) return { ancho: 1280, alto: 720 };
    return APRETADOS.has(`${t.ancho}x${t.alto}`) ? { ancho: t.ancho, alto: par((t.ancho * 9) / 16) } : { ancho: t.ancho, alto: t.alto };
}

/**
 * Las medidas del video: la imagen (ancho × alto) según la foto, el recorte, el formato y la calidad,
 * más la barra de abajo si va. Todo par, que es lo que pide el códec.
 */
function medidas(fotoCruda, op) {
    const foto = tamanoReal(fotoCruda);
    let w = foto.ancho, h = foto.alto;
    if (op.recorte) { w *= op.recorte.w; h *= op.recorte.h; }
    // `previo`: a qué se lleva cada foto (ya encuadrada) antes de recortar al formato; todas son de la misma cámara,
    // así que estirarlas a ese tamaño corrige las apretadas y no cambia las demás.
    const previo = { ancho: par(w), alto: par(h) };
    const razon = FORMATOS[op.formato];
    if (razon) { if (w / h > razon) w = h * razon; else h = w / razon; }
    const tope = op.calidad === "1080" ? (w >= h ? 1920 : 1080) : ANCHO_MAX;
    const f = Math.min(1, tope / w, (op.calidad === "1080" ? (w >= h ? 1080 : 1920) : 2160) / h);
    const ancho = par(w * f), alto = par(h * f);
    // Ya no hay barra debajo: los datos van sobre la imagen. `barra` y `total` quedan para quien los lee.
    const barra = 0;
    return { ancho, alto, barra, total: alto + barra, previo, corte: { ancho: Math.min(previo.ancho, par(w)), alto: Math.min(previo.alto, par(h)) } };
}

const estilo = (nombre, tam, alin, negrita = 1, color = "&H00FFFFFF") => `Style: ${nombre},Outfit,${tam},${color},${color},&H00000000,&H00000000,${negrita},0,0,0,100,100,0,0,1,0,0,${alin},0,0,0,1`;
const cabeceraAss = (w, h, estilos) => ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${w}`, `PlayResY: ${h}`, "ScaledBorderAndShadow: yes", "WrapStyle: 2", "", "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ...estilos, "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"];

/** El día del sitio (UTC−3 todo el año) como número corrido: sirve para contar días y comparar con fechas AAAA-MM-DD. */
const DIA_MS = 86_400_000, CORRIMIENTO_MS = 3 * 3_600_000;
const diaDe = (ms) => Math.floor((ms - CORRIMIENTO_MS) / DIA_MS);
const diaDeFecha = (f) => (/^\d{4}-\d{2}-\d{2}$/.test(String(f || "")) ? Math.floor(Date.parse(`${f}T00:00:00Z`) / DIA_MS) : null);
/** «Semana 3 · Día 17» para un instante, contando desde el día de inicio (que es el día 1). Antes del inicio, nada. */
function contadorDe(ms, inicioDia) {
    if (inicioDia == null) return "";
    const d = diaDe(ms) - inicioDia + 1;
    return d >= 1 ? `Semana ${Math.ceil(d / 7)}  ·  Día ${d}` : "";
}
/** Los hitos válidos, en orden: [{ id, dia, nombre }]. */
function limpiarHitos(h) {
    return (Array.isArray(h) ? h : []).map((x) => ({ id: String((x && x.id) || "").slice(0, 40), fecha: String((x && x.fecha) || ""), dia: diaDeFecha(x && x.fecha), nombre: limpio(x && x.nombre, 60) }))
        .filter((x) => x.id && x.dia != null && x.nombre).sort((a, b) => a.dia - b.dia).slice(0, 60);
}
/** En qué foto aparece cada hito: la primera de su día (o del primer día con fotos después). Fuera del video, no aparece. */
function hitosEnVideo(instantes, hitos, fuera = []) {
    const r = [];
    for (const h of limpiarHitos(hitos)) {
        if (fuera.includes(h.id) || !instantes.length || h.dia < diaDe(instantes[0]) || h.dia > diaDe(instantes[instantes.length - 1])) continue;
        const i = instantes.findIndex((ms) => diaDe(ms) >= h.dia);
        if (i >= 0) r.push({ ...h, i });
    }
    return r;
}

/*
 * La sombra de los textos. En ASS el desenfoque alcanza a la letra misma, así que cada renglón marcado va DOS veces:
 * abajo una copia negra y desenfocada (un halo que la despega de la foto) y arriba la letra nítida.
 */
const sombra = "§S";
const conSombra = (lineas) => lineas.flatMap((x) => (x.includes(sombra) ? [x.replace(sombra, "\\1c&H000000&\\1a&H30&\\bord2\\3c&H000000&\\3a&H70&\\blur6"), x.replace(sombra, "").replace(/^Dialogue: (\d+)/, (_, n) => `Dialogue: ${Number(n) + 5}`)] : [x]));
/**
 * LOS DATOS SOBRE LA IMAGEN: a la izquierda el título y la cámara; a la derecha la hora grande, la fecha y
 * «Semana · Día»; y cada hito, que entra unos segundos arriba del título. Van sobre un velo que oscurece apenas
 * ese borde de la imagen (lo pone `armar`), así se leen con cualquier foto detrás.
 */
function assDatos({ instantes, ritmo, m, camara, camaraPorFoto, titulo, op, inicioDia, hitos }) {
    const W = m.ancho, H = m.alto, base = Math.min(W, H), arriba = op.datosPos === "arriba";
    const mg = Math.round(base * 0.045), tT = Math.round(base / 21), tC = Math.round(base / 31), tH = Math.round(base / 14), tF = Math.round(base / 33);
    // Las líneas, de la del borde hacia adentro. Abajo se apilan hacia arriba; arriba, hacia abajo.
    const y = (k) => (arriba ? mg + k : H - mg - k);
    const izq = arriba ? 7 : 1, der = arriba ? 9 : 3;
    const l = cabeceraAss(W, H, [estilo("Titulo", tT, izq), estilo("Camara", tC, izq, 0, "&H00E0E0E0"), estilo("Hora", tH, der), estilo("Fecha", tF, der, 0, "&H00E0E0E0"), estilo("Hito", Math.round(tT * 0.92), izq), estilo("HitoR", Math.round(tC * 0.82), izq, 1, "&H00E0E0E0")]);
    const total = instantes.length / ritmo + COLA_SEG + 1;
    const fecha = (ms) => { const [d, f] = reloj(ms).split(" "); return `${d} ${f}`; };
    const hora = (ms) => reloj(ms).split(" ")[2];
    if (op.barra) {
        // Izquierda: la cámara (chica) y el título (grande). En un recorrido la cámara cambia por tramos.
        const yCam = arriba ? y(tT * 1.25) : y(0), yTit = arriba ? y(0) : y(tC * 1.45);
        const t = limpio(titulo, 50);
        if (t) l.push(`Dialogue: 0,${marca(0)},${marca(total)},Titulo,,0,0,0,,{\\pos(${mg},${yTit})${sombra}}${t}`);
        const cam = (desde, hasta, nombre) => { const c = limpio(nombre, 44); if (c) l.push(`Dialogue: 0,${marca(desde)},${marca(hasta)},Camara,,0,0,0,,{\\pos(${mg},${yCam})${sombra}\\fad(250,0)}${c}`); };
        if (Array.isArray(camaraPorFoto) && camaraPorFoto.length === instantes.length) {
            for (let i = 0, j; i < instantes.length; i = j) { j = i + 1; while (j < instantes.length && camaraPorFoto[j] === camaraPorFoto[i]) j++; cam(i / ritmo, j === instantes.length ? total : j / ritmo, camaraPorFoto[i]); }
        } else cam(0, total, camara);
        // Derecha: la hora grande; debajo (o encima) la fecha y el contador. Un renglón por tramo en que no cambian.
        const yHora = arriba ? y(0) : y(tF * 1.5), yFecha = arriba ? y(tH * 1.12) : y(0);
        const tramos = (texto, estiloDe, yy) => { for (let i = 0, j; i < instantes.length; i = j) { const v = texto(instantes[i]); j = i + 1; while (j < instantes.length && texto(instantes[j]) === v) j++; if (v) l.push(`Dialogue: 0,${marca(i / ritmo)},${marca(j === instantes.length ? total : j / ritmo)},${estiloDe},,0,0,0,,{\\pos(${W - mg},${yy})${sombra}}${v}`); } };
        tramos(hora, "Hora", yHora);
        tramos((ms) => [fecha(ms), op.contador ? contadorDe(ms, inicioDia) : ""].filter(Boolean).join("     "), "Fecha", yFecha);
    }
    // Los hitos: un rótulo chico «HITO» y el nombre, que entran deslizándose y se van solos.
    const dura = 3.2, alto = Math.round(tT * 3.1);
    for (const h of hitosEnVideo(instantes, hitos, op.hitosFuera)) {
        const t0 = h.i / ritmo, t1 = Math.min(total, t0 + dura), yN = arriba ? y(alto + tT * 1.1) : y(alto), yR = arriba ? y(alto) : y(alto + tT * 1.15), dx = Math.round(base * 0.03);
        l.push(`Dialogue: 1,${marca(t0)},${marca(t1)},HitoR,,0,0,0,,{\\move(${mg - dx},${yR},${mg},${yR},0,450)\\fad(350,400)\\fsp${Math.round(tC * 0.22)}${sombra}}HITO`);
        l.push(`Dialogue: 1,${marca(t0)},${marca(t1)},Hito,,0,0,0,,{\\move(${mg - dx},${yN},${mg},${yN},0,450)\\fad(350,400)${sombra}}${h.nombre}`);
    }
    return conSombra(l).join("\n") + "\n";
}

/** El antes y después del final: «ANTES» sobre la primera foto y «DESPUÉS» sobre la última, cada una con su fecha. */
const COMPARA = { antes: 1.1, barrido: 1.6, despues: 1.5 };
const COMPARA_SEG = COMPARA.antes + COMPARA.barrido + COMPARA.despues;
function assComparacion({ m, instantes, inicioDia }) {
    const W = m.ancho, H = m.alto, base = Math.min(W, H), mg = Math.round(base * 0.045), tR = Math.round(base / 24), tF = Math.round(base / 33);
    const l = cabeceraAss(W, H, [estilo("R", tR, 7), estilo("F", tF, 7, 0, "&H00E0E0E0")]);
    const renglon = (desde, hasta, rotulo, ms) => {
        l.push(`Dialogue: 0,${marca(desde)},${marca(hasta)},R,,0,0,0,,{\\pos(${mg},${mg})\\fad(300,300)\\fsp${Math.round(tR * 0.2)}${sombra}}${rotulo}`);
        l.push(`Dialogue: 0,${marca(desde)},${marca(hasta)},F,,0,0,0,,{\\pos(${mg},${mg + Math.round(tR * 1.35)})\\fad(300,300)${sombra}}${[DIA.format(new Date(ms)), contadorDe(ms, inicioDia)].filter(Boolean).join("     ")}`);
    };
    const medio = COMPARA.antes + COMPARA.barrido / 2;
    renglon(0, medio, "ANTES", instantes[0]);
    renglon(medio, COMPARA_SEG + 1, "DESPUÉS", instantes[instantes.length - 1]);
    return conSombra(l).join("\n") + "\n";
}

/** La apertura: el título entra apretando el espaciado, una línea fina crece debajo, y el dato de qué es y de cuándo. */
function assApertura({ m, titulo, camara, instantes, inicioDia }) {
    const W = m.ancho, H = m.total, base = Math.min(W, H);
    const tT = Math.round(base / 13), tS = Math.round(base / 30), cx = Math.round(W / 2), yT = Math.round(H * 0.6), yL = yT + Math.round(tT * 0.85), yS = yL + Math.round(tS * 1.5);
    const a = DIA.format(new Date(instantes[0])), b = DIA.format(new Date(instantes[instantes.length - 1]));
    // Con inicio de proyecto, también cuánto abarca: «12 semanas · 84 días».
    const dias = inicioDia != null ? diaDe(instantes[instantes.length - 1]) - diaDe(instantes[0]) + 1 : 0;
    const cuando = [a === b ? a : `${a} — ${b}`, dias >= 14 ? `${Math.ceil(dias / 7)} semanas` : dias > 1 ? `${dias} días` : ""].filter(Boolean).join("   ·   ");
    const l = cabeceraAss(W, H, [estilo("T", tT, 5), estilo("S", tS, 5, 0, "&H00B4B4B4")]);
    const fin = marca(INTRO_SEG), ancho = Math.round(base * 0.16);
    l.push(`Dialogue: 0,${marca(0.55)},${fin},T,,0,0,0,,{\\pos(${cx},${yT})\\fad(450,0)\\fsp${Math.round(tT * 0.35)}\\t(0,1400,0.6,\\fsp${Math.round(tT * 0.04)})}${limpio(titulo || camara || "Timelapse", 48)}`);
    l.push(`Dialogue: 0,${marca(0.9)},${fin},S,,0,0,0,,{\\an5\\pos(${cx},${yL})\\fad(300,0)\\fscx0\\t(0,700,0.5,\\fscx100)\\1c&HFFFFFF&\\1a&H50&\\p1}m 0 0 l ${ancho * 2} 0 ${ancho * 2} ${Math.max(2, Math.round(base / 400))} 0 ${Math.max(2, Math.round(base / 400))}{\\p0}`);
    l.push(`Dialogue: 0,${marca(1.15)},${fin},S,,0,0,0,,{\\pos(${cx},${yS})\\fad(500,0)}${[titulo ? limpio(camara, 40) : "", cuando].filter(Boolean).join("   ·   ")}`);
    return l.join("\n") + "\n";
}

/** Escapa una ruta para usarla como opción de un filtro de ffmpeg. */
const rutaFiltro = (p) => String(p).replace(/\\/g, "/").replace(/([:'\[\],;])/g, "\\$1");

// Sin un cuadro nuevo en este tiempo, el armado se da por colgado. El cierre del archivo (faststart) tarda segundos, no minutos.
const SIN_AVANCE_MS = Number(process.env.TIMELAPSE_SIN_AVANCE_MS) || 5 * 60_000;

/**
 * Arma el MP4. `carpeta` tiene las fotos como f_00000.jpg, f_00001.jpg… en orden; `instantes[i]` es el de la foto i.
 * `opciones` como las deja `limpiarOpciones`. → { segundos, bytes, ancho, alto }. `alAvance(0..1)` a medida que avanza.
 */
function armar({ carpeta, instantes, salida, camara, camaraPorFoto, opciones, audio, logos, inicio, hitos, alAvance, alHijo }) {
    return new Promise((ok, no) => {
        if (!Array.isArray(instantes) || instantes.length < 2) return no(new Error("Hacen falta al menos dos fotos para armar un video."));
        const op = limpiarOpciones(opciones), n = instantes.length;
        // El tamaño que más se repite: se miran hasta 40 fotos repartidas (leer la cabecera de las 3000 no agrega nada).
        const muestra = repartir(instantes.map((_, i) => i), 40).map((i) => { try { const fd = fs.openSync(path.join(carpeta, `f_${String(i).padStart(5, "0")}.jpg`), "r"); const b = Buffer.alloc(65536); const leidos = fs.readSync(fd, b, 0, 65536, 0); fs.closeSync(fd); return tamanoJpeg(b.subarray(0, leidos)); } catch { return null; } });
        const m = medidas(tamanoComun(muestra), op);
        // Lo que dura el cuerpo, por lo BAJO (medido: N fotos a R por segundo dan N/R segundos; la cola de `tpad` a veces
        // no se suma). Los pases a la apertura y al cierre se calculan con esto: si el cuerpo real es un poco más largo,
        // el cierre entra un instante antes; si se calculara de más, el cierre no entraría nunca (pasó en la prueba).
        const ritmo = ritmoPara(n, op.duracionSeg), cuerpo = Math.max(PASE_SEG * 2 + 0.2, n / ritmo - 0.05);
        const conLogo = op.marca && fs.existsSync(LOGO), conApertura = op.apertura;
        // Los logos propios ya vienen como PNG en la carpeta (los convierte quien llama); si no, el de la casa.
        const logoApertura = logos && logos.apertura && fs.existsSync(logos.apertura) ? logos.apertura : fs.existsSync(LOGO) ? LOGO : null;
        const logoCierre = logos && logos.cierre && fs.existsSync(logos.cierre) ? logos.cierre : logoApertura;
        const fuentes = fs.existsSync(FUENTES) ? `:fontsdir=${rutaFiltro(FUENTES)}` : "";
        // El día 1 del contador: el inicio del proyecto si lo cargaron; si no, el día de la primera foto del video.
        const inicioDia = diaDeFecha(inicio) != null ? diaDeFecha(inicio) : diaDe(instantes[0]);
        const hayHitos = hitosEnVideo(instantes, hitos, op.hitosFuera).length > 0, conDatos = op.barra || hayHitos;
        if (conDatos) fs.writeFileSync(path.join(carpeta, "datos.ass"), assDatos({ instantes, ritmo, m, camara, camaraPorFoto, titulo: op.titulo, op, inicioDia, hitos }));
        if (conApertura) fs.writeFileSync(path.join(carpeta, "apertura.ass"), assApertura({ m, titulo: op.titulo, camara, instantes, inicioDia: diaDeFecha(inicio) }));
        // El velo: un degradado oscuro en el borde donde van los datos. Se dibuja UNA vez (un PNG) y se compone en
        // cada cuadro; si no sale, los textos igual llevan su sombra.
        let velo = null;
        if (conDatos) try {
            const hv = par(m.alto * 0.3), arr = op.datosPos === "arriba";
            require("child_process").execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=${m.ancho}x${hv},format=rgba,geq=r=0:g=0:b=0:a='168*pow(${arr ? "1-Y/H" : "Y/H"},1.5)'`, "-frames:v", "1", "velo.png"], { cwd: carpeta, timeout: 60_000, stdio: "ignore" });
            velo = path.join(carpeta, "velo.png");
        } catch { velo = null; }
        // La comparación sólo tiene sentido si la primera y la última foto son de la misma cámara.
        const conComparacion = op.comparacion && !(Array.isArray(camaraPorFoto) && new Set(camaraPorFoto).size > 1);
        if (conComparacion) fs.writeFileSync(path.join(carpeta, "compara.ass"), assComparacion({ m, instantes, inicioDia: op.contador ? inicioDia : null }));

        const args = ["-n", "19", "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
        const f = []; let entradas = 0;
        /*
         * Las imágenes fijas y los fondos nacen DENTRO del grafo, no como entradas `-i` (25/12). Como entradas, ffmpeg 7
         * las lee cada una en su hilo y las reparte él: con apertura + comparación a tamaño original, llenaba la
         * memoria de cuadros del cuerpo mientras pasaba la apertura y al cuadro 81 se trababa para siempre (medido
         * dos veces en el servidor, y otra con la copia de las fotos). Adentro del grafo las pide el propio filtro
         * cuando las necesita.
         * Las fotos también: lo que ffmpeg 7.1 no aguanta es una entrada `-i` que el grafo no pide desde el primer
         * cuadro, y con apertura las fotos son justo eso (segunda pata del fundido). Medido con 20 fotos y un fondo
         * de 3,2 s adelante: con `-i` el video sale de 4,6 s en vez de 22; con las fotos adentro, 22,6.
         */
        let fuentesN = 0;
        const lazo = (seg, archivo = LOGO) => { const e = `s${fuentesN++}`; f.push(`movie=filename=${rutaFiltro(archivo)},loop=loop=-1:size=1:start=0,setpts=N/${FPS}/TB,trim=duration=${seg.toFixed(2)}[${e}]`); return e; };
        const color = (seg) => { const e = `s${fuentesN++}`; f.push(`color=c=${FONDO}:s=${m.ancho}x${m.total}:r=${FPS}:d=${seg.toFixed(2)}[${e}]`); return e; };

        // ── El cuerpo: encuadre → tamaño → fundido entre fotos → barra ──
        const pasos = [];
        if (op.recorte) pasos.push(`crop=iw*${op.recorte.w.toFixed(4)}:ih*${op.recorte.h.toFixed(4)}:iw*${op.recorte.x.toFixed(4)}:ih*${op.recorte.y.toFixed(4)}`);
        if (FORMATOS[op.formato]) pasos.push(`scale=${m.previo.ancho}:${m.previo.alto}:flags=lanczos`, `crop=${m.corte.ancho}:${m.corte.alto}`);
        pasos.push(`scale=${m.ancho}:${m.alto}:flags=lanczos`);
        pasos.push("setsar=1");
        if (ritmo < FPS) pasos.push(`framerate=fps=${FPS}:interp_start=0:interp_end=255:scene=100`); else pasos.push(`fps=${FPS}`);
        pasos.push(`tpad=stop_mode=clone:stop_duration=${COLA_SEG}`);
        f.push(`movie=filename=f_%05d.jpg:f=image2,settb=1/90000,setpts=N/${ritmo}/TB,fps=${ritmo},${pasos.join(",")}[c0]`);
        let ult = "c0";
        if (velo) {
            const iv = lazo(cuerpo + COLA_SEG + 1, velo);
            f.push(`[${iv}]format=rgba[vl]`, `[${ult}][vl]overlay=x=0:y=${op.datosPos === "arriba" ? 0 : `H-h`}:shortest=1[c1]`); ult = "c1";
        }
        if (conLogo) {
            // El logo, chico y con algo de transparencia, en la esquina izquierda del borde contrario a los datos.
            const il = lazo(cuerpo + COLA_SEG + 1), altoLogo = par(Math.min(m.ancho, m.alto) * 0.085), mgL = Math.round(Math.min(m.ancho, m.alto) * 0.03);
            f.push(`[${il}]scale=-1:${altoLogo}:flags=lanczos,format=rgba,colorchannelmixer=aa=0.9[lb]`, `[${ult}][lb]overlay=x=${mgL}:y=${op.datosPos === "arriba" ? `H-h-${mgL}` : mgL}:shortest=1[c1b]`); ult = "c1b";
        }
        if (conDatos) { f.push(`[${ult}]subtitles=datos.ass${fuentes}[c2]`); ult = "c2"; }
        f.push(`[${ult}]format=yuv420p,fps=${FPS},settb=AVTB[cuerpo]`); ult = "cuerpo";
        let largo = cuerpo;

        if (conComparacion) {
            // ── El antes y después: la primera foto, un barrido, y la última; entra con un fundido desde el cuerpo ──
            const quieta = (n) => lazo(COMPARA_SEG, `f_${String(n).padStart(5, "0")}.jpg`);
            const ia = quieta(0), ib = quieta(instantes.length - 1), igual = pasos.filter((x) => !/^(framerate|fps|tpad)=/.test(x)).join(",");
            f.push(`[${ia}]${igual},fps=${FPS},format=yuv420p,settb=AVTB[qa]`, `[${ib}]${igual},fps=${FPS},format=yuv420p,settb=AVTB[qb]`);
            f.push(`[qa][qb]xfade=transition=wipeleft:duration=${COMPARA.barrido}:offset=${COMPARA.antes}[q0]`, `[q0]subtitles=compara.ass${fuentes},format=yuv420p,fps=${FPS},settb=AVTB[compara]`);
            f.push(`[${ult}][compara]xfade=transition=fade:duration=${PASE_SEG}:offset=${(largo - PASE_SEG).toFixed(3)}[cq]`); ult = "cq";
            largo = largo + COMPARA_SEG - PASE_SEG;
        }
        if (conApertura) {
            // ── La apertura: fondo oscuro, el logo que aparece y sube apenas, y los textos animados del ASS ──
            const bg = color(INTRO_SEG), lg = logoApertura ? lazo(INTRO_SEG, logoApertura) : null, anchoLogo = par(Math.min(m.ancho, m.total) * 0.34);
            // Un logo propio puede ser alto o ancho: se lo hace entrar en una caja, sin deformarlo.
            const caja = (k) => `scale=w=${par(anchoLogo * k)}:h=${par(anchoLogo * k * 0.55)}:force_original_aspect_ratio=decrease:flags=lanczos`;
            let a = bg;
            if (lg) {
                f.push(`[${lg}]${caja(1)},format=rgba,fade=t=in:st=0.15:d=0.8:alpha=1[la]`);
                f.push(`[${a}][la]overlay=x=(W-w)/2:y='(H*0.36-h/2)+${Math.round(m.total * 0.025)}*(1-min(t/1.1,1))*(1-min(t/1.1,1))':shortest=1[a1]`); a = "a1";
            }
            f.push(`[${a}]subtitles=apertura.ass${fuentes},format=yuv420p,fps=${FPS},settb=AVTB[apertura]`);
            f.push(`[apertura][${ult}]xfade=transition=fade:duration=${PASE_SEG}:offset=${(INTRO_SEG - PASE_SEG).toFixed(3)}[x1]`); ult = "x1";
            largo = INTRO_SEG + largo - PASE_SEG;
            // ── El cierre: a oscuro, y el logo un momento ──
            const bg2 = color(FIN_SEG); let c = bg2;
            if (logoCierre) {
                const l2 = lazo(FIN_SEG, logoCierre);
                f.push(`[${l2}]${caja(0.7)},format=rgba,fade=t=in:st=0.5:d=0.7:alpha=1,fade=t=out:st=${(FIN_SEG - 0.5).toFixed(2)}:d=0.45:alpha=1[lc]`);
                f.push(`[${c}][lc]overlay=x=(W-w)/2:y=(H-h)/2:shortest=1[f1]`); c = "f1";
            }
            f.push(`[${c}]format=yuv420p,fps=${FPS},settb=AVTB[cierre]`);
            f.push(`[${ult}][cierre]xfade=transition=fade:duration=${PASE_SEG}:offset=${(largo - PASE_SEG).toFixed(3)}[x2]`); ult = "x2";
            largo = largo + FIN_SEG - PASE_SEG;
        }
        // ── El audio: en lazo si es más corto que el video, con entrada y salida suaves ──
        let conAudio = false;
        if (audio && audio.archivo && fs.existsSync(audio.archivo)) {
            args.push("-stream_loop", "-1", "-ss", String(Math.max(0, Number(audio.desdeSeg) || 0)), "-i", audio.archivo);
            const ia = entradas++, salidaSuave = Math.max(0, largo - 1.8);
            f.push(`[${ia}:a]aresample=48000,volume=${Math.min(1, Math.max(0, Number(audio.volumen) || 0)).toFixed(2)},atrim=0:${largo.toFixed(2)},afade=t=in:st=0:d=0.8,afade=t=out:st=${salidaSuave.toFixed(2)}:d=1.8[audio]`);
            conAudio = true;
        }
        fs.writeFileSync(path.join(carpeta, "filtro.txt"), f.join(";\n"));
        // Alta calidad: CRF 18 y «medium». En 4K el nivel sale solo; `-threads 2` para no comerse el servidor.
        args.push("-filter_complex_script", "filtro.txt", "-map", `[${ult}]`, ...(conAudio ? ["-map", "[audio]", "-c:a", "aac", "-b:a", "192k"] : []), "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-threads", "2",
            "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", path.resolve(salida));
        // cwd en la carpeta: los filtros reciben nombres sin ruta y no hay que escapar nada de ahí.
        const h = spawn("nice", args, { cwd: carpeta, stdio: ["ignore", "pipe", "pipe"] });
        if (alHijo) alHijo(h);
        let err = ""; const cuadros = Math.max(1, Math.round(largo * FPS));
        h.stderr.on("data", (d) => { err = (err + d).slice(-700); });
        /*
         * Guardia de avance (25/12): un armado quedó colgado al 55 % once días — ffmpeg vivo, con todos sus hilos
         * esperando, 1 GB tomado — y como acá no había tope el worker lo esperó para siempre: el video siguiente
         * de la cola nunca arrancó. Si pasan SIN_AVANCE_MS sin un cuadro nuevo, se lo mata y se dice.
         */
        let ultimo = -1, visto = Date.now(), colgado = false;
        const guardia = setInterval(() => { if (Date.now() - visto > SIN_AVANCE_MS) { colgado = true; try { h.kill("SIGKILL"); } catch { } } }, 15_000);
        h.stdout.on("data", (d) => { const r = /frame=(\d+)/g; let x, u = null; while ((x = r.exec(String(d)))) u = Number(x[1]); if (u != null && u > ultimo) { ultimo = u; visto = Date.now(); } if (u != null && alAvance) alAvance(Math.min(1, u / cuadros)); });
        h.on("error", (e) => { clearInterval(guardia); no(new Error(`No se pudo lanzar ffmpeg: ${e.message}`)); });
        h.on("close", (c, senal) => {
            clearInterval(guardia);
            if (colgado) return no(new Error(`El armado se quedó ${Math.round(SIN_AVANCE_MS / 60000)} minutos sin avanzar (iba por el ${Math.round(100 * Math.max(0, ultimo) / cuadros)} %) y se cortó. Se puede volver a pedir.`));
            if (c !== 0) return no(new Error(senal ? "El armado se cortó." : `ffmpeg terminó con ${c}: ${err.trim().slice(-320) || "sin decir por qué"}`));
            try { ok({ segundos: Math.round(largo * 10) / 10, bytes: fs.statSync(salida).size, ancho: m.ancho, alto: m.total, ritmo }); } catch (e) { no(e); }
        });
    });
}

/**
 * EL MOSAICO: dónde va cada cámara en el cuadro (13/12). Columnas y filas lo más parejo posible; cada celda es
 * 16:9 y el cuadro entero no pasa de 3840 de ancho. → { cols, filas, celdaW, celdaH, ancho, alto, celdas: [{x, y}] }
 */
function grillaMosaico(n, anchoFoto = 1920) {
    const cols = Math.ceil(Math.sqrt(n)), filas = Math.ceil(n / cols);
    const celdaW = par(Math.min(anchoFoto, 1920, Math.floor(ANCHO_MAX / cols))), celdaH = par((celdaW * 9) / 16);
    const celdas = [];
    for (let i = 0; i < n; i++) {
        const f = Math.floor(i / cols), enFila = f === filas - 1 ? n - f * cols : cols;
        // La última fila, si queda corta, va centrada.
        celdas.push({ x: Math.round(((cols - enFila) * celdaW) / 2) + (i % cols) * celdaW, y: f * celdaH });
    }
    return { cols, filas, celdaW, celdaH, ancho: cols * celdaW, alto: filas * celdaH, celdas };
}

/**
 * Los cuadros de un mosaico SINCRONIZADO: un cuadro por instante en que alguna cámara tiene foto; cada cámara
 * muestra la de ese instante o, si le falta, la última que tuvo (y antes de su primera, la primera).
 * `porCamara`: [{ id, fotos: [{ ms, ... }] en orden }]. → [{ ms, fotos: [foto | null por cámara] }]
 */
function cuadrosDeMosaico(porCamara) {
    const instantes = [...new Set(porCamara.flatMap((c) => c.fotos.map((f) => f.ms)))].sort((a, b) => a - b);
    const idx = porCamara.map(() => 0), ultima = porCamara.map((c) => c.fotos[0] || null);
    return instantes.map((ms) => ({ ms, fotos: porCamara.map((c, k) => { while (idx[k] < c.fotos.length && c.fotos[idx[k]].ms <= ms) ultima[k] = c.fotos[idx[k]++]; return ultima[k]; }) }));
}

/**
 * ALTERNADO: de los cuadros sincronizados (cuadrosDeMosaico), cuál cámara se ve en cada uno. El tiempo corre una sola
 * vez y la cámara cambia cada `cambioSeg` segundos de video. → [{ ms, cam, foto }] (sin los cuadros en que esa cámara
 * todavía no tiene ninguna foto).
 */
function cuadrosAlternados(cuadros, nCamaras, ritmo, cambioSeg) {
    const bloque = Math.max(1, Math.round(ritmo * cambioSeg));
    return cuadros.map((c, i) => { const cam = Math.floor(i / bloque) % nCamaras; return { ms: c.ms, cam, foto: c.fotos[cam] }; }).filter((x) => x.foto);
}

module.exports = { CAMARAS_VIDEO_MAX, cuadrosAlternados, grillaMosaico, cuadrosDeMosaico, FPS, FOTOS_MAX, ANCHO_MAX, INTRO_SEG, FIN_SEG, DURACION_MIN, DURACION_MAX, DURACION_DEFECTO, FORMATOS, reloj, repartir, marca, ritmoPara, enFranja, limpiarOpciones, tamanoJpeg, tamanoComun, tamanoReal, medidas, assDatos, assApertura, diaDe, diaDeFecha, contadorDe, limpiarHitos, hitosEnVideo, COMPARA_SEG, armar };
