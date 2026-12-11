#!/usr/bin/env node
/**
 * PreToolUse (Edit/Write): archivos que no se editan desde una sesión de Claude.
 * Son los que nunca se versionan (llevan claves o estado del servidor) y los binarios de terceros.
 * Sale con 2 → la edición no ocurre y el motivo le llega a Claude.
 */
let crudo = "";
process.stdin.on("data", (d) => (crudo += d)).on("end", () => {
    let ruta = "";
    try { ruta = String(JSON.parse(crudo)?.tool_input?.file_path || ""); } catch { process.exit(0); }
    const r = ruta.replace(/\\/g, "/");
    const nombre = r.split("/").pop() || "";
    const reglas = [
        [/^\.env(\..+)?$/.test(nombre) && !/\.(example|ejemplo|sample)$/.test(nombre), "lleva las claves del servidor y no se versiona"],
        [nombre === "go2rtc.yaml", "tiene las credenciales de las cámaras; se cambia en el servidor, no en el repo"],
        [nombre === "push_subs.json" || nombre === "import_payload.json", "es estado del servidor, no código"],
        [/\/scripts\/hik-isup\/libs\//.test(r) || /\/dahua-netsdk\//.test(r), "son binarios de terceros que no se versionan"],
        [/\.(so|dll|dylib)(\.\d+)*$/.test(nombre), "es un binario"],
    ];
    const hit = reglas.find(([si]) => si);
    if (!hit) process.exit(0);
    process.stderr.write(`Edición bloqueada: «${nombre}» ${hit[1]}. Si de verdad hay que cambiarlo, pedile al usuario que lo haga o que lo autorice explícitamente.\n`);
    process.exit(2);
});
