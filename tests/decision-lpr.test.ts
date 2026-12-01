/**
 * La decisión de acceso de una matrícula: una sola regla para los cuatro caminos (30/11,
 * openspec motor-unico-decision-lpr). La regla es `lib-decision-lpr.js`; acá se prueba la regla
 * sola (tabla de casos), cómo junta los hechos, la etapa de sombra contra la regla prendida, la
 * cámara leída por el servidor de punta a punta con una base de mentira, la frase de la ficha, y
 * que nadie vuelva a escribir la regla por su cuenta.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { AJUSTE_DECISION_UNICA, anotarRepeticion, barreraDeServidor, comoAntes, corregirPorRelectura, decidir, evaluar, fraseDelPorque, hechosDe, lecturaDe, olvidarAjuste, reevaluar, type HechosLpr, type PorqueLpr } from "@/lib/decision-lpr";

const RAIZ = path.join(__dirname, "..");

// ── La regla, sola ──────────────────────────────────────────────────────────────────────────

const RESIDENTE = { id: "c1", userId: "u1", user: { id: "u1", name: "Ana Pérez", unit: { name: "112" } } };
const JARDINERO = (enHorario: boolean) => ({ quien: "Jardinero Ramón", lote: "45", lotes: ["45"], cuando: "mar, vie · 08:00 a 12:00", enHorario, unitId: "l45", detalle: "x" });
const INVITADO = { guestId: "g1", invitationId: "i1", nombre: "Luis", anfitrion: "Ana Pérez", lote: "112", chapa: "SBA1234" };
const NEGRA = { negra: true, motivo: "robo", origen: "manual", watch: { label: "Robada", category: "BLACKLISTED", color: null, motivo: "robo", origen: "manual", source: "manual", notify: true } };
const h = (o: Partial<HechosLpr> = {}): HechosLpr => ({ chapa: "SBA1234", leida: true, camara: null, modo: "WHITELIST", negra: { negra: false, motivo: null, origen: null, watch: null }, credencial: null, proveedor: null, invitado: null, invitadoParecido: null, fallas: [], ...o });

test("decisión: los ocho escalones, en orden — la primera condición que se cumple decide", () => {
    const tabla: [string, HechosLpr, "GRANT" | "DENY", string, "ALLOW" | "DENY" | "UNKNOWN"][] = [
        ["1 lista negra, aunque sea residente, la cámara la tenga y esté invitado", h({ negra: NEGRA, credencial: RESIDENTE, camara: "blanca", invitado: INVITADO }), "DENY", "lista-negra", "DENY"],
        ["1 lista negra sobre un proveedor en horario", h({ negra: NEGRA, proveedor: JARDINERO(true) }), "DENY", "lista-negra", "DENY"],
        ["2 lista negra de la cámara, aunque sea residente", h({ camara: "negra", credencial: RESIDENTE }), "DENY", "camara-negra", "DENY"],
        ["3 sitio en modo lista negra y es del padrón, aunque la cámara la tenga", h({ modo: "BLACKLIST", credencial: RESIDENTE, camara: "blanca" }), "DENY", "modo-lista-negra", "DENY"],
        ["4 lista blanca de la cámara y no es de nadie", h({ camara: "blanca" }), "GRANT", "camara-blanca", "ALLOW"],
        ["4 lista blanca de la cámara sobre un proveedor fuera de horario", h({ camara: "blanca", proveedor: JARDINERO(false) }), "GRANT", "camara-blanca", "ALLOW"],
        ["5 padrón", h({ credencial: RESIDENTE }), "GRANT", "padron", "ALLOW"],
        ["5 residente que además es proveedor de otro lote fuera de horario", h({ credencial: RESIDENTE, proveedor: JARDINERO(false) }), "GRANT", "padron", "ALLOW"],
        ["6 proveedor en su horario", h({ proveedor: JARDINERO(true) }), "GRANT", "proveedor", "ALLOW"],
        ["6 proveedor fuera de su horario, aunque además esté invitado", h({ proveedor: JARDINERO(false), invitado: INVITADO }), "DENY", "proveedor-fuera-de-horario", "DENY"],
        ["7 invitado vigente con la matrícula exacta", h({ invitado: INVITADO }), "GRANT", "invitado", "ALLOW"],
        ["8 parecida a la de un invitado: no alcanza", h({ chapa: "SBA1284", invitadoParecido: INVITADO }), "DENY", "desconocida", "UNKNOWN"],
        ["8 no es de nadie", h(), "DENY", "desconocida", "UNKNOWN"],
        ["sin lectura: denegado sin mirar identidad, aunque la cámara diga lista blanca", h({ leida: false, camara: "blanca", credencial: RESIDENTE }), "DENY", "sin-lectura", "UNKNOWN"],
    ];
    for (const [caso, hechos, decision, regla, evento] of tabla) {
        const r = decidir(hechos);
        assert.deepEqual([r.decision, r.regla, r.evento], [decision, regla, evento], caso);
    }
});

test("decisión: dice de quién es, y la parecida sólo cuando no es de nadie", () => {
    assert.deepEqual(decidir(h({ credencial: RESIDENTE })).de, { tipo: "padron", nombre: "Ana Pérez", lote: "112", anfitrion: null });
    assert.deepEqual(decidir(h({ proveedor: JARDINERO(false) })).de, { tipo: "proveedor", nombre: "Jardinero Ramón", lote: "45", anfitrion: null, cuando: "mar, vie · 08:00 a 12:00" });
    assert.deepEqual(decidir(h({ invitado: INVITADO })).de, { tipo: "invitado", nombre: "Luis", lote: "112", anfitrion: "Ana Pérez" });
    assert.equal(decidir(h({ camara: "blanca" })).de, null, "la cámara la tiene y el padrón no: no es de nadie");
    const p = decidir(h({ chapa: "SBA1284", invitadoParecido: INVITADO }));
    assert.equal(p.parecida?.a, "SBA1234");
    assert.equal(p.parecida?.de.anfitrion, "Ana Pérez");
    assert.equal(decidir(h({ credencial: RESIDENTE, invitadoParecido: INVITADO })).parecida, null, "si es del padrón, la parecida no viene al caso");
    // La regla es pura: los mismos hechos, la misma decisión, y no toca lo que recibe.
    const hechos = h({ proveedor: JARDINERO(true) }), copia = JSON.stringify(hechos);
    assert.deepEqual(decidir(hechos), decidir(hechos));
    assert.equal(JSON.stringify(hechos), copia);
});

test("decisión: «como antes» reproduce lo que decidía cada camino, con sus diferencias", () => {
    // El proveedor en horario: la lectora lo permitía; la cámara leída por el servidor y la corrección a mano, no.
    const pv = h({ proveedor: JARDINERO(true) });
    assert.equal(comoAntes(pv, "ANPR").decision, "GRANT");
    assert.equal(comoAntes(pv, "RTSP").decision, "DENY");
    assert.equal(comoAntes(pv, "MANUAL").decision, "DENY");
    assert.equal(comoAntes(pv, "RELECTURA").decision, "DENY");
    // El invitado vigente: denegado en todos lados.
    for (const c of ["ANPR", "RTSP", "MANUAL", "RELECTURA"] as const) assert.equal(comoAntes(h({ invitado: INVITADO }), c).decision, "DENY", c);
    // El evento para las reglas: la lectora informaba DENY para toda lectura con chapa (comparaba con valores que la decisión nunca toma).
    assert.equal(comoAntes(h({ credencial: RESIDENTE }), "ANPR").evento, "DENY");
    assert.equal(comoAntes(h({ credencial: RESIDENTE }), "RTSP").evento, "ALLOW");
    assert.equal(comoAntes(h(), "ANPR").evento, "DENY");
    assert.equal(comoAntes(h(), "RTSP").evento, "UNKNOWN");
    assert.equal(comoAntes(h({ leida: false }), "ANPR").evento, "UNKNOWN");
    // La cámara mandaba sobre el padrón en la lectora (salvo lista negra y modo lista negra).
    assert.equal(comoAntes(h({ camara: "negra", credencial: RESIDENTE }), "ANPR").decision, "DENY");
    assert.equal(comoAntes(h({ camara: "blanca" }), "ANPR").decision, "GRANT");
    assert.equal(comoAntes(h({ camara: "blanca", negra: NEGRA }), "ANPR").decision, "DENY");
    assert.equal(comoAntes(h({ camara: "blanca", modo: "BLACKLIST", credencial: RESIDENTE }), "ANPR").decision, "DENY");
    // El proveedor no pisaba a una cámara que la rechazó ni a la lista negra.
    assert.equal(comoAntes(h({ camara: "negra", proveedor: JARDINERO(true) }), "ANPR").decision, "DENY");
    assert.equal(comoAntes(h({ negra: NEGRA, proveedor: JARDINERO(true) }), "ANPR").decision, "DENY");
});

// ── Una base de mentira ─────────────────────────────────────────────────────────────────────

type Base = ReturnType<typeof baseDeMentira>;
const MARTES_9 = new Date("2026-11-24T12:00:00.000Z");      // martes 9:00 en Montevideo
const DOMINGO_23 = new Date("2026-11-30T02:00:00.000Z");    // domingo 23:00 en Montevideo
const invitacion = (o: any = {}) => ({ id: "i1", status: "ACTIVE", validFrom: new Date("2026-11-24T00:00:00Z"), validTo: new Date("2026-11-25T00:00:00Z"), hostName: "Ana Pérez", hostLabel: "112", ...o });
const filaInvitado = (plate: string, o: { guest?: any; invitation?: any } = {}) => ({ plate, guest: { id: "g1", name: "Luis", status: "APPROVED", ...o.guest, invitation: invitacion(o.invitation) } });
const SERVICIO = { id: "s1", tipo: "JARDINERO", nombre: "Ramón", dias: ["mar", "vie"], desde: "08:00", hasta: "12:00", unitId: "l45", unit: { name: "45" }, chapa: "SJA5001", estado: "ACTIVO", autorizado: true };
const CRED = { id: "c1", type: "PLATE", value: "SBA1001", userId: "u1", user: { id: "u1", name: "Ana Pérez", role: "RESIDENT", vip: false, unit: { id: "l112", name: "112" } } };

function baseDeMentira(o: { ajustes?: Record<string, string>; credenciales?: any[]; vigiladas?: any[]; servicios?: any[]; invitados?: any[]; equipos?: any[]; eventos?: any[]; rompe?: string[] } = {}) {
    const d = { ajustes: { MODE_LPR: "WHITELIST" } as Record<string, string>, credenciales: [] as any[], vigiladas: [] as any[], servicios: [] as any[], invitados: [] as any[], equipos: [] as any[], eventos: [] as any[], rompe: [] as string[], ...o };
    const pedidos: string[] = [];
    const pedir = (que: string) => { pedidos.push(que); if (d.rompe.includes(que)) throw new Error("base caída"); };
    const prisma = {
        setting: { findUnique: async ({ where }: any) => { pedir(`ajuste:${where.key}`); return where.key in d.ajustes ? { key: where.key, value: d.ajustes[where.key] } : null; } },
        credential: { findFirst: async ({ where }: any) => { pedir("padron"); return d.credenciales.find((c) => c.type === where.type && c.value === where.value) || null; } },
        $queryRawUnsafe: async (_sql: string, p: string) => { pedir("lista-negra"); return d.vigiladas.filter((v) => v.plate === p); },
        servicioLote: { findMany: async ({ where }: any) => { pedir("proveedor"); return d.servicios.filter((s) => s.chapa === where.chapa && s.estado === where.estado && s.autorizado === where.autorizado); } },
        guestPlate: {
            findMany: async ({ where }: any) => {
                pedir("invitado");
                const g = where.guest, inv = g.invitation;
                return d.invitados.filter((r) => r.guest.status !== g.status.not && r.guest.invitation.status === inv.status && r.guest.invitation.validFrom <= inv.validFrom.lte && r.guest.invitation.validTo >= inv.validTo.gte);
            },
        },
        device: { findUnique: async ({ where }: any) => d.equipos.find((e) => e.id === where.id) || null },
        accessEvent: {
            findFirst: async ({ where }: any) => d.eventos.find((e) => e.deviceId === where.deviceId && e.plateDetected === where.plateDetected && e.timestamp >= where.timestamp.gte) || null,
            findUnique: async ({ where }: any) => d.eventos.find((e) => e.id === where.id) || null,
            create: async ({ data }: any) => { const e = { id: `ev${d.eventos.length + 1}`, ...data }; d.eventos.push(e); return e; },
            update: async ({ where, data }: any) => Object.assign(d.eventos.find((e) => e.id === where.id), data),
        },
        plateSighting: { update: async () => ({}) },
        // La única consulta cruda que escribe: sumar una lectura repetida al porqué del evento.
        $executeRawUnsafe: async (_sql: string, id: string, capa: string, hasta: string) => {
            pedir("repeticion");
            const e = d.eventos.find((x) => x.id === id);
            if (!e || !e.porque) return 0;
            e.porque = { ...e.porque, antirrebote: { ...(e.porque.antirrebote || {}), [capa]: ((e.porque.antirrebote || {})[capa] || 0) + 1, hasta } };
            return 1;
        },
    };
    return { prisma, d, pedidos };
}
const VIGILADA = (plate: string) => ({ prio: 1, plate, category: "BLACKLISTED", label: "Robada", motivo: "denuncia", color: null, notify: true, userId: null, userName: null, origen: "manual" });
/** Prende o apaga la regla única en la base de mentira (y hace que la librería lo vuelva a leer). */
const conRegla = (b: Base, prendida: boolean) => { b.d.ajustes[AJUSTE_DECISION_UNICA] = prendida ? "true" : "false"; olvidarAjuste(); return b; };

test("hechos: qué consulta cada uno, y que sin lectura no consulta nada", async () => {
    const b = baseDeMentira({ credenciales: [CRED] });
    const r = await hechosDe(b.prisma, "sba-1001", MARTES_9);
    assert.equal(r.chapa, "SBA1001");
    assert.equal(r.credencial?.id, "c1");
    assert.deepEqual([...b.pedidos].sort(), ["ajuste:MODE_LPR", "lista-negra", "padron"], "con credencial no hace falta mirar proveedores ni invitados");

    const b2 = baseDeMentira({ servicios: [SERVICIO] });
    const r2 = await hechosDe(b2.prisma, "SJA5001", MARTES_9);
    assert.equal(r2.proveedor?.enHorario, true);
    assert.equal(r2.proveedor?.lote, "45");
    assert.deepEqual([...b2.pedidos].sort(), ["ajuste:MODE_LPR", "invitado", "lista-negra", "padron", "proveedor"]);
    assert.equal((await hechosDe(b2.prisma, "SJA5001", DOMINGO_23)).proveedor?.enHorario, false, "el domingo a las 23 está fuera de su horario");

    const b3 = baseDeMentira({ credenciales: [CRED] });
    const r3 = await hechosDe(b3.prisma, "NO_LEIDA", MARTES_9, { camara: "blanca" });
    assert.equal(r3.leida, false);
    assert.equal(r3.camara, "blanca", "lo que dijo la cámara se anota igual");
    assert.deepEqual(b3.pedidos, []);

    // En modo «lista negra» el sitio no permite a nadie por estar anotado: no se miran proveedores ni invitados.
    const b4 = baseDeMentira({ ajustes: { MODE_LPR: "BLACKLIST" }, servicios: [SERVICIO] });
    const r4 = await hechosDe(b4.prisma, "SJA5001", MARTES_9);
    assert.equal(r4.modo, "BLACKLIST");
    assert.equal(r4.proveedor, null);
    assert.equal(decidir(r4).regla, "desconocida");
});

test("hechos: el invitado cuenta sólo vigente, no rechazado y con la matrícula exacta", async () => {
    const con = (invitados: any[]) => baseDeMentira({ invitados }).prisma;
    assert.equal((await hechosDe(con([filaInvitado("SBA1234")]), "SBA1234", MARTES_9)).invitado?.anfitrion, "Ana Pérez");
    // Una o dos letras de diferencia: se anota como parecida, no como invitado.
    const cerca = await hechosDe(con([filaInvitado("SBA1234")]), "SBA1284", MARTES_9);
    assert.equal(cerca.invitado, null);
    assert.equal(cerca.invitadoParecido?.chapa, "SBA1234");
    assert.equal((await hechosDe(con([filaInvitado("SBA1234")]), "SCC9876", MARTES_9)).invitadoParecido, null, "otra matrícula no se parece");
    // Vencida, todavía no empezó, revocada, rechazado: no cuenta ni como parecida.
    const fuera = [
        filaInvitado("SBA1234", { invitation: { validTo: new Date("2026-11-24T11:00:00Z") } }),
        filaInvitado("SBA1234", { invitation: { validFrom: new Date("2026-11-24T13:00:00Z") } }),
        filaInvitado("SBA1234", { invitation: { status: "REVOKED" } }),
        filaInvitado("SBA1234", { guest: { status: "DENIED" } }),
    ];
    for (const f of fuera) {
        const r = await hechosDe(con([f]), "SBA1234", MARTES_9);
        assert.equal(r.invitado, null);
        assert.equal(decidir(r).regla, "desconocida", "invitación vencida o rechazada → matrícula desconocida");
    }
    // La vigencia se mira en el instante del evento, no ahora.
    assert.ok((await hechosDe(con([fuera[0]]), "SBA1234", new Date("2026-11-24T10:00:00Z"))).invitado);
});

test("hechos: si una consulta falla, se decide con lo que se supo y queda anotado", async () => {
    const b = baseDeMentira({ credenciales: [CRED], rompe: ["ajuste:MODE_LPR"] });
    const r = await hechosDe(b.prisma, "SBA1001", MARTES_9);
    assert.equal(r.credencial?.id, "c1");
    assert.equal(r.modo, "WHITELIST");
    assert.equal(r.fallas.length, 1);
    assert.match(r.fallas[0], /^modo: /);
});

// ── Sombra y regla prendida ─────────────────────────────────────────────────────────────────

test("sombra (ajuste apagado): se escribe la decisión de antes y se anota cuál sería la nueva", async () => {
    // Proveedor en horario por la cámara leída por el servidor: hoy denegado; la regla única lo permitiría.
    const b = conRegla(baseDeMentira({ servicios: [SERVICIO] }), false);
    const r = await evaluar(b.prisma, { chapa: "SJA5001", instante: MARTES_9, camino: "RTSP" });
    assert.deepEqual([r.decision, r.regla, r.evento, r.unica], ["DENY", "desconocida", "UNKNOWN", false]);
    assert.equal(r.porque.unica, false);
    assert.equal(r.porque.evento, "UNKNOWN", "lo que se les informó a las reglas queda anotado");
    assert.deepEqual(r.porque.nueva, { cambia: "decision", decision: "GRANT", regla: "proveedor", evento: "ALLOW", de: { tipo: "proveedor", nombre: "Jardinero Ramón", lote: "45", anfitrion: null, cuando: "mar, vie · 08:00 a 12:00" } });
    assert.equal(r.proveedor, null, "en sombra la tarjeta del monitor no cambia: este camino no mostraba al proveedor");
    assert.deepEqual(r.textos, { negra: null, proveedor: null, invitado: null });

    // El mismo proveedor por la lectora: ya se lo permitía. Lo único que cambiaría es el aviso.
    const a = await evaluar(b.prisma, { chapa: "SJA5001", instante: MARTES_9, camino: "ANPR" });
    assert.deepEqual([a.decision, a.regla], ["GRANT", "proveedor"]);
    assert.deepEqual(a.porque.nueva, { cambia: "aviso", decision: "GRANT", regla: "proveedor", evento: "ALLOW" });
    assert.equal(a.evento, "DENY", "en sombra la lectora sigue informando DENY a las reglas, como hoy");
    assert.equal(a.proveedor?.quien, "Jardinero Ramón");
    assert.match(a.textos.proveedor || "", /^Proveedor habilitado: Jardinero Ramón del lote 45/);

    // Un residente por la lectora: misma decisión y misma regla; cambia el aviso (hoy DENY, con la regla ALLOW).
    const res = await evaluar(conRegla(baseDeMentira({ credenciales: [CRED] }), false).prisma, { chapa: "SBA1001", instante: MARTES_9, camino: "ANPR" });
    assert.deepEqual([res.decision, res.regla, res.evento, res.porque.evento], ["GRANT", "padron", "DENY", "DENY"]);
    assert.deepEqual(res.porque.nueva, { cambia: "aviso", decision: "GRANT", regla: "padron", evento: "ALLOW" });
    // Y por la cámara leída por el servidor no cambia nada: no hay «nueva».
    const rtsp = await evaluar(conRegla(baseDeMentira({ credenciales: [CRED] }), false).prisma, { chapa: "SBA1001", instante: MARTES_9, camino: "RTSP" });
    assert.deepEqual([rtsp.decision, rtsp.evento, rtsp.porque.nueva], ["GRANT", "ALLOW", undefined]);

    // Invitado exacto: hoy denegado en los dos caminos; la nueva lo permitiría.
    for (const camino of ["ANPR", "RTSP"] as const) {
        const i = await evaluar(conRegla(baseDeMentira({ invitados: [filaInvitado("SBA1234")] }), false).prisma, { chapa: "SBA1234", instante: MARTES_9, camino });
        assert.equal(i.decision, "DENY", camino);
        assert.deepEqual([i.porque.nueva?.decision, i.porque.nueva?.regla], ["GRANT", "invitado"], camino);
    }
});

test("regla prendida: proveedor en horario e invitado exacto PERMITIDO por cualquier camino; parecido, DENEGADO", async () => {
    for (const camino of ["ANPR", "RTSP"] as const) {
        const pv = await evaluar(conRegla(baseDeMentira({ servicios: [SERVICIO] }), true).prisma, { chapa: "SJA5001", instante: MARTES_9, camino });
        assert.deepEqual([pv.decision, pv.regla, pv.evento, pv.unica], ["GRANT", "proveedor", "ALLOW", true], camino);
        assert.equal(pv.porque.nueva, undefined);
        assert.equal(pv.proveedor?.lote, "45");

        const fuera = await evaluar(conRegla(baseDeMentira({ servicios: [SERVICIO] }), true).prisma, { chapa: "SJA5001", instante: DOMINGO_23, camino });
        assert.deepEqual([fuera.decision, fuera.regla, fuera.evento], ["DENY", "proveedor-fuera-de-horario", "DENY"], camino);
        assert.match(fuera.textos.proveedor || "", /FUERA DE SU HORARIO/);

        const inv = await evaluar(conRegla(baseDeMentira({ invitados: [filaInvitado("SBA1234")] }), true).prisma, { chapa: "SBA1234", instante: MARTES_9, camino });
        assert.deepEqual([inv.decision, inv.regla, inv.evento], ["GRANT", "invitado", "ALLOW"], camino);
        assert.match(inv.textos.invitado || "", /^Invitado de Ana Pérez \(112\): Luis\.$/);

        const cerca = await evaluar(conRegla(baseDeMentira({ invitados: [filaInvitado("SBA1234")] }), true).prisma, { chapa: "SBA1284", instante: MARTES_9, camino });
        assert.deepEqual([cerca.decision, cerca.regla, cerca.evento], ["DENY", "desconocida", "UNKNOWN"], camino);
        assert.equal(cerca.porque.parecida?.a, "SBA1234");

        const res = await evaluar(conRegla(baseDeMentira({ credenciales: [CRED] }), true).prisma, { chapa: "SBA1001", instante: MARTES_9, camino });
        assert.deepEqual([res.decision, res.evento], ["GRANT", "ALLOW"], `${camino}: un residente es «permitido» para las reglas de aviso`);

        const nadie = await evaluar(conRegla(baseDeMentira(), true).prisma, { chapa: "SZZ0001", instante: MARTES_9, camino });
        assert.deepEqual([nadie.decision, nadie.evento], ["DENY", "UNKNOWN"], camino);

        const negra = await evaluar(conRegla(baseDeMentira({ vigiladas: [VIGILADA("SJA5001")], servicios: [SERVICIO] }), true).prisma, { chapa: "SJA5001", instante: MARTES_9, camino });
        assert.deepEqual([negra.decision, negra.regla], ["DENY", "lista-negra"], `${camino}: la lista negra manda sobre el proveedor en horario`);
        assert.equal(negra.textos.negra, "Lista negra: denuncia");
    }
});

test("la barrera en la lectora ANPR: lo que dijo la cámara, nunca «abrió el servidor»", async () => {
    const inv = await evaluar(conRegla(baseDeMentira({ invitados: [filaInvitado("SBA1234")] }), true).prisma, { chapa: "SBA1234", instante: MARTES_9, camino: "ANPR" });
    assert.deepEqual(inv.porque.barrera, { que: "la-camara-no-la-tiene", detalle: null });
    assert.equal(inv.porque.camara, null);
    const res = await evaluar(conRegla(baseDeMentira({ credenciales: [CRED] }), true).prisma, { chapa: "SBA1001", instante: MARTES_9, camino: "ANPR", camara: "blanca" });
    assert.deepEqual(res.porque.barrera, { que: "abrio-la-camara", detalle: null });
    const nadie = await evaluar(conRegla(baseDeMentira(), true).prisma, { chapa: "SZZ0001", instante: MARTES_9, camino: "ANPR" });
    assert.deepEqual(nadie.porque.barrera, { que: "no-corresponde", detalle: null });
    // Y lo que contesta el que abre de verdad (cámara leída por el servidor), de frase a dato.
    assert.equal(barreraDeServidor("DENY", null).que, "no-corresponde");
    assert.equal(barreraDeServidor("GRANT", null).que, "esta-camara-no-abre");
    assert.equal(barreraDeServidor("GRANT", "abierta por OmniVision").que, "abrio-el-servidor");
    assert.equal(barreraDeServidor("GRANT", "no se abrió (este servidor no abre barreras: falta OMNI_ABRE_BARRERAS=si)").que, "servidor-sin-llave");
    assert.equal(barreraDeServidor("GRANT", "ya se había abierto hace segundos").que, "ya-estaba-abierta");
    assert.deepEqual(barreraDeServidor("GRANT", "no se pudo abrir: timeout"), { que: "no-se-pudo-abrir", detalle: "no se pudo abrir: timeout" });
});

// ── Reevaluar: la corrección a mano y la relectura de OmniVision ────────────────────────────

const eventoSinLeer = (o: any = {}) => ({ id: "ev1", timestamp: MARTES_9, decision: "DENY", plateDetected: "NO_LEIDA", details: "Marca: X, Source: Server", porque: null, ...o });

test("reevaluar, en sombra: como antes, y con el instante del evento", async () => {
    // Corregir a mano la chapa de un proveedor: hoy queda denegado como desconocido.
    const b = conRegla(baseDeMentira({ servicios: [SERVICIO], eventos: [eventoSinLeer()] }), false);
    const r = await reevaluar(b.prisma, { eventoId: "ev1", chapa: "sja 5001", camino: "MANUAL" });
    assert.ok(r);
    assert.deepEqual([r.decision, r.regla], ["DENY", "desconocida"]);
    assert.deepEqual([r.porque.camino, r.porque.nueva?.decision, r.porque.nueva?.regla], ["MANUAL", "GRANT", "proveedor"]);
    assert.deepEqual(r.porque.antes, { decision: "DENY", regla: null });
    assert.deepEqual({ ...r.datos, porque: null }, { plateDetected: "SJA5001", plateNumber: "SJA5001", accessType: "PLATE", userId: null, credentialId: null, decision: "DENY", porque: null });

    // La relectura valida al residente, como antes; y no valida ni sigue probando si está en lista negra.
    const ok = await reevaluar(conRegla(baseDeMentira({ credenciales: [CRED], eventos: [eventoSinLeer()] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "RELECTURA" });
    assert.deepEqual([ok?.decision, ok?.regla, ok?.noSeguir, ok?.datos.userId, ok?.datos.credentialId], ["GRANT", "padron", false, "u1", "c1"]);
    assert.equal(ok?.porque.camino, "RELECTURA");
    const negra = await reevaluar(conRegla(baseDeMentira({ credenciales: [CRED], vigiladas: [VIGILADA("SBA1001")], eventos: [eventoSinLeer()] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "RELECTURA" });
    assert.deepEqual([negra?.decision, negra?.noSeguir], ["DENY", true]);
    const modo = await reevaluar(conRegla(baseDeMentira({ ajustes: { MODE_LPR: "BLACKLIST" }, credenciales: [CRED], eventos: [eventoSinLeer()] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "RELECTURA" });
    assert.deepEqual([modo?.decision, modo?.regla, modo?.noSeguir], ["DENY", "modo-lista-negra", true]);
    // Una candidata que no es de nadie: no se valida, y se prueba con la siguiente.
    const nadie = await reevaluar(conRegla(baseDeMentira({ eventos: [eventoSinLeer()] }), false).prisma, { eventoId: "ev1", chapa: "SZZ0001", camino: "RELECTURA" });
    assert.deepEqual([nadie?.decision, nadie?.noSeguir], ["DENY", false]);
    assert.equal(await reevaluar(b.prisma, { eventoId: "no-existe", chapa: "SBA1001", camino: "MANUAL" }), null);
});

test("reevaluar, con la regla prendida: el proveedor corregido a mano queda permitido, y se conserva lo que dijo la cámara", async () => {
    const b = conRegla(baseDeMentira({ servicios: [SERVICIO], eventos: [eventoSinLeer()] }), true);
    const r = await reevaluar(b.prisma, { eventoId: "ev1", chapa: "SJA5001", camino: "MANUAL" });
    assert.deepEqual([r?.decision, r?.regla, r?.de?.lote], ["GRANT", "proveedor", "45"]);
    assert.deepEqual(r?.porque.antes, { decision: "DENY", regla: null });
    assert.deepEqual(r?.porque.barrera, { que: "no-se-acciona", detalle: null }, "corregir la matrícula no abre nada");

    // El evento es del domingo a las 23: aunque se corrija un martes, el proveedor estaba fuera de horario.
    const tarde = await reevaluar(conRegla(baseDeMentira({ servicios: [SERVICIO], eventos: [eventoSinLeer({ timestamp: DOMINGO_23 })] }), true).prisma, { eventoId: "ev1", chapa: "SJA5001", camino: "MANUAL" });
    assert.deepEqual([tarde?.decision, tarde?.regla], ["DENY", "proveedor-fuera-de-horario"]);

    // La cámara había abierto con su lista: si después se corrige la chapa a una que no es de nadie, abrió igual.
    const antes: PorqueLpr = { v: 1, regla: "camara-blanca", camino: "ANPR", de: null, camara: "blanca", barrera: { que: "abrio-la-camara", detalle: null }, parecida: null, unica: true };
    const cam = await reevaluar(conRegla(baseDeMentira({ eventos: [eventoSinLeer({ decision: "GRANT", porque: antes })] }), true).prisma, { eventoId: "ev1", chapa: "SZZ0001", camino: "MANUAL" });
    assert.deepEqual([cam?.decision, cam?.regla, cam?.porque.camara], ["GRANT", "camara-blanca", "blanca"]);
    assert.deepEqual(cam?.porque.antes, { decision: "GRANT", regla: "camara-blanca" });
    assert.deepEqual(cam?.porque.barrera, { que: "abrio-la-camara", detalle: null });

    // OmniVision lee a un proveedor en horario: se valida. A uno en lista negra: no, y no se sigue probando.
    const om = await reevaluar(conRegla(baseDeMentira({ servicios: [SERVICIO], eventos: [eventoSinLeer()] }), true).prisma, { eventoId: "ev1", chapa: "SJA5001", camino: "RELECTURA" });
    assert.deepEqual([om?.decision, om?.regla, om?.porque.camino, om?.noSeguir], ["GRANT", "proveedor", "RELECTURA", false]);
    const neg = await reevaluar(conRegla(baseDeMentira({ vigiladas: [VIGILADA("SZZ0001")], eventos: [eventoSinLeer()] }), true).prisma, { eventoId: "ev1", chapa: "SZZ0001", camino: "RELECTURA" });
    assert.deepEqual([neg?.decision, neg?.noSeguir], ["DENY", true]);
});

// ── Con qué se leyó, y qué absorbió el antirrebote ──────────────────────────────────────────

test("la lectura queda en el porqué: quién leyó, con qué confianza y qué caracteres se resolvieron", async () => {
    const b = conRegla(baseDeMentira({ credenciales: [CRED] }), false);
    const anpr = await evaluar(b.prisma, { chapa: "SBA1001", instante: MARTES_9, camino: "ANPR", lectura: { lector: "camara", confianza: 97 } });
    assert.deepEqual(anpr.porque.lectura, { lector: "camara", confianza: 97 });
    const rtsp = await evaluar(b.prisma, { chapa: "SBA1001", instante: MARTES_9, camino: "RTSP", lectura: { lector: "omnivision", confianza: 93, lecturas: 4, cuadros: 6, dudas: [{ i: 6, gano: "1", contra: "I" }], molde: [{ i: 3, de: "O", a: "0" }] } });
    assert.deepEqual(rtsp.porque.lectura, { lector: "omnivision", confianza: 93, lecturas: 4, cuadros: 6, dudas: [{ i: 6, gano: "1", contra: "I" }], molde: [{ i: 3, de: "O", a: "0" }] });
    // Lo que no cierra se descarta: una confianza fuera de rango, una duda sin letra, un molde que no cambia nada.
    assert.deepEqual(lecturaDe({ lector: "omnivision", confianza: 250, lecturas: 2, dudas: [{ i: 2, gano: "", contra: "B" }, { i: 99, gano: "8", contra: "B" }], molde: [{ i: 1, de: "A", a: "A" }] }), { lector: "omnivision", lecturas: 2 });
    assert.equal(lecturaDe({ lector: "camara" }), null, "sin ningún dato no se guarda una lectura vacía");
    assert.equal((await evaluar(b.prisma, { chapa: "SBA1001", instante: MARTES_9, camino: "ANPR", lectura: { lector: "camara", confianza: null } })).porque.lectura, undefined);
    // Visto en el lab al desplegar: una lectora manda confianza 0 cuando no leyó, y la ficha decía «la leyó con 0 %».
    assert.equal(lecturaDe({ lector: "camara", confianza: 0 }), null, "un 0 es que no mandó confianza, no una lectura al 0 %");
    assert.equal((await evaluar(b.prisma, { chapa: "NO_LEIDA", instante: MARTES_9, camino: "ANPR", sinLeer: true, lectura: { lector: "camara", confianza: 85 } })).porque.lectura, undefined, "sin matrícula no hay con qué se leyó");
    // Reevaluar no pierde con qué había leído la cámara ni lo que el evento había absorbido.
    const ev = eventoSinLeer({ plateDetected: "SBA1081", porque: { v: 1, regla: "desconocida", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, lectura: { lector: "camara", confianza: 88 }, antirrebote: { pasada: 2, hasta: "2026-11-24T12:00:10.000Z" }, geometria: { v: 1, cajas: [{ x: 0.2, y: 0.6, w: 0.04, h: 0.02, s: 0 }], camara: "reverse", indice: 7 } } });
    const r = await reevaluar(conRegla(baseDeMentira({ credenciales: [CRED], eventos: [ev] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "MANUAL" });
    assert.deepEqual(r?.porque.lectura, { lector: "camara", confianza: 88 });
    assert.deepEqual(r?.porque.antirrebote, { pasada: 2, hasta: "2026-11-24T12:00:10.000Z" });
    // Ni dónde estaba la matrícula en el cuadro (lib-geometria-anpr): es del momento del paso.
    assert.deepEqual((r?.porque as { geometria?: unknown }).geometria, { v: 1, cajas: [{ x: 0.2, y: 0.6, w: 0.04, h: 0.02, s: 0 }], camara: "reverse", indice: 7 });
    // Y la corrección por OmniVision lleva con qué confianza leyó la suya.
    const c = await corregirPorRelectura(conRegla(baseDeMentira({ credenciales: [CRED], eventos: [eventoSinLeer({ plateDetected: "SBA1081" })] }), false).prisma, { eventoId: "ev1", omni: "SBA1001", confianza: 91 });
    assert.deepEqual(c.r?.porque.corregida, { leida: "SBA1081", a: "SBA1001", por: "omnivision", confianza: 91 });
    // OmniVision completa una que la cámara no leyó: ahí «con qué se leyó» es lo de OmniVision.
    const completa = await reevaluar(conRegla(baseDeMentira({ credenciales: [CRED], eventos: [eventoSinLeer()] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "RELECTURA", lectura: { lector: "omnivision", confianza: 87 } });
    assert.deepEqual(completa?.porque.lectura, { lector: "omnivision", confianza: 87 });
    assert.equal(fraseDelPorque(completa?.porque).lectura, "OmniVision la leyó con 87 % de confianza.");
    // …pero si la cámara había leído, se conserva lo de la cámara aunque quien reevalúa mande lo suyo.
    const pisa = await reevaluar(conRegla(baseDeMentira({ credenciales: [CRED], eventos: [ev] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "RELECTURA", lectura: { lector: "omnivision", confianza: 87 } });
    assert.deepEqual(pisa?.porque.lectura, { lector: "camara", confianza: 88 });
});

test("una lectura repetida se le anota al evento que ya estaba, con la capa de antirrebote que actuó", async () => {
    const ev = { id: "ev1", porque: { v: 1, regla: "padron" } as any };
    const b = baseDeMentira({ eventos: [ev] });
    assert.equal(await anotarRepeticion(b.prisma, "ev1", "pasada", new Date("2026-11-24T12:00:08Z")), true);
    assert.equal(await anotarRepeticion(b.prisma, "ev1", "quieto", new Date("2026-11-24T12:03:00Z")), true);
    assert.equal(await anotarRepeticion(b.prisma, "ev1", "quieto", new Date("2026-11-24T12:04:00Z")), true);
    assert.deepEqual(b.d.eventos[0].porque.antirrebote, { pasada: 1, quieto: 2, hasta: "2026-11-24T12:04:00.000Z" });
    // Una capa que no existe, un evento que no está o uno anterior (sin porqué): no escribe, y no tira.
    assert.equal(await anotarRepeticion(b.prisma, "ev1", "otra" as any), false);
    assert.equal(await anotarRepeticion(b.prisma, "no-existe", "pasada"), false);
    assert.equal(await anotarRepeticion(baseDeMentira({ eventos: [{ id: "viejo", porque: null }] }).prisma, "viejo", "pasada"), false);
    assert.equal(await anotarRepeticion(baseDeMentira({ rompe: ["repeticion"], eventos: [ev] }).prisma, "ev1", "pasada"), false);
});

// ── Corregir no pierde lo que se leyó ───────────────────────────────────────────────────────

test("corregir una matrícula guarda lo que había leído la cámara, y la primera lectura es la que queda", async () => {
    // A mano, sobre una lectura: queda qué leyó la cámara, a qué se corrigió y que fue a mano.
    const b = conRegla(baseDeMentira({ credenciales: [CRED], eventos: [eventoSinLeer({ plateDetected: "SBA1081" })] }), false);
    const r = await reevaluar(b.prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "MANUAL" });
    assert.deepEqual(r?.porque.corregida, { leida: "SBA1081", a: "SBA1001", por: "mano" });
    assert.equal(r?.datos.porque.corregida?.leida, "SBA1081", "viaja con lo que se escribe en el evento");
    assert.equal(r?.datos.plateDetected, "SBA1001");
    // Se vuelve a corregir: lo que se conserva es la lectura de la cámara, no la corrección intermedia.
    Object.assign(b.d.eventos[0], r!.datos);
    const otra = await reevaluar(b.prisma, { eventoId: "ev1", chapa: "SBA1007", camino: "MANUAL" });
    assert.deepEqual(otra?.porque.corregida, { leida: "SBA1081", a: "SBA1007", por: "mano" });
    // Volver a lo que leyó la cámara la deja sin marca: ya no está corregida.
    Object.assign(b.d.eventos[0], otra!.datos);
    const vuelve = await reevaluar(b.prisma, { eventoId: "ev1", chapa: "SBA1081", camino: "MANUAL" });
    assert.equal(vuelve?.porque.corregida, undefined);
    // Completar una NO_LEIDA no es una corrección: no había lectura que perder.
    const sin = await reevaluar(conRegla(baseDeMentira({ credenciales: [CRED], eventos: [eventoSinLeer()] }), false).prisma, { eventoId: "ev1", chapa: "SBA1001", camino: "MANUAL" });
    assert.equal(sin?.porque.corregida, undefined);
});

test("OmniVision corrige sola una mala lectura sólo si leyó, en la misma foto, la matrícula de alguien", async () => {
    const con = (o: Parameters<typeof baseDeMentira>[0], unica = false) => conRegla(baseDeMentira(o), unica).prisma;
    const ev = (o: any = {}) => eventoSinLeer({ plateDetected: "SBA1081", ...o });
    // La cámara leyó una desconocida y OmniVision leyó la de un residente, a una letra: se corrige.
    const si = await corregirPorRelectura(con({ credenciales: [CRED], eventos: [ev()] }), { eventoId: "ev1", omni: "sba 1001" });
    assert.deepEqual([si.aplicar, si.motivo, si.camara], [true, "padron", "SBA1081"]);
    assert.deepEqual(si.r?.porque.corregida, { leida: "SBA1081", a: "SBA1001", por: "omnivision" });
    assert.deepEqual([si.r?.decision, si.r?.datos.credentialId, si.r?.porque.camino], ["GRANT", "c1", "RELECTURA"]);
    // OmniVision leyó lo mismo que la cámara: la cámara leyó bien, no hay nada que corregir.
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], eventos: [ev()] }), { eventoId: "ev1", omni: "SBA1081" }).then((x) => [x.aplicar, x.motivo]), [false, "coinciden"]);
    // Leyó la de un residente pero no se parece a la de la cámara: es OTRO vehículo de la foto.
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], eventos: [ev({ plateDetected: "MAB4477" })] }), { eventoId: "ev1", omni: "SBA1001" }).then((x) => [x.aplicar, x.motivo]), [false, "no-se-parecen"]);
    // Leyó algo parecido que tampoco es de nadie: no se corrige (el parecido solo no prueba nada).
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], eventos: [ev()] }), { eventoId: "ev1", omni: "SBA1087" }).then((x) => [x.aplicar, x.motivo]), [false, "no-es-de-nadie"]);
    // El evento ya es de alguien, o lo permitió la cámara: no se toca.
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], eventos: [ev({ credentialId: "c9" })] }), { eventoId: "ev1", omni: "SBA1001" }).then((x) => [x.aplicar, x.motivo]), [false, "el-evento-ya-es-de-alguien"]);
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], eventos: [ev({ decision: "GRANT" })] }), { eventoId: "ev1", omni: "SBA1001" }).then((x) => [x.aplicar, x.motivo]), [false, "el-evento-ya-es-de-alguien"]);
    // La cámara no había leído: eso es validar una NO_LEIDA, otro camino.
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], eventos: [eventoSinLeer()] }), { eventoId: "ev1", omni: "SBA1001" }).then((x) => [x.aplicar, x.motivo]), [false, "la-camara-no-leyo"]);
    // Lista negra: no se corrige a «permitido».
    assert.deepEqual(await corregirPorRelectura(con({ credenciales: [CRED], vigiladas: [VIGILADA("SBA1001")], eventos: [ev()] }), { eventoId: "ev1", omni: "SBA1001" }).then((x) => [x.aplicar, x.motivo]), [false, "lista-negra"]);
    // Con la regla única prendida vale también para el proveedor en horario…
    const pv = await corregirPorRelectura(con({ servicios: [SERVICIO], eventos: [ev({ plateDetected: "SJA5081" })] }, true), { eventoId: "ev1", omni: "SJA5001" });
    assert.deepEqual([pv.aplicar, pv.motivo], [true, "proveedor"]);
    // …pero nunca porque la cámara la tuviera en su lista: eso no dice de quién es lo que leyó OmniVision.
    const antes: PorqueLpr = { v: 1, regla: "desconocida", camino: "ANPR", de: null, camara: "blanca", barrera: null, parecida: null, unica: true };
    assert.deepEqual(await corregirPorRelectura(con({ eventos: [ev({ porque: antes })] }, true), { eventoId: "ev1", omni: "SBA1087" }).then((x) => [x.aplicar, x.motivo]), [false, "no-es-de-nadie"]);
    olvidarAjuste();
});

// ── La cámara leída por el servidor, de punta a punta ───────────────────────────────────────

/** Carga `registrarPasoPorAcceso` con la base de mentira y sin red: sockets, avisos y el relé son de mentira. */
function pasoConBase(b: Base) {
    const avisos: any[] = [], sockets: any[] = [], reles: string[] = [];
    const poner = (modulo: string, exports: any) => {
        const archivo = require.resolve(path.join(RAIZ, "src", modulo));
        require.cache[archivo] = { id: archivo, filename: archivo, loaded: true, exports, children: [], paths: [] } as any;
    };
    poner("lib/prisma.ts", { prisma: b.prisma });
    poner("lib/avisar.ts", { avisarPorSocket: (tipo: string, datos: any) => sockets.push({ tipo, datos }) });
    poner("lib/reglas-notificacion.ts", { notificarEvento: async (e: any) => { avisos.push(e); return 0; } });
    poner("lib/visitas/motor.ts", { alLeerMatricula: async () => undefined });
    poner("lib/drivers/HikvisionDriver.ts", { HikvisionDriver: class { async abrirRele(d: any) { reles.push(d.id); return { ok: true }; } } });
    for (const m of ["lib/paso-por-acceso.ts", "lib/barrera-omnivision.ts"]) delete require.cache[require.resolve(path.join(RAIZ, "src", m))];
    const { registrarPasoPorAcceso } = require(path.join(RAIZ, "src", "lib/paso-por-acceso.ts")) as typeof import("@/lib/paso-por-acceso");
    return { registrarPasoPorAcceso, avisos, sockets, reles };
}
const LECTURA = (plate: string, o: any = {}) => ({ sightingId: "s1", plate, deviceId: "cam1", eventType: "ENTRY", confidence: 0.93, reads: 4, snapshotUrl: "/x.jpg", timestamp: MARTES_9, ...o });
const CAMARA = (o: any = {}) => ({ id: "cam1", name: "Entrada", trackAcceso: true, lprAbre: false, brand: "HIKVISION", ...o });

test("cámara leída por el servidor, en sombra: la decisión es la de hoy y el porqué anota la nueva", async () => {
    const b = conRegla(baseDeMentira({ servicios: [SERVICIO], equipos: [CAMARA()] }), false);
    const p = pasoConBase(b);
    const id = await p.registrarPasoPorAcceso(LECTURA("SJA5001"));
    const ev = b.d.eventos.find((e) => e.id === id);
    assert.equal(ev.decision, "DENY");
    assert.equal(ev.details, "Metodo: RTSP Detect, Confianza: 93%, Lecturas: 4, Source: Server", "`details` queda con las mismas palabras de siempre");
    assert.deepEqual([ev.porque.v, ev.porque.regla, ev.porque.camino, ev.porque.unica], [1, "desconocida", "RTSP", false]);
    assert.deepEqual([ev.porque.nueva.decision, ev.porque.nueva.regla], ["GRANT", "proveedor"]);
    assert.deepEqual(ev.porque.barrera, { que: "no-corresponde", detalle: null });
    assert.equal(p.avisos[0].evento, "UNKNOWN", "a las reglas de aviso, lo de hoy");
    assert.equal(p.sockets[0].datos.proveedor, null);

    assert.deepEqual(ev.porque.lectura, { lector: "omnivision", confianza: 93, lecturas: 4 }, "con qué se leyó, además de en `details`");
    // La misma matrícula en la misma cámara un minuto después: no abre otro evento, y queda anotado en el primero.
    const otra = await p.registrarPasoPorAcceso(LECTURA("SJA5001", { timestamp: new Date(MARTES_9.getTime() + 60_000) }));
    assert.equal(otra, id);
    assert.equal(b.d.eventos.length, 1);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(b.d.eventos[0].porque.antirrebote?.pasada, 1);

    // Un residente: permitido, como siempre, y sin diferencia.
    const b2 = conRegla(baseDeMentira({ credenciales: [CRED], equipos: [CAMARA()] }), false);
    const p2 = pasoConBase(b2);
    await p2.registrarPasoPorAcceso(LECTURA("SBA1001"));
    const ev2 = b2.d.eventos[0];
    assert.deepEqual([ev2.decision, ev2.userId, ev2.credentialId, ev2.porque.regla, ev2.porque.nueva], ["GRANT", "u1", "c1", "padron", undefined]);
    assert.equal(p2.avisos[0].evento, "ALLOW");
});

test("cámara leída por el servidor, regla prendida: abre para el proveedor sólo con las tres llaves, y lo anota", async () => {
    const llave = process.env.OMNI_ABRE_BARRERAS;
    try {
        // Cámara que no tiene «Abre la barrera»: permitido, y no se toca nada.
        delete process.env.OMNI_ABRE_BARRERAS;
        const b0 = conRegla(baseDeMentira({ servicios: [SERVICIO], equipos: [CAMARA()] }), true);
        const p0 = pasoConBase(b0);
        await p0.registrarPasoPorAcceso(LECTURA("SJA5001"));
        const e0 = b0.d.eventos[0];
        assert.deepEqual([e0.decision, e0.porque.regla, e0.porque.barrera.que], ["GRANT", "proveedor", "esta-camara-no-abre"]);
        assert.deepEqual(p0.reles, []);
        assert.equal(p0.avisos[0].evento, "ALLOW");
        assert.equal(p0.sockets[0].datos.proveedor.lote, "45");
        assert.match(e0.details, /^Proveedor habilitado: Jardinero Ramón del lote 45 .*, Metodo: RTSP Detect/);

        // Con «Abre la barrera» pero el servidor sin la llave: permitido, no abre, y dice por qué.
        const b1 = conRegla(baseDeMentira({ servicios: [SERVICIO], equipos: [CAMARA({ lprAbre: true })] }), true);
        const p1 = pasoConBase(b1);
        await p1.registrarPasoPorAcceso(LECTURA("SJA5001"));
        assert.deepEqual([b1.d.eventos[0].decision, b1.d.eventos[0].porque.barrera.que], ["GRANT", "servidor-sin-llave"]);
        assert.match(b1.d.eventos[0].details, /Barrera: no se abrió \(este servidor no abre barreras/);
        assert.deepEqual(p1.reles, []);

        // Con las tres llaves: abre, y queda anotado.
        process.env.OMNI_ABRE_BARRERAS = "si";
        const b2 = conRegla(baseDeMentira({ servicios: [SERVICIO], equipos: [CAMARA({ lprAbre: true })] }), true);
        const p2 = pasoConBase(b2);
        await p2.registrarPasoPorAcceso(LECTURA("SJA5001"));
        assert.deepEqual([b2.d.eventos[0].decision, b2.d.eventos[0].porque.barrera.que], ["GRANT", "abrio-el-servidor"]);
        assert.deepEqual(p2.reles, ["cam1"]);

        // Con las tres llaves y fuera de horario, o en lista negra: no abre.
        const b3 = conRegla(baseDeMentira({ servicios: [SERVICIO], equipos: [CAMARA({ id: "cam2", lprAbre: true })] }), true);
        const p3 = pasoConBase(b3);
        await p3.registrarPasoPorAcceso(LECTURA("SJA5001", { deviceId: "cam2", timestamp: DOMINGO_23 }));
        assert.deepEqual([b3.d.eventos[0].decision, b3.d.eventos[0].porque.regla, b3.d.eventos[0].porque.barrera.que], ["DENY", "proveedor-fuera-de-horario", "no-corresponde"]);
        assert.equal(p3.avisos[0].evento, "DENY");
        const b4 = conRegla(baseDeMentira({ servicios: [SERVICIO], vigiladas: [VIGILADA("SJA5001")], equipos: [CAMARA({ id: "cam3", lprAbre: true })] }), true);
        const p4 = pasoConBase(b4);
        await p4.registrarPasoPorAcceso(LECTURA("SJA5001", { deviceId: "cam3" }));
        assert.deepEqual([b4.d.eventos[0].decision, b4.d.eventos[0].porque.regla], ["DENY", "lista-negra"]);
        assert.deepEqual([...p3.reles, ...p4.reles], []);

        // El invitado vigente, con la matrícula exacta, también abre; el parecido no.
        const b5 = conRegla(baseDeMentira({ invitados: [filaInvitado("SBA1234")], equipos: [CAMARA({ id: "cam4", lprAbre: true })] }), true);
        const p5 = pasoConBase(b5);
        await p5.registrarPasoPorAcceso(LECTURA("SBA1234", { deviceId: "cam4" }));
        assert.deepEqual([b5.d.eventos[0].decision, b5.d.eventos[0].porque.regla, b5.d.eventos[0].porque.barrera.que], ["GRANT", "invitado", "abrio-el-servidor"]);
        assert.equal(p5.avisos[0].evento, "ALLOW", "un invitado permitido no es «desconocido» para las reglas");
        const b6 = conRegla(baseDeMentira({ invitados: [filaInvitado("SBA1234")], equipos: [CAMARA({ id: "cam5", lprAbre: true })] }), true);
        const p6 = pasoConBase(b6);
        await p6.registrarPasoPorAcceso(LECTURA("SBA1284", { deviceId: "cam5" }));
        assert.deepEqual([b6.d.eventos[0].decision, b6.d.eventos[0].porque.parecida.a], ["DENY", "SBA1234"]);
        assert.deepEqual(p6.reles, []);
    } finally {
        if (llave == null) delete process.env.OMNI_ABRE_BARRERAS; else process.env.OMNI_ABRE_BARRERAS = llave;
        olvidarAjuste();
    }
});

// ── La frase de la ficha ────────────────────────────────────────────────────────────────────

const pq = (o: Partial<PorqueLpr>): PorqueLpr => ({ v: 1, regla: "desconocida", camino: "ANPR", de: null, camara: null, barrera: null, parecida: null, unica: true, ...o });
const ANA = { tipo: "padron" as const, nombre: "Ana Pérez", lote: "112", anfitrion: null };
const RAMON = { tipo: "proveedor" as const, nombre: "Jardinero Ramón", lote: "45", anfitrion: null, cuando: "mar, vie · 08:00 a 12:00" };
const LUIS = { tipo: "invitado" as const, nombre: "Luis", lote: "112", anfitrion: "Ana Pérez" };

test("frase: cada regla dice por qué, de quién es, cómo llegó y qué pasó con la barrera", () => {
    const f = fraseDelPorque(pq({ regla: "padron", de: ANA, camara: "blanca", barrera: { que: "abrio-la-camara", detalle: null } }));
    assert.deepEqual([f.hay, f.regla, f.frase], [true, "Del padrón", "Es del padrón: Ana Pérez (lote 112)."]);
    assert.equal(f.camino, "La leyó la lectora de la cámara (ANPR).");
    assert.match(f.barrera || "", /lista blanca: abre sola/);

    assert.equal(fraseDelPorque(pq({ regla: "proveedor", de: RAMON })).frase, "Es Jardinero Ramón, del lote 45 (viene mar, vie · 08:00 a 12:00), con la entrada habilitada y dentro de su horario.");
    assert.match(fraseDelPorque(pq({ regla: "proveedor-fuera-de-horario", de: RAMON })).frase, /del lote 45 .*fuera de sus días y horario/);
    assert.equal(fraseDelPorque(pq({ regla: "invitado", de: LUIS })).frase, "Es Luis, invitado de Ana Pérez (112), con la invitación vigente.");
    assert.match(fraseDelPorque(pq({ regla: "lista-negra", de: ANA })).frase, /lista negra\. Es de Ana Pérez \(lote 112\), pero la lista negra manda/);
    assert.equal(fraseDelPorque(pq({ regla: "lista-negra" })).frase, "La matrícula está en lista negra.");
    assert.match(fraseDelPorque(pq({ regla: "camara-negra" })).frase, /lista negra/);
    assert.match(fraseDelPorque(pq({ regla: "modo-lista-negra", de: ANA })).frase, /modo «lista negra».*Ana Pérez/);
    assert.equal(fraseDelPorque(pq({ regla: "sin-lectura" })).frase, "No se leyó la matrícula.");
    assert.match(fraseDelPorque(pq({ regla: "desconocida" })).frase, /ni de un proveedor.*ni de un invitado vigente/);

    // El invitado en una lectora: permitido, pero no se afirma que la barrera abrió.
    const inv = fraseDelPorque(pq({ regla: "invitado", de: LUIS, barrera: { que: "la-camara-no-la-tiene", detalle: null } }));
    assert.match(inv.barrera || "", /no informó tenerla en su lista/);
    assert.match(inv.barrera || "", /el servidor no la acciona/);
    assert.doesNotMatch(inv.barrera || "", /se abrió/);

    // La cámara la tiene y el padrón no: se advierte.
    const cam = fraseDelPorque(pq({ regla: "camara-blanca", camara: "blanca" }));
    assert.equal(cam.avisos.length, 1);
    assert.match(cam.avisos[0], /en la lista de la cámara y no en el padrón/);
    assert.deepEqual(fraseDelPorque(pq({ regla: "camara-blanca", camara: "blanca", de: ANA })).avisos, []);

    // Parecida a la de un invitado.
    const par = fraseDelPorque(pq({ parecida: { a: "SBA1234", de: LUIS } }));
    assert.match(par.avisos[0], /Se parece a SBA1234, la matrícula de Luis, invitado de Ana Pérez/);

    // Reevaluada a mano: dice que se cargó a mano y cómo estaba.
    const man = fraseDelPorque(pq({ regla: "proveedor", de: RAMON, camino: "MANUAL", antes: { decision: "DENY", regla: "sin-lectura" }, barrera: { que: "no-se-acciona", detalle: null } }));
    assert.equal(man.camino, "La matrícula se cargó a mano.");
    assert.equal(man.antes, "Antes de esto el evento estaba DENEGADO (sin lectura).");
    assert.match(man.barrera || "", /no acciona la barrera/);

    // Corregida: dice qué había leído la cámara y quién la corrigió.
    assert.equal(fraseDelPorque(pq({ regla: "padron", de: ANA, camino: "RELECTURA", corregida: { leida: "SBA1081", a: "SBA1001", por: "omnivision" } })).correccion,
        "La cámara leyó SBA1081. Se corrigió sola a SBA1001: OmniVision leyó esa matrícula en la misma foto. Cambió el 6.º carácter (8 → 0). La lectura original queda guardada.");
    assert.equal(fraseDelPorque(pq({ regla: "padron", de: ANA, camino: "MANUAL", corregida: { leida: "SBA1081", a: "SBA1001", por: "mano" } })).correccion,
        "La cámara leyó SBA1081. Se corrigió a mano a SBA1001. Cambió el 6.º carácter (8 → 0). La lectura original queda guardada.");
    assert.equal(fraseDelPorque(pq({ regla: "padron", de: ANA })).correccion, null);
    assert.equal(fraseDelPorque(pq({ regla: "padron", de: ANA, camino: "RELECTURA", corregida: { leida: "SBA1081", a: "SBA1001", por: "omnivision" } })).camino, "OmniVision releyó la foto del evento.", "la cámara sí había leído: no se dice que no leyó");

    // Con qué se leyó.
    assert.equal(fraseDelPorque(pq({ lectura: { lector: "camara", confianza: 97 } })).lectura, "La cámara la leyó con 97 % de confianza.");
    assert.equal(fraseDelPorque(pq({ camino: "RTSP", lectura: { lector: "omnivision", confianza: 93, lecturas: 4, cuadros: 6, dudas: [{ i: 6, gano: "1", contra: "I" }], molde: [{ i: 3, de: "O", a: "0" }] } })).lectura,
        "OmniVision la leyó en 4 de 6 cuadros, con 93 % de confianza. Los cuadros no coincidieron en el 7.º carácter (ganó 1 contra I). Por la forma de la matrícula se tomó O como 0 en el 4.º carácter.");
    assert.equal(fraseDelPorque(pq({ lectura: { lector: "omnivision", lecturas: 3, cuadros: 3 } })).lectura, "OmniVision la leyó en los 3 cuadros.");
    // Lo que ya quedó guardado mal no se muestra mal: un 0 no es una confianza, y sin matrícula no hay lectura.
    assert.equal(fraseDelPorque(pq({ lectura: { lector: "camara", confianza: 0 } })).lectura, null);
    assert.equal(fraseDelPorque(pq({ regla: "sin-lectura", lectura: { lector: "camara", confianza: 85 } })).lectura, null);
    assert.equal(fraseDelPorque(pq({ regla: "sin-lectura" })).camino, "La lectora de la cámara (ANPR) avisó el paso, sin matrícula.", "no dice «la leyó» de algo que no se leyó");
    assert.equal(fraseDelPorque(pq({})).lectura, null);
    // Qué carácter cambió en una corrección, y con qué confianza leyó OmniVision la suya.
    assert.match(fraseDelPorque(pq({ corregida: { leida: "SBA1081", a: "SBA1001", por: "omnivision", confianza: 91 } })).correccion || "", /con 91 % de confianza\. Cambió el 6\.º carácter \(8 → 0\)\. La lectura original queda guardada\.$/);
    assert.doesNotMatch(fraseDelPorque(pq({ corregida: { leida: "SBA108", a: "SBA1001", por: "mano" } })).correccion || "", /Cambió/, "con otro largo no se dice qué carácter");
    // Lo que absorbió el antirrebote.
    assert.equal(fraseDelPorque(pq({ antirrebote: { pasada: 2, quieto: 3, hasta: "2026-11-24T19:42:00.000Z" } })).antirrebote,
        "Este evento absorbió 5 lecturas repetidas del mismo vehículo, que no abrieron un evento nuevo: 2 de la misma pasada (la cámara avisó otra vez a los pocos segundos) y 3 con el vehículo quieto frente a la cámara. La última, a las 16:42.");
    assert.equal(fraseDelPorque(pq({ antirrebote: { rebote: 1 } })).antirrebote, "Este evento absorbió 1 lectura repetida del mismo vehículo, que no abrió un evento nuevo: 1 recibida casi al mismo tiempo.");
    assert.equal(fraseDelPorque(pq({ antirrebote: {} })).antirrebote, null);

    // Qué pasó con la barrera de una cámara leída por el servidor.
    assert.equal(fraseDelPorque(pq({ camino: "RTSP", barrera: { que: "no-se-pudo-abrir", detalle: "no se pudo abrir: timeout" } })).barrera, "No se pudo abrir la barrera: timeout.");
    assert.match(fraseDelPorque(pq({ camino: "RTSP", barrera: { que: "servidor-sin-llave", detalle: null } })).barrera || "", /no tiene habilitado abrir barreras/);
});

test("frase: en sombra dice lo que se miró y qué decidiría la regla única; y nunca inventa", () => {
    const s = fraseDelPorque(pq({ camino: "RTSP", unica: false, nueva: { decision: "GRANT", regla: "proveedor", de: RAMON } }));
    assert.equal(s.frase, "La matrícula no es de nadie del padrón.", "en sombra este camino sólo miró el padrón: no se afirma más que eso");
    assert.match(s.sombra || "", /^Con la regla única quedaría PERMITIDO: es Jardinero Ramón, del lote 45/);
    assert.equal(fraseDelPorque(pq({})).sombra, null);
    const av = fraseDelPorque(pq({ regla: "padron", de: ANA, unica: false, evento: "DENY", nueva: { cambia: "aviso", decision: "GRANT", regla: "padron", evento: "ALLOW" } }));
    assert.equal(av.sombra, "Con la regla única la decisión sería la misma, pero a las reglas de aviso les llegaría «permitido» en lugar de «denegado».");

    for (const viejo of [null, undefined, "", "texto"]) {
        const f = fraseDelPorque(viejo);
        assert.equal(f.hay, false);
        assert.match(f.frase, /no tiene la explicación guardada/);
        assert.equal(f.regla, null);
    }
    const otra = fraseDelPorque({ v: 2, regla: "padron", camino: "ANPR" });
    assert.equal(otra.hay, false);
    assert.match(otra.frase, /otra versión \(v2\)/);
    assert.equal(fraseDelPorque({ v: 1, regla: "algo-que-no-existe" }).hay, false);
});

// ── Que nadie vuelva a decidir por su cuenta ────────────────────────────────────────────────

/**
 * Lo que delata una copia de la regla en uno de los cuatro caminos: mirar el modo del sitio,
 * consultar la lista negra o los proveedores por su cuenta, o comparar la decisión con valores
 * que no toma. Exportada para poder correrla contra una versión vieja del archivo.
 */
export function decidePorSuCuenta(archivo: string, fuente: string): string[] {
    const sin = fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const mal: string[] = [];
    if (/MODE_LPR/.test(sin)) mal.push("lee MODE_LPR");
    if (/\bestaEnListaNegra\s*\(/.test(sin)) mal.push("consulta la lista negra por su cuenta");
    if (/\bproveedorPorChapa\s*\(/.test(sin)) mal.push("consulta los proveedores por su cuenta");
    // Sólo la decisión de la matrícula: el aviso de ROSTROS de server.js tiene la misma comparación
    // (finalDecision) y es otro cambio; queda anotado en las tareas, no se toca acá.
    if (/\b(accessDecision|decision)\s*===\s*"GRANTED"/.test(sin)) mal.push("compara la decisión con \"GRANTED\"");
    if (!/\b(evaluar|evaluarDecision|reevaluar)\s*\(/.test(sin)) mal.push("no llama a la regla única");
    return mal.map((m) => `${archivo}: ${m}`);
}

test("los cuatro caminos no deciden por su cuenta: llaman a lib-decision-lpr", () => {
    for (const archivo of ["server.js", "src/lib/paso-por-acceso.ts", "src/app/actions/history.ts", "vision-relectura.js"]) {
        assert.deepEqual(decidePorSuCuenta(archivo, fs.readFileSync(path.join(RAIZ, archivo), "utf8")), [], archivo);
    }
    // Y el vigilante vigila: el bloque que había en server.js lo hace saltar.
    const viejo = `evento: accessDecision === "GRANTED" ? "ALLOW" : "DENY",\nconst modeSetting = await prisma.setting.findUnique({ where: { key: 'MODE_LPR' } });\nif (!isUnknown) listaNegra = await estaEnListaNegra(prisma, finalPlate);\nconst pv = await proveedorPorChapa(prisma, finalPlate, eventTimestamp);`;
    assert.equal(decidePorSuCuenta("server.js", viejo).length, 5);
});
