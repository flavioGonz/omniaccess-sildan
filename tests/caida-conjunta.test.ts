// Cuando caen varios equipos juntos se dice una vez y se dice qué significa (lib/caida-conjunta, 29/12).
import test from "node:test";
import assert from "node:assert/strict";
import { armarRecordatorio, FALLAS_PARA_CAER, HACE_POCO_MS, juzgarBarrido, lecturaDeRed, muestrasDelBarrido, OLVIDO_MS, parquePorRed, redDe, textoDeCaida, textoDeVuelta, tocaRecordar, type EstadoPresencia } from "../src/lib/caida-conjunta";
import { seMuestrea } from "../src/lib/device-health";

const T = Date.parse("2026-12-16T12:25:00Z");
const min = (n: number) => T + n * 60_000;

test("la red de un equipo es su /24, con o sin puerto; lo que no es una IP no tiene red", () => {
    assert.deepEqual([redDe("192.168.1.124"), redDe("192.168.1.124:83"), redDe("10.1.10.5"), redDe(""), redDe("camara.local"), redDe(null)], ["192.168.1", "192.168.1", "10.1.10", null, null, null]);
});

test("un equipo cae recién al segundo barrido sin contestar, y sólo si antes estaba", () => {
    const antes: EstadoPresencia = { a: { ultima: min(-5), fallas: 0 }, b: { ultima: min(-5), fallas: 0 }, nunca: { ultima: null, fallas: 7 } };
    const uno = juzgarBarrido(antes, { a: false, b: true, nunca: false }, min(0));
    assert.deepEqual(uno.cayeron, []); // un barrido solo puede ser un paquete perdido
    const dos = juzgarBarrido(uno.estado, { a: false, b: true, nunca: false }, min(5));
    assert.deepEqual(dos.cayeron, ["a"]);
    assert.equal(dos.estado.a.fallas, FALLAS_PARA_CAER);
    // No se vuelve a decir en el tercero.
    assert.deepEqual(juzgarBarrido(dos.estado, { a: false, b: true, nunca: false }, min(10)).cayeron, []);
    // El que nunca contestó (otra marca, detrás de un grabador) no «se cayó».
    assert.equal(dos.cayeron.includes("nunca"), false);
});

test("el que vuelve se dice una vez, y un equipo nuevo empieza sin historia", () => {
    const caido: EstadoPresencia = { a: { ultima: min(-60), fallas: 12 } };
    const v = juzgarBarrido(caido, { a: true, nuevo: true }, min(0));
    assert.deepEqual(v.volvieron, ["a"]);
    assert.deepEqual(v.estado.nuevo, { ultima: min(0), fallas: 0 });
    assert.deepEqual(juzgarBarrido(v.estado, { a: true, nuevo: true }, min(5)).volvieron, []);
});

test("el que dejó de contestar hace más de una semana ya no «estaba»: si falla de nuevo no es una caída", () => {
    const viejo: EstadoPresencia = { a: { ultima: min(0) - OLVIDO_MS - 1, fallas: 1 } };
    assert.deepEqual(juzgarBarrido(viejo, { a: false }, min(0)).cayeron, []);
});

test("el corte del 16/12: de los que contestaban, callan la mitad de una red y ninguno de la otra", () => {
    const equipos = [
        ...Array.from({ length: 80 }, (_, i) => ({ id: `sn${i}`, ip: `192.168.1.${i + 10}` })),
        ...Array.from({ length: 6 }, (_, i) => ({ id: `ov${i}`, ip: `10.1.10.${i + 10}` })),
        { id: "viejo", ip: "192.168.1.200" }, { id: "sin-ip", ip: null },
    ];
    const previo: EstadoPresencia = Object.fromEntries(equipos.map((e) => [e.id, { ultima: e.id === "viejo" ? min(-9000) : min(-5), fallas: 0 }]));
    const contesto = Object.fromEntries(equipos.filter((e) => e.ip).map((e) => [e.id, e.id.startsWith("ov") || (e.id.startsWith("sn") && Number(e.id.slice(2)) % 2 === 0)]));
    const redes = parquePorRed(equipos, previo, contesto, min(0));
    assert.deepEqual(redes, [{ red: "192.168.1", estaban: 80, callan: 40 }]); // la otra red no figura: no calla nadie; el viejo no cuenta
    assert.match(lecturaDeRed(redes[0]), /dejaron de contestar 40 de los 80/);
    assert.match(lecturaDeRed(redes[0]), /una parte de esa red/);
    assert.match(lecturaDeRed({ red: "192.168.1", estaban: 80, callan: 80 }), /ninguno de los 80.*camino a esa red entera/);
    // «Hace poco» tiene borde: el que contestó hace una hora no se cuenta como que estaba.
    assert.deepEqual(parquePorRed([{ id: "x", ip: "192.168.1.9" }], { x: { ultima: min(0) - HACE_POCO_MS - 30 * 60_000, fallas: 3 } }, { x: false }, min(0)), []);
});

test("el aviso de una caída conjunta nombra, cuenta y dice qué mirar; el que se suma no repite el cuento", () => {
    const redes = [{ red: "192.168.1", estaban: 80, callan: 40 }];
    const t = textoDeCaida(["NVR .124", "NVR .125 (interior)", "LPR Entrada", "MATRICULA SALIDA"], redes);
    assert.match(t, /CAYERON 4 EQUIPOS JUNTOS/);
    assert.match(t, /NVR \.124, NVR \.125 \(interior\), LPR Entrada, MATRICULA SALIDA\./);
    assert.match(t, /40 de los 80/);
    assert.match(t, /casi nunca son los equipos/);
    const suma = textoDeCaida(Array.from({ length: 36 }, (_, i) => `Cámara ${i + 1}`), redes, 4);
    assert.match(suma, /SE SUMAN 36 AL CORTE/);
    assert.match(suma, /Cámara 12 y 24 más\./); // doce nombres y la cuenta del resto
    assert.doesNotMatch(suma, /casi nunca son los equipos/);
    assert.match(textoDeVuelta(["NVR .124", "NVR .125"], 13 * 86_400_000), /VOLVIERON 2 EQUIPOS[\s\S]*sin contestar 13 días/);
});

test("el recordatorio sale una vez por día, pasada la hora", () => {
    assert.equal(tocaRecordar(8, "2026-12-29", "2026-12-28"), false);
    assert.equal(tocaRecordar(9, "2026-12-29", "2026-12-28"), true);
    assert.equal(tocaRecordar(15, "2026-12-29", "2026-12-28"), true); // si a las 9 el servidor estaba apagado, sale cuando vuelve
    assert.equal(tocaRecordar(15, "2026-12-29", "2026-12-29"), false);
    assert.equal(tocaRecordar(9, "2026-12-29", null), true);
});

test("el recordatorio junta en un renglón las que cayeron juntas y deja afuera lo de hace un rato", () => {
    const ahora = Date.parse("2026-12-29T12:00:00Z");
    const a = (nombre: string, type: string, openedAt: string, message = "x") => ({ deviceId: nombre, nombre, type, message, openedAt: new Date(openedAt) });
    const t = armarRecordatorio([
        a("NVR .124", "offline", "2026-12-16T12:27:00Z"), a("NVR .125", "offline", "2026-12-16T12:27:00Z"), a("Cámara 14", "offline", "2026-12-16T12:35:00Z"),
        a("NVR .100 (LPR)", "offline", "2026-12-22T22:10:00Z"),
        a("LPR Salida", "silencio", "2026-12-28T10:00:00Z"),
        a("Recién", "offline", "2026-12-29T11:30:00Z"), // hace media hora: todavía no
    ], ahora)!;
    const renglones = t.split("\n");
    assert.match(renglones[0], /SIGUE SIN RESOLVER.*5 alertas/);
    assert.match(renglones[1], /3 equipos sin respuesta desde el 16\/12.*hace 13 días.*caídos juntos: NVR \.124, NVR \.125, Cámara 14/);
    assert.match(renglones[2], /NVR \.100 \(LPR\): sin respuesta desde el 22\/12/);
    assert.match(renglones[3], /LPR Salida: dejó de mandar eventos/);
    assert.equal(renglones.length, 4);
    assert.equal(armarRecordatorio([a("Recién", "offline", "2026-12-29T11:30:00Z")], ahora), null);
    assert.equal(armarRecordatorio([], ahora), null);
});

test("a quiénes se les pregunta cada minuto: lectoras y grabadores Hikvision, y lo de Dahua", () => {
    const m = (brand: string, deviceType: string) => seMuestrea({ brand, deviceType });
    assert.deepEqual([m("HIKVISION", "NVR"), m("HIKVISION", "LPR_CAMERA"), m("HIKVISION", "CAMERA"), m("HIKVISION", "LPR_INTERIOR"), m("DAHUA", "CAMERA"), m("AKUVOX", "NVR")], [true, true, false, false, true, false]);
});

// ── 30/12: el barrido deja la historia de conexión de los equipos que la salud no mira ──────────────
test("el barrido guarda la muestra de las cámaras de intrusión, no la de lectoras ni grabadores", () => {
    const equipos = [
        { id: "cam", brand: "HIKVISION", deviceType: "CAMERA" },
        { id: "lpr", brand: "HIKVISION", deviceType: "LPR_CAMERA" },
        { id: "nvr", brand: "HIKVISION", deviceType: "NVR" },
        { id: "colgada", brand: "HIKVISION", deviceType: "CAMERA" },
        { id: "muda", brand: "HIKVISION", deviceType: "CAMERA" },
        { id: "sin-preguntar", brand: "HIKVISION", deviceType: "CAMERA" },
    ];
    const r = muestrasDelBarrido(equipos, { cam: { ok: true, ms: 18 }, lpr: { ok: true, ms: 9 }, nvr: { ok: false }, colgada: { ok: false, colgada: true }, muda: { ok: false, colgada: false } }, seMuestrea);
    assert.deepEqual(r, [
        { deviceId: "cam", reachable: true, motivo: null, latencyMs: 18 },
        // La que acepta la conexión y no contesta está en la red: es su web, no el cable.
        { deviceId: "colgada", reachable: false, motivo: "colgada", latencyMs: null },
        { deviceId: "muda", reachable: false, motivo: "sin-red", latencyMs: null },
    ]);
});

test("una respuesta que salió del recuerdo se guarda sin latencia: ese tiempo no es del equipo", () => {
    const r = muestrasDelBarrido([{ id: "cam", brand: "HIKVISION", deviceType: "CAMERA" }], { cam: { ok: true, ms: null } }, seMuestrea);
    assert.deepEqual(r, [{ deviceId: "cam", reachable: true, motivo: null, latencyMs: null }]);
});
