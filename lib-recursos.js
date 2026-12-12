/**
 * La CPU y la memoria de ESTE servidor, leídas del grupo de control del contenedor (cgroup v2), que es
 * lo que de verdad tiene asignado: el `uptime` de adentro de un contenedor muestra la carga del NODO.
 *
 * Un solo archivo para los dos que lo usan (12/12): la web (src/lib/cpu-ahora.ts, lo de «ahora») y el
 * vigía, que desde ese día GUARDA una muestra cada medio minuto para que Salud del equipo tenga
 * historia —Mauricio: «parece que no guarda retención del monitoreo del hard, sólo en vivo»—. En SST
 * no corre el entrenador, que era el único que escribía la telemetría.
 *
 *   uso     → % de los núcleos asignados que se usó desde la lectura anterior de ese medidor
 *   espera  → % del tiempo, en los últimos 10 s, en que algo estuvo esperando CPU (presión)
 *   memoria → usada (sin la caché de archivos) y total asignada, en MB
 * Lo que no se puede leer queda en null.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const CG = "/sys/fs/cgroup";
const leer = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };

function nucleos() {
    const m = /^(\d+)\s+(\d+)/.exec(leer(`${CG}/cpu.max`) || "");
    if (m && Number(m[2]) > 0) return Math.max(1, Math.round((Number(m[1]) / Number(m[2])) * 100) / 100);
    return os.cpus().length || 1;
}
const usadoUs = () => { const m = /usage_usec (\d+)/.exec(leer(`${CG}/cpu.stat`) || ""); return m ? Number(m[1]) : null; };

/** Un medidor con su propia «lectura anterior»: el uso es entre dos lecturas del MISMO medidor. */
function medidor() {
    let anterior = null;
    return function medir() {
        const n = nucleos(), us = usadoUs(), t = Date.now();
        let uso = null;
        if (us != null && anterior && t > anterior.t) uso = Math.max(0, Math.min(100, Math.round(((us - anterior.us) / 1000 / (t - anterior.t) / n) * 1000) / 10));
        if (us != null) anterior = { us, t };
        const p = /some avg10=([\d.]+)/.exec(leer(`${CG}/cpu.pressure`) || "");
        const actual = Number(leer(`${CG}/memory.current`) || NaN), tope = (leer(`${CG}/memory.max`) || "").trim();
        const cache = Number((/^inactive_file (\d+)/m.exec(leer(`${CG}/memory.stat`) || "") || [])[1] || 0);
        const memTotal = /^\d+$/.test(tope) ? Number(tope) : os.totalmem();
        return {
            uso, nucleos: n, espera: p ? Math.round(Number(p[1]) * 10) / 10 : null,
            memUsada: Number.isFinite(actual) ? Math.max(0, Math.round((actual - cache) / 1048576)) : null,
            memTotal: Number.isFinite(memTotal) ? Math.round(memTotal / 1048576) : null,
        };
    };
}

/** La temperatura del procesador (sensor coretemp del nodo, si el contenedor lo ve). */
function temperatura() {
    try {
        for (const h of fs.readdirSync("/sys/class/hwmon")) {
            const dir = path.join("/sys/class/hwmon", h);
            if (fs.readFileSync(path.join(dir, "name"), "utf8").trim() !== "coretemp") continue;
            let paquete = null, maxNucleo = null;
            for (const f of fs.readdirSync(dir)) {
                const m = /^temp(\d+)_input$/.exec(f); if (!m) continue;
                const c = Number(fs.readFileSync(path.join(dir, f), "utf8")) / 1000;
                let rotulo = ""; try { rotulo = fs.readFileSync(path.join(dir, `temp${m[1]}_label`), "utf8").trim(); } catch { }
                if (/package/i.test(rotulo)) paquete = c; else maxNucleo = Math.max(maxNucleo == null ? 0 : maxNucleo, c);
            }
            return paquete != null ? paquete : maxNucleo;
        }
    } catch { }
    return null;
}

/** Dónde se guarda la historia: la misma carpeta de telemetría que lee /api/vision/entrenar/salud. */
const dirHistoria = () => process.env.ENTRENADOR_TELEMETRIA || path.join(path.dirname(path.resolve(process.env.ENTRENADOR_TRABAJO || path.join(process.cwd(), "entrenamientos"))), "telemetria");
const RETENCION_DIAS = 30;

/** Agrega una muestra al archivo del día y, una vez por día, borra los de más de RETENCION_DIAS. */
let podadoEl = "";
function guardarMuestra(m) {
    try {
        const dir = dirHistoria(); fs.mkdirSync(dir, { recursive: true });
        const dia = m.ts.slice(0, 10);
        fs.appendFileSync(path.join(dir, `${dia}.jsonl`), JSON.stringify(m) + "\n");
        if (podadoEl !== dia) {
            podadoEl = dia;
            const limite = new Date(Date.now() - RETENCION_DIAS * 86_400_000).toISOString().slice(0, 10);
            for (const n of fs.readdirSync(dir)) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n) && n.slice(0, 10) < limite) fs.rmSync(path.join(dir, n), { force: true });
        }
        return true;
    } catch { return false; }
}

module.exports = { medidor, temperatura, nucleos, dirHistoria, guardarMuestra, RETENCION_DIAS };
