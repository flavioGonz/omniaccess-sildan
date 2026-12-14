"use strict";
/**
 * Lo que el vigía mira de cada grabador que LLAMA al centro (P2P de Dahua, ISUP de Hikvision), sin base de
 * datos ni red: sólo decidir qué decir (14/12/2026).
 *
 * Ese día un grabador estuvo 8 horas sin llamar y otro pasó de 4 a 12 cámaras sin video, y nadie se enteró:
 * el aviso que existía era uno solo para «la escucha de los Dahua», sin nombre de grabador, y salía por un
 * canal que no estaba en uso.
 */

/** ¿Está llamando? → lo que `atender` del vigía espera: { ok, detalle }. */
function estadoDeLlamada(e, ahora = Date.now()) {
    if (e.conectado) return { ok: true, detalle: `conectado${e.desde ? ` desde las ${hora(e.desde)}` : ""}` };
    const ult = Date.parse(e.ultimoContacto || "");
    return { ok: false, detalle: Number.isFinite(ult) ? `no llama al centro: su último contacto fue a las ${hora(ult)} (hace ${Math.round((ahora - ult) / 60_000)} min)` : "no llama al centro" };
}

const hora = (t) => new Date(t).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Montevideo" });

/** Los canales que el grabador da por sin video, ordenados. */
const sinVideo = (canales) => (Array.isArray(canales) ? canales : []).filter((c) => c && c.enLinea === false).map((c) => ({ ch: Number(c.ch), nombre: String(c.nombre || `canal ${c.ch}`) })).sort((a, b) => a.ch - b.ch);

/**
 * Qué cambió en las cámaras sin video de un grabador, con memoria para no avisar por un parpadeo.
 *
 * `m` es la memoria de ese grabador ({ base, candidato, veces }): `base` es lo último que se dio por cierto.
 * Un cambio se avisa recién cuando se ve igual `VECES` vueltas seguidas. La primera vez no se avisa nada:
 * se toma como punto de partida (si no, cada reinicio del vigía avisaría todo lo que ya estaba caído).
 * → { m, perdidas, recuperadas, total } con los canales que cambiaron, o null si no hay nada que decir.
 */
const VECES = 3;
function cambioDeCanales(m, canales) {
    const ahora = sinVideo(canales);
    const clave = ahora.map((c) => c.ch).join(",");
    if (!m || m.base === undefined) return { m: { base: clave, lista: ahora, candidato: null, veces: 0 }, cambio: null };
    if (clave === m.base) return { m: { ...m, candidato: null, veces: 0 }, cambio: null };
    const veces = m.candidato === clave ? m.veces + 1 : 1;
    if (veces < VECES) return { m: { ...m, candidato: clave, veces }, cambio: null };
    const antes = new Set(String(m.base).split(",").filter(Boolean).map(Number));
    const hoy = new Set(ahora.map((c) => c.ch));
    const perdidas = ahora.filter((c) => !antes.has(c.ch));
    const recuperadas = (m.lista || []).filter((c) => !hoy.has(c.ch));
    return { m: { base: clave, lista: ahora, candidato: null, veces: 0 }, cambio: { perdidas, recuperadas, total: ahora.length } };
}

const lista = (cs) => cs.slice(0, 6).map((c) => `${c.nombre} (${c.ch})`).join(", ") + (cs.length > 6 ? ` y ${cs.length - 6} más` : "");
/** El texto del aviso de un cambio de cámaras. */
function textoDeCanales(nombre, cambio, deCuantos) {
    const partes = [];
    if (cambio.perdidas.length) partes.push(`⚠️ OmniAccess · «${nombre}» perdió ${cambio.perdidas.length === 1 ? "una cámara" : `${cambio.perdidas.length} cámaras`}: ${lista(cambio.perdidas)}`);
    if (cambio.recuperadas.length) partes.push(`${cambio.perdidas.length ? "Y recuperó" : `✅ OmniAccess · «${nombre}» recuperó`} ${cambio.recuperadas.length === 1 ? "una cámara" : `${cambio.recuperadas.length} cámaras`}: ${lista(cambio.recuperadas)}`);
    partes.push(cambio.total ? `Ahora tiene ${cambio.total} de ${deCuantos} sin video.` : `Ahora tiene las ${deCuantos} con video.`);
    return partes.join("\n");
}

module.exports = { VECES, estadoDeLlamada, sinVideo, cambioDeCanales, textoDeCanales };
