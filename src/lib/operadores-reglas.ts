/**
 * El estado de los operadores (colas de operadores, etapa 2, 14/12/2026), sin base de datos.
 *
 * Mauricio: «el operador puede ponerse en pausa, y llegar eventos a sus compañeros». Tres cosas se saben de
 * cada uno: si está disponible, si está en pausa (y por qué), o si se fue. Que se fue no lo dice él: se nota
 * porque su panel deja de latir.
 */
/** Cada cuánto late el panel abierto. */
export const LATIDO_CADA_MS = 30_000;
/**
 * Sin latido por este rato, se lo da por desconectado. Son cinco latidos y no dos a propósito: el navegador
 * frena los relojes de una pestaña que quedó atrás (hasta uno por minuto), y dar por ido a quien sólo cambió
 * de pestaña le sacaría sus casos.
 */
export const CAIDO_MS = 150_000;
/** Cuánto puede durar una pausa antes de avisarle a los administradores, si no se configura otra cosa. */
export const PAUSA_MAX_MIN_DEFECTO = 15;
/** De quién se muestra el estado: quien latió en las últimas horas. Más viejo que eso no es del turno. */
export const EQUIPO_VENTANA_MS = 12 * 3_600_000;

export type EstadoGuardado = "DISPONIBLE" | "PAUSA" | "FUERA";
export type EstadoVisible = "disponible" | "pausa" | "desconectado" | "fuera";
export const MOTIVOS_PAUSA = ["Descanso", "Almuerzo", "Baño", "Capacitación", "Otra tarea"] as const;

export type FilaOperador = { estado: string; latido: string | Date; desde: string | Date; motivo?: string | null; avisoPausa?: string | Date | null };

export function estadoVisible(f: Pick<FilaOperador, "estado" | "latido">, ahora: number): EstadoVisible {
    if (ahora - new Date(f.latido).getTime() > CAIDO_MS) return "desconectado";
    return f.estado === "PAUSA" ? "pausa" : f.estado === "FUERA" ? "fuera" : "disponible";
}
/** ¿Le pueden llegar eventos? Sólo al disponible. */
export const recibe = (v: EstadoVisible) => v === "disponible";
/**
 * ¿Lo suyo tiene que volver a la cola? Sí al que se puso en pausa y al que se fue. No al administrador «fuera»:
 * está conectado, y si tomó un cliente a mano es porque lo está atendiendo.
 */
export const debeSoltar = (v: EstadoVisible) => v === "pausa" || v === "desconectado";

export function pausaLarga(f: FilaOperador, ahora: number, maxMs: number): boolean {
    return f.estado === "PAUSA" && !f.avisoPausa && maxMs > 0 && ahora - new Date(f.desde).getTime() > maxMs;
}

/** El estado con el que entra alguien la primera vez: el operador, disponible; el administrador, sin recibir hasta que lo pida. */
export const estadoInicial = (esAdmin: boolean): EstadoGuardado => (esAdmin ? "FUERA" : "DISPONIBLE");

/** Lo que se puede pedir: cualquiera se pone disponible o en pausa; «fuera» es sólo de administradores. */
export function estadoPedido(v: unknown, esAdmin: boolean): EstadoGuardado | null {
    return v === "DISPONIBLE" || v === "PAUSA" ? v : v === "FUERA" && esAdmin ? "FUERA" : null;
}
export const limpiarMotivo = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || null;

export function topePausaMs(valor: string | null | undefined): number {
    const n = Number(valor);
    return (Number.isFinite(n) && String(valor ?? "").trim() !== "" ? Math.max(0, Math.min(240, n)) : PAUSA_MAX_MIN_DEFECTO) * 60_000;
}

const cuantos = (n: number) => (n > 0 ? ` · ${n} evento${n !== 1 ? "s" : ""} vuelve${n !== 1 ? "n" : ""} a la cola` : "");
/** «Ana se puso en pausa (Almuerzo) · 12 eventos vuelven a la cola»: lo que ven los demás. */
export function textoDeEstado(a: { operador: string; estado: EstadoVisible; motivo?: string | null; liberados?: number }): string {
    if (a.estado === "pausa") return `${a.operador} se puso en pausa${a.motivo ? ` (${a.motivo})` : ""}${cuantos(a.liberados || 0)}`;
    if (a.estado === "desconectado") return `${a.operador} se desconectó${cuantos(a.liberados || 0)}`;
    if (a.estado === "fuera") return `${a.operador} dejó de recibir eventos`;
    return `${a.operador} está disponible`;
}
