import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";
import { ConsolaAdmin } from "@/components/bandeja/ConsolaAdmin";

export const dynamic = "force-dynamic";

/**
 * Bandeja de eventos (30/12, Mauricio: «debe ser la versión admin del monitor de intrusión, un calco pero para el
 * admin»).
 *
 * Hasta acá era una pantalla aparte, escrita el 1/12, que se fue quedando atrás de la consola de /monitor/intrusion:
 * no tenía las colas de operadores completas, ni la segunda mirada, ni la disuasión como allá, y cada mejora había
 * que hacerla dos veces. Ahora es la misma pieza montada dentro del panel: lo que se mejora en una se ve en las dos.
 * La pantalla anterior queda en el historial de git (hasta el commit e070e63e).
 *
 * Quién decide: igual que en el monitor, quien tiene `intrusion.atender`. El resto mira. Lo que es sólo del
 * administrador (tomar un evento de otro, el tablero, reasignar) lo resuelve la consola con el rol de la sesión.
 */
export default async function Bandeja() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sesion: any = await getSession().catch(() => null);
    const puedeDecidir = !!sesion && permisosDeSesion(sesion).includes("intrusion.atender");
    return <ConsolaAdmin puedeDecidir={puedeDecidir} />;
}
