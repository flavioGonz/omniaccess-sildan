"use client";

import { useEffect, useState } from "react";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";

/**
 * Los permisos de quien está mirando, para que una pantalla no ofrezca lo que el servidor va a
 * rechazar (2/12). Nico: «recordá que tenemos usuarios con roles y permisos; todas las
 * integraciones deben contemplar esto, cada sección nueva».
 *
 * El servidor ya corta: cada acción y cada ruta están clasificadas (lib/permisos-acciones,
 * lib/permisos-api) y hay pruebas que no dejan pasar una sin clasificar. Lo que faltaba era el otro
 * lado: varias pantallas mostraban el botón igual, y quien no tenía el permiso se enteraba recién al
 * apretarlo, con un error. La regla para toda sección nueva:
 *
 *   1. Clasificar la acción o la ruta (eso lo exigen las pruebas).
 *   2. En la pantalla, con este hook: lo que no puede hacer no se le ofrece, o se le muestra
 *      apagado diciendo qué permiso hace falta. Mirar y cambiar son permisos distintos.
 *
 * Por qué no `useSessionRole`: ése pide la sesión una vez por cada componente que lo usa. Sirve en
 * una página; en un botón que se repite en cada fila de una tabla serían cien pedidos. Acá la
 * sesión se pide UNA vez y la comparten todos (se vuelve a pedir pasado un minuto, por si a alguien
 * le cambiaron el rol con el panel abierto).
 *
 * Esto es comodidad, no seguridad: esconder un botón no protege nada. Lo que protege es el servidor.
 */
const VIGENCIA_MS = 60_000;
let guardado: { al: number; pedido: Promise<string[]> } | null = null;

function pedir(): Promise<string[]> {
    if (guardado && Date.now() - guardado.al < VIGENCIA_MS) return guardado.pedido;
    const pedido = getSession().then((s) => (s ? permisosDeSesion(s as never) : [])).catch(() => { guardado = null; return [] as string[]; });
    guardado = { al: Date.now(), pedido };
    return pedido;
}

export function usePermisos() {
    const [claves, setClaves] = useState<string[] | null>(null);
    useEffect(() => { let vivo = true; pedir().then((c) => { if (vivo) setClaves(c); }); return () => { vivo = false; }; }, []);
    return {
        /** false mientras se pregunta: hasta saber, no se ofrece ni se niega nada. */
        listo: claves !== null,
        /** Tiene alguno de esos permisos (las rutas suelen aceptar más de uno). */
        tiene: (...alguna: string[]) => !!claves && alguna.some((c) => claves.includes(c)),
    };
}
