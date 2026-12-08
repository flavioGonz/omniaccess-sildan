/**
 * Un documento por driver (1/12, Mauricio), generado del catálogo (src/lib/drivers/catalogo.ts) y del
 * código de cada driver, para que no diga nada que el catálogo no diga. Dahua tiene el suyo, escrito
 * a mano, y no se toca: es dahua-base.pdf más el anexo de altavoces (dahua-altavoces.html), que se
 * unen con anexos.sh (que también le agrega a Hikvision su anexo de ISUP: ver ahí).
 *
 * Uso, desde una carpeta de trabajo con las fuentes Outfit-Regular/600/800.ttf al lado:
 *   node <repo>/scripts/docs-drivers/gen.js <repo>
 * Deja <marca>.pdf en esa carpeta: se copian a public/drivers/docs/ y se anota cada uno en el
 * catálogo (campo `documento`, con sus páginas). Necesita google-chrome.
 */
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const repo = process.argv[2];
const ts = require(path.join(repo, "node_modules/typescript"));
const src = fs.readFileSync(path.join(repo, "src/lib/drivers/catalogo.ts"), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: "commonjs", target: "es2020" } }).outputText;
const m = { exports: {} }; new Function("module", "exports", "require", js)(m, m.exports, require);
const { SOPORTE, QUE_ES, NECESITA, evaluar } = m.exports;

const METODOS = [
  ["addPlateToCamera", "Cargar una matrícula en la cámara"], ["removePlateFromCamera", "Sacar una matrícula de la cámara"], ["getPlates", "Leer las matrículas cargadas"], ["clearWhiteList", "Vaciar la lista de matrículas"],
  ["syncUserWithFace", "Cargar el rostro de una persona"], ["getFacesFromCamera", "Leer los rostros cargados"], ["getFaceImage", "Traer la foto de un rostro"], ["deleteFace", "Borrar un rostro"],
  ["syncRfKey", "Cargar una tarjeta o llavero"], ["deleteRfKey", "Borrar una tarjeta o llavero"], ["upsertCredential", "Cargar una credencial (genérico)"], ["deleteCredential", "Borrar una credencial (genérico)"],
  ["triggerRelay", "Abrir la puerta o barrera"], ["getDoorlog", "Leer el registro de accesos"], ["getCalllog", "Leer el registro de llamadas"],
  ["getDeviceStats", "Contar rostros y tarjetas cargados"], ["listarCuentas", "Leer las cuentas locales del equipo"], ["listarSesiones", "Ver quién está conectado al equipo"],
];
const ARCHIVO = { HIKVISION: "HikvisionDriver", AKUVOX: "AkuvoxDriver", GRANDSTREAM: "GrandstreamDriver", BOSCH: "BoschDriver", AVICAM: "AvicamDriver", DAHUA: "DahuaDriver", INTELBRAS: "IntelbrasDriver", MILESIGHT: "MilesightDriver", UNIFI: "UnifiDriver", UNIVIEW: "UniviewDriver", ZKTECO: "ZKTecoDriver" };

/** «escrito» si el método tiene cuerpo con instrucciones; «vacío» si sólo comentarios, un return o un throw; «no» si no está. */
function estadoMetodo(codigo, nombre) {
  const re = new RegExp("(?:async\\s+)?" + nombre + "\\s*\\([^)]*\\)\\s*(?::\\s*[^{]+)?\\{");
  const mm = re.exec(codigo); if (!mm) return "no";
  let i = mm.index + mm[0].length, n = 1, j = i;
  for (; j < codigo.length && n > 0; j++) { if (codigo[j] === "{") n++; else if (codigo[j] === "}") n--; }
  const cuerpo = codigo.slice(i, j - 1).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").trim();
  if (!cuerpo) return "vacio";
  if (/^(return\s*(\[\]|null|false|true|\{[^}]*\}|undefined)?;?|throw new Error\([^)]*\);?|console\.\w+\([^)]*\);?)$/.test(cuerpo)) return "vacio";
  return "escrito";
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const TIPOS = { LPR_CAMERA: "Cámara lectora de matrículas", LPR_INTERIOR: "Cámara interior de seguimiento", NVR: "Grabador (NVR)", FACE_TERMINAL: "Terminal de rostro", ACCESS_CONTROL: "Control de acceso (tarjetas)", DOOR_INTERCOM: "Portero", QUEUE_COUNTER: "Contador de filas / aforo", GPS: "Rastreador GPS" };
const ESTADO = { andando: ["si", "Andando"], parcial: ["pa", "Parcial"], "sin hacer": ["no", "Sin hacer"] };
const logo = (w, c) => `<svg width="${w}" height="${w}" viewBox="0 0 64 64" fill="none"><path d="M6 20V10a4 4 0 0 1 4-4h10M44 6h10a4 4 0 0 1 4 4v10M58 44v10a4 4 0 0 1-4 4H44M20 58H10a4 4 0 0 1-4-4V44" stroke="${c}" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="32" r="14" stroke="${c}" stroke-width="5"/><circle cx="32" cy="32" r="4.5" fill="${c}"/></svg>`;
const css = fs.readFileSync(path.join(__dirname, "estilo.css"), "utf8");
const HOY = "1 de diciembre de 2026";
const salida = [];

for (const s of SOPORTE) {
  if (s.marca === "DAHUA") continue;                         // tiene su documento escrito a mano
  const corto = s.rotulo.replace(/ — sin probar con un equipo$/, "");
  const [chipE, rotE] = ESTADO[s.estado];
  const caps = Object.keys(QUE_ES);
  const arch = ARCHIVO[s.marca]; const codigo = arch ? fs.readFileSync(path.join(repo, "src/lib/drivers", arch + ".ts"), "utf8") : null;
  const met = codigo ? METODOS.map(([n, q]) => [n, q, estadoMetodo(codigo, n)]) : null;
  const escritos = met ? met.filter((x) => x[2] === "escrito").length : 0;
  const tipos = Object.keys(NECESITA).map((t) => [t, evaluar(s.marca, t)]);
  const sirven = tipos.filter(([, v]) => v.sirve).length;
  let n = 0; const num = () => String(++n).padStart(2, "0");
  const esProtocolo = ["PARADOX", "GT06", "TELTONIKA", "TOPFLY"].includes(s.marca);
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>OmniAccess · Driver ${esc(corto)}</title><style>${css}
.tapa h1{font-size:${corto.length > 26 ? 30 : 40}pt}</style></head><body>
<div class="tapa"><div class="fondo">${logo(870, "#fff")}</div>
<div class="marca">${logo(34, "#fff")} OmniAccess</div>
<div class="cej">Drivers &amp; protocolos · ${esc(s.marca === "GENERICA" ? "Genérica" : corto.split(" ·")[0])}</div>
<h1>Driver<br><em>${esc(corto)}</em></h1>
<p>Qué podemos hacer con ${esProtocolo ? "este protocolo" : "esta marca"} y qué no, por dónde llegan sus eventos y para qué clase de equipo sirve.</p>
<div class="pie"><div><b>Estado</b>${rotE}</div><div><b>Capacidades probadas</b>${s.hace.length} de ${caps.length}</div><div><b>Estado al</b>${HOY}</div></div></div>

<section><h2><span class="n">${num()}</span>Resumen</h2>
<p><span class="chip ${chipE}">${rotE}</span></p>
<p>${esc(s.nota)}</p>
<div class="kpis"><div class="kpi"><b>${s.hace.length}</b><span>capacidades probadas contra un equipo</span></div><div class="kpi"><b>${sirven}</b><span>clases de equipo para las que sirve</span></div><div class="kpi"><b>${codigo ? escritos : "—"}</b><span>${codigo ? "operaciones escritas en el driver" : "no tiene driver de operaciones"}</span></div><div class="kpi"><b>${s.hook ? "Sí" : "No"}</b><span>avisa solo sus eventos</span></div></div>
${s.estado === "sin hacer" ? `<div class="nota av"><b>No lo des de alta esperando que funcione.</b> OmniAccess acepta el equipo, pero no le va a mandar nada. Si sólo hace falta su video, cargalo como <b>Genérica · RTSP</b>.</div>` : ""}
</section>

<section><h2><span class="n">${num()}</span>Qué hace y qué no</h2>
<p>«Sí» es lo que se probó y funciona contra equipos reales. Lo demás no está hecho o no se probó: el sistema avisa en vez de simular que lo hizo.</p>
<table><tr><th>Capacidad</th><th style="width:22mm">¿Lo hace?</th></tr>
${caps.map((c) => `<tr><td style="font-weight:400">${esc(QUE_ES[c])}</td><td>${s.hace.includes(c) ? '<span class="chip si">Sí</span>' : '<span class="chip no">No</span>'}</td></tr>`).join("\n")}
</table></section>

<section><h2><span class="n">${num()}</span>Por dónde llegan sus eventos</h2>
${s.hook ? `<p>El equipo avisa solo. Lo que hay que cargarle para que sus eventos lleguen a OmniAccess:</p>
<table><tr><th style="width:38mm">Dato</th><th>Valor</th></tr><tr><td>Punto de entrada</td><td><code>${esc(s.hook.ruta)}</code></td></tr><tr><td>Dónde se configura</td><td>${esc(s.hook.como)}</td></tr></table>
${/^POST/.test(s.hook.ruta) ? `<p>La dirección completa es la de la instancia más esa ruta, por ejemplo <code>https://&lt;instancia&gt;${esc(s.hook.ruta.replace(/^POST /, ""))}</code>. El equipo tiene que poder llegar a OmniAccess por la red.</p>` : `<p>No es HTTP: es un puerto que OmniAccess deja escuchando. Hay que reenviarlo en el router hacia el servidor.</p>`}`
  : `<p>${s.estado === "sin hacer" ? "No hay integración de eventos para esta marca." : s.marca === "GENERICA" ? "No avisa nada: OmniAccess sólo le pide el video por RTSP. Los eventos, si hacen falta, los produce OmniAccess mirando ese video." : "Este equipo no avisa solo: es OmniAccess el que le pregunta."}</p>`}
</section>

<section><h2><span class="n">${num()}</span>Para qué clase de equipo sirve</h2>
<p>Al dar de alta un equipo se elige su clase. Cada clase necesita una capacidad para servir de algo; esto es lo que resulta con ${esProtocolo ? "este protocolo" : "esta marca"}.</p>
<table><tr><th>Clase de equipo</th><th>Necesita</th><th style="width:26mm">¿Sirve?</th></tr>
${tipos.map(([t, v]) => `<tr><td>${TIPOS[t]}</td><td style="font-weight:400">${esc(NECESITA[t].map((c) => QUE_ES[c]).join("; "))}</td><td>${v.sirve ? '<span class="chip si">Sirve</span>' : '<span class="chip no">No sirve</span>'}</td></tr>`).join("\n")}
</table></section>

${met ? `<section><h2><span class="n">${num()}</span>Lo que el driver tiene escrito</h2>
<p>Leído del código del driver (<code>${arch}.ts</code>) el ${HOY}. <b>«Escrito» no es «probado»</b>: dice que la operación tiene instrucciones, no que se haya verificado contra un equipo. Lo probado es la tabla de arriba.</p>
<table><tr><th>Operación</th><th style="width:30mm">En el código</th></tr>
${met.map(([nm, q, e]) => `<tr><td style="font-weight:400">${q} <span style="color:var(--gris);font-size:7.6pt">· ${nm}</span></td><td>${e === "escrito" ? '<span class="chip si">Escrito</span>' : e === "vacio" ? '<span class="chip pa">Vacío</span>' : '<span class="chip nd">No lo tiene</span>'}</td></tr>`).join("\n")}
</table>
<p style="font-size:8.4pt;color:var(--gris)">«Vacío»: la operación existe pero no hace nada; OmniAccess no le manda nada al equipo. «No lo tiene»: el driver no declara esa operación.</p></section>` : ""}

<section><h2><span class="n">${num()}</span>Cómo darlo de alta</h2>
${esProtocolo ? `<ol class="pasos"><li>Configurar el equipo para que apunte a OmniAccess, con los datos de «Por dónde llegan sus eventos».</li><li>Reenviar el puerto en el router hacia el servidor de OmniAccess.</li><li>Esperar a que el equipo se conecte: aparece solo en Dispositivos la primera vez.</li><li>Darlo de alta desde ahí, con su nombre y su área.</li></ol>`
  : `<ol class="pasos"><li>En <b>Dispositivos</b>, agregar un equipo y elegir la marca <b>${esc(corto)}</b> y su clase. Si la clase no sirve con esta marca, el formulario lo avisa antes de guardar.</li><li>Cargar dirección, usuario y contraseña del equipo${s.marca === "GENERICA" ? " (o la dirección RTSP)" : ""}, y usar <b>Probar</b> antes de guardar.</li>${s.hook ? "<li>En el equipo, cargar el punto de entrada de eventos de la sección anterior.</li>" : ""}<li>Verificar en la ficha del equipo que figure en línea y, si avisa eventos, provocar uno de prueba.</li></ol>`}
<div class="cierre"><span>OmniAccess · Drivers &amp; protocolos · ${esc(corto)}</span><span>Generado del catálogo de drivers · ${HOY}</span></div>
</section></body></html>`;
  const base = s.marca.toLowerCase();
  fs.writeFileSync(`${base}.html`, html);
  execFileSync("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${base}.pdf`, `file://${process.cwd()}/${base}.html`], { stdio: "ignore" });
  salida.push({ marca: s.marca, titulo: `Driver ${corto}`, archivo: `${base}.pdf` });
}
fs.writeFileSync("salida.json", JSON.stringify(salida, null, 1));
console.log(salida.length, "documentos");
