/**
 * Escribe el anexo «Registro de cambios» de cada marca a partir de src/lib/drivers/cambios.json, que es la única
 * fuente: el mismo archivo alimenta el cajón del driver en el panel. Así el PDF y la pantalla no pueden decir cosas
 * distintas (29/12, Mauricio: «changelog del driver y su doc actualizada»).
 * Uso: node scripts/docs-drivers/cambios.js <carpeta de salida>   → <marca>-cambios.html por cada marca.
 */
const fs = require("fs"), path = require("path");
const salida = process.argv[2]; if (!salida) { console.error("Falta la carpeta de salida"); process.exit(1); }
const cambios = JSON.parse(fs.readFileSync(path.join(__dirname, "../../src/lib/drivers/cambios.json"), "utf8"));
const ROTULO = { DAHUA: "Dahua", HIKVISION: "Hikvision" };
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
for (const [marca, lista] of Object.entries(cambios)) {
    const r = ROTULO[marca] || marca, n = marca.toLowerCase();
    const filas = lista.map((c) => `<tr><td style="white-space:nowrap">${esc(c.version)}</td><td style="white-space:nowrap;font-weight:400">${esc(c.fecha)}</td><td style="font-weight:400"><ul style="margin:0;padding-left:14px">${c.que.map((q) => `<li>${esc(q)}</li>`).join("")}</ul></td></tr>`).join("\n");
    fs.writeFileSync(path.join(salida, `${n}-cambios.html`), `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>OmniAccess · Driver ${r} · Registro de cambios</title>
<link rel="stylesheet" href="estilo.css">
<style>@page :first{margin:15mm 17mm 14mm 17mm}.cej2{font-size:8pt;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--accion);margin:0 0 3mm}tr{break-inside:avoid}</style></head><body>
<section>
<p class="cej2">Versión ${esc(lista[0].version)} · ${esc(lista[0].fecha)}</p>
<h2><span class="n">RC</span>Registro de cambios del driver</h2>
<p>Qué cambió en cada versión del driver ${r} y qué se aprendió de la marca. Lo más nuevo, arriba. Este documento corresponde a la versión <b>${esc(lista[0].version)}</b>.</p>
<table><thead><tr><th>Versión</th><th>Fecha</th><th>Qué cambió</th></tr></thead><tbody>
${filas}
</tbody></table>
<div class="cierre"><span>OmniAccess · Drivers &amp; protocolos · ${r} · Registro de cambios</span><span>Versión ${esc(lista[0].version)}</span></div>
</section></body></html>`);
}
