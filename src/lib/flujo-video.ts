/**
 * Los flujos de video de una cámara: leerlos, validarlos y escribirlos (2/12).
 *
 * Nico: «el calibrador debe tener también una pestaña nueva para calibrar el video: flujo, códec,
 * bitrate, resolución, tanto para el main como para el sub, pero todo desde OmniAccess».
 *
 * Hasta acá eso se hacía en la web de la cámara. Y es lo que decide casi todo lo que después se
 * mide en OmniAccess: si el secundario sale en H.265 el servidor lo convierte por CPU para los
 * navegadores que no lo reproducen; si el principal es chico la chapa no llega a los 130 px que el
 * lector necesita; si el cuadro clave llega cada 8 s el vivo tarda 8 s en arrancar.
 *
 * Este archivo no habla con la cámara: recibe y devuelve el XML de ISAPI (Hikvision,
 * /ISAPI/Streaming/channels/<canal> y su /capabilities). Así la pantalla, la ruta y las pruebas
 * dicen lo mismo, y se puede probar sin una cámara.
 *
 * Escribir es leer-cambiar-escribir sobre el XML de la PROPIA cámara: sólo se tocan los campos
 * pedidos, dentro de <Video>, y el resto vuelve como vino. No se arma un XML de cero, que es como
 * se le borra a una cámara una opción que este código no conoce.
 */

/** Los dos flujos que se calibran. El tercero (cuando existe) no lo usa nada de OmniAccess. */
export const FLUJOS = [{ id: "principal", canal: 101, rotulo: "Flujo principal" }, { id: "secundario", canal: 102, rotulo: "Flujo secundario" }] as const;
export type FlujoId = (typeof FLUJOS)[number]["id"];

export type Flujo = {
    codec: string | null; ancho: number | null; alto: number | null;
    /** Cuadros por segundo (la cámara guarda centésimas: 2500 = 25). */
    fps: number | null;
    /** CBR = constante, VBR = variable. */
    modo: string | null;
    /** El bitrate en kbps: el fijo en CBR, el tope en VBR. */
    kbps: number | null;
    /** Cada cuántos cuadros va un cuadro clave. */
    gop: number | null;
    /** H.264+ / H.265+ (códec inteligente). null = la cámara no lo informa. */
    smart: boolean | null;
};
export type Opciones = {
    codecs: string[]; resoluciones: { ancho: number; alto: number }[]; fps: number[]; modos: string[];
    kbps: { min: number; max: number } | null; gop: { min: number; max: number } | null;
};
export type Cambios = Partial<Flujo>;

// ── XML: lo justo para leer y reemplazar un campo sin un analizador ────────────────────────────
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** El contenido de <tag …>…</tag> (el primero). */
export function bloque(xml: string, tag: string): string | null {
    const m = xml.match(new RegExp(`<${esc(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(tag)}>`, "i"));
    return m ? m[1] : null;
}
const texto = (xml: string, tag: string) => { const b = bloque(xml, tag); return b == null || /</.test(b) ? null : b.trim() || null; };
const atributo = (xml: string, tag: string, attr: string) => xml.match(new RegExp(`<${esc(tag)}\\s[^>]*?\\b${esc(attr)}="([^"]*)"`, "i"))?.[1] ?? null;
const numero = (v: string | null) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const lista = (v: string | null) => (v || "").split(",").map((x) => x.trim()).filter(Boolean);

/** Lo que la cámara tiene puesto en un flujo. null si el XML no es de un flujo de video. */
export function leerFlujo(xml: string): Flujo | null {
    const v = bloque(xml || "", "Video");
    if (v == null) return null;
    const modo = texto(v, "videoQualityControlType");
    const fps = numero(texto(v, "maxFrameRate"));
    const smart = bloque(v, "SmartCodec");
    return {
        codec: texto(v, "videoCodecType"), ancho: numero(texto(v, "videoResolutionWidth")), alto: numero(texto(v, "videoResolutionHeight")),
        fps: fps == null ? null : fps / 100, modo,
        kbps: numero(texto(v, /^vbr$/i.test(modo || "") ? "vbrUpperCap" : "constantBitRate")) ?? numero(texto(v, "constantBitRate")) ?? numero(texto(v, "vbrUpperCap")),
        gop: numero(texto(v, "GovLength")),
        smart: smart == null ? null : texto(smart, "enabled") === "true",
    };
}

/** Lo que la cámara acepta en ese flujo (su /capabilities). Lo que no informa queda vacío: no se valida contra eso. */
export function leerOpciones(xml: string): Opciones {
    const v = bloque(xml || "", "Video") || "";
    const anchos = lista(atributo(v, "videoResolutionWidth", "opt")).map(Number), altos = lista(atributo(v, "videoResolutionHeight", "opt")).map(Number);
    // La cámara da los anchos y los altos en dos listas paralelas: el par es por posición.
    const resoluciones = anchos.length === altos.length ? anchos.map((ancho, i) => ({ ancho, alto: altos[i] })).filter((r) => r.ancho > 0 && r.alto > 0) : [];
    const rango = (tag: string) => { const min = numero(atributo(v, tag, "min")), max = numero(atributo(v, tag, "max")); return min != null && max != null && max >= min ? { min, max } : null; };
    return {
        codecs: lista(atributo(v, "videoCodecType", "opt")), resoluciones,
        fps: lista(atributo(v, "maxFrameRate", "opt")).map((x) => Number(x) / 100).filter((x) => x > 0).sort((a, b) => b - a),
        modos: lista(atributo(v, "videoQualityControlType", "opt")),
        kbps: rango("constantBitRate") || rango("vbrUpperCap"), gop: rango("GovLength"),
    };
}

/** Reemplaza el texto de <tag> dentro de un trozo de XML. Si el campo no está, no lo inventa. */
function poner(xml: string, tag: string, valor: string | number): string {
    return xml.replace(new RegExp(`(<${esc(tag)}(?:\\s[^>]*)?>)[^<]*(</${esc(tag)}>)`, "i"), `$1${valor}$2`);
}
const quitar = (xml: string, tag: string) => xml.replace(new RegExp(`\\s*<${esc(tag)}(?:\\s[^>]*)?>[^<]*</${esc(tag)}>`, "gi"), "");

const ROTULO: Record<keyof Flujo, string> = { codec: "el códec", ancho: "la resolución", alto: "la resolución", fps: "los cuadros por segundo", modo: "el tipo de bitrate", kbps: "el bitrate", gop: "el intervalo de cuadro clave", smart: "el códec inteligente" };

/**
 * El XML del flujo con los cambios puestos, o por qué no se puede.
 *
 * Se valida contra lo que la cámara dijo que acepta (cuando lo dijo): mandarle un valor fuera de su
 * lista la hace rechazar el pedido entero con un error que no dice cuál campo fue.
 */
export function aplicarCambios(xml: string, cambios: Cambios, op: Opciones | null): { xml: string; errores: string[] } {
    const errores: string[] = [];
    const m = (xml || "").match(/<Video(?:\s[^>]*)?>[\s\S]*?<\/Video>/i);
    if (!m) return { xml, errores: ["La cámara no devolvió la configuración de video de ese flujo."] };
    let v = m[0];
    const antes = leerFlujo(xml)!;
    const c = cambios || {};

    if (c.codec != null && c.codec !== antes.codec) {
        if (op?.codecs.length && !op.codecs.includes(c.codec)) errores.push(`La cámara no ofrece el códec ${c.codec} en este flujo.`);
        else {
            v = poner(v, "videoCodecType", c.codec);
            // El perfil. Las cámaras del lab traen los dos (H264Profile y H265Profile) y cada códec usa
            // el suyo: no se tocan. Si el XML trae sólo el del códec que se deja, quedaría un perfil
            // que no es del códec nuevo: ése se saca y la cámara pone el suyo por defecto.
            const nuevo = /265/.test(c.codec) ? "H265Profile" : /264/.test(c.codec) ? "H264Profile" : null;
            if (!nuevo || !new RegExp(`<${nuevo}[\\s>]`, "i").test(v)) v = quitar(quitar(v, "H264Profile"), "H265Profile");
        }
    }
    if ((c.ancho != null || c.alto != null) && (c.ancho !== antes.ancho || c.alto !== antes.alto)) {
        const ancho = c.ancho ?? antes.ancho, alto = c.alto ?? antes.alto;
        if (!ancho || !alto) errores.push("Falta el ancho o el alto de la resolución.");
        else if (op?.resoluciones.length && !op.resoluciones.some((r) => r.ancho === ancho && r.alto === alto)) errores.push(`La cámara no ofrece ${ancho}×${alto} en este flujo.`);
        else v = poner(poner(v, "videoResolutionWidth", ancho), "videoResolutionHeight", alto);
    }
    if (c.fps != null && c.fps !== antes.fps) {
        if (!(c.fps > 0) || (op?.fps.length && !op.fps.includes(c.fps))) errores.push(`La cámara no ofrece ${c.fps} cuadros por segundo en este flujo.`);
        else v = poner(v, "maxFrameRate", Math.round(c.fps * 100));
    }
    const modo = c.modo ?? antes.modo;
    if (c.modo != null && c.modo !== antes.modo) {
        if (op?.modos.length && !op.modos.includes(c.modo)) errores.push(`La cámara no ofrece el bitrate ${c.modo} en este flujo.`);
        else v = poner(v, "videoQualityControlType", c.modo);
    }
    // El bitrate va al campo del modo que queda: al cambiar de constante a variable, el número
    // elegido tiene que caer en el tope del variable, no en el campo que la cámara deja de usar.
    if (c.kbps != null && (c.kbps !== antes.kbps || (c.modo != null && c.modo !== antes.modo))) {
        const k = Math.round(c.kbps);
        if (!(k > 0) || (op?.kbps && (k < op.kbps.min || k > op.kbps.max))) errores.push(op?.kbps ? `El bitrate tiene que estar entre ${op.kbps.min} y ${op.kbps.max} kbps.` : "El bitrate no es válido.");
        else v = poner(v, /^vbr$/i.test(modo || "") ? "vbrUpperCap" : "constantBitRate", k);
    }
    if (c.gop != null && c.gop !== antes.gop) {
        const g = Math.round(c.gop);
        if (!(g > 0) || (op?.gop && (g < op.gop.min || g > op.gop.max))) errores.push(op?.gop ? `El intervalo de cuadro clave tiene que estar entre ${op.gop.min} y ${op.gop.max} cuadros.` : "El intervalo de cuadro clave no es válido.");
        else v = poner(v, "GovLength", g);
    }
    if (c.smart != null && c.smart !== antes.smart) {
        const s = v.match(/<SmartCodec(?:\s[^>]*)?>[\s\S]*?<\/SmartCodec>/i);
        // Las opciones de la cámara no nombran el códec inteligente (visto en el lab): que se pueda
        // cambiar lo dice que el flujo lo traiga. Si no lo acepta, la relectura lo muestra.
        if (!s) errores.push("Esta cámara no tiene códec inteligente en este flujo.");
        else { const nuevo = poner(s[0], "enabled", c.smart ? "true" : "false"); v = v.replace(s[0], () => nuevo); }
    }
    return { xml: errores.length ? xml : xml.replace(m[0], () => v), errores };
}

/** Qué de lo pedido no quedó en la cámara después de escribir (ella a veces acepta y ajusta). */
export function loQueNoQuedo(pedido: Cambios, leido: Flujo | null): string[] {
    if (!leido) return ["No se pudo volver a leer la cámara para confirmar."];
    const out = new Set<string>();
    for (const k of Object.keys(pedido || {}) as (keyof Flujo)[]) if (pedido[k] != null && pedido[k] !== leido[k]) out.add(ROTULO[k]);
    return [...out];
}

/** Sólo lo que cambia entre lo que hay y lo que se quiere. */
export function diferencia(antes: Flujo, despues: Flujo): Cambios {
    const out: Cambios = {};
    for (const k of Object.keys(despues) as (keyof Flujo)[]) if (despues[k] !== antes[k] && despues[k] != null) (out as Record<string, unknown>)[k] = despues[k];
    // La resolución va de a dos: si cambia una mitad, viajan las dos.
    if (out.ancho != null || out.alto != null) { out.ancho = despues.ancho; out.alto = despues.alto; }
    // Y el bitrate viaja con el modo: constante y variable guardan su número en campos distintos, y
    // al cambiar de modo el que se ve en pantalla tiene que caer en el campo del modo nuevo.
    if (out.modo != null && despues.kbps != null) out.kbps = despues.kbps;
    return out;
}

export const nombreCodec = (c: string | null) => (c || "—").replace(/^H\.?26([45])$/i, "H.26$1");
export const megapixeles = (ancho: number, alto: number) => { const mp = (ancho * alto) / 1_000_000; return mp >= 1 ? `${Math.round(mp * 10) / 10} MP` : `${Math.round(mp * 100) / 100} MP`; };
/** Un flujo en un renglón: «H.265 · 2688×1520 · 25 c/s · variable hasta 4096 kbps». */
export function resumenFlujo(f: Flujo | null): string {
    if (!f) return "sin datos";
    return [
        f.codec ? `${nombreCodec(f.codec)}${f.smart ? "+" : ""}` : null, f.ancho && f.alto ? `${f.ancho}×${f.alto}` : null, f.fps != null ? `${f.fps} c/s` : null,
        f.kbps != null ? `${/^vbr$/i.test(f.modo || "") ? "variable hasta" : "constante"} ${f.kbps} kbps` : null,
    ].filter(Boolean).join(" · ") || "sin datos";
}

/** Los bitrates que se ofrecen para elegir, dentro de lo que la cámara acepta, con el actual. */
export function bitratesPara(op: Opciones | null, actual: number | null): number[] {
    const base = [128, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192, 12288, 16384];
    const en = base.filter((k) => !op?.kbps || (k >= op.kbps.min && k <= op.kbps.max));
    return [...new Set([...en, ...(actual ? [actual] : [])])].sort((a, b) => a - b);
}

export type Consejo = { gravedad: "aviso" | "info"; flujo: FlujoId; titulo: string; detalle: string };
/** El ancho mínimo del principal para que una chapa llegue a los 130 px que el lector necesita en una calle (medido: ~90 px en 2688). */
export const ANCHO_MIN_LECTURA = 1920;
/** Más ancho que esto, el secundario deja de ser liviano para una pared de 16 cámaras. */
export const ANCHO_MAX_SECUNDARIO = 1280;
/** Un cuadro clave más espaciado que esto se nota al abrir el vivo. */
export const CLAVE_MAX_SEG = 4;

/**
 * Qué conviene revisar, con el porqué. Sólo cosas que OmniAccess sufre de verdad y que salen de lo
 * que hay puesto — no una lista de «buenas prácticas».
 */
export function consejos(f: Partial<Record<FlujoId, Flujo | null>>, ctx: { leeMatriculas: boolean }): Consejo[] {
    const out: Consejo[] = [];
    const p = f.principal, s = f.secundario;
    if (s?.codec && !/264/.test(s.codec)) out.push({ gravedad: "aviso", flujo: "secundario", titulo: "El secundario no está en H.264", detalle: `Está en ${nombreCodec(s.codec)}. Es el que usan las grillas y la pared: un navegador que no reproduce ese códec obliga al servidor a convertirlo, y eso gasta procesador por cada cámara abierta. En H.264 se ve directo en todos.` });
    if (s?.ancho && s.ancho > ANCHO_MAX_SECUNDARIO) out.push({ gravedad: "info", flujo: "secundario", titulo: "El secundario es grande", detalle: `${s.ancho}×${s.alto}. Para una pared de muchas cámaras alcanza con 640×360 o 1280×720: más que eso carga la red y el navegador sin que se note en una baldosa.` });
    if (ctx.leeMatriculas && p?.ancho && p.ancho < ANCHO_MIN_LECTURA) out.push({ gravedad: "aviso", flujo: "principal", titulo: "El principal es chico para leer matrículas", detalle: `${p.ancho}×${p.alto}. OmniVision lee del principal y necesita la chapa a unos 130 px de ancho: con menos de ${ANCHO_MIN_LECTURA} de ancho, en una calle, no llega.` });
    for (const [id, x] of [["principal", p], ["secundario", s]] as const) {
        if (!x) continue;
        if (x.smart) out.push({ gravedad: "aviso", flujo: id, titulo: `${id === "principal" ? "El principal" : "El secundario"} usa el códec inteligente (${nombreCodec(x.codec)}+)`, detalle: "Ahorra disco estirando el tiempo entre cuadros clave según la escena. El costo: el vivo tarda más en arrancar y quien entra a mitad de camino (el seguimiento, una relectura) puede recibir cuadros incompletos." });
        if (x.gop && x.fps && x.gop / x.fps > CLAVE_MAX_SEG) out.push({ gravedad: "info", flujo: id, titulo: `Cuadro clave cada ${Math.round((x.gop / x.fps) * 10) / 10} s en el ${id}`, detalle: `El vivo no puede empezar hasta que llega un cuadro clave: abrir esta cámara tarda hasta ese tiempo. Con uno cada 1 o 2 segundos arranca enseguida, a cambio de algo más de bitrate.` });
    }
    return out;
}
