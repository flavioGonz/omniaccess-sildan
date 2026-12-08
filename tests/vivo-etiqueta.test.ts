/** Quién mira un vivo: la etiqueta que el middleware le pone al pedido (lib/vivo-etiqueta, 8/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { etiquetarUa, leerUa, navegadorDe, pantallaDeReferer, uaSinEtiqueta } from "@/lib/vivo-etiqueta";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

test("ida y vuelta: lo que se etiqueta es lo que se lee, con acentos y todo", () => {
    const ua = etiquetarUa({ tipo: "panel", usuario: "Nicolás Mármol", rol: "Administrador", pantalla: "/admin/monitor-cctv", ip: "192.168.1.50" }, CHROME);
    assert.match(ua, /^OmniVivo\/1 \(/);
    assert.ok(/^[\x20-\x7e]+$/.test(ua), "un encabezado sólo lleva ASCII");
    assert.ok(/mozilla/i.test(ua), "sigue reconociéndose como navegador");
    assert.deepEqual(leerUa(ua), { tipo: "panel", usuario: "Nicolás Mármol", rol: "Administrador", pantalla: "/admin/monitor-cctv", ip: "192.168.1.50", ua: CHROME });
});

test("sin sesión: queda como anónimo, con la pantalla y la dirección", () => {
    const l = leerUa(etiquetarUa({ tipo: "anonimo", usuario: null, rol: null, pantalla: "/pwa/garita", ip: "10.0.0.7" }, CHROME));
    assert.deepEqual(l && { tipo: l.tipo, usuario: l.usuario, pantalla: l.pantalla, ip: l.ip }, { tipo: "anonimo", usuario: null, pantalla: "/pwa/garita", ip: "10.0.0.7" });
});

test("una etiqueta que manda el navegador no vale: se quita y queda la del servidor", () => {
    const falsa = etiquetarUa({ tipo: "panel", usuario: "Otro", rol: "Administrador", pantalla: "/x", ip: "1.1.1.1" }, CHROME);
    const real = etiquetarUa({ tipo: "anonimo", usuario: null, rol: null, pantalla: null, ip: "2.2.2.2" }, `${falsa.slice(0, falsa.indexOf(")") + 2)}${falsa}`);
    const l = leerUa(real);
    assert.equal(l?.tipo, "anonimo"); assert.equal(l?.usuario, null); assert.equal(l?.ip, "2.2.2.2");
    assert.equal(l?.ua, CHROME, "del navegador queda sólo su User-Agent");
    assert.equal(uaSinEtiqueta(real), CHROME);
});

test("no entra nada raro al encabezado: dirección inválida, saltos de línea, textos larguísimos", () => {
    const ua = etiquetarUa({ tipo: "guardia", usuario: "x".repeat(500), rol: null, pantalla: "/guard", ip: "no es una ip\r\nX-Otro: 1" }, "curl/8\r\nX-Malo: 1");
    assert.ok(!/[\r\n]/.test(ua));
    const l = leerUa(ua);
    assert.equal(l?.ip, null); assert.equal(l?.usuario?.length, 60); assert.equal(l?.tipo, "guardia");
});

test("un User-Agent sin etiqueta (un pedido del propio servidor) no se lee como espectador", () => {
    assert.equal(leerUa("node"), null);
    assert.equal(leerUa(CHROME), null);
    assert.equal(leerUa(null), null);
});

test("navegadorDe y pantallaDeReferer", () => {
    assert.equal(navegadorDe(CHROME), "Chrome · Windows");
    assert.equal(navegadorDe(etiquetarUa({ tipo: "anonimo", usuario: null, rol: null, pantalla: null, ip: null }, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")), "Safari · iOS");
    assert.equal(navegadorDe("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0"), "Edge · Windows");
    assert.equal(navegadorDe("node"), null);
    assert.equal(pantallaDeReferer("https://omniaccess.ies.com.uy/admin/monitor-cctv?vista=3#x"), "/admin/monitor-cctv");
    assert.equal(pantallaDeReferer(""), null);
    assert.equal(pantallaDeReferer(null), null);
});
