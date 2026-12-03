/** El censo del parque, el número de inventario y la vista «Sólo video» (3/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { numerosQueFaltan, cabeEnElEquipo } from "@/lib/numero-equipo";
import { leerDeviceInfo, reglaPrendida, tieneAnalitica, analiticasTxt, propuestaDeModo, ponerNumero, seVuelveAProbar, resumenDeClaves, pideAtencion, ESPERA_TRAS_RECHAZO_MS } from "@/lib/censo-equipo";
import { vistaDe, esVistaDeCamaras } from "@/lib/vista-equipo";
import { idsApagados, apagadoTipo } from "@/lib/apagado";

const eq = (id: string, name: string, numero: number | null, alta = "2026-01-01") => ({ id, name, numero, createdAt: new Date(alta) });

test("número: la primera vez se reparten por nombre, como venía la lista exportada", () => {
    const r = numerosQueFaltan([eq("c", "Cámara 10", null), eq("a", "Cámara 2", null), eq("b", "Cámara 1", null), eq("n", "NVR", null)]);
    assert.deepEqual(r, [{ id: "b", numero: 1 }, { id: "a", numero: 2 }, { id: "c", numero: 3 }, { id: "n", numero: 4 }]);
});
test("número: un equipo nuevo toma el siguiente al más alto, y un número que quedó libre no se vuelve a dar", () => {
    // El 2 se borró: queda el hueco. Los nuevos van por orden de alta, no por nombre.
    const r = numerosQueFaltan([eq("a", "A", 1), eq("c", "C", 3), eq("z", "Zeta", null, "2026-03-01"), eq("b", "Beta", null, "2026-04-01")]);
    assert.deepEqual(r, [{ id: "z", numero: 4 }, { id: "b", numero: 5 }]);
    assert.deepEqual(numerosQueFaltan([eq("a", "A", 1)]), [], "lo que ya tiene número no se toca");
});
test("número: en el equipo entra de 1 a 255", () => {
    assert.ok(cabeEnElEquipo(1) && cabeEnElEquipo(255));
    assert.ok(!cabeEnElEquipo(0) && !cabeEnElEquipo(256) && !cabeEnElEquipo(null) && !cabeEnElEquipo(1.5));
});

const FICHA = `<?xml version="1.0" encoding="UTF-8"?>
<DeviceInfo version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">
<deviceName>IP CAMERA</deviceName><deviceID>abc</deviceID><deviceDescription>IPCamera</deviceDescription>
<model>DS-2CD2T26G2-2I</model><serialNumber>DS-2CD2T26G2-2I20220101AAWRX00000000</serialNumber>
<macAddress>AA:BB:CC:00:11:22</macAddress><firmwareVersion>V5.7.3</firmwareVersion><firmwareReleasedDate>build 220112</firmwareReleasedDate>
<telecontrolID>88</telecontrolID>
</DeviceInfo>`;

test("censo: la ficha del equipo se lee entera, con el número que tiene cargado", () => {
    assert.deepEqual(leerDeviceInfo(FICHA), { serie: "DS-2CD2T26G2-2I20220101AAWRX00000000", nombre: "IP CAMERA", modelo: "DS-2CD2T26G2-2I", firmware: "V5.7.3 build 220112", mac: "aa:bb:cc:00:11:22", numeroEquipo: 88 });
    assert.equal(leerDeviceInfo("<DeviceInfo><model>X</model></DeviceInfo>").numeroEquipo, null, "un equipo sin ese dato");
    assert.equal(leerDeviceInfo("<html>login</html>").serie, null);
});
test("censo: escribir el número cambia SÓLO esa etiqueta de la ficha", () => {
    const n = ponerNumero(FICHA, 12)!;
    assert.equal(leerDeviceInfo(n).numeroEquipo, 12);
    assert.equal(n.replace("<telecontrolID>12</telecontrolID>", "<telecontrolID>88</telecontrolID>"), FICHA, "todo lo demás vuelve igual");
    assert.equal(ponerNumero(FICHA, 256), null, "no entra en el equipo");
    assert.equal(ponerNumero("<DeviceInfo><model>X</model></DeviceInfo>", 5), null, "la ficha no trae el dato: no se inventa");
});
test("censo: una regla está prendida por su primer <enabled>, no por el de sus líneas", () => {
    assert.equal(reglaPrendida("<LineDetection><id>1</id><enabled>true</enabled><LineItemList><LineItem><enabled>false</enabled></LineItem></LineItemList></LineDetection>"), true);
    assert.equal(reglaPrendida("<FieldDetection><enabled>false</enabled><FieldDetectionRegionList><FieldDetectionRegion><enabled>true</enabled></FieldDetectionRegion></FieldDetectionRegionList></FieldDetection>"), false);
    assert.equal(reglaPrendida("<ResponseStatus><statusString>Invalid Operation</statusString></ResponseStatus>"), null);
});
test("censo: tiene analítica si alguna regla está prendida; si no se leyó ninguna, no se sabe", () => {
    assert.equal(tieneAnalitica({ linea: false, zona: true, entrada: null, salida: null }), true);
    assert.equal(tieneAnalitica({ linea: false, zona: false, entrada: null, salida: null }), false);
    assert.equal(tieneAnalitica({ linea: null, zona: null, entrada: null, salida: null }), null);
    assert.equal(tieneAnalitica(null), null);
    assert.equal(analiticasTxt({ linea: true, zona: true, entrada: false, salida: false }), "cruce de línea · intrusión en zona");
    assert.equal(analiticasTxt({ linea: false, zona: false, entrada: null, salida: null }), "ninguna prendida");
});
test("censo: catalogar propone sólo con lo que la cámara contestó", () => {
    const sin = { linea: false, zona: false, entrada: null, salida: null }, con = { linea: true, zona: false, entrada: null, salida: null };
    assert.equal(propuestaDeModo("CAMERA", "doble", sin)?.modo, "video");
    assert.equal(propuestaDeModo("CAMERA", null, sin)?.modo, "video");
    assert.equal(propuestaDeModo("CAMERA", "video", sin), null, "ya está");
    assert.equal(propuestaDeModo("CAMERA", "doble", con), null, "ya está");
    assert.equal(propuestaDeModo("CAMERA", null, con)?.modo, "doble", "sin catalogar y con analítica: queda elegido");
    assert.equal(propuestaDeModo("CAMERA", "video", con)?.revisar, true, "figura sólo video y tiene una regla prendida: se avisa, no se cambia sola");
    assert.equal(propuestaDeModo("CAMERA", "omnivision", sin), null, "la analiza OmniVision: su analítica no está en la cámara");
    assert.equal(propuestaDeModo("CAMERA", "doble", null), null, "sin leer no se toca");
    assert.equal(propuestaDeModo("CAMERA", "doble", { linea: null, zona: null, entrada: null, salida: null }), null);
    assert.equal(propuestaDeModo("LPR_CAMERA", null, sin), null, "sólo las cámaras de intrusión");
});
test("censo: lo que rechazó la clave no se vuelve a probar solo hasta pasada la espera", () => {
    const ahora = Date.UTC(2026, 11, 3, 15, 0, 0);
    assert.equal(seVuelveAProbar("rechaza", new Date(ahora - 5 * 60_000), ahora), false);
    assert.equal(seVuelveAProbar("bloqueado", new Date(ahora - 5 * 60_000), ahora), false);
    assert.equal(seVuelveAProbar("rechaza", new Date(ahora - ESPERA_TRAS_RECHAZO_MS), ahora), true);
    assert.equal(seVuelveAProbar("sin-respuesta", new Date(ahora - 1000), ahora), true, "no contestar no gasta intentos");
    assert.equal(seVuelveAProbar("ok", new Date(ahora - 1000), ahora), true);
    assert.equal(seVuelveAProbar(null, null, ahora), true);
});
test("censo: la cuenta del parque y lo que pide atención", () => {
    const r = resumenDeClaves(["ok", "ok", "rechaza", null, "sin-clave", "algo raro"]);
    assert.equal(r.ok, 2); assert.equal(r.rechaza, 1); assert.equal(r["sin-clave"], 1); assert.equal(r["sin-revisar"], 2);
    assert.ok(pideAtencion("rechaza") && pideAtencion("sin-clave") && pideAtencion("sin-respuesta") && !pideAtencion("ok") && !pideAtencion("no-aplica") && !pideAtencion(null));
});

test("vista: una cámara catalogada «Sólo video» va aparte; sin catalogar queda en Intrusión", () => {
    assert.equal(vistaDe({ deviceType: "CAMERA", intrusionModo: "video" }), "VIDEO");
    assert.equal(vistaDe({ deviceType: "CAMERA", intrusionModo: null }), "CAMERA");
    assert.equal(vistaDe({ deviceType: "CAMERA", intrusionModo: "doble" }), "CAMERA");
    assert.equal(vistaDe({ deviceType: "LPR_INTERIOR", trackAcceso: true }), "LPR_CAMERA");
    assert.equal(vistaDe({ deviceType: "LPR_INTERIOR", trackAcceso: false, intrusionModo: "video" }), "LPR_INTERIOR", "el modo de intrusión sólo cuenta en una CAMERA");
    assert.equal(vistaDe({ deviceType: "NVR" }), "NVR");
    assert.ok(esVistaDeCamaras("CAMERA") && esVistaDeCamaras("VIDEO") && !esVistaDeCamaras("NVR"));
});
test("vista: apagar «Sólo video» apaga esas cámaras y no las de intrusión, y al revés", () => {
    const equipos = [{ id: "v", deviceType: "CAMERA", intrusionModo: "video" }, { id: "i", deviceType: "CAMERA", intrusionModo: "doble" }];
    const base = { areas: [], equipos: {} };
    assert.deepEqual([...idsApagados({ ...base, apagadas: [apagadoTipo("VIDEO")] }, equipos)], ["v"]);
    assert.deepEqual([...idsApagados({ ...base, apagadas: [apagadoTipo("CAMERA")] }, equipos)], ["i"]);
});

/* ── Sin clave guardada no se manda ninguna (lib/digest-auth) ── */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticatedRequest } from "@/lib/digest-auth";

/** Un equipo de mentira que siempre pide clave y anota con qué credenciales le llegó cada pedido. */
async function equipoQuePideClave(pide: string): Promise<{ puerto: number; vistos: string[]; cerrar: () => Promise<void> }> {
    const vistos: string[] = [];
    const s = http.createServer((q, res) => { vistos.push(q.headers.authorization ? "con credenciales" : "sin credenciales"); res.statusCode = 401; res.setHeader("WWW-Authenticate", pide); res.end(""); });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return { puerto: (s.address() as AddressInfo).port, vistos, cerrar: () => new Promise((r) => s.close(() => r())) };
}

test("claves: a un equipo sin clave guardada no se le manda una vacía ni la de fábrica", async () => {
    for (const [authType, pide] of [["DIGEST", 'Digest qop="auth", realm="x", nonce="abc"'], ["BASIC", 'Basic realm="x"']] as const) {
        const e = await equipoQuePideClave(pide);
        try {
            await assert.rejects(authenticatedRequest("GET", "/ISAPI/System/deviceInfo", { ip: "127.0.0.1", httpPort: e.puerto, username: "admin", password: "", authType } as never, { responseType: "text", timeout: 3000 }));
            assert.deepEqual(e.vistos, ["sin credenciales"], `${authType}: un solo pedido, y sin credenciales`);
        } finally { await e.cerrar(); }
    }
});
test("claves: con clave guardada el ingreso por Digest sigue igual (el primer pedido va sin clave)", async () => {
    const e = await equipoQuePideClave('Digest qop="auth", realm="x", nonce="abc"');
    try {
        await assert.rejects(authenticatedRequest("GET", "/ISAPI/System/deviceInfo", { ip: "127.0.0.1", httpPort: e.puerto, username: "admin", password: "una-clave", authType: "DIGEST" } as never, { responseType: "text", timeout: 3000 }));
        assert.deepEqual(e.vistos, ["sin credenciales", "con credenciales"]);
    } finally { await e.cerrar(); }
});

/* ── Probar varias claves sin bloquear (lib/censo-equipo) ── */
import { clavesAProbar, seguirProbando, MARGEN_INTENTOS, CLAVES_A_CIEGAS, MAX_CLAVES } from "@/lib/censo-equipo";

test("claves: la lista a probar saca vacías, repetidas y la que ya está guardada (la que falla)", () => {
    assert.deepEqual(clavesAProbar(["a", "b", "a", "", "  ", "c"], "b"), ["a", "c"]);
    assert.deepEqual(clavesAProbar(["x\r", "x", "y "], null), ["x", "y"], "se limpia el fin de línea y el espacio final, y no se repite");
    assert.deepEqual(clavesAProbar(["actual"], "actual"), [], "sólo estaba la que ya falla");
    assert.equal(clavesAProbar(Array.from({ length: 50 }, (_, i) => `c${i}`), null).length, MAX_CLAVES, "se corta en el tope");
});
test("claves: seguir o parar según el contador del equipo, con margen antes del bloqueo", () => {
    // Entró o bloqueado o sin red → parar.
    assert.equal(seguirProbando({ ok: true }, 1), false);
    assert.equal(seguirProbando({ ok: false, quedan: 4, bloqueado: true }, 1), false);
    assert.equal(seguirProbando({ ok: false, quedan: null, bloqueado: false, sinRed: true }, 1), false);
    // El equipo dice cuántos quedan: se sigue sólo con más que el margen.
    assert.equal(seguirProbando({ ok: false, quedan: MARGEN_INTENTOS + 1, bloqueado: false }, 5), true);
    assert.equal(seguirProbando({ ok: false, quedan: MARGEN_INTENTOS, bloqueado: false }, 1), false, "al margen justo se para");
    assert.equal(seguirProbando({ ok: false, quedan: 1, bloqueado: false }, 1), false);
    // No dice nada: a ciegas, muy pocas.
    assert.equal(seguirProbando({ ok: false, quedan: null, bloqueado: false }, CLAVES_A_CIEGAS - 1), true);
    assert.equal(seguirProbando({ ok: false, quedan: null, bloqueado: false }, CLAVES_A_CIEGAS), false);
});
