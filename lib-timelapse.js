/**
 * Las reglas del timelapse, sin base de datos (12/12/2026, openspec timelapse, etapa 1). Un solo archivo
 * para el panel (src/lib/timelapse.ts) y para el proceso que saca las fotos (timelapse-worker.js).
 *
 * Las fotos van en una GRILLA de instantes fija: con «cada 5 minutos» los instantes son las :00, :05,
 * :10… de la hora del sitio, para todas las cámaras igual. Así dos cámaras del mismo timelapse tienen
 * foto del mismo instante (lo que después pide el mosaico), y un hueco es un instante de la grilla sin
 * foto, que se puede ir a buscar.
 */
"use strict";
const ZONA = process.env.NEXT_PUBLIC_TZ || "America/Montevideo";
const CADA_MIN = 60, CADA_MAX = 6 * 3600, CAMARAS_MAX = 16, NOMBRE_MAX = 60;
/** Los intervalos que ofrece el panel. */
const INTERVALOS = [60, 120, 300, 600, 900, 1800, 3600];
const BUCKET = "timelapse";
const TOPE_GB_DEFECTO = 10;

const hhmm = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : null);
const aMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const FORMATO = new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit", year: "numeric", month: "2-digit", day: "2-digit" });
function enZona(ms) {
    const p = FORMATO.formatToParts(new Date(ms)); const v = (t) => (p.find((x) => x.type === t) || {}).value;
    return { dia: { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[v("weekday")] || 1, min: Number(v("hour")) * 60 + Number(v("minute")), fecha: `${v("year")}-${v("month")}-${v("day")}` };
}

/** Lo que se guarda de un timelapse, ya acotado. → { ok, datos } | { ok: false, error } */
function limpiar(d) {
    const nombre = String((d && d.nombre) || "").trim().slice(0, NOMBRE_MAX);
    if (!nombre) return { ok: false, error: "El timelapse necesita un nombre." };
    const camaras = [...new Set((Array.isArray(d.camaras) ? d.camaras : []).map(String).filter((x) => /^[\w-]{6,60}$/.test(x)))];
    if (!camaras.length) return { ok: false, error: "Elegí al menos una cámara." };
    if (camaras.length > CAMARAS_MAX) return { ok: false, error: `Un timelapse lleva hasta ${CAMARAS_MAX} cámaras.` };
    const cadaSeg = Math.min(CADA_MAX, Math.max(CADA_MIN, Math.round(Number(d.cadaSeg) || 300)));
    const desde = hhmm(d.desde), hasta = hhmm(d.hasta);
    if ((desde || hasta) && !(desde && hasta && desde < hasta)) return { ok: false, error: "El horario necesita un «desde» anterior al «hasta», o quedar vacío para todo el día." };
    const dias = [...new Set((Array.isArray(d.dias) ? d.dias : [1, 2, 3, 4, 5, 6, 7]).map(Number).filter((n) => n >= 1 && n <= 7))].sort();
    if (!dias.length) return { ok: false, error: "Elegí al menos un día de la semana." };
    return { ok: true, datos: { nombre, camaras, cadaSeg, desde: desde || null, hasta: hasta || null, dias, activo: d.activo !== false } };
}

/** ¿A esa hora el timelapse saca fotos? (días y franja, en la hora del sitio) */
function enHorario(t, ms) {
    const { dia, min } = enZona(ms);
    if (!(t.dias || []).includes(dia)) return false;
    if (t.desde && t.hasta) return min >= aMin(t.desde) && min <= aMin(t.hasta);
    return true;
}

/** El instante de la grilla que toca en `ms` (el último que ya pasó), o null si está fuera de horario o apagado. */
function instanteQueToca(t, ms = Date.now()) {
    if (!t || t.activo === false) return null;
    const cada = Math.max(CADA_MIN, Number(t.cadaSeg) || 300) * 1000;
    const inst = Math.floor(ms / cada) * cada;
    return enHorario(t, inst) ? inst : null;
}

/** Cuándo saca la próxima foto (ms), buscando hasta una semana; null si no hay. */
function proximoInstante(t, ms = Date.now()) {
    if (!t || t.activo === false) return null;
    const cada = Math.max(CADA_MIN, Number(t.cadaSeg) || 300) * 1000;
    let inst = (Math.floor(ms / cada) + 1) * cada;
    for (let i = 0; i < Math.ceil((8 * 86_400_000) / cada); i++, inst += cada) if (enHorario(t, inst)) return inst;
    return null;
}

/** Cuántas fotos por día saca cada cámara con ese intervalo y horario (para decir cuánto va a ocupar). */
function fotosPorDia(t) {
    const cada = Math.max(CADA_MIN, Number(t.cadaSeg) || 300);
    const seg = t.desde && t.hasta ? (aMin(t.hasta) - aMin(t.desde)) * 60 : 86_400;
    return Math.max(1, Math.floor(seg / cada) + (t.desde ? 1 : 0));
}

/** Dónde va la foto de un instante en el cubo: por timelapse, día (del sitio) y cámara. */
const claveDe = (timelapseId, deviceId, ms) => `${timelapseId}/${enZona(ms).fecha}/${deviceId}/${new Date(ms).toISOString().replace(/[:.]/g, "-")}.jpg`;

module.exports = { ZONA, CADA_MIN, CADA_MAX, CAMARAS_MAX, NOMBRE_MAX, INTERVALOS, BUCKET, TOPE_GB_DEFECTO, limpiar, enHorario, instanteQueToca, proximoInstante, fotosPorDia, claveDe, enZona };
