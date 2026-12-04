/**
 * Lo que ya se averiguó de por qué no abre cada vivo (lib/vivo-motivo), en la memoria del servidor.
 * Aparte de quien lo averigua (vivo-motivo-servidor) para que go2rtc-sync pueda borrarlo al volver a
 * registrar una cámara sin que los dos se importen entre sí.
 */
import { VIGENCIA_MS, type MotivoVivo } from "@/lib/vivo-motivo";

type Guardado = { motivo: MotivoVivo | null; t: number };
const guardados = new Map<string, Guardado>();

const vigente = (g: Guardado | undefined): g is Guardado => !!g && Date.now() - g.t < VIGENCIA_MS[g.motivo || "ok"];
/** La alta calidad y el subflujo de una cámara van con la misma clave: si uno la tiene rechazada, el otro también. */
const hermano = (stream: string) => (stream.endsWith("_hd") ? stream.slice(0, -3) : `${stream}_hd`);

/** Lo guardado y vigente de un stream; de su hermano sólo vale la clave rechazada. */
export function motivoGuardado(stream: string): Guardado | undefined {
    const g = guardados.get(stream);
    if (vigente(g)) return g;
    const h = guardados.get(hermano(stream));
    return vigente(h) && h.motivo === "clave" ? h : undefined;
}
/** Cuándo se probó este stream por última vez, valga o no lo que dio. */
export const ultimaPrueba = (stream: string): number | null => guardados.get(stream)?.t ?? null;
export function anotarMotivo(stream: string, motivo: MotivoVivo | null) { guardados.set(stream, { motivo, t: Date.now() }); }
/** El stream se registró de nuevo (la cámara se guardó, o pasó a salir del grabador): lo averiguado ya no vale. */
export function olvidarMotivo(stream: string) { guardados.delete(stream); guardados.delete(hermano(stream)); }
/** Para las pruebas: empezar sin nada averiguado. */
export function olvidarMotivos() { guardados.clear(); }
