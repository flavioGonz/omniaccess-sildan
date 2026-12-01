/** La salud de lectura de una lectora: la degradación contra su propia base, el resumen y el estado (30/11). */
import test from "node:test";
import assert from "node:assert/strict";
import { diaMenos, estadoDe, evaluarDegradacion, fraseDeDegradacion, mesAnterior, mesEnPalabras, quienSeEquivoca, resumir, type DiaSalud } from "@/lib/salud-lectura";

const HOY = "2026-11-30";
/** Una serie de días: `tasas[0]` es hoy, `tasas[1]` ayer… (en %), con `n` capturas por día. */
const serie = (tasas: (number | null)[], n = 200) => tasas.map((t, i) => (t == null ? null : { dia: diaMenos(HOY, i), n, malas: Math.round((n * t) / 100) })).filter((x): x is { dia: string; n: number; malas: number } => !!x);
/** Una base tranquila de 14 días alrededor de `centro`, con un vaivén de ±2 puntos. */
const base = (centro: number) => Array.from({ length: 14 }, (_, i) => centro + [0, 2, -2, 1, -1, 2, 0, -2, 1, 0, -1, 2, -2, 1][i]);

test("degradación: una cámara que lee como siempre no avisa", () => {
    const v = evaluarDegradacion(serie([null, 13, 11, ...base(12)]), { hoy: HOY });
    assert.equal(v.estado, "estable");
    assert.equal(v.base, 12);
    assert.equal(v.umbral, 10, "con una cámara pareja manda la suba mínima, no su desvío");
});

test("degradación: dos días seguidos por encima es sostenida; uno solo, no", () => {
    const dos = evaluarDegradacion(serie([null, 30, 28, ...base(12)]), { hoy: HOY });
    assert.deepEqual([dos.estado, dos.como], ["degradada", "sostenida"]);
    assert.equal(dos.reciente, 29, "informa los dos días juntos");
    assert.equal(dos.n, 400);
    const uno = evaluarDegradacion(serie([null, 30, 12, ...base(12)]), { hoy: HOY });
    assert.equal(uno.estado, "estable", "medido: un día 15 puntos arriba pasó 7 veces en 45 días en una cámara sin nada");
    const alRevés = evaluarDegradacion(serie([null, 12, 30, ...base(12)]), { hoy: HOY });
    assert.equal(alRevés.estado, "estable");
});

test("degradación: un golpe de un día alcanza, y mira lo de hoy si ya tiene muestra", () => {
    const hoy = evaluarDegradacion([...serie([null, 12, 11, ...base(12)]), { dia: HOY, n: 40, malas: 36 }], { hoy: HOY });
    assert.deepEqual([hoy.estado, hoy.como, hoy.reciente], ["degradada", "golpe", 90]);
    assert.ok(hoy.umbral! >= 30);
    const pocas = evaluarDegradacion([...serie([null, 12, 11, ...base(12)]), { dia: HOY, n: 12, malas: 11 }], { hoy: HOY });
    assert.equal(pocas.estado, "estable", "doce capturas de hoy no alcanzan para decir que se movió");
    const ayer = evaluarDegradacion(serie([null, 70, 12, ...base(12)]), { hoy: HOY });
    assert.deepEqual([ayer.estado, ayer.como], ["degradada", "golpe"], "sin muestra de hoy, mira ayer");
});

test("degradación: a una cámara que varía mucho se le pide más", () => {
    // De un día a otro va de 20 a 70: una suba de 15 puntos no es noticia.
    const ruidosa = [35, 60, 22, 48, 70, 30, 55, 25, 65, 40, 20, 58, 33, 50];
    const v = evaluarDegradacion(serie([null, 60, 58, ...ruidosa]), { hoy: HOY });
    assert.equal(v.estado, "estable");
    assert.ok(v.umbral! > 30, `el umbral sale de su propio desvío (${v.umbral})`);
});

test("degradación: un día malo suelto en la base no corre lo habitual", () => {
    const conPico = base(12); conPico[4] = 84;
    const v = evaluarDegradacion(serie([null, 13, 12, ...conPico]), { hoy: HOY });
    assert.ok(v.base! >= 11 && v.base! <= 13.5, `la base es la mediana (${v.base}), no el promedio`);
    assert.equal(v.umbral, 10, "…y el pico tampoco infla el umbral");
});

test("degradación: sin base suficiente no se juzga", () => {
    assert.equal(evaluarDegradacion(serie([null, 50, 50, 12, 12, 12, 12]), { hoy: HOY }).estado, "pocos-datos", "cuatro días de base no alcanzan");
    assert.equal(evaluarDegradacion(serie([null, 50, 50, ...base(12)], 8), { hoy: HOY }).estado, "pocos-datos", "ocho capturas por día no son una tendencia");
    assert.equal(evaluarDegradacion([], { hoy: HOY }).estado, "pocos-datos");
});

test("degradación: con el aviso abierto se compara contra la base y los umbrales de cuando empezó", () => {
    const abrio = evaluarDegradacion(serie([null, 40, 41, 12, 13, 11, 12, 14, 12, 11, 13, 12, 10, 12, 13, 11, 12]), { hoy: HOY });
    assert.deepEqual([abrio.estado, abrio.base, abrio.umbrales], ["degradada", 12, { sostenida: 10, golpe: 30 }]);
    const congelada = { base: abrio.base!, ...abrio.umbrales! };
    // Lleva diez días en 40 %: la mediana de los 14 previos ya es 40. Sin congelar, «volvió a lo habitual».
    const largos = [null, 40, 41, ...Array(10).fill(40), 12, 13, 11, 12];
    const sin = evaluarDegradacion(serie(largos), { hoy: HOY });
    assert.deepEqual([sin.estado, sin.recuperada], ["estable", true], "esto es lo que cerraría el aviso sin que nadie limpie el lente");
    const con = evaluarDegradacion(serie(largos), { hoy: HOY, congelada });
    assert.deepEqual([con.estado, con.recuperada, con.base], ["degradada", false, 12]);
    // Visto en el lab: a los cinco días, con la mitad de la base en 15 y la otra en 43, el desvío de la
    // cámara se triplica. Si el umbral no se congela también, 43 % deja de ser noticia y el aviso se cierra.
    const mitades = [null, 43, 44, 43, 42, 44, 43, 44, 42, 43, 15, 14, 16, 15, 13, 15, 16];
    const suelto = evaluarDegradacion(serie(mitades), { hoy: HOY });
    assert.ok(suelto.umbrales!.sostenida > 25, `sin congelar, el umbral se infla solo (${suelto.umbrales!.sostenida})`);
    const firme = evaluarDegradacion(serie(mitades), { hoy: HOY, congelada: { base: 15, sostenida: 10, golpe: 30 } });
    assert.deepEqual([firme.estado, firme.como, firme.recuperada], ["degradada", "sostenida", false]);
    // Se cierra cuando de verdad vuelve, con margen y dos días seguidos: 16 % contra 12 % es volver; 18 % todavía no.
    assert.equal(evaluarDegradacion(serie([null, 16, 15, ...Array(14).fill(40)]), { hoy: HOY, congelada }).recuperada, true);
    const unDia = evaluarDegradacion(serie([null, 16, 40, ...Array(14).fill(40)]), { hoy: HOY, congelada });
    assert.deepEqual([unDia.estado, unDia.recuperada], ["estable", false], "un día bueno suelto no cierra el aviso");
    const casi = evaluarDegradacion(serie([null, 18, 18, ...Array(14).fill(40)]), { hoy: HOY, congelada });
    assert.deepEqual([casi.estado, casi.recuperada], ["estable", false], "ni degradada ni recuperada: el aviso sigue abierto");
    // Con el aviso abierto y la cámara sin capturas, no se cierra: no mejorar no es no pasar nadie.
    const muda = evaluarDegradacion(serie([null, null, null, ...Array(14).fill(40)]), { hoy: HOY, congelada });
    assert.deepEqual([muda.estado, muda.recuperada], ["estable", false]);
});

test("degradación: la frase dice qué pasó, contra qué y por dónde mirar", () => {
    const v = evaluarDegradacion(serie([null, 30, 28, ...base(12)]), { hoy: HOY });
    assert.equal(fraseDeDegradacion(v, "sin-lectura", "noche"), "Ayer y anteayer, de noche, dejó sin leer el 29 % de los vehículos; lo habitual en esta cámara es 12 %. Revisar el infrarrojo y si el lente está sucio.");
    assert.match(fraseDeDegradacion(v, "desacuerdo", "dia"), /la cámara y OmniVision leyeron matrículas distintas en el 29 %/);
    const g = evaluarDegradacion([...serie([null, 12, 11, ...base(12)]), { dia: HOY, n: 40, malas: 36 }], { hoy: HOY });
    assert.match(fraseDeDegradacion(g, "sin-lectura", "dia"), /^En las últimas horas, de día, dejó sin leer el 90 %.*se movió, quedó tapada/);
});

const dia = (o: Partial<DiaSalud>): DiaSalud => ({ dia: HOY, franja: "dia", capturas: 0, dobles: 0, sinLectura: 0, completadas: 0, comparadas: 0, acuerdo: 0, fallaCamara: 0, fallaOmni: 0, corregidasMano: 0, corregidasOmni: 0, confianzaSuma: 0, confianzaN: 0, ...o });

test("resumen: los porcentajes salen sobre lo que corresponde a cada uno", () => {
    const r = resumir([dia({ capturas: 200, sinLectura: 20, completadas: 5, comparadas: 100, acuerdo: 97, corregidasMano: 1, corregidasOmni: 8, confianzaSuma: 17_280, confianzaN: 180, dobles: 30 }), dia({ franja: "noche", capturas: 100, sinLectura: 25 })]);
    assert.equal(r.sinLecturaPct, 15, "sobre los vehículos");
    assert.equal(r.completadasPct, 11.1, "sobre las que la cámara no leyó");
    assert.equal(r.acuerdoPct, 97, "sobre las que se pudieron comparar");
    assert.equal(r.corregidasPct, 3.5, "sobre las que la cámara leyó");
    assert.equal(r.confianza, 96);
    assert.equal(r.dobles, 30);
    assert.equal(resumir([dia({ capturas: 50, comparadas: 12, acuerdo: 6 })]).acuerdoPct, null, "doce comparadas no alcanzan para un porcentaje");
    assert.equal(resumir([]).sinLecturaPct, null);
});

test("estado: manda lo peor entre lo que deja sin leer y lo que no coincide", () => {
    const e = (o: Partial<DiaSalud>) => estadoDe(resumir([dia({ capturas: 1000, ...o })]));
    assert.equal(e({ sinLectura: 40, comparadas: 400, acuerdo: 390 }).estado, "bien");
    assert.equal(e({ sinLectura: 150, comparadas: 400, acuerdo: 390 }).estado, "regular");
    assert.equal(e({ sinLectura: 400 }).estado, "mal");
    // La cámara que «lee todo» pero no coincide: es la que la tasa de lectura sola daba por sana.
    const lee = e({ sinLectura: 45, comparadas: 400, acuerdo: 310, fallaCamara: 30, fallaOmni: 18 });
    assert.equal(lee.estado, "mal");
    assert.match(lee.porque, /En el 23 % de las matrículas, la cámara y OmniVision leen cosas distintas\. Cuando se pudo saber quién tenía razón, 6 de cada 10 veces se equivocó la cámara y 4 OmniVision\./);
    assert.equal(estadoDe(resumir([dia({ capturas: 5 })])).estado, "sin-datos");
});

test("quién se equivoca: sólo se dice con casos suficientes, y no le echa la culpa a la cámara si no es de ella", () => {
    assert.equal(quienSeEquivoca({ fallaCamara: 3, fallaOmni: 2 }), null);
    assert.match(quienSeEquivoca({ fallaCamara: 19, fallaOmni: 1 })!, /casi siempre se equivocó la cámara/);
    assert.match(quienSeEquivoca({ fallaCamara: 1, fallaOmni: 19 })!, /casi siempre se equivocó OmniVision/);
});

test("fechas: el día anterior cruza meses y años, y el mes se dice en palabras", () => {
    assert.equal(diaMenos("2026-03-01", 1), "2026-02-28");
    assert.equal(diaMenos("2026-01-01", 1), "2025-12-31");
    assert.equal(mesAnterior("2026-01"), "2025-12");
    assert.equal(mesEnPalabras("2026-11"), "noviembre de 2026");
});
