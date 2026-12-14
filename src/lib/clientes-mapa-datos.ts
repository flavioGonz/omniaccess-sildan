import { clientesDeLaBandeja } from "@/lib/bandeja";
import { listarAlarmas } from "@/lib/alarmas";
import { clientesEnMapa, conActividad, type ClienteEnMapa } from "@/lib/clientes-mapa";

/**
 * Los clientes con punto y cómo vienen sus eventos, para el mapa del panel y el de la pared (los dos leen de
 * acá). Si las alarmas no se pudieron leer, los clientes salen igual pero SIN los contadores: el pin queda
 * en calma por no saber, no por estar tranquilo, y la ficha lo dice.
 */
export async function clientesDelMapa(): Promise<ClienteEnMapa[]> {
    const { guardados, clienteDe } = await clientesDeLaBandeja();
    const base = clientesEnMapa(guardados);
    if (!base.length) return base;
    const alarmas = await listarAlarmas(24).catch((e) => { console.error("[mapa] eventos de los clientes:", e?.message || e); return null; });
    if (!alarmas) return base;
    return conActividad(base, clienteDe, alarmas);
}
