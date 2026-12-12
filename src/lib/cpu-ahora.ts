
/**
 * La CPU y la memoria de ESTE servidor, ahora (11/12, Mauricio: «cuando no hay GPU, esta sección debe
 * tener los datos de consumo y CPU, igual que el monitor del sidebar»). En SST no hay placa de video:
 * todo corre en CPU, y lo que hay que mirar es eso.
 *
 * Se lee del grupo de control del contenedor (cgroup v2), que es lo que de verdad tiene asignado: el
 * `uptime` de adentro de un contenedor muestra la carga del NODO entero, no la propia.
 *   uso     → % de los núcleos asignados que se usó desde la lectura anterior (100 = todos llenos)
 *   espera  → % del tiempo, en los últimos 10 s, en que algo estuvo esperando CPU (presión). Es el
 *             número que dice «falta CPU» antes de que el uso llegue a 100.
 *   memoria → usada (sin contar la caché de archivos, que se libera sola) y total asignada
 * Lo que no se puede leer queda en null: la pantalla lo muestra como «—», no como cero.
 */
export type CpuAhora = { uso: number | null; nucleos: number; espera: number | null; memUsada: number | null; memTotal: number | null };

// La lectura vive en lib-recursos.js, que también usa el vigía para guardar la historia: una sola versión.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const medir: () => CpuAhora = require("../../lib-recursos.js").medidor();
let ultima: { v: CpuAhora; t: number } | null = null;

export function cpuAhora(): CpuAhora {
    // Varias pantallas abiertas comparten la lectura: el uso es «desde la anterior», y con lecturas
    // muy pegadas el número salta. Se recalcula a lo sumo una vez por segundo.
    if (ultima && Date.now() - ultima.t < 1000) return ultima.v;
    const v = medir();
    ultima = { v, t: Date.now() };
    return v;
}
