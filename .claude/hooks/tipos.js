#!/usr/bin/env node
/**
 * Stop: si en el turno se tocó algún .ts/.tsx (marca de revisar.js), corre `tsc --noEmit` UNA vez.
 * Con errores sale con 2 y Claude sigue trabajando hasta dejarlo limpio — una vez sola por turno
 * (stop_hook_active), para no quedar en un ciclo. Sin node_modules no hay con qué revisar: se calla.
 * Evita lo caro: llegar al servidor con un error de tipos son 6–8 minutos de compilación tirados.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
let crudo = "";
process.stdin.on("data", (d) => (crudo += d)).on("end", () => {
    const raiz = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const marca = path.join(raiz, ".claude", ".tipos-pendiente");
    if (!fs.existsSync(marca)) process.exit(0);
    let yaInsistio = false;
    try { yaInsistio = !!JSON.parse(crudo)?.stop_hook_active; } catch { }
    const tsc = path.join(raiz, "node_modules", "typescript", "bin", "tsc");
    if (!fs.existsSync(tsc)) process.exit(0);
    const r = spawnSync(process.execPath, [tsc, "--noEmit", "-p", raiz], { cwd: raiz, encoding: "utf8", timeout: 170000 });
    if (r.error) process.exit(0);
    if (!r.status) { try { fs.unlinkSync(marca); } catch { } process.exit(0); }
    if (yaInsistio) process.exit(0);
    const lineas = String(r.stdout || "").trim().split("\n");
    process.stderr.write(`tsc encontró errores de tipos (${lineas.filter((l) => /error TS/.test(l)).length}). Arreglalos antes de terminar:\n${lineas.slice(0, 25).join("\n")}\n`);
    process.exit(2);
});
