import fs from "fs";
import os from "os";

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

const CG = "/sys/fs/cgroup";
const leer = (f: string): string | null => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };

function nucleos(): number {
    const m = /^(\d+)\s+(\d+)/.exec(leer(`${CG}/cpu.max`) || "");
    if (m && Number(m[2]) > 0) return Math.max(1, Math.round((Number(m[1]) / Number(m[2])) * 100) / 100);
    return os.cpus().length || 1;
}
const usadoUs = (): number | null => { const m = /usage_usec (\d+)/.exec(leer(`${CG}/cpu.stat`) || ""); return m ? Number(m[1]) : null; };

let anterior: { us: number; t: number } | null = null;
let ultima: { v: CpuAhora; t: number } | null = null;

export function cpuAhora(): CpuAhora {
    // Varias pantallas abiertas comparten la lectura: el uso es «desde la anterior», y con lecturas
    // muy pegadas el número salta. Se recalcula a lo sumo una vez por segundo.
    if (ultima && Date.now() - ultima.t < 1000) return ultima.v;
    const n = nucleos(), us = usadoUs(), t = Date.now();
    let uso: number | null = null;
    if (us != null && anterior && t > anterior.t) uso = Math.max(0, Math.min(100, Math.round(((us - anterior.us) / 1000 / (t - anterior.t) / n) * 1000) / 10));
    if (us != null) anterior = { us, t };

    const p = /some avg10=([\d.]+)/.exec(leer(`${CG}/cpu.pressure`) || "");
    const actual = Number(leer(`${CG}/memory.current`) || NaN), tope = (leer(`${CG}/memory.max`) || "").trim();
    const cache = Number(/^inactive_file (\d+)/m.exec(leer(`${CG}/memory.stat`) || "")?.[1] || 0);
    const memTotal = /^\d+$/.test(tope) ? Number(tope) : os.totalmem();
    const v: CpuAhora = {
        uso, nucleos: n, espera: p ? Math.round(Number(p[1]) * 10) / 10 : null,
        memUsada: Number.isFinite(actual) ? Math.max(0, Math.round((actual - cache) / 1048576)) : null,
        memTotal: Number.isFinite(memTotal) ? Math.round(memTotal / 1048576) : null,
    };
    ultima = { v, t };
    return v;
}
