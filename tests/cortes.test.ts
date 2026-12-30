import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const C = require("../lib-cortes.js");

const t = (s: string) => new Date(`2026-12-29T${s}Z`).getTime();
const corte = (id: string, deviceId: string, inicio: string, fin: string | null, ipAntes: string | null = null) => ({ id, deviceId, inicio: new Date(t(inicio)), fin: fin ? new Date(t(fin)) : null, ipAntes });

test("volver desde otra IP convierte el corte en cambio de IP del sitio", () => {
    assert.equal(C.afinar("silencio", "1.1.1.1", "2.2.2.2"), "ip-sitio");
    assert.equal(C.afinar("relevo", "1.1.1.1", "1.1.1.1"), "relevo");
    assert.equal(C.afinar("reinicio-centro", "1.1.1.1", "2.2.2.2"), "reinicio-centro");
    assert.equal(C.afinar("cierre", null, "2.2.2.2"), "cierre");
});

test("la disponibilidad descuenta sólo lo que cae dentro de la ventana", () => {
    const r = C.resumen([corte("a", "d", "09:50:00", "10:05:00"), corte("b", "d", "11:00:00", "11:01:00")], t("10:00:00"), t("12:00:00"));
    assert.equal(r.cortes, 2); assert.equal(r.abajoSeg, 360); assert.equal(r.peorSeg, 300);
    assert.ok(Math.abs(r.disponibilidad - (1 - 360 / 7200)) < 1e-9); assert.equal(r.afueraDesde, null);
});

test("un corte sin cerrar cuenta hasta ahora y dice desde cuándo está afuera", () => {
    const r = C.resumen([corte("a", "d", "11:30:00", null)], t("10:00:00"), t("12:00:00"));
    assert.equal(r.abajoSeg, 1800); assert.equal(r.afueraDesde, "2026-12-29T11:30:00.000Z");
});

test("sin cortes la disponibilidad es total", () => { assert.equal(C.resumen([], t("10:00:00"), t("12:00:00")).disponibilidad, 1); });

test("tres sitios distintos que caen juntos son un corte general", () => {
    const g = C.generales([corte("a", "d1", "10:00:00", "10:01:00", "1.1.1.1"), corte("b", "d2", "10:00:20", "10:01:00", "2.2.2.2"), corte("c", "d3", "10:01:30", "10:02:00", "3.3.3.3"), corte("z", "d4", "15:00:00", "15:01:00", "4.4.4.4")]);
    assert.deepEqual([...g].sort(), ["a", "b", "c"]);
});

test("cuatro equipos del mismo local que caen juntos no son un corte general", () => {
    const g = C.generales(["a", "b", "c", "d"].map((x, i) => corte(x, `d${i}`, "10:00:0" + i, "10:01:00", "9.9.9.9")));
    assert.equal(g.size, 0);
});
