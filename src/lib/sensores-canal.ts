/**
 * Una cámara con más de un sensor detrás de un grabador (14/12/2026, las dos DH-TPC-BF2221 de un cliente:
 * visible + térmica). El grabador las tiene como DOS canales con la MISMA IP, cada uno con su imagen, sus
 * reglas y sus eventos.
 *
 * Todo en OmniAccess encuentra el canal de una cámara por su dirección (el mapa canal↔cámara), así que dos
 * canales con la misma IP se pisaban: quedó una sola cámara con el nombre del canal visible, el video del
 * térmico, y los eventos del otro canal colgados del grabador, sin cámara.
 *
 * Cada sensor de más es otra cámara, con dirección «<ip>#<n>» (n = 2, 3…): la misma convención que los lentes
 * de una cámara suelta por P2P («p2p:<ID>#<canal>», lib/camara-p2p). El primero conserva la IP pelada.
 */
type Canal = { channel: number; ip?: string | null; ipReal?: string | null; sensorDe?: number | null; model?: string | null };

export function conDireccionPorSensor<T extends Canal>(canales: T[]): T[] {
    const cuenta = new Map<string, number>();
    return [...canales].sort((a, b) => a.channel - b.channel).map((c) => {
        const ip = String(c.ip || "");
        // Sin IP no hay qué separar; las «p2p:…» ya son una por canal; y lo ya traducido no se vuelve a traducir.
        if (!ip || ip.startsWith("p2p:") || ip.includes("#")) return c;
        const n = (cuenta.get(ip) || 0) + 1;
        cuenta.set(ip, n);
        return n === 1 ? c : { ...c, ipReal: c.ipReal ?? ip, ip: `${ip}#${n}` };
    });
}

/** La dirección de red de una cámara, sin el sufijo del sensor: «192.168.1.43#2» → «192.168.1.43». */
export const ipSinSensor = (ip: string | null | undefined) => String(ip || "").replace(/#\d+$/, "");

/** La línea térmica de Dahua (TPC-…) y la de Hikvision (DS-2TD…). */
export const esModeloTermico = (modelo: string | null | undefined) => /(^|[^A-Z])TPC-|(^|[^A-Z0-9])DS-2T[DA]/i.test(String(modelo || ""));

/**
 * ¿Esta cámara ES la imagen térmica? En las híbridas el primer sensor es el visible y el térmico es el
 * segundo: la térmica es la de dirección «…#2». Una térmica pura (un solo sensor) no se distingue por acá:
 * de ella no se sabe, y no se la rotula.
 */
export function esTermica(d: { deviceModel?: string | null; ip?: string | null } | null | undefined): boolean {
    return !!d && esModeloTermico(d.deviceModel) && /#\d+$/.test(String(d.ip || ""));
}
