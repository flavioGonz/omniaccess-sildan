/**
 * Armar el VIDEO de un timelapse a partir de sus fotos (13/12/2026, openspec timelapse, etapa 1, tarea 4).
 *
 * Sin base de datos ni almacén: recibe las fotos ya bajadas a una carpeta y deja un MP4. Lo usa
 * timelapse-worker.js. Reglas, cada una por algo:
 *  · PRIORIDAD BAJA y dos hilos: el servidor de SST tiene 4 núcleos sin placa y lo que no puede frenarse
 *    es recibir eventos (11/12: una compilación lo llevó a carga 16). ffmpeg corre con `nice -n 19`.
 *  · El RELOJ va quemado en cada cuadro con la hora del SITIO de esa foto (un archivo ASS con un renglón
 *    por foto): un timelapse sin hora no sirve para saber cuándo pasó algo.
 *  · Todas las fotos se llevan al tamaño de la primera (a lo sumo 1920 de ancho): si a mitad del día una
 *    foto salió del subflujo, el video no cambia de tamaño ni se rompe.
 */
"use strict";
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const { ZONA } = require("./lib-timelapse");

const FPS_DEFECTO = 24, FOTOS_MAX = 3000, ANCHO_MAX = 1920;
const par = (n) => Math.max(2, Math.round(n / 2) * 2);
const HORA = new Intl.DateTimeFormat("es-UY", { timeZone: ZONA, hourCycle: "h23", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** «dom 13/12/2026 14:05», en la hora del sitio. */
const reloj = (ms) => HORA.format(new Date(ms)).replace(",", "").replace(/\./g, "");

/** Si hay más fotos que el máximo, se toman repartidas parejo (la primera y la última siempre). */
function repartir(lista, max = FOTOS_MAX) {
    if (lista.length <= max) return lista.slice();
    const r = []; for (let i = 0; i < max; i++) r.push(lista[Math.round((i * (lista.length - 1)) / (max - 1))]);
    return r;
}

const t2 = (n) => String(n).padStart(2, "0");
/** Segundos → «H:MM:SS.cc» de ASS. */
const marca = (s) => { const c = Math.round(s * 100); return `${Math.floor(c / 360000)}:${t2(Math.floor(c / 6000) % 60)}:${t2(Math.floor(c / 100) % 60)}.${t2(c % 100)}`; };
const limpio = (x) => String(x || "").replace(/[{}\\\r\n]/g, " ").trim().slice(0, 80);

/** El ASS con el reloj de cada foto (abajo a la izquierda) y el título fijo (arriba a la izquierda). */
function subtitulos({ instantes, fps, ancho, alto, titulo }) {
    const grande = Math.max(18, Math.round(alto / 26)), chico = Math.max(14, Math.round(alto / 36)), m = Math.round(alto / 40);
    const cab = [
        "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${ancho}`, `PlayResY: ${alto}`, "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        `Style: Reloj,DejaVu Sans,${grande},&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,1,0,0,0,100,100,0,0,1,2,1,1,${m},${m},${m},1`,
        `Style: Titulo,DejaVu Sans,${chico},&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,1,0,0,0,100,100,0,0,1,2,1,7,${m},${m},${m},1`, "",
        "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ];
    const total = instantes.length / fps;
    if (limpio(titulo)) cab.push(`Dialogue: 0,${marca(0)},${marca(total)},Titulo,,0,0,0,,${limpio(titulo)}`);
    instantes.forEach((ms, i) => cab.push(`Dialogue: 0,${marca(i / fps)},${marca((i + 1) / fps)},Reloj,,0,0,0,,${reloj(ms)}`));
    return cab.join("\n") + "\n";
}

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

/** A qué tamaño sale el video según la primera foto: a lo sumo 1920 de ancho, lados pares. */
function tamanoDeSalida(t) {
    const w = t && t.ancho > 0 ? t.ancho : 1280, h = t && t.alto > 0 ? t.alto : 720, f = Math.min(1, ANCHO_MAX / w);
    return { ancho: par(w * f), alto: par(h * f) };
}

/**
 * Arma el MP4. `carpeta` tiene las fotos como f_00000.jpg, f_00001.jpg… en orden; `instantes[i]` es el de la foto i.
 * → { segundos, bytes }. Rechaza con el final de lo que dijo ffmpeg. `alAvance(0..1)` se llama a medida que avanza.
 */
function armar({ carpeta, instantes, salida, titulo, fps = FPS_DEFECTO, alAvance, alHijo }) {
    return new Promise((ok, no) => {
        if (!Array.isArray(instantes) || instantes.length < 2) return no(new Error("Hacen falta al menos dos fotos para armar un video."));
        const { ancho, alto } = tamanoDeSalida(tamanoJpeg(fs.readFileSync(path.join(carpeta, "f_00000.jpg"))));
        fs.writeFileSync(path.join(carpeta, "reloj.ass"), subtitulos({ instantes, fps, ancho, alto, titulo }));
        const filtro = `scale=${ancho}:${alto}:force_original_aspect_ratio=decrease:flags=bicubic,pad=${ancho}:${alto}:(ow-iw)/2:(oh-ih)/2,subtitles=reloj.ass,format=yuv420p`;
        const args = ["-n", "19", "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-framerate", String(fps), "-i", "f_%05d.jpg", "-vf", filtro,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-threads", "2", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", path.resolve(salida)];
        // cwd en la carpeta: el filtro `subtitles` recibe un nombre sin ruta y no hay que escapar nada.
        const h = spawn("nice", args, { cwd: carpeta, stdio: ["ignore", "pipe", "pipe"] });
        if (alHijo) alHijo(h);
        let err = "";
        h.stderr.on("data", (d) => { err = (err + d).slice(-600); });
        h.stdout.on("data", (d) => { const m = /frame=(\d+)/g; let x, u = null; while ((x = m.exec(String(d)))) u = Number(x[1]); if (u != null && alAvance) alAvance(Math.min(1, u / instantes.length)); });
        h.on("error", (e) => no(new Error(`No se pudo lanzar ffmpeg: ${e.message}`)));
        h.on("close", (c, senal) => {
            if (c !== 0) return no(new Error(senal ? "El armado se cortó." : `ffmpeg terminó con ${c}: ${err.trim().slice(-300) || "sin decir por qué"}`));
            try { ok({ segundos: Math.round((instantes.length / fps) * 10) / 10, bytes: fs.statSync(salida).size, ancho, alto }); } catch (e) { no(e); }
        });
    });
}

module.exports = { FPS_DEFECTO, FOTOS_MAX, ANCHO_MAX, reloj, repartir, marca, subtitulos, tamanoJpeg, tamanoDeSalida, armar };
