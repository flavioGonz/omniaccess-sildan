"use client";

import { useEffect } from "react";
import { LATIDO_CADA_MS } from "@/lib/operadores-reglas";

/**
 * El panel abierto le dice al servidor «sigo acá» (colas de operadores, etapa 2). Va montado una vez, en la
 * alerta global, que está en todas las pantallas del panel y del monitor: un operador que trabaja desde la
 * bandeja o desde Clientes también está presente. Una pantalla de pared no tiene sesión: el servidor contesta
 * 401 y acá no pasa nada.
 */
export function useLatidoOperador() {
    useEffect(() => {
        let vivo = true;
        const latir = () => { if (vivo) fetch("/api/operador/estado", { cache: "no-store" }).catch(() => { /* sin red: el próximo latido lo intenta de nuevo; el servidor lo nota solo */ }); };
        latir();
        const iv = setInterval(latir, LATIDO_CADA_MS);
        // Al volver a la pestaña se late ya: el navegador pudo haber frenado el reloj mientras estaba atrás.
        const alVolver = () => { if (document.visibilityState === "visible") latir(); };
        document.addEventListener("visibilitychange", alVolver);
        return () => { vivo = false; clearInterval(iv); document.removeEventListener("visibilitychange", alVolver); };
    }, []);
}
