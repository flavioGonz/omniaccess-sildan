/**
 * Equipos de sólo lectura para ESTE servidor.
 *
 * 21/10: desde el lab se guardó «Elegir canales» de búsqueda IA en el NVR 6 de San Nicolás (el lab
 * ve los equipos del barrio por la VPN). El NVR pasó tres LPR de acceso a modo «smart»: el ANPR se
 * habría apagado en el próximo reinicio. La regla ya era «desde el lab nunca configurar equipos de
 * San Nicolás», pero la cumplía quien apretaba, no el código.
 *
 * Ahora la cumple el código: OMNI_EQUIPOS_SOLO_LECTURA (en el .env, redes CIDR o IPs separadas por
 * coma; en el lab «192.168.1.0/24») hace que cualquier pedido que CAMBIE algo en esos equipos se
 * corte antes de salir. Leer sigue andando (GET, y los POST que sólo consultan: búsquedas, pruebas,
 * logs). Excepción explícita: el lente (zoom y foco), que Nico pidió que ande en el lab
 * (OMNI_MUEVE_LENTES); un lente movido se vuelve a mover, un modo ANPR cambiado apaga un acceso.
 */
const VAR = "OMNI_EQUIPOS_SOLO_LECTURA";

type Red = { base: number; mascara: number };
let cache: { crudo: string; redes: Red[] } | null = null;

const aNumero = (ip: string): number | null => {
    const p = ip.trim().split(".").map(Number);
    if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null;
    return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
};

function redes(): Red[] {
    const crudo = process.env[VAR] || "";
    if (cache && cache.crudo === crudo) return cache.redes;
    const out: Red[] = [];
    for (const t of crudo.split(",").map((x) => x.trim()).filter(Boolean)) {
        const [ip, bits] = t.split("/");
        const n = aNumero(ip);
        if (n == null) continue;
        const b = bits == null ? 32 : Math.max(0, Math.min(32, Number(bits)));
        const mascara = b === 0 ? 0 : (0xffffffff << (32 - b)) >>> 0;
        out.push({ base: (n & mascara) >>> 0, mascara });
    }
    cache = { crudo, redes: out };
    return out;
}

const hostDe = (ip: string) => String(ip || "").replace(/^https?:\/\//, "").split("/")[0].split(":")[0];

export function esSoloLectura(ip: string): boolean {
    const n = aNumero(hostDe(ip));
    if (n == null) return false;
    return redes().some((r) => ((n & r.mascara) >>> 0) === r.base);
}

/** POST que sólo consultan o prueban (no cambian la configuración del equipo). */
const POST_DE_LECTURA = [
    /AsynSearchByTextTask/i, /SearchTextTaskStatus/i, /DeleteAsynSearchByTextTask/i, /searchByPic/i, /\/ContentMgmt\/search/i,
    /logSearch/i, /\/test(\?|$)/i, /TestPicSearchBy\w*Channel/i, /SearchEventRuleAndTriggerParams/i, /SearchAcuSeekTarget/i, /\/capabilities/i,
    /*
     * Las búsquedas del control de acceso (18/11). En ISAPI se piden por POST porque llevan un
     * cuerpo con el filtro, pero no cambian nada en el equipo: son la bitácora, las personas, las
     * tarjetas y los rostros. Sin esta línea, traer la bitácora de un equipo de sólo lectura
     * fallaba con «este servidor no puede cambiar su configuración», que además de bloquear lo
     * que corresponde hacer decía algo que no era cierto.
     */
    /\/AccessControl\/AcsEvent/i, /\/AccessControl\/\w+\/Search/i, /\/FDLib\/FDSearch/i, /\/FaceDataRecord\/Search/i,
    /*
     * La lista de matrículas de una cámara LPR (26/11). Se pide por POST con un filtro y no cambia
     * nada. Sin esta línea, en un equipo de sólo lectura la lectura fallaba callada y la cámara
     * figuraba con 0 matrículas: la sincronización proponía «agregar 374» a cámaras que ya las tenían.
     */
    /\/Traffic\/channels\/\d+\/searchLPListAudit/i,
];
/**
 * Lo que se deja hacer igual: el lente (ver arriba) y ABRIR UNA PUERTA.
 *
 * La regla que guarda este archivo es «desde acá no se CONFIGURA un equipo de otro barrio». Abrir
 * una puerta no configura nada: es la operación para la que existe OmniAccess, dura los segundos
 * que el equipo tenga puestos, ya pide el permiso de puertas y queda en Auditoría con quién la
 * abrió. Sin esta línea, un portero dado de alta en una red marcada de sólo lectura se ve, se
 * prueba y nunca abre — que es lo contrario de lo que el guardia necesita. (18/11)
 */
const PERMITIDO = [
    /\/PTZCtrl\/channels\/\d+\/continuous/i, /\/System\/Video\/inputs\/channels\/\d+\/focus/i, /onepushfoucs/i,
    /\/AccessControl\/RemoteControl\/door\/\d+/i,
];

/**
 * Reiniciar (15/12, botón de Dispositivos). Tampoco configura nada, pero corta el video y la
 * grabación unos minutos en el barrio de ese equipo: por eso NO va en PERMITIDO, sino detrás de
 * su propio interruptor, OMNI_PERMITE_REINICIO=1, que se prende a propósito en el servidor que
 * tenga que poder hacerlo. Apagado, un equipo de sólo lectura no se reinicia desde acá.
 */
const REINICIO = [/\/ISAPI\/System\/reboot(\?|$)/i, /magicBox\.cgi\?action=reboot\b/i];
export const reinicioPermitidoEnSoloLectura = () => process.env.OMNI_PERMITE_REINICIO === "1";
export const esReinicio = (ruta: string) => REINICIO.some((r) => r.test(ruta));

export function cambiaAlgo(metodo: string, ruta: string): boolean {
    const m = metodo.toUpperCase();
    if (esReinicio(ruta) && reinicioPermitidoEnSoloLectura()) return false;
    /*
     * Dahua configura por GET (26/11): `configManager.cgi?action=setConfig&…`, `recordUpdater.cgi?
     * action=insert`, `magicBox.cgi?action=reboot`. Contar todo GET como lectura dejaba pasar esas
     * escrituras a una red de sólo lectura sin que nadie se enterara.
     */
    if ((m === "GET" || m === "HEAD") && /[?&]action=(setConfig|deleteConfig|setTime|reboot|shutdown|insert|update|remove|clear|reset)\b/i.test(ruta)) return !PERMITIDO.some((r) => r.test(ruta));
    if (m === "GET" || m === "HEAD" || m === "OPTIONS") return false;
    if (m === "POST" && POST_DE_LECTURA.some((r) => r.test(ruta))) return false;
    return !PERMITIDO.some((r) => r.test(ruta));
}

export class EquipoSoloLectura extends Error {
    constructor(ip: string) {
        super(`Este servidor no puede cambiar la configuración de ${hostDe(ip)}: está marcado de sólo lectura (${VAR}). Hacelo desde el servidor de ese barrio.`);
        this.name = "EquipoSoloLectura";
    }
}

/** Corta el pedido si cambiaría algo en un equipo de sólo lectura. */
export function exigirEscritura(ip: string, metodo: string, ruta: string): void {
    if (esSoloLectura(ip) && cambiaAlgo(metodo, ruta)) throw new EquipoSoloLectura(ip);
}
