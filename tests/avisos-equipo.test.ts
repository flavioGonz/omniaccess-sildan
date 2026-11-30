/** Avisos por equipo (lib/avisos-equipo): lo que no se tocó vale prendido, y cada tipo tiene los suyos. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AVISOS, avisosDe, claveDeAlerta, leerAjuste, prendido } from "@/lib/avisos-equipo";
import { alertasDeFila } from "@/components/devices/AlertasFila";

test("avisos: sin ajuste, todo prendido (un equipo que nadie tocó avisa como siempre)", () => {
    const aj = leerAjuste(null);
    for (const a of AVISOS) assert.equal(prendido(aj, a.clave), true);
    assert.equal(prendido(aj, "telegram"), true);
});

test("avisos: el ajuste guardado descarta lo que no es un aviso o no es booleano", () => {
    const aj = leerAjuste({ movida: false, telegram: false, cualquiera: false, tapada: "no" });
    assert.deepEqual(aj, { movida: false, telegram: false });
    assert.equal(prendido(aj, "movida"), false);
    assert.equal(prendido(aj, "tapada"), true);
});

test("avisos: cada tipo de equipo tiene los suyos", () => {
    const nvr = avisosDe("NVR").map((a) => a.clave);
    assert.ok(nvr.includes("disk") && !nvr.includes("movida"));
    const cam = avisosDe("CAMERA").map((a) => a.clave);
    assert.ok(cam.includes("movida") && cam.includes("tapada") && !cam.includes("disk"));
    assert.equal(avisosDe("ALARM_HUB").length, 0);
});

test("avisos: la alerta «imagen» no tiene una clave sola (la decide el problema)", () => {
    assert.equal(claveDeAlerta("imagen"), null);
    assert.equal(claveDeAlerta("offline"), "offline");
    assert.equal(claveDeAlerta("algo-de-una-central"), null);
});

test("fila: las alertas de cuentas locales no van en la fila del equipo", () => {
    const a = (type: string) => ({ id: type, deviceId: "x", type, severity: "warning", message: "" });
    const fila = alertasDeFila([a("drift"), a("cuenta-no-gestionada:op"), a("sesion-desconocida:admin@1.2.3.4"), a("imagen")]);
    assert.deepEqual(fila.map((x) => x.type), ["drift", "imagen"]);
});

// ── WhatsApp (30/11) ────────────────────────────────────────────────────────────────────────
import { textoParaWhatsApp } from "@/lib/avisos-equipo";

test("WhatsApp viene apagado: sólo sale si alguien lo prendió en ese equipo", () => {
    assert.equal(prendido(leerAjuste(null), "whatsapp"), false);
    assert.equal(prendido(leerAjuste({ telegram: true }), "whatsapp"), false);
    assert.equal(prendido(leerAjuste({ whatsapp: true }), "whatsapp"), true);
    assert.equal(prendido(leerAjuste({ whatsapp: false }), "whatsapp"), false);
    // Telegram sigue como estaba: prendido salvo que se apague.
    assert.equal(prendido(leerAjuste({ whatsapp: true }), "telegram"), true);
    // Y se guarda como un canal más.
    assert.deepEqual(leerAjuste({ whatsapp: true, otra: true }), { whatsapp: true });
});

test("el texto de un aviso, escrito para Telegram, como lo entiende WhatsApp", () => {
    assert.equal(textoParaWhatsApp("🔴 <b>ALERTA · Portón 1</b>\nNo responde"), "🔴 *ALERTA · Portón 1*\nNo responde");
    assert.equal(textoParaWhatsApp("🟢 <b>NORMALIZADO · NVR</b><br>Volvió a responder"), "🟢 *NORMALIZADO · NVR*\nVolvió a responder");
    assert.equal(textoParaWhatsApp("Lee <i>peor</i> que lo habitual: 43 % &gt; 15 % &amp; subiendo"), "Lee _peor_ que lo habitual: 43 % > 15 % & subiendo");
    // Una etiqueta que no se conoce se saca; no queda a la vista.
    assert.equal(textoParaWhatsApp('<a href="https://x">ver</a> <code>x</code>'), "ver x");
    assert.equal(textoParaWhatsApp(""), "");
});
