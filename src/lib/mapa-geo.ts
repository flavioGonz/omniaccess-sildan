/**
 * Cuentas de geografía del mapa del barrio (14/12): rumbo entre dos puntos y punto a cierta
 * distancia en un rumbo. Estaban sueltas en BarrioMap; salen acá para que las cámaras sueltas y
 * las instaladas en un poste apunten con la misma cuenta, y para poder probarlas.
 */
import { useCallback, useState } from "react";

export type LL = [number, number];

/** Rumbo de a hacia b, en grados de 0 a 360 (0 = norte, sentido horario). */
export function bearingOf(a: LL, b: LL): number {
    const p1 = (a[0] * Math.PI) / 180, p2 = (b[0] * Math.PI) / 180, dl = ((b[1] - a[1]) * Math.PI) / 180;
    const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** El punto a `meters` de (lat, lng) en el rumbo dado. */
export function destPoint(lat: number, lng: number, bearingDeg: number, meters: number): LL {
    const R = 6371000; const br = (bearingDeg * Math.PI) / 180; const lat1 = (lat * Math.PI) / 180; const lng1 = (lng * Math.PI) / 180; const dR = meters / R;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dR) + Math.cos(lat1) * Math.sin(dR) * Math.cos(br));
    const lng2 = lng1 + Math.atan2(Math.sin(br) * Math.sin(dR) * Math.cos(lat1), Math.cos(dR) - Math.sin(lat1) * Math.sin(lat2));
    return [(lat2 * 180) / Math.PI, (lng2 * 180) / Math.PI];
}

/**
 * Apuntar arrastrando: mientras se arrastra, el rumbo «en vista previa» de UNA cámara (el cono
 * gira con el dedo); al soltar, el rumbo final redondeado. Guardarlo lo decide quien lo usa.
 * La vista previa es por id: con varias cámaras en un poste, sólo gira la que se arrastra.
 */
export function useApuntar() {
    const [previa, setPrevia] = useState<{ id: string; deg: number } | null>(null);
    const mover = useCallback((id: string, desde: LL, hacia: LL) => setPrevia({ id, deg: Math.round(bearingOf(desde, hacia)) % 360 }), []);
    const soltar = useCallback((desde: LL, hacia: LL) => { setPrevia(null); return Math.round(bearingOf(desde, hacia)) % 360; }, []);
    const rumboDe = useCallback((id: string, guardado: number | null | undefined) => (previa && previa.id === id ? previa.deg : guardado ?? null), [previa]);
    return { previa, mover, soltar, rumboDe };
}
