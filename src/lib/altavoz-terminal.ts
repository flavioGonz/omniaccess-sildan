/**
 * El altavoz IP Dahua DH-VCS-SH30 (firmware V1.43) NO habla el CGI de Dahua: es una «terminal de
 * difusión en red» con su propia API web (3/12, medido contra el equipo de SST: /cgi-bin/audio.cgi
 * y el resto contestan 404). La API es la que usa su propia página:
 *
 *   POST /prod-api/uer/login        { username, password }  → { code: 200, data: { token } }
 *   (todo lo demás lleva el encabezado  x-token: <token>)
 *   GET  /prod-api/device/info                               → modelo, versión, volúmenes
 *   GET  /prod-api/program/info                              → { data: { files: [{ id, name, duration, playStatus }] } }
 *   POST /prod-api/program/upload   multipart «file» (MP3, hasta 5 MB)
 *   POST /prod-api/program/start    { id }      POST /prod-api/program/stop { id }
 *
 * O sea: no se le manda audio en vivo; se le SUBE el mensaje una vez y después se le ordena
 * reproducirlo. Para la disuasión es mejor: suena en el acto y con la calidad del MP3, no a 8 kHz.
 */
export type Terminal = { ip: string; puerto?: number | null; usuario?: string | null; clave?: string | null };

const base = (a: Terminal) => `http://${a.ip}${a.puerto && a.puerto !== 80 ? `:${a.puerto}` : ""}/prod-api`;
const fichas = new Map<string, { token: string; t: number }>();
const FICHA_MS = 8 * 60_000;

async function json(url: string, init: RequestInit, tope = 8000): Promise<any | null> {
    try {
        const r = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(tope) });
        return await r.json().catch(() => null);
    } catch { return null; }
}

/** ¿Es una terminal de éstas? Su API contesta JSON aun sin credencial; un Dahua de CGI, no. */
export async function esTerminal(a: Terminal): Promise<boolean> {
    const j = await json(`${base(a)}/device/info`, { method: "GET" }, 4000);
    return !!j && typeof j.code === "number";
}

async function entrar(a: Terminal, forzar = false): Promise<{ token?: string; error?: string }> {
    const k = base(a), ya = fichas.get(k);
    if (!forzar && ya && Date.now() - ya.t < FICHA_MS) return { token: ya.token };
    const j = await json(`${k}/uer/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: String(a.usuario || "admin").trim(), password: a.clave || "" }) });
    if (!j) return { error: "no contesta en esa dirección" };
    const token = j?.data?.token;
    if (j.code !== 200 || !token) return { error: "no acepta el usuario o la clave" };
    fichas.set(k, { token: String(token), t: Date.now() });
    return { token: String(token) };
}

/** Un pedido con la ficha; si venció, entra de nuevo una vez. */
async function pedir(a: Terminal, ruta: string, init: RequestInit, tope?: number): Promise<any | null> {
    for (const forzar of [false, true]) {
        const e = await entrar(a, forzar); if (!e.token) return { code: 0, message: e.error };
        const j = await json(`${base(a)}${ruta}`, { ...init, headers: { ...(init.headers || {}), "x-token": e.token } }, tope);
        if (j && j.code === 401 && !forzar) continue;
        return j;
    }
    return null;
}

/** ¿Contesta y acepta la credencial? Sin hacer ruido. */
export async function probarTerminal(a: Terminal): Promise<{ ok: boolean; error?: string; modelo?: string }> {
    const e = await entrar(a, true); if (!e.token) return { ok: false, error: e.error };
    const j = await pedir(a, "/device/info", { method: "GET" });
    return j && j.code === 200 ? { ok: true, modelo: [j.data?.model, j.data?.version].filter(Boolean).join(" · ") || undefined } : { ok: false, error: (j && j.message) || "no devolvió su información" };
}

async function programas(a: Terminal): Promise<{ id: string | number; name: string; playStatus?: string }[] | null> {
    const j = await pedir(a, "/program/info", { method: "GET" });
    return j && j.code === 200 ? (j.data?.files || j.data?.program || []) : null;   // medido el 3/12: la lista viene en `files`
}

type Programa = { id: string | number; name: string; playStatus?: string };
/** Deja el mensaje guardado en el altavoz (lo sube si no está) y devuelve su entrada. No hace ruido. */
export async function asegurarEnTerminal(a: Terminal, m: { nombre: string; mp3: Buffer }): Promise<{ ok: true; p: Programa; lista: Programa[] } | { ok: false; error: string }> {
    let lista = await programas(a);
    if (!lista) return { ok: false, error: "no se pudo leer la lista de mensajes del altavoz (¿usuario o clave?)" };
    let p = lista.find((x) => x.name === m.nombre);
    if (!p) {
        const f = new FormData(); f.append("file", new Blob([new Uint8Array(m.mp3)], { type: "audio/mpeg" }), m.nombre);
        const s = await pedir(a, "/program/upload", { method: "POST", body: f }, 40_000);
        if (!s || s.code !== 200) return { ok: false, error: `el altavoz no aceptó el mensaje${s?.message ? `: ${s.message}` : ""}` };
        lista = await programas(a); p = (lista || []).find((x) => x.name === m.nombre);
        if (!p) return { ok: false, error: "el mensaje se subió pero el altavoz no lo lista" };
    }
    return { ok: true, p, lista: lista || [] };
}

/** Parar lo que esté sonando en el altavoz. Devuelve cuántos mensajes paró. */
export async function pararTerminal(a: Terminal): Promise<{ ok: boolean; parados: number; error?: string }> {
    const lista = await programas(a);
    if (!lista) return { ok: false, parados: 0, error: "el altavoz no contesta" };
    const k = base(a); const previo = cortes.get(k); if (previo) { clearTimeout(previo); cortes.delete(k); }
    let n = 0;
    for (const x of lista) if (x.playStatus && x.playStatus !== "0") { await pedir(a, "/program/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: x.id }) }); n++; }
    return { ok: true, parados: n };
}

const cortes = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * Hace sonar un mensaje: si el altavoz todavía no lo tiene, se lo sube (una sola vez); después le
 * ordena reproducirlo y, pasada su duración, pararlo (por si el equipo lo repite).
 */
export async function sonarEnTerminal(a: Terminal, m: { nombre: string; mp3: Buffer; seg: number; /** Se borra del altavoz al terminar (el voceo: no es un mensaje para guardar). */ efimero?: boolean }): Promise<{ ok: boolean; error?: string }> {
    if (m.mp3.length > 5 * 1024 * 1024) return { ok: false, error: "el mensaje pesa más de los 5 MB que acepta el altavoz" };
    const puesto = await asegurarEnTerminal(a, m);
    if (!puesto.ok) return { ok: false, error: puesto.error };
    const lista = puesto.lista, p = puesto.p;
    const k = base(a);
    const previo = cortes.get(k); if (previo) { clearTimeout(previo); cortes.delete(k); }
    // Si estaba sonando otra cosa, se la para: lo que suena es lo último que se pidió.
    for (const x of lista || []) if (x.playStatus && x.playStatus !== "0") await pedir(a, "/program/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: x.id }) });
    const r = await pedir(a, "/program/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id }) });
    if (!r || r.code !== 200) return { ok: false, error: `el altavoz no lo reprodujo${r?.message ? `: ${r.message}` : ""}` };
    const id = p.id;
    const t = setTimeout(() => { cortes.delete(k); void pedir(a, "/program/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }); }, Math.max(3, m.seg + 1.5) * 1000);
    (t as any).unref?.(); cortes.set(k, t);
    if (m.efimero) {
        const b = setTimeout(() => { void pedir(a, "/program/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [id] }) }); }, Math.max(5, m.seg + 4) * 1000);
        (b as any).unref?.();
    }
    return { ok: true };
}

/** El volumen de salida del altavoz, de 0 a 10 (así lo maneja el equipo). */
export async function volumenTerminal(a: Terminal): Promise<{ salida: number; entrada: number } | null> {
    const j = await pedir(a, "/device/info", { method: "GET" });
    if (!j || j.code !== 200) return null;
    return { salida: Number(j.data?.aoVol) || 0, entrada: Number(j.data?.aiVol) || 0 };
}
export async function fijarVolumenTerminal(a: Terminal, salida: number): Promise<{ ok: boolean; error?: string }> {
    const v = await volumenTerminal(a); if (!v) return { ok: false, error: "no se pudo leer el volumen del altavoz" };
    // Lo mismo que manda su propia página al mover la perilla: los dos volúmenes, y nada más.
    const j = await pedir(a, "/device/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aoVol: Math.max(0, Math.min(10, Math.round(salida))), aiVol: v.entrada }) });
    return j && j.code === 200 ? { ok: true } : { ok: false, error: (j && j.message) || "el altavoz no aceptó el volumen" };
}
