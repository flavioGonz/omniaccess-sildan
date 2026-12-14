/**
 * La galería de un punto del mapa: lo que se puede decidir sin tocar el disco ni la base (9/12).
 *
 * Pedido de Nico: «las garitas que posicionamos en el mapa deben tener un menú galería, donde pueda
 * subir fotos y videos de cada punto. Además, las cámaras […] también tendrán su galería. Esto es
 * para tener material gráfico de instalación, condiciones, alturas».
 *
 * Tres decisiones que viven acá:
 *
 *  · QUÉ ES EL ARCHIVO LO DICE EL ARCHIVO. El tipo sale de sus primeros bytes, no del nombre ni
 *    del `Content-Type` que mandó el navegador: los dos los elige quien sube. Lo que no se reconoce
 *    no entra, y un SVG o un HTML tampoco — se sirven desde el mismo origen que el panel, y un
 *    archivo que el navegador ejecuta sería una sesión robada.
 *
 *  · SE SUBE EN PARTES. Un video del celular pesa cientos de megas y en el medio hay tres cosas
 *    con tope propio: el middleware de Next (10 MB de cuerpo), el proxy de adelante y la red de
 *    una obra. Partes de 4 MB pasan por los tres, y una parte que falla se reintenta sola sin
 *    volver a mandar el video entero.
 *
 *  · LOS TOPES SON POR TIPO. Una foto de 40 MB no es una foto; un video de instalación de más de
 *    500 MB es una filmación, y eso va a un disco, no a la ficha de una garita.
 */

/** 14/12: «caja» = una caja estanca de la red de cámaras (CajaConexion). */
export type ClasePunto = "garita" | "camara" | "punto" | "caja";
export const CLASES_PUNTO: ClasePunto[] = ["garita", "camara", "punto", "caja"];
export type TipoItem = "foto" | "video";

/** Cuánto viaja en cada pedido. Menos que el tope de cuerpo del middleware (10 MB), con margen. */
export const PARTE_BYTES = 4 * 1024 * 1024;
export const FOTO_MAX_BYTES = 40 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 500 * 1024 * 1024;
/** Fotos y videos de un mismo punto. Es un tope de cordura, no de diseño: nadie va a llegar. */
export const ITEMS_MAX_POR_PUNTO = 300;
export const NOTA_MAX = 500;
/** Con menos lugar libre que esto no se acepta una subida: el disco es el mismo de las grabaciones del motor. */
export const DISCO_LIBRE_MIN_BYTES = 5 * 1024 * 1024 * 1024;

/**
 * Qué permiso alcanza. Ver: quien ve el mapa (o los equipos: la galería de una cámara es de la
 * cámara). Cambiar —subir, anotar, borrar—: su permiso propio, o el de editar mapas, que ya
 * puede borrar el punto entero. Lo usan la ruta y la pantalla: no hay dos listas que mantener.
 */
export const PUEDE_GALERIA = {
    ver: ["mapa", "dispositivos"],
    cambiar: ["mapa.galeria", "mapa.editar"],
} as const;
/** Lo de una caja estanca, además, pide el permiso de la red: muestra la red por dentro. */
export const PUEDE_GALERIA_CAJA = ["mapa.infraestructura"] as const;

export const esClase = (x: unknown): x is ClasePunto => typeof x === "string" && (CLASES_PUNTO as string[]).includes(x);
/** El id de un punto: el de una garita (`g_1733…`) o el de un equipo (cuid). Nada que sirva de ruta. */
export const esPuntoId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
/** El id de una subida lo inventa el navegador; se usa de nombre de archivo, así que se le exige forma. */
export const esSubidaId = (x: unknown): x is string => typeof x === "string" && /^[a-z0-9]{16,40}$/.test(x);

export const topeDe = (tipo: TipoItem) => (tipo === "foto" ? FOTO_MAX_BYTES : VIDEO_MAX_BYTES);
export const partesDe = (bytes: number) => Math.max(1, Math.ceil(bytes / PARTE_BYTES));
/** Cuánto tiene que pesar la parte `i` de un archivo de `bytes`: todas iguales menos la última. */
export const bytesDeParte = (bytes: number, i: number) => Math.min(PARTE_BYTES, bytes - i * PARTE_BYTES);

export type TipoDeArchivo = { tipo: TipoItem; mime: string; ext: string };

const ascii = (b: Uint8Array, desde: number, largo: number) => String.fromCharCode(...b.subarray(desde, desde + largo));
const empieza = (b: Uint8Array, ...firma: number[]) => firma.every((x, i) => b[i] === x);

/** Marcas de la familia HEIC/HEIF: la foto del iPhone tal cual sale de la cámara. */
const MARCAS_HEIC = ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "heif", "avif"];

/**
 * Qué es un archivo, mirando sus primeros bytes (alcanza con 64). `null` si no es algo que la
 * galería acepte. `rechazo` explica el caso que conviene decirle a la persona con sus palabras.
 */
export function tipoDeArchivo(b: Uint8Array): TipoDeArchivo | { rechazo: string } | null {
    if (b.length < 12) return null;
    if (empieza(b, 0xff, 0xd8, 0xff)) return { tipo: "foto", mime: "image/jpeg", ext: "jpg" };
    if (empieza(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { tipo: "foto", mime: "image/png", ext: "png" };
    if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return { tipo: "foto", mime: "image/webp", ext: "webp" };
    // MP4, MOV y parientes: una caja «ftyp» al principio, con la marca de quién lo escribió.
    if (ascii(b, 4, 4) === "ftyp") {
        const marca = ascii(b, 8, 4).toLowerCase();
        // HEIC: los navegadores no lo muestran (salvo Safari) y el servidor no lo sabe convertir.
        // Se dice así en vez de guardar una foto que nadie va a poder ver.
        if (MARCAS_HEIC.includes(marca)) return { rechazo: "Es una foto en formato HEIC (la del iPhone sin convertir). Pasala a JPG y subila de nuevo." };
        if (marca.startsWith("qt")) return { tipo: "video", mime: "video/quicktime", ext: "mov" };
        if (marca.startsWith("3g")) return { tipo: "video", mime: "video/3gpp", ext: "3gp" };
        return { tipo: "video", mime: "video/mp4", ext: "mp4" };
    }
    // Matroska: WebM si lo dice su cabecera; si no, MKV (se guarda igual, puede que el navegador no lo reproduzca).
    if (empieza(b, 0x1a, 0x45, 0xdf, 0xa3)) {
        return ascii(b, 0, Math.min(b.length, 64)).includes("webm") ? { tipo: "video", mime: "video/webm", ext: "webm" } : { tipo: "video", mime: "video/x-matroska", ext: "mkv" };
    }
    return null;
}

/**
 * El nombre con el que se guarda lo que la persona subió, para mostrarlo y para la descarga.
 * Sin rutas, sin caracteres de control y sin comillas: va a ir dentro de un encabezado HTTP.
 */
export function nombreLimpio(nombre: unknown, ext: string): string {
    const base = String(nombre ?? "").split(/[\\/]/).pop() || "";
    const limpio = base.normalize("NFC").replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
    const sinExt = limpio.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/^\.+/, "").trim();
    return `${sinExt || "archivo"}.${ext}`;
}

/** Un rango `bytes=a-b` contra un archivo de `total` bytes. `null` si no se puede cumplir (416). */
export function leerRango(cabecera: string | null | undefined, total: number): { desde: number; hasta: number } | null | "todo" {
    if (!cabecera) return "todo";
    const m = /^bytes=(\d*)-(\d*)$/.exec(cabecera.trim());
    if (!m || (m[1] === "" && m[2] === "")) return "todo";
    if (total <= 0) return null;
    // «-500»: los últimos 500 bytes.
    if (m[1] === "") { const n = Number(m[2]); return n > 0 ? { desde: Math.max(0, total - n), hasta: total - 1 } : null; }
    const desde = Number(m[1]), hasta = m[2] === "" ? total - 1 : Math.min(Number(m[2]), total - 1);
    return desde < total && desde <= hasta ? { desde, hasta } : null;
}

export const pesoLegible = (bytes: number) =>
    bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
        : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`
            : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Lo que la pantalla sabe de un ítem. El archivo en disco no viaja: se pide por su id. */
export type ItemGaleria = {
    id: string; tipo: TipoItem; nombre: string; mime: string; bytes: number;
    ancho: number | null; alto: number | null; duracion: number | null;
    nota: string | null; subidoPor: string | null; cuando: string;
};
/** Cuántos ítems tiene cada punto, para ponerlo al lado de «Galería» en el menú. */
export type ResumenGaleria = Record<ClasePunto, Record<string, number>>;

export const urlDeItem = (id: string, que: "mini" | "vista" | "original" | "bajar" = "original") =>
    `/api/galeria/${encodeURIComponent(id)}/archivo${que === "original" ? "" : `?que=${que}`}`;
