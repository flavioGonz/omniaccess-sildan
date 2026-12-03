/*
 * DISUASIÓN AUTOMÁTICA (3/12, SST): al llegar un evento de intrusión con el sitio armado, el altavoz
 * que cubre esa cámara hace sonar solo el mensaje elegido. La regla vive en el Setting DISUASION
 * (`auto`), la arma la ficha del altavoz y la lee este proceso —el de los eventos— para no depender
 * de que haya alguien mirando el panel.
 *
 * Frenos, para que no sea un parlante que no se calla:
 *  · sólo con el sitio ARMADO (lo decide quien llama: dahua-events ya sabe el armado);
 *  · una vez por cámara cada `esperaSeg` (de 30 s a 1 h);
 *  · un mismo altavoz no arranca dos mensajes con menos de 15 s de diferencia;
 *  · sólo la clase elegida (persona, vehículo o cualquiera).
 *
 * El mensaje ya está en el altavoz: la web se lo sube al guardar la regla. Acá sólo se le ordena
 * reproducirlo, por la API del equipo (ver src/lib/altavoz-terminal.ts, que es quien la documenta).
 */
let cfg = { t: 0, v: null };
const ultimaPorCamara = new Map(), ultimaPorAltavoz = new Map(), fichas = new Map();

async function leer(prisma) {
    if (Date.now() - cfg.t < 30_000) return cfg.v;
    try { const f = await prisma.setting.findUnique({ where: { key: "DISUASION" } }); cfg = { t: Date.now(), v: f && f.value ? JSON.parse(f.value) : null }; }
    catch { cfg = { t: Date.now(), v: cfg.v }; }
    return cfg.v;
}
const base = (a) => `http://${a.ip}${a.port && a.port !== 80 && a.port !== 554 ? `:${a.port}` : ""}/prod-api`;
async function json(url, init) { try { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) }); return await r.json(); } catch { return null; } }
async function pedir(a, ruta, init = {}) {
    for (const forzar of [false, true]) {
        const k = base(a); let f = fichas.get(k);
        if (forzar || !f || Date.now() - f.t > 8 * 60_000) {
            const j = await json(`${k}/uer/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: String(a.username || "admin").trim(), password: a.password || "" }) });
            if (!j || j.code !== 200 || !j.data || !j.data.token) return null;
            f = { token: String(j.data.token), t: Date.now() }; fichas.set(k, f);
        }
        const j = await json(`${k}${ruta}`, { ...init, headers: { ...(init.headers || {}), "x-token": f.token } });
        if (j && j.code === 401 && !forzar) continue;
        return j;
    }
    return null;
}
const cuerpo = (o) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o) });

/** ¿Corresponde disuadir sola por este evento? Si sí, lo hace. Devuelve el texto de lo que pasó, o null. */
async function disuadirSolo(prisma, ev) {
    try {
        const c = await leer(prisma); const r = c && c.auto;
        if (!r || !r.activo || !ev.camId) return null;
        const clase = String(ev.clase || "").toLowerCase();
        if (r.clase === "persona" && clase !== "human") return null;
        if (r.clase === "vehiculo" && clase !== "vehicle") return null;
        const m = (c.mensajes || []).find((x) => x.id === r.mensaje) || (c.mensajes || []).find((x) => x.id === c.porDefecto) || (c.mensajes || [])[0];
        if (!m) return null;
        const espera = Math.max(30, Math.min(3600, Number(r.esperaSeg) || 120)) * 1000;
        if (Date.now() - (ultimaPorCamara.get(ev.camId) || 0) < espera) return null;
        const cubren = Object.entries(c.altavoces || {}).filter(([, cob]) => cob && (cob.todas || (cob.camaras || []).includes(ev.camId))).map(([id]) => id);
        if (!cubren.length) return null;
        const equipos = await prisma.device.findMany({ where: { id: { in: cubren }, deviceType: "SPEAKER" }, select: { id: true, name: true, ip: true, port: true, username: true, password: true } });
        if (!equipos.length) return null;
        ultimaPorCamara.set(ev.camId, Date.now());
        const nombre = `oa-${String(m.id).replace(/[^a-z0-9]/gi, "")}.mp3`, sonaron = [], fallaron = [];
        for (const a of equipos) {
            if (Date.now() - (ultimaPorAltavoz.get(a.id) || 0) < 15_000) continue;
            const l = await pedir(a, "/program/info");
            const p = l && l.code === 200 ? ((l.data && (l.data.files || l.data.program)) || []).find((x) => x.name === nombre) : null;
            if (!p) { fallaron.push(`${a.name} (${l ? "no tiene cargado el mensaje: guardá la regla de nuevo" : "no contesta"})`); continue; }
            const s = await pedir(a, "/program/start", cuerpo({ id: p.id }));
            if (!s || s.code !== 200) { fallaron.push(`${a.name} (no lo reprodujo)`); continue; }
            ultimaPorAltavoz.set(a.id, Date.now()); sonaron.push(a.name);
            setTimeout(() => { void pedir(a, "/program/stop", cuerpo({ id: p.id })); }, Math.max(3, (Number(m.seg) || 5) + 1.5) * 1000).unref();
        }
        if (!sonaron.length && !fallaron.length) return null;
        const detalle = `automática · «${m.nombre}»${sonaron.length ? ` en ${sonaron.join(", ")}` : ""}${fallaron.length ? ` · no sonó en ${fallaron.join(", ")}` : ""}`;
        if (ev.detId) await prisma.alarmaGestion.create({ data: { clave: `d:${ev.detId}`, accion: "DISUADIO", por: "OmniAccess (regla automática)", deviceId: ev.camId, detalle: detalle.slice(0, 500) } }).catch(() => { });
        return detalle;
    } catch (e) { return `falla: ${(e && e.message) || e}`; }
}

module.exports = { disuadirSolo };
