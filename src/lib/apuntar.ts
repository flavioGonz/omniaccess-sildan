/**
 * La geometría de apuntar una cámara arrastrando su cono (15/12), en un disco visto desde arriba:
 * el centro es el poste, arriba es el norte. Pura y en píxeles de pantalla, para probarla sin
 * navegador. La usa la vista aérea del cajón del punto.
 *
 *  · Girar: el ángulo del puntero respecto del centro ES el rumbo.
 *  · Abrir: arrastrar un borde. La apertura es el doble de lo que el borde se separa del rumbo.
 *  · Alargar: la distancia del puntero al centro, en la escala del disco, es el alcance.
 */

/** Rumbo de 0 a 359 (0 = norte, sentido horario) desde el centro hacia el puntero. */
export function anguloDesde(cx: number, cy: number, x: number, y: number): number {
    const deg = (Math.atan2(x - cx, -(y - cy)) * 180) / Math.PI;
    return ((Math.round(deg) % 360) + 360) % 360;
}

/** Diferencia con signo entre dos rumbos, de -180 a 180. */
export function difAngulo(a: number, b: number): number {
    return ((((b - a) % 360) + 540) % 360) - 180;
}

export const FOV_MIN = 5, FOV_MAX = 360;
export const ALCANCE_MIN = 5, ALCANCE_MAX = 500;
const entre = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Apertura al arrastrar un borde hasta `anguloPuntero`. */
export function fovDesdeBorde(rumbo: number, anguloPuntero: number): number {
    return entre(Math.round(Math.abs(difAngulo(rumbo, anguloPuntero)) * 2), FOV_MIN, FOV_MAX);
}

/** Alcance en metros por la distancia al centro: el borde del disco vale `metrosDisco`. */
export function alcanceDesdeRadio(radioPx: number, radioDiscoPx: number, metrosDisco: number): number {
    return entre(Math.round((radioPx / radioDiscoPx) * metrosDisco), ALCANCE_MIN, ALCANCE_MAX);
}

/** El punto del disco en un rumbo y a un radio. */
export function puntoEn(cx: number, cy: number, rumbo: number, r: number): [number, number] {
    const t = (rumbo * Math.PI) / 180;
    return [cx + r * Math.sin(t), cy - r * Math.cos(t)];
}

/** El camino SVG del cono: del centro, por el arco, de vuelta al centro. */
export function caminoCono(cx: number, cy: number, rumbo: number, fov: number, r: number): string {
    if (fov >= 359) return `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
    const [x1, y1] = puntoEn(cx, cy, rumbo - fov / 2, r), [x2, y2] = puntoEn(cx, cy, rumbo + fov / 2, r);
    return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${fov > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

const CARDINALES = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"] as const;
/** El punto cardinal más cercano, en castellano (O = oeste). */
export const cardinal = (rumbo: number) => CARDINALES[Math.round((((rumbo % 360) + 360) % 360) / 45) % 8];

/** Ajuste con el teclado: flechas giran (Mayús = de a 10°), + y − abren o cierran, Re/Av Pág alargan. */
export function ajusteDeTecla(tecla: string, mayus: boolean, v: { rumbo: number; fov: number; alcance: number }): { rumbo: number; fov: number; alcance: number } | null {
    const paso = mayus ? 10 : 1;
    switch (tecla) {
        case "ArrowRight": case "ArrowUp": return { ...v, rumbo: (v.rumbo + paso) % 360 };
        case "ArrowLeft": case "ArrowDown": return { ...v, rumbo: (v.rumbo - paso + 360) % 360 };
        case "+": case "=": return { ...v, fov: entre(v.fov + 5, FOV_MIN, FOV_MAX) };
        case "-": return { ...v, fov: entre(v.fov - 5, FOV_MIN, FOV_MAX) };
        case "PageUp": return { ...v, alcance: entre(v.alcance + 5, ALCANCE_MIN, ALCANCE_MAX) };
        case "PageDown": return { ...v, alcance: entre(v.alcance - 5, ALCANCE_MIN, ALCANCE_MAX) };
        default: return null;
    }
}
