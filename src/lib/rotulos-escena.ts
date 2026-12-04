/**
 * Rótulos de texto sobre la escena de una cámara (4/12, Nico: «quiero una herramienta para escribir
 * textos, dejarlos sobre la escena, agrandarlos o achicarlos, poder acostarlos y escribir el nombre
 * de la calle; y mostrarlos o no con los filtros»).
 *
 * Para qué: quien mira una cámara que no conoce no sabe qué calle es la que dobla al fondo. El nombre
 * escrito sobre la calle, acostado como en un plano, lo dice sin tener que ir al mapa.
 *
 * Todo va en fracciones del cuadro del video (0 a 1), como los enlaces del seguimiento visual: el
 * rótulo cae en el mismo lugar de la escena en una pantalla chica, en una pared o en pantalla
 * completa. El tamaño es la altura de la letra como fracción del ALTO del cuadro.
 *
 * Se guardan por canal en el Setting ROTULOS_ESCENA = { [idCanal]: RotuloEscena[] }.
 * Sin base ni pantalla: lo usan el visor, la acción que guarda y las pruebas.
 */
export type RotuloEscena = {
    id: string; texto: string;
    /** El centro del rótulo, en fracción del cuadro. */
    x: number; y: number;
    /** La altura de la letra, en fracción del alto del cuadro. */
    tam: number;
    /** Cuánto está girado, en grados (0 = derecho; positivo = en el sentido del reloj). */
    giro: number;
};

export const AJUSTE_ROTULOS = "ROTULOS_ESCENA";
export const TAM_MIN = 0.012, TAM_MAX = 0.4, TAM_DEFECTO = 0.045;
export const TEXTO_MAX = 60;
/** Más que esto sobre una escena ya no son rótulos: la tapan. */
export const ROTULOS_MAX = 30;
/** El giro se pega a estos pasos cuando pasa cerca: derecho y acostado salen exactos sin puntería. */
const IMAN_CADA = 15, IMAN_A_MENOS_DE = 3;

const entre = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const numero = (v: unknown, defecto: number) => (typeof v === "number" && Number.isFinite(v) ? v : defecto);

/** El giro en (−180, 180], que es como se guarda. */
export function giroNormal(g: number): number {
    let r = ((g % 360) + 360) % 360;
    if (r > 180) r -= 360;
    return Math.round(r * 10) / 10;
}

/** El giro que queda al arrastrar la manija: pegado al paso más cercano si está a tiro. */
export function giroConIman(g: number): number {
    const paso = Math.round(g / IMAN_CADA) * IMAN_CADA;
    return giroNormal(Math.abs(g - paso) <= IMAN_A_MENOS_DE ? paso : g);
}

export const tamValido = (t: number): number => Math.round(entre(t, TAM_MIN, TAM_MAX) * 10000) / 10000;

/**
 * Lo que vino de afuera (la base, o el navegador al guardar), dejado como tiene que ser: sin rótulos
 * vacíos ni repetidos, con cada número dentro de lo que se puede dibujar. Lo que no se entiende se tira.
 */
export function limpiarRotulos(crudo: unknown): RotuloEscena[] {
    if (!Array.isArray(crudo)) return [];
    const out: RotuloEscena[] = [], vistos = new Set<string>();
    for (const r of crudo) {
        if (!r || typeof r !== "object") continue;
        const o = r as Record<string, unknown>;
        // Sin saltos de línea ni espacios de más: es un rótulo, no un párrafo.
        const texto = String(o.texto ?? "").replace(/\s+/g, " ").trim().slice(0, TEXTO_MAX);
        const id = String(o.id ?? "").replace(/[^\w-]/g, "").slice(0, 40);
        if (!texto || !id || vistos.has(id)) continue;
        vistos.add(id);
        out.push({ id, texto, x: Math.round(entre(numero(o.x, 0.5), 0, 1) * 10000) / 10000, y: Math.round(entre(numero(o.y, 0.5), 0, 1) * 10000) / 10000, tam: tamValido(numero(o.tam, TAM_DEFECTO)), giro: giroNormal(numero(o.giro, 0)) });
        if (out.length >= ROTULOS_MAX) break;
    }
    return out;
}

/** Todos los rótulos guardados, por canal, a partir del valor del Setting. Lo roto queda en nada. */
export function rotulosDeAjuste(valor: string | null | undefined): Record<string, RotuloEscena[]> {
    let g: unknown = null;
    try { g = valor ? JSON.parse(valor) : null; } catch { /* roto: sin rótulos */ }
    const out: Record<string, RotuloEscena[]> = {};
    if (g && typeof g === "object" && !Array.isArray(g)) for (const [k, v] of Object.entries(g as Record<string, unknown>)) { const l = limpiarRotulos(v); if (l.length) out[k] = l; }
    return out;
}
