/**
 * Subir un archivo a la galería de un punto, parte por parte (15/12).
 *
 * Vivía adentro de GaleriaPunto. Al pegar fotos desde el portapapeles en el cajón del poste y de la
 * caja (pedido de Nico: «permite pegar imágenes con el portapapeles, y que las suba y las guarde,
 * sobre el poste o punto, así sabemos cómo es») hacía falta la misma subida en otro lado, y dos
 * copias del protocolo de partes son dos lugares donde arreglar el próximo error.
 */
import { PARTE_BYTES, partesDe, type ClasePunto, type ItemGaleria } from "./galeria";

const INTENTOS_POR_PARTE = 3;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const idDeSubida = () => {
    const b = new Uint8Array(24); crypto.getRandomValues(b);
    return [...b].map((x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join("");
};

/** Sube UN archivo. Devuelve el ítem creado o tira con el mensaje para mostrar. */
export async function subirArchivoGaleria(o: {
    clase: ClasePunto; punto: string; archivo: Blob; nombre: string;
    clave?: string; senal?: AbortSignal; alAvanzar?: (recibido: number) => void;
}): Promise<ItemGaleria> {
    const clave = o.clave || idDeSubida();
    const total = partesDe(o.archivo.size);
    const base = `/api/galeria/subir?subida=${clave}&clase=${o.clase}&punto=${encodeURIComponent(o.punto)}&bytes=${o.archivo.size}&nombre=${encodeURIComponent(o.nombre)}`;
    for (let i = 0; i < total; i++) {
        const trozo = o.archivo.slice(i * PARTE_BYTES, (i + 1) * PARTE_BYTES);
        for (let intento = 1; ; intento++) {
            let r: Response | null = null;
            try { r = await fetch(`${base}&parte=${i}`, { method: "POST", body: trozo, headers: { "Content-Type": "application/octet-stream" }, signal: o.senal }); }
            catch (err) { if (o.senal?.aborted) throw err; }
            const j = r ? await r.json().catch(() => null) : null;
            if (r?.ok && j?.ok) {
                o.alAvanzar?.(j.recibido);
                if (j.item) return j.item as ItemGaleria;
                break;
            }
            // Lo que el servidor rechazó con motivo no mejora insistiendo; la red y un 5xx, sí.
            const insistir = !r || r.status >= 500;
            if (!insistir || intento >= INTENTOS_POR_PARTE) throw new Error(j?.error || (r ? `El servidor contestó ${r.status}.` : "Se cortó la conexión."));
            await espera(intento * 1500);
        }
    }
    throw new Error("El servidor no confirmó el archivo.");
}

/**
 * Lo pegado con Ctrl+V llega como «image.png» en todos los navegadores: diez fotos con el mismo
 * nombre no dicen nada en la galería. Se nombra con la fecha y la hora en que se pegó.
 */
export function nombreDePegada(tipoMime: string, ahora = new Date()): string {
    const ext = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" } as Record<string, string>)[tipoMime] || "png";
    const d = new Date(ahora.getTime() - 3 * 3600e3).toISOString(); // hora de Uruguay
    return `pegada-${d.slice(0, 10)}-${d.slice(11, 19).replace(/:/g, "")}.${ext}`;
}
