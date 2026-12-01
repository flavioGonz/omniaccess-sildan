/** Los prefijos observados, la corrección por prefijo en sombra y el estado de una chapa brasileña (28/11). */
import test from "node:test";
import assert from "node:assert/strict";
import { estadoDePrefijo, juicioDeOmniVision, margenDeAcierto, relecturaSirve, motivoDeSospecha, parecidoEnPalabras, resumirPrefijos, sugerirPorPrefijo, type Conocida } from "@/lib/prefijos-observados";
import { estadoDeBrasil, ufDeBrasil } from "@/lib/chapa-brasil";
import { leerChapa } from "@/lib/categoria-chapa";

test("prefijos: lo que dice el mapa de cada prefijo", () => {
    assert.deepEqual(estadoDePrefijo("SDN", false), { estado: "particular", dice: "Particular de Montevideo" });
    assert.equal(estadoDePrefijo("STX", false).estado, "categoria");
    assert.equal(estadoDePrefijo("ENA", false).estado, "categoria", "las series fijas también");
    assert.equal(estadoDePrefijo("SQL", false).estado, "nuevo", "SQ no está anotada como serie de autos de Montevideo");
    assert.equal(estadoDePrefijo("SPA", true).estado, "particular", "SP es serie de motos");
    assert.equal(estadoDePrefijo("SPA", false).estado, "nuevo", "…pero no de autos");
    assert.equal(estadoDePrefijo("BEA", false).dice, "Particular de Maldonado (Punta del Este)");
    assert.equal(estadoDePrefijo("LNA", false).estado, "nuevo", "en Colonia sólo está anotada LA");
    assert.equal(estadoDePrefijo("TAB", false).estado, "sin-departamento");
});

test("prefijos: sólo cuentan las chapas firmes, y las de dos letras salen aparte", () => {
    const r = resumirPrefijos([
        { plate: "SDN1001", lecturas: 9, primera: "2026-09-01T00:00:00.000Z", ultima: "2026-11-20T00:00:00.000Z" },
        { plate: "SDN1002", lecturas: 3, primera: "2026-10-01T00:00:00.000Z", ultima: "2026-11-25T00:00:00.000Z" },
        { plate: "SDN 1003", lecturas: 2 },        // no llega a firme
        { plate: "SDM2001", lecturas: 5 },
        { plate: "SPA229", lecturas: 4 },          // moto
        { plate: "IDN1001", lecturas: 1 },         // una sola vez: no arma prefijo
        { plate: "ABC1D23", lecturas: 8 },         // brasileña: no es un prefijo uruguayo
        { plate: "94C044", lecturas: 30 },         // sin forma de chapa
    ]);
    assert.equal(r.firmes, 4);
    assert.equal(r.unaSolaVez, 1);
    assert.deepEqual(r.dosLetras, { SD: 3, SP: 1 });
    assert.deepEqual(r.prefijos.map((p) => [p.prefijo, p.chapas, p.motos, p.lecturas, p.estado]), [["SDM", 1, 0, 5, "particular"], ["SDN", 2, 0, 12, "particular"], ["SPA", 1, 1, 4, "particular"]]);
    const sdn = r.prefijos.find((p) => p.prefijo === "SDN")!;
    assert.equal(sdn.primera, "2026-09-01T00:00:00.000Z");
    assert.equal(sdn.ultima, "2026-11-25T00:00:00.000Z");
});

const dosLetras = { SD: 800, SC: 700, AB: 400, BE: 130 };

test("sombra: qué lectura es sospechosa por su prefijo", () => {
    assert.equal(motivoDeSospecha("TDH1707", 1, dosLetras), "sin-departamento");
    assert.equal(motivoDeSospecha("IAH1707", 1, dosLetras), "prefijo-raro", "IA está en el mapa (Paysandú), pero acá casi no se lee");
    assert.equal(motivoDeSospecha("IAH1707", 3, dosLetras), null, "…y leída tres veces igual, no se discute");
    assert.equal(motivoDeSospecha("IDH1707", 1, dosLetras), "fuera-del-mapa", "ID no es una serie que el mapa conozca");
    assert.equal(motivoDeSospecha("SQL1707", 9, dosLetras), "fuera-del-mapa", "el mapa se mira antes que la cuenta, y vale para una firme: SQ no existe");
    assert.equal(motivoDeSospecha("SDH1B07", 5, dosLetras), null, "una brasileña leída varias veces igual es una brasileña");
    assert.equal(motivoDeSospecha("SDH1707", 1, dosLetras), null, "SD es lo más común: el prefijo no dice nada");
    assert.equal(motivoDeSospecha("SDH1B07", 1, dosLetras), "formato-extranjero", "tiene forma de chapa brasileña");
    assert.equal(motivoDeSospecha("5DH1707", 1, dosLetras), null, "lo que ya hubo que corregir por posición es otro asunto");
    assert.equal(motivoDeSospecha("B590612", 1, dosLetras), null, "una chapa vieja no tiene prefijo que mirar");
    assert.equal(motivoDeSospecha("94C044", 1, dosLetras), null);
});

test("sombra: se sugiere sólo si hay UNA candidata clara entre las conocidas", () => {
    const conocidas: Conocida[] = [{ plate: "SDH1707", padron: true, lecturas: 18 }, { plate: "SCX4301", padron: false, lecturas: 7 }, { plate: "SDM1707", padron: false, lecturas: 6 }];
    const s = sugerirPorPrefijo("TDH1707", { propias: 1, dosLetras, conocidas });
    assert.equal(s?.sugerida, "SDH1707");
    assert.equal(s?.motivo, "sin-departamento");
    assert.equal(s?.padron, true);
    assert.deepEqual(s?.distintas, [0]);
    assert.equal(s?.costo, 1, "T por S no es una confusión típica: cuesta una letra entera");
    // Con dos candidatas a la misma distancia no se sugiere ninguna.
    assert.equal(sugerirPorPrefijo("IDX1707", { propias: 1, dosLetras, conocidas: [{ plate: "SDX1707", padron: false, lecturas: 9 }, { plate: "ADX1707", padron: false, lecturas: 9 }] }), null);
    // Sin candidata cerca, nada.
    assert.equal(sugerirPorPrefijo("TZZ9999", { propias: 1, dosLetras, conocidas }), null);
    // Una firme con un prefijo que no existe: SQL es SDL con la D leída como Q. Sólo contra una que se leyó más.
    const q = sugerirPorPrefijo("SQL1707", { propias: 6, dosLetras, conocidas: [{ plate: "SQL1707", padron: false, lecturas: 6 }, { plate: "SDL1707", padron: false, lecturas: 40 }] });
    assert.equal(q?.sugerida, "SDL1707");
    assert.equal(q?.motivo, "fuera-del-mapa");
    assert.equal(q?.costo, 0.35);
    assert.equal(sugerirPorPrefijo("SQL1707", { propias: 6, dosLetras, conocidas: [{ plate: "SDL1707", padron: false, lecturas: 5 }] }), null, "la otra se leyó menos: no se sabe cuál es la mala");
    assert.equal(sugerirPorPrefijo("SQL1707", { propias: 6, dosLetras, conocidas: [{ plate: "SXL1707", padron: false, lecturas: 40 }] }), null, "a una firme no se le cambia una letra cualquiera");
    // Una chapa conocida no se corrige, aunque su prefijo sea raro.
    assert.equal(sugerirPorPrefijo("IDH1707", { propias: 1, dosLetras, conocidas: [...conocidas, { plate: "IDH1707", padron: true, lecturas: 0 }] }), null);
    // El prefijo se corrige cambiando letras: una chapa de otro largo no es candidata.
    assert.equal(sugerirPorPrefijo("TPA229", { propias: 1, dosLetras, conocidas: [{ plate: "SPA2290", padron: false, lecturas: 9 }] }), null);
    // Una brasileña de una sola lectura que es una uruguaya conocida con un 8 leído como B.
    const b = sugerirPorPrefijo("SDH1B07", { propias: 1, dosLetras, conocidas: [{ plate: "SDH1807", padron: false, lecturas: 12 }] });
    assert.equal(b?.sugerida, "SDH1807");
    assert.equal(b?.motivo, "formato-extranjero");
    assert.equal(b?.costo, 0.35);
    assert.equal(parecidoEnPalabras(0.35), "una confusión típica");
    assert.equal(parecidoEnPalabras(1), "una letra cualquiera");
});

test("Brasil: las tres letras dicen el estado", () => {
    assert.equal(ufDeBrasil("IAQ1A23"), "RS");
    assert.equal(ufDeBrasil("JDO9J99"), "RS");
    assert.equal(ufDeBrasil("JDP0A01"), "DF", "el rango siguiente");
    assert.equal(estadoDeBrasil("ABC1D23"), "Paraná");
    assert.equal(estadoDeBrasil("FZZ1D23"), "São Paulo");
    assert.equal(estadoDeBrasil("TQO1D23"), "Rio Grande do Sul", "la segunda tanda gaúcha, de 2025");
    assert.equal(ufDeBrasil("OVG1D23"), "AC", "un rango de un solo prefijo");
    assert.equal(ufDeBrasil("SAV0B12"), "SP");
    assert.equal(ufDeBrasil("SAV5B12"), "CE");
    assert.equal(ufDeBrasil("TQF1D23"), null, "sin asignar");
    assert.equal(ufDeBrasil("ZZZ1D23"), null);
    assert.equal(leerChapa("IAQ1D23")?.frase, "Matrícula de Brasil (Rio Grande do Sul)");
    assert.equal(leerChapa("ZZZ1D23")?.frase, "Matrícula de Brasil");
    assert.equal(leerChapa("AB123CD")?.frase, "Matrícula de Argentina");
});

test("sombra: OmniVision da el veredicto cuando leyó la sugerida o lo mismo que la cámara, y sólo entonces", () => {
    const j = (r: Parameters<typeof juicioDeOmniVision>[2]) => juicioDeOmniVision("TBC1234", "SBC1234", r);
    assert.deepEqual(j({ estado: "LEIDA", plate: "SBC 1234", confianza: 0.93 }), { juicio: "leyo-la-sugerida", veredicto: "bien", segura: true, confianza: 93 });
    assert.deepEqual(j({ estado: "DUDOSA", plate: "tbc1234", confianza: 0.66 }), { juicio: "leyo-lo-mismo", veredicto: "mal", segura: false, confianza: 66 }, "con dudas también cuenta: el criterio es el mismo para los dos lados");
    assert.equal(j({ estado: "DUDOSA", plate: "SBC1284", confianza: 0.5 }).veredicto, null, "una tercera matrícula no dice quién tiene razón");
    assert.equal(j({ estado: "DUDOSA", plate: "SBC1284", confianza: 0.5 }).juicio, "leyo-otra");
    assert.equal(j({ estado: "SIN_CHAPA", plate: null }).juicio, "sin-chapa");
    assert.equal(j({ estado: "SIN_VEHICULO" }).juicio, "sin-chapa");
    assert.equal(j(null).juicio, "sin-relectura");
    assert.equal(j({ estado: "ERROR" }).juicio, "sin-relectura", "con error no la miró: no es lo mismo que mirarla y no ver una matrícula");
    assert.equal(relecturaSirve({ estado: "SIN_FOTO" }), false);
    assert.equal(relecturaSirve({ estado: "SIN_CHAPA" }), true, "que no haya matrícula también es una respuesta");
    assert.equal(j(undefined).veredicto, null);
    assert.equal(j({ estado: "LEIDA", plate: "SBC1234", confianza: null }).confianza, null, "sin confianza guardada no se inventa una");
});

test("sombra: el acierto se dice con su margen", () => {
    assert.deepEqual(margenDeAcierto(33, 42), { desde: 64, hasta: 88 });
    assert.deepEqual(margenDeAcierto(8, 8), { desde: 68, hasta: 100 }, "ocho de ocho no es cien por ciento medido");
    assert.equal(margenDeAcierto(0, 0), null);
    assert.equal(margenDeAcierto(5, 3), null);
    const m = margenDeAcierto(900, 1000)!;
    assert.ok(m.desde >= 88 && m.hasta <= 92, "con mil casos el margen se cierra");
});

test("sombra: la vuelta copia lo que leyó OmniVision y da el veredicto sólo donde no hay ninguno", async () => {
    const { juzgarConOmniVision } = await import("@/lib/prefijos-servidor");
    type Fila = { id: string; eventoId: string; leida: string; sugerida: string; veredicto: string | null; revisadaPor: string | null; omniEstado: string | null; omniPlate: string | null; omniConfianza: number | null };
    const fila = (id: string, o: Partial<Fila> = {}): Fila => ({ id, eventoId: `e${id}`, leida: "TBC1234", sugerida: "SBC1234", veredicto: null, revisadaPor: null, omniEstado: null, omniPlate: null, omniConfianza: null, ...o });
    const filas = [fila("1"), fila("2"), fila("3"), fila("4"), fila("5"), fila("6", { veredicto: "mal", revisadaPor: "Guardia" }), fila("7", { omniEstado: "LEIDA", omniPlate: "SBC1234" })];
    const relecturas = [
        { accessEventId: "e1", estado: "LEIDA", plate: "SBC1234", confianza: 0.93 },     // leyó la sugerida
        { accessEventId: "e2", estado: "DUDOSA", plate: "TBC1234", confianza: 0.66 },    // leyó lo mismo que la cámara
        { accessEventId: "e3", estado: "DUDOSA", plate: "SBC1284", confianza: 0.5 },     // una tercera
        { accessEventId: "e4", estado: "ERROR", plate: null, confianza: null },          // no la miró: se espera
        { accessEventId: "e6", estado: "LEIDA", plate: "SBC1234", confianza: 0.95 },     // ya la juzgó una persona
    ];
    const db = {
        correccionSombra: {
            findMany: async ({ where }: { where: { omniEstado: null } }) => filas.filter((f) => f.omniEstado === where.omniEstado),
            update: async ({ where, data }: { where: { id: string }; data: Partial<Fila> }) => Object.assign(filas.find((f) => f.id === where.id)!, data),
            updateMany: async ({ where, data }: { where: { id: { in: string[] }; veredicto: null }; data: Partial<Fila> }) => { const t = filas.filter((f) => where.id.in.includes(f.id) && f.veredicto === null); t.forEach((f) => Object.assign(f, data)); return { count: t.length }; },
        },
        relectura: { findMany: async ({ where }: { where: { accessEventId: { in: string[] } } }) => relecturas.filter((r) => where.accessEventId.in.includes(r.accessEventId)) },
    };
    // Una base de mentira con lo justo: sólo las cuatro consultas que hace la vuelta.
    const base = db as unknown as Parameters<typeof juzgarConOmniVision>[0];
    const r = await juzgarConOmniVision(base);
    assert.deepEqual(r, { miradas: 6, copiadas: 4, bien: 1, mal: 1 }, "la 7 ya tenía su lectura copiada y no se vuelve a mirar");
    const de = (id: string) => filas.find((f) => f.id === id)!;
    assert.deepEqual([de("1").veredicto, de("1").revisadaPor, de("1").omniPlate, de("1").omniConfianza], ["bien", "OmniVision", "SBC1234", 0.93]);
    assert.deepEqual([de("2").veredicto, de("2").revisadaPor, de("2").omniEstado], ["mal", "OmniVision", "DUDOSA"]);
    assert.deepEqual([de("3").veredicto, de("3").omniPlate], [null, "SBC1284"], "una tercera matrícula se guarda para quien revise, pero no decide");
    assert.equal(de("4").omniEstado, null, "con error se le vuelve a preguntar en la vuelta siguiente");
    assert.equal(de("5").omniEstado, null, "sin relectura queda como estaba");
    assert.deepEqual([de("6").veredicto, de("6").revisadaPor, de("6").omniPlate], ["mal", "Guardia", "SBC1234"], "lo que dijo una persona no se pisa; lo que leyó OmniVision se guarda igual");
    // La segunda vuelta no encuentra nada nuevo que escribir.
    assert.deepEqual(await juzgarConOmniVision(base), { miradas: 2, copiadas: 0, bien: 0, mal: 0 });
});
