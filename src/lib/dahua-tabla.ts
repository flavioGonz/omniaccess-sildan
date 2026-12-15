/**
 * La configuración de un Dahua por HTTP viene como texto plano, un valor por renglón:
 *   table.RemoteVideoAnalyseRule[36][3].Config.DetectLine[0][0]=8064
 * Acá se arma con eso la misma tabla anidada que entrega el canal de registro (P2P), y al revés: de una
 * tabla tocada, los renglones que hay que mandar.
 *
 * 15/12/2026 (Mauricio: «¿calibrador de térmica? no se puede calibrar»). Las reglas de una cámara detrás de
 * un grabador (`RemoteVideoAnalyseRule`) se leían SÓLO por el canal de registro. Un grabador al que se llega
 * por su dirección no tiene ese canal, y el calibrador caía a las reglas propias del grabador, que están
 * vacías: decía «la cámara no tiene nada dibujado» de cámaras con cuatro reglas activas. Le pasaba a todas
 * las cámaras de un grabador con dirección propia, no sólo a las térmicas.
 */
const valor = (v: string): string | number | boolean => (v === "true" ? true : v === "false" ? false : v !== "" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

/** El texto de `getConfig&name=<nombre>` → la tabla (lo que cuelga de `table.<nombre>`). `null` si el texto no trae esa tabla. */
export function aTabla(texto: string, nombre: string): unknown | null {
    const prefijo = `table.${nombre}`;
    let raiz: unknown = undefined, hubo = false;
    for (const renglon of String(texto || "").split(/\r?\n/)) {
        if (!renglon.startsWith(prefijo)) continue;
        const igual = renglon.indexOf("=");
        if (igual < 0) continue;
        const camino = renglon.slice(prefijo.length, igual), pasos: (string | number)[] = [];
        const re = /\[(\d+)\]|\.?([A-Za-z_][\w-]*)/g; let m: RegExpExecArray | null, hasta = 0;
        while ((m = re.exec(camino))) { if (m.index !== hasta) break; hasta = re.lastIndex; pasos.push(m[1] !== undefined ? Number(m[1]) : m[2]); }
        if (hasta !== camino.length || !pasos.length) continue; // un renglón con otra forma no se adivina
        hubo = true;
        if (raiz === undefined) raiz = typeof pasos[0] === "number" ? [] : {};
        let nodo = raiz as Record<string | number, unknown>;
        for (let i = 0; i < pasos.length - 1; i++) {
            const k = pasos[i];
            if (nodo[k] === undefined || nodo[k] === null || typeof nodo[k] !== "object") nodo[k] = typeof pasos[i + 1] === "number" ? [] : {};
            nodo = nodo[k] as Record<string | number, unknown>;
        }
        nodo[pasos[pasos.length - 1]] = valor(renglon.slice(igual + 1));
    }
    return hubo ? raiz : null;
}

type Regla = { Type?: string; Config?: { DetectLine?: number[][]; DetectRegion?: number[][]; Direction?: string } };
const CAMPO: Record<string, "DetectLine" | "DetectRegion"> = { CrossLineDetection: "DetectLine", CrossRegionDetection: "DetectRegion" };
const pares = (v: unknown): number[][] => (Array.isArray(v) ? v.filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [Number(p[0]), Number(p[1])]) : []);

/**
 * Lo que cambió entre las reglas leídas y las tocadas, como renglones para `setConfig`. Sólo la geometría y
 * el sentido de las líneas y zonas que cambiaron: lo demás de la regla (horarios, tamaños, salidas) ni se manda.
 *
 * Si el dibujo nuevo tiene MENOS puntos que el que había, los lugares que sobran se llenan repitiendo el
 * último punto: por HTTP no hay forma de acortar la lista, y un punto viejo que quedara al final deformaría
 * el dibujo. Es el mismo recurso que ya usaba la escritura de las reglas propias del equipo.
 */
export function renglonesDeCambio(nombre: string, antes: readonly Regla[], ahora: readonly Regla[]): string[] {
    const out: string[] = [];
    ahora.forEach((r, i) => {
        const campo = r?.Type ? CAMPO[r.Type] : undefined;
        if (!campo) return;
        const nuevos = pares(r.Config?.[campo]), viejos = pares(antes[i]?.Config?.[campo]);
        if (nuevos.length && JSON.stringify(nuevos) !== JSON.stringify(viejos)) {
            for (let k = 0; k < Math.max(nuevos.length, viejos.length); k++) {
                const p = nuevos[Math.min(k, nuevos.length - 1)];
                out.push(`${nombre}[${i}].Config.${campo}[${k}][0]=${p[0]}`, `${nombre}[${i}].Config.${campo}[${k}][1]=${p[1]}`);
            }
        }
        const dir = r.Config?.Direction;
        if (campo === "DetectLine" && dir && dir !== antes[i]?.Config?.Direction) out.push(`${nombre}[${i}].Config.Direction=${dir}`);
    });
    return out;
}
