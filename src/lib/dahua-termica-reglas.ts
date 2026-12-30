/**
 * Las funciones térmicas de una cámara Dahua (línea TPC) vistas desde su grabador (30/12).
 *
 * Mauricio: «necesito que podamos calibrarlas también con el calibrador nuestro, una pestaña nueva llamada Térmica».
 * Lo que el grabador expone de un canal térmico, medido contra un NVR5464 con dos DH-TPC-BF2221:
 *   · FireWarning[canal][0]            detección de fuego: prendida, sensibilidad, tamaño del objetivo, duración.
 *   · HeatImagingThermometry[canal]    punto caliente: si el equipo lo sigue y lo marca.
 *   · HeatImagingTemper[canal]         alarma de calor del equipo: sólo prendida/apagada.
 *   · FireWarningMode[canal]           existe SÓLO en el canal térmico: es lo que distingue al sensor térmico del
 *                                      visible de la misma cámara (los dos comparten IP y modelo).
 * Lo que NO expone: reglas de medición de temperatura (ThermometryRule viene vacío: este modelo no mide grados) ni
 * la zona de detección de fuego en un formato que se entienda (Regions=0). Eso no se ofrece: no se inventa.
 *
 * Acá no hay red: se prueba en tests/dahua-termica.test.ts.
 */
export type Termica = {
    fuego: { activo: boolean; sensibilidad: number; tamano: number; conDuracion: boolean; duracionSeg: number } | null;
    puntoCaliente: { seguir: boolean } | null;
    calor: { activo: boolean } | null;
    limites: { sensMin: number; sensMax: number };
};

/** «table.Nombre[26][0].Enable=false» → { "Enable": "false" } para el prefijo «Nombre[26][0].» */
export function campos(texto: string, prefijo: string): Record<string, string> {
    const sale: Record<string, string> = {}; const p = `table.${prefijo}`;
    for (const l of String(texto || "").split(/\r?\n/)) { if (!l.startsWith(p)) continue; const i = l.indexOf("=", p.length); if (i > 0) sale[l.slice(p.length, i)] = l.slice(i + 1).trim(); }
    return sale;
}

const si = (v: string | undefined) => v === "true";
const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

/** De los textos que devuelve el grabador a lo que muestra la pestaña. `idx` es el canal contado desde cero. */
export function leerDeTextos(idx: number, t: { fuego: string; punto: string; calor: string; caps: string }): Termica {
    const f = campos(t.fuego, `FireWarning[${idx}][0].`), p = campos(t.punto, `HeatImagingThermometry[${idx}].`), c = campos(t.calor, `HeatImagingTemper[${idx}].`);
    const caps: Record<string, string> = {}; for (const l of String(t.caps || "").split(/\r?\n/)) { const i = l.indexOf("="); if (i > 0) caps[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    return {
        fuego: "Enable" in f ? { activo: si(f.Enable), sensibilidad: num(f["DetectWindow[0].Sensitivity"], 50), tamano: num(f["DetectWindow[0].TargetSize"], 3), conDuracion: si(f.TimeDurationEnable), duracionSeg: num(f.FireDuration, 60) } : null,
        puntoCaliente: "HotSpotFollow" in p ? { seguir: si(p.HotSpotFollow) } : null,
        calor: "Enable" in c ? { activo: si(c.Enable) } : null,
        limites: { sensMin: Math.round(num(caps["caps.FireWarning.Sensitivity.Min"], 1)), sensMax: Math.round(num(caps["caps.FireWarning.Sensitivity.Max"], 100)) },
    };
}

export type CambioTermica = { fuego?: Partial<NonNullable<Termica["fuego"]>>; puntoCaliente?: { seguir?: boolean }; calor?: { activo?: boolean } };

/** Lo pedido tiene sentido: devuelve el primer problema en palabras, o null. */
export function problema(antes: Termica, c: CambioTermica): string | null {
    const f = c.fuego;
    if (f && !antes.fuego) return "Este canal no tiene detección de fuego.";
    if (c.puntoCaliente && !antes.puntoCaliente) return "Este canal no tiene punto caliente.";
    if (c.calor && !antes.calor) return "Este canal no tiene alarma de calor.";
    if (f?.sensibilidad !== undefined && !(Number.isInteger(f.sensibilidad) && f.sensibilidad >= antes.limites.sensMin && f.sensibilidad <= antes.limites.sensMax)) return `La sensibilidad va de ${antes.limites.sensMin} a ${antes.limites.sensMax}.`;
    if (f?.tamano !== undefined && !(Number.isInteger(f.tamano) && f.tamano >= 1 && f.tamano <= 100)) return "El tamaño del objetivo va de 1 a 100.";
    if (f?.duracionSeg !== undefined && !(Number.isInteger(f.duracionSeg) && f.duracionSeg >= 1 && f.duracionSeg <= 3600)) return "La duración va de 1 a 3600 segundos.";
    return null;
}

/** Los renglones de setConfig: sólo lo que de verdad cambia respecto de lo que el equipo tiene. */
export function renglones(idx: number, antes: Termica, c: CambioTermica): string[] {
    const sale: string[] = []; const f = c.fuego, a = antes.fuego;
    if (f && a) {
        if (f.activo !== undefined && f.activo !== a.activo) sale.push(`FireWarning[${idx}][0].Enable=${f.activo}`);
        if (f.sensibilidad !== undefined && f.sensibilidad !== a.sensibilidad) sale.push(`FireWarning[${idx}][0].DetectWindow[0].Sensitivity=${f.sensibilidad}`);
        if (f.tamano !== undefined && f.tamano !== a.tamano) sale.push(`FireWarning[${idx}][0].DetectWindow[0].TargetSize=${f.tamano}`);
        if (f.conDuracion !== undefined && f.conDuracion !== a.conDuracion) sale.push(`FireWarning[${idx}][0].TimeDurationEnable=${f.conDuracion}`);
        if (f.duracionSeg !== undefined && f.duracionSeg !== a.duracionSeg) sale.push(`FireWarning[${idx}][0].FireDuration=${f.duracionSeg}`);
    }
    if (c.puntoCaliente?.seguir !== undefined && antes.puntoCaliente && c.puntoCaliente.seguir !== antes.puntoCaliente.seguir) sale.push(`HeatImagingThermometry[${idx}].HotSpotFollow=${c.puntoCaliente.seguir}`);
    if (c.calor?.activo !== undefined && antes.calor && c.calor.activo !== antes.calor.activo) sale.push(`HeatImagingTemper[${idx}].Enable=${c.calor.activo}`);
    return sale;
}

/** Lo que se pidió y el equipo no dejó como se pidió, en palabras; vacío = quedó así. */
export function diferencias(despues: Termica, c: CambioTermica): string[] {
    const sale: string[] = []; const f = c.fuego, d = despues.fuego;
    if (f && d) {
        if (f.activo !== undefined && f.activo !== d.activo) sale.push(`La detección de fuego quedó ${d.activo ? "prendida" : "apagada"}.`);
        if (f.sensibilidad !== undefined && f.sensibilidad !== d.sensibilidad) sale.push(`La sensibilidad quedó en ${d.sensibilidad}.`);
        if (f.tamano !== undefined && f.tamano !== d.tamano) sale.push(`El tamaño del objetivo quedó en ${d.tamano}.`);
        if (f.conDuracion !== undefined && f.conDuracion !== d.conDuracion) sale.push(`La duración mínima quedó ${d.conDuracion ? "prendida" : "apagada"}.`);
        if (f.duracionSeg !== undefined && f.duracionSeg !== d.duracionSeg) sale.push(`La duración quedó en ${d.duracionSeg} s.`);
    }
    if (c.puntoCaliente?.seguir !== undefined && despues.puntoCaliente && c.puntoCaliente.seguir !== despues.puntoCaliente.seguir) sale.push(`El seguimiento del punto caliente quedó ${despues.puntoCaliente.seguir ? "prendido" : "apagado"}.`);
    if (c.calor?.activo !== undefined && despues.calor && c.calor.activo !== despues.calor.activo) sale.push(`La alarma de calor quedó ${despues.calor.activo ? "prendida" : "apagada"}.`);
    return sale;
}
