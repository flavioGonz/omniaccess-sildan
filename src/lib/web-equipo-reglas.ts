/**
 * La web de un equipo, dentro de OmniAccess: las reglas (30/11).
 *
 * Nico: «¿podés entrar a la web de las cámaras embebiendo un Chrome y llevando la autenticación
 * automática? Así no tengo que salir de OmniAccess… quiero poder configurar sus webs en mi
 * OmniAccess». Y: «OmniAccess va a estar en la misma red a futuro, pero esto debe funcionar por VPN
 * o port forwarding».
 *
 * POR QUÉ NO ES UN IFRAME A LA CÁMARA. Medido en el lab (11 equipos): 10 prohíben mostrarse dentro
 * de otra página (X-Frame-Options), están en una red a la que el navegador no llega desde afuera, y
 * OmniAccess es HTTPS y la cámara HTTP. Entonces OmniAccess hace de intermediario: el navegador le
 * pide la web del equipo a OmniAccess, y OmniAccess la trae del equipo por donde ya le habla (la
 * misma dirección y el mismo puerto HTTP de su ficha: red local, VPN o puerto publicado).
 *
 * EL INGRESO, SIN QUE LA CLAVE LLEGUE AL NAVEGADOR. La web de Hikvision ingresa así (leído de su
 * propio código, firmware de una DS-2CD2023G2):
 *   1. GET  /ISAPI/Security/sessionLogin/capabilities?username=…  → sessionID, challenge, salt, iterations
 *   2. POST /ISAPI/Security/sessionLogin  con <password> = SHA-256 encadenado de usuario, sal, clave y desafío
 * La clave de verdad sólo hace falta para calcular ese resumen. Entonces: en el navegador la página
 * de ingreso se completa sola con el usuario del equipo y una clave DE RELLENO; el intermediario ve
 * pasar el paso 2 y le cambia el resumen por el calculado con la clave guardada. La web de la cámara
 * hace todo su recorrido normal —guarda su sesión, su cookie, su SessionTag— y no hubo que aprender
 * dónde guarda cada generación de interfaz que «está adentro».
 *
 * Lo que eso NO resuelve (y se sabe): la web de la cámara se queda con la clave de relleno, y hay
 * cosas que cifra con la clave del usuario (los campos sensibles: claves de otros usuarios, de
 * correo, de FTP) o para las que la vuelve a usar (su video en vivo). Esas partes pueden fallar.
 *
 * Puro: sin red ni base. Lo usan el intermediario (lib/web-equipo.ts) y las pruebas.
 */
import crypto from "node:crypto";

const sha256 = (t: string) => crypto.createHash("sha256").update(t, "utf8").digest("hex");

export type DesafioDeSesion = { sessionID: string; challenge: string; iterations: number; salt: string; irreversible: boolean };

/**
 * El resumen de la clave que espera el equipo. Es la función `encodePwd` de la web de la cámara,
 * renglón por renglón: con otra cosa el equipo cuenta un ingreso fallido, y a los pocos bloquea la
 * dirección de OmniAccess — que es la misma con la que le lee las matrículas.
 */
export function claveDeSesion(clave: string, usuario: string, d: Pick<DesafioDeSesion, "challenge" | "iterations" | "salt" | "irreversible">): string {
    let r: string;
    if (d.irreversible) {
        r = sha256(usuario + d.salt + clave);
        r = sha256(r + d.challenge);
        for (let i = 2; i < d.iterations; i++) r = sha256(r);
    } else {
        r = sha256(clave) + d.challenge;
        for (let i = 1; i < d.iterations; i++) r = sha256(r);
    }
    return r;
}

const entre = (xml: string, etiqueta: string): string | null => new RegExp(`<${etiqueta}(?:\\s[^>]*)?>([^<]*)</${etiqueta}>`, "i").exec(xml)?.[1]?.trim() ?? null;

/** La respuesta al paso 1. null si no trae lo que hace falta: ahí no se intenta ingresar. */
export function leerDesafio(xml: string): DesafioDeSesion | null {
    const sessionID = entre(xml, "sessionID"), challenge = entre(xml, "challenge"), salt = entre(xml, "salt");
    const iterations = Number(entre(xml, "iterations"));
    if (!sessionID || !challenge || !Number.isInteger(iterations) || iterations < 1 || iterations > 10_000) return null;
    return { sessionID, challenge, iterations, salt: salt || "", irreversible: /^true$/i.test(entre(xml, "isIrreversible") || "") };
}

/** El sessionID que nombra el cuerpo del paso 2 (para encontrar el desafío que le corresponde). */
export const sesionDelIngreso = (xml: string) => entre(xml, "sessionID");

const escaparXml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * El cuerpo del paso 2 con el usuario del equipo y el resumen de verdad. Todo lo demás (sessionID,
 * versión de sesión, isNeedSessionTag…) queda como lo armó la web de la cámara. null si el cuerpo no
 * tiene la forma esperada: no se manda nada a medias.
 */
export function reescribirIngreso(xml: string, usuario: string, resumen: string): string | null {
    if (!/<SessionLogin[\s>]/i.test(xml) || !/<password>[^<]*<\/password>/i.test(xml) || !/<userName>[^<]*<\/userName>/i.test(xml)) return null;
    return xml.replace(/<userName>[^<]*<\/userName>/i, `<userName>${escaparXml(usuario)}</userName>`).replace(/<password>[^<]*<\/password>/i, `<password>${resumen}</password>`);
}

/** ¿El equipo aceptó el ingreso? Contesta 200 también cuando rechaza: hay que mirar el cuerpo. */
export function ingresoAceptado(status: number, xml: string): boolean {
    if (status !== 200) return false;
    const valor = entre(xml, "statusValue");
    if (valor && valor !== "200") return false;
    return /<statusString>\s*OK\s*<\/statusString>/i.test(xml) || valor === "200";
}

export const ES_DESAFIO = /^\/ISAPI\/Security\/sessionLogin\/capabilities(?:\?|$)/i;
export const ES_INGRESO = /^\/ISAPI\/Security\/sessionLogin(?:\?|$)/i;

/** El pedido del paso 1 con el usuario del equipo, escriba lo que escriba quien está en el navegador. */
export function conUsuarioDelEquipo(ruta: string, usuario: string): string {
    const [camino, consulta = ""] = ruta.split("?");
    const q = new URLSearchParams(consulta);
    q.set("username", usuario);
    return `${camino}?${q.toString()}`;
}

/** Los caminos de la web de un equipo que OmniAccess reenvía. Ninguno es un camino propio de OmniAccess. */
export const RUTAS_WEB_EQUIPO = ["/doc/", "/ISAPI/", "/SDK/", "/PSIA/"];
export const esRutaDeWebEquipo = (camino: string) => RUTAS_WEB_EQUIPO.some((p) => camino.startsWith(p));
export const COOKIE_WEB_EQUIPO = "omni_web_equipo";

/**
 * Lo que se le deja hacer a la web embebida en un equipo de sólo lectura (lib/solo-lectura): mirar
 * todo, e ingresar, mantener y cerrar su sesión. Cambiar la configuración, no.
 */
const SESION = /^\/ISAPI\/Security\/(sessionLogin|sessionLogout|sessionHeartbeat|userCheck|challenge)(?:[/?]|$)/i;
export function soloMira(metodo: string, ruta: string): boolean {
    const m = metodo.toUpperCase();
    return m === "GET" || m === "HEAD" || m === "OPTIONS" || SESION.test(ruta);
}

/** Las cookies que viajan al equipo: todas menos las de OmniAccess (la sesión del panel jamás sale de acá). */
const COOKIES_PROPIAS = /^(session|guardia|omni[_-].*|pantalla.*|__next.*|next-.*)$/i;
export function cookiesParaElEquipo(cookie: string | null | undefined): string {
    return String(cookie || "").split(";").map((c) => c.trim()).filter((c) => c && !COOKIES_PROPIAS.test(c.split("=")[0].trim())).join("; ");
}

/** Los encabezados del pedido que se reenvían al equipo. El resto (los del proxy, la sesión) no. */
const DE_IDA = ["accept", "accept-language", "accept-encoding", "content-type", "if-modified-since", "if-none-match", "range", "sessiontag", "x-requested-with", "cache-control", "pragma"];
export function encabezadosDeIda(h: Record<string, string | undefined>, origenEquipo: string, referente?: string | null): Record<string, string> {
    const out: Record<string, string> = {};
    for (const k of DE_IDA) { const v = h[k]; if (v) out[k] = v; }
    // Las webs de estos equipos sirven sus guiones sólo comprimidos (sin esto contestan 404).
    if (!out["accept-encoding"]) out["accept-encoding"] = "gzip";
    const cookie = cookiesParaElEquipo(h.cookie);
    if (cookie) out.cookie = cookie;
    // Para el equipo, el pedido viene de su propia web.
    if (h.origin) out.origin = origenEquipo;
    if (referente) out.referer = origenEquipo + referente;
    return out;
}

/** Los encabezados de la respuesta que NO se devuelven: los de la conexión, y los que prohíben embeber. */
const NO_VUELVEN = new Set(["connection", "keep-alive", "transfer-encoding", "x-frame-options", "content-security-policy", "content-security-policy-report-only", "strict-transport-security", "www-authenticate", "proxy-authenticate"]);
export function encabezadosDeVuelta(h: Record<string, string | string[] | undefined>): [string, string][] {
    const out: [string, string][] = [];
    for (const [k, v] of Object.entries(h)) {
        if (v == null || NO_VUELVEN.has(k.toLowerCase())) continue;
        if (k.toLowerCase() === "set-cookie") {
            // La cookie de sesión del equipo queda bajo el dominio de OmniAccess: sin «Domain» ni «Secure» ajenos.
            for (const c of Array.isArray(v) ? v : [v]) out.push(["set-cookie", c.replace(/;\s*domain=[^;]*/gi, "").replace(/;\s*secure/gi, "")]);
            continue;
        }
        if (k.toLowerCase() === "location") { out.push(["location", String(v).replace(/^https?:\/\/[^/]+/i, "")]); continue; }
        out.push([k, Array.isArray(v) ? v.join(", ") : v]);
    }
    return out;
}

/** Las páginas de entrada: ahí se suma el guion que completa el ingreso. */
export const ES_ENTRADA = /^\/doc\/(index\.html|page\/login\.asp)(?:\?|$)/i;

/** La clave de relleno que se escribe en el navegador. No es la del equipo ni se le parece: el intermediario la reemplaza. */
export const CLAVE_DE_RELLENO = "OmniAccess-entra-por-vos-1";

/**
 * El guion que completa la página de ingreso: busca el campo de clave visible y el de texto que lo
 * precede, los llena como si alguien escribiera (las interfaces nuevas escuchan el evento, no el
 * valor) y manda Enter; si con Enter la página no mandó el ingreso, toca el botón. Nunca las dos
 * cosas: un ingreso de más es otra sesión abierta en el equipo, o un segundo intento fallido. Una
 * sola vez por carga; si la web ya está adentro, no hay campo de clave y no hace nada.
 *
 * Le va contando a la pantalla de OmniAccess que la contiene cómo va («ingresando», «adentro»,
 * «rechazado»): con eso se tapa el formulario mientras se completa solo —Nico: «queda raro cuando
 * me pide el login, se supone que lo llevamos automáticamente»— y, si el equipo rechaza la
 * credencial, se dice eso en vez de dejar a la vista un formulario que no va a andar.
 */
/** Un texto como literal de JavaScript dentro de una página: sin «<», para que nada pueda cerrar el guion antes de tiempo. */
const enGuion = (t: string) => JSON.stringify(t).replace(/</g, "\\u003c");
export function guionDeIngreso(usuario: string): string {
    return `<script>(function(){if(window.__omniIngreso)return;window.__omniIngreso=1;var U=${enGuion(usuario)},C=${enGuion(CLAVE_DE_RELLENO)},n=0,salio=0,visto=0;
function di(e,s){try{if(parent!==window)parent.postMessage({omniWebEquipo:e,status:s||0},location.origin)}catch(x){}}
function fin(st,tx){var mal=st!==200||/<statusValue>\\s*(?!200)\\d/.test(String(tx||""));di(mal?"rechazado":"adentro",st)}
var ES=/\\/ISAPI\\/Security\\/sessionLogin(\\?|$)/i,ab=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){if(String(m).toUpperCase()==="POST"&&ES.test(String(u))){salio=1;var x=this;x.addEventListener("loadend",function(){var t="";try{t=x.responseText}catch(e){}fin(x.status,t)})}return ab.apply(this,arguments)};
if(window.fetch){var f0=window.fetch;window.fetch=function(u,o){var r=f0.apply(this,arguments);if(o&&String(o.method).toUpperCase()==="POST"&&ES.test(String(u&&u.url||u))){salio=1;r.then(function(q){q.clone().text().then(function(t){fin(q.status,t)},function(){fin(q.status,"")})},function(){fin(0,"")})}return r}}
function ve(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=="hidden"}
function pon(e,v){var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");e.focus();d.set.call(e,v);["input","change","keyup"].forEach(function(t){e.dispatchEvent(new Event(t,{bubbles:true}))});e.blur()}
function tecla(e,t){e.dispatchEvent(new KeyboardEvent(t,{bubbles:true,cancelable:true,key:"Enter",code:"Enter",keyCode:13,which:13}))}
var t=setInterval(function(){if(++n>150){clearInterval(t);return}
var cs=[].slice.call(document.querySelectorAll("input")).filter(ve),i=-1;for(var k=0;k<cs.length;k++)if(cs[k].type==="password"){i=k;break}
if(i<1){if(n===50&&!visto)di("adentro",0);return}var u=null;for(var j=i-1;j>=0;j--)if(/^(text|email|)$/.test(cs[j].type)){u=cs[j];break}if(!u)return;
clearInterval(t);visto=1;di("ingresando",0);var p=cs[i];pon(u,U);pon(p,C);
setTimeout(function(){p.focus();tecla(p,"keydown");tecla(p,"keypress");tecla(p,"keyup");
setTimeout(function(){if(salio||!document.body.contains(p)||!ve(p))return;var caja=p.closest("form")||p.parentElement&&p.parentElement.parentElement&&p.parentElement.parentElement.parentElement||document.body;
var b=[].slice.call(caja.querySelectorAll("button,input[type=button],input[type=submit],.login-btn,.btn")).filter(ve)[0];if(b)b.click()},1500)},300)},200)})();</script>`;
}

/** La página con el guion adentro (antes de cerrar el cuerpo; si no lo cierra, al final). */
export function conGuion(html: string, guion: string): string {
    const i = html.search(/<\/body\s*>/i);
    return i >= 0 ? html.slice(0, i) + guion + html.slice(i) : html + guion;
}


/* ───────── Con qué se entra: los datos de acceso web de un equipo (lib/web-equipo-acceso.ts los guarda) ───────── */

/** Lo que la ficha del equipo dice, y lo propio del acceso web (lo que haya). */
export type FichaParaAcceso = { ip: string; httpPort?: number | null; username?: string | null; password?: string | null };
export type PropioDeAcceso = { puerto?: number | null; usuario?: string | null; clave?: string | null; aFicha?: boolean | null } | null | undefined;
/** Para mostrar: SIN la clave. Sólo si hay una, y de dónde sale cada dato. */
export type DatosDeAcceso = { direccion: string; puerto: number; usuario: string; hayClave: boolean; propio: { puerto: boolean; usuario: boolean; clave: boolean }; puertoFicha: number; usuarioFicha: string; aFicha: boolean };

/** Con qué entra el intermediario: lo propio del acceso web, y de la ficha lo que falte. */
export function resolverAcceso(d: FichaParaAcceso, a: PropioDeAcceso): { puerto: number; usuario: string; clave: string | null; datos: DatosDeAcceso } {
    const puertoFicha = d.httpPort || 80, usuarioFicha = d.username || "admin";
    const puerto = a?.puerto || puertoFicha, usuario = a?.usuario || usuarioFicha, clave = a?.clave || d.password || null;
    return {
        puerto, usuario, clave,
        datos: { direccion: d.ip, puerto, usuario, hayClave: !!clave, propio: { puerto: !!a?.puerto, usuario: !!a?.usuario, clave: !!a?.clave }, puertoFicha, usuarioFicha, aFicha: !!a?.aFicha },
    };
}

export type CambioDeAcceso = { puerto?: number | null; usuario?: string | null; /** Vacía o ausente: no se toca la guardada. */ clave?: string; aFicha?: boolean };

/** Lo que mandó la pantalla, validado. Tira con un texto que se entiende. */
export function leerCambio(b: unknown): CambioDeAcceso {
    const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const out: CambioDeAcceso = {};
    if ("puerto" in o) {
        if (o.puerto == null || o.puerto === "") out.puerto = null;
        else { const p = Number(o.puerto); if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error("El puerto tiene que ser un número entre 1 y 65535."); out.puerto = p; }
    }
    if ("usuario" in o) { const u = String(o.usuario ?? "").trim(); if (u.length > 64) throw new Error("El usuario es demasiado largo."); out.usuario = u || null; }
    if (typeof o.clave === "string" && o.clave !== "") { if (o.clave.length > 128) throw new Error("La clave es demasiado larga."); out.clave = o.clave; }
    if (typeof o.aFicha === "boolean") out.aFicha = o.aFicha;
    return out;
}

/** Qué se guarda como propio del acceso web. Lo que coincide con la ficha no se duplica: queda «el de la ficha» (null). */
export function loPropio(d: Pick<FichaParaAcceso, "httpPort" | "username">, c: CambioDeAcceso): { puerto?: number | null; usuario?: string | null; clave?: string; aFicha?: boolean } {
    const data: { puerto?: number | null; usuario?: string | null; clave?: string; aFicha?: boolean } = {};
    if (c.puerto !== undefined) data.puerto = c.puerto === (d.httpPort || 80) ? null : c.puerto;
    if (c.usuario !== undefined) data.usuario = c.usuario === (d.username || "admin") ? null : c.usuario;
    if (c.clave) data.clave = c.clave;
    if (c.aFicha !== undefined) data.aFicha = c.aFicha;
    return data;
}

/** Lo que pasa a la ficha cuando el equipo aceptó el ingreso y se había pedido. null: no se pidió. */
export function paraLaFicha(a: PropioDeAcceso): { username?: string; password?: string; httpPort?: number } | null {
    if (!a?.aFicha) return null;
    const data: { username?: string; password?: string; httpPort?: number } = {};
    if (a.usuario) data.username = a.usuario;
    if (a.clave) data.password = a.clave;
    if (a.puerto) data.httpPort = a.puerto;
    return data;
}
