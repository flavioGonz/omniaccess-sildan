#!/usr/bin/env node
/**
 * PostToolUse (Edit/Write): que lo recién escrito al menos se pueda leer.
 *  · .js/.mjs/.cjs → `node --check` (los procesos sueltos: registros, workers, vigía — no pasan por tsc).
 *  · .sh → `sh -n`.   · .py → se compila sin ejecutar.   · .json → se parsea.
 *  · .ts/.tsx → no se revisa acá (tsc tarda): se deja una marca y lo revisa tipos.js al terminar el turno.
 * Sale con 2 → el error le llega a Claude, que lo arregla antes de seguir.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
let crudo = "";
process.stdin.on("data", (d) => (crudo += d)).on("end", () => {
    let ruta = "";
    try { ruta = String(JSON.parse(crudo)?.tool_input?.file_path || ""); } catch { process.exit(0); }
    if (!ruta || !fs.existsSync(ruta) || /node_modules|\/\.next/.test(ruta)) process.exit(0);
    const ext = path.extname(ruta).toLowerCase();
    const raiz = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const fallo = (que, r) => { process.stderr.write(`${que} en ${path.relative(raiz, ruta)}:\n${String(r.stderr || r.stdout || "").trim().slice(0, 1500)}\n`); process.exit(2); };
    if (ext === ".ts" || ext === ".tsx") {
        try { fs.writeFileSync(path.join(raiz, ".claude", ".tipos-pendiente"), new Date().toISOString()); } catch { }
        process.exit(0);
    }
    if ([".js", ".mjs", ".cjs"].includes(ext)) {
        const r = spawnSync(process.execPath, ["--check", ruta], { encoding: "utf8", timeout: 20000 });
        if (r.status) fallo("Error de sintaxis", r);
    } else if (ext === ".sh") {
        const r = spawnSync("sh", ["-n", ruta], { encoding: "utf8", timeout: 10000 });
        if (r.status) fallo("Error de sintaxis de shell", r);
    } else if (ext === ".py") {
        const r = spawnSync("python3", ["-c", "import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read(), sys.argv[1])", ruta], { encoding: "utf8", timeout: 20000 });
        if (r.status && !r.error) fallo("Error de sintaxis de Python", r);
    } else if (ext === ".json" && !/tsconfig|jsconfig|\.vscode/.test(ruta)) {
        try { JSON.parse(fs.readFileSync(ruta, "utf8")); } catch (e) { fallo("JSON inválido", { stderr: e.message }); }
    }
    process.exit(0);
});
