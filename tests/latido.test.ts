// El latido de datos: callado contra su propio ritmo, no contra un tope fijo (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import { agruparCallados, esperadosEntre, juzgar, lapsoLegible, ritmoDe, type ConteoHora } from "../src/lib/latido";

/** Una lectora de acceso: 80 por hora de 10 a 22 UTC, 1 por hora el resto, 14 días. */
function lectora(dias = 14): ConteoHora[] {
    const out: ConteoHora[] = [];
    for (let d = 1; d <= dias; d++) for (let h = 0; h < 24; h++) out.push({ dia: `2026-12-${String(d).padStart(2, "0")}`, hora: h, n: h >= 10 && h < 22 ? 80 : 1 });
    return out;
}
const a = (iso: string) => new Date(iso);

test("el ritmo es el promedio por hora sobre los días con eventos", () => {
    const r = ritmoDe(lectora());
    assert.equal(r.diasVivos, 14);
    assert.equal(r.porHora[12], 80);
    assert.equal(r.porHora[3], 1);
    assert.equal(r.porDia, 80 * 12 + 12);
    assert.equal(r.solido, true);
});

test("el corte del 14/12: a media mañana avisa a los veinte minutos, no a las ocho horas", () => {
    const r = ritmoDe(lectora());
    const ultimo = a("2026-12-14T12:12:00Z"); // 09:12 en Uruguay
    assert.equal(juzgar(ultimo, a("2026-12-14T12:22:00Z"), r, 8).estado, "al-dia"); // diez minutos: todavía no
    const j = juzgar(ultimo, a("2026-12-14T12:33:00Z"), r, 8);
    assert.equal(j.estado, "callado");
    assert.ok(j.esperados! > 25 && j.esperados! < 30);
    assert.equal(j.porHoraAhora, 80);
});

test("de madrugada, horas sin lecturas no son silencio", () => {
    const r = ritmoDe(lectora());
    const j = juzgar(a("2026-12-14T23:00:00Z"), a("2026-12-15T06:00:00Z"), r, 8);
    assert.equal(j.estado, "al-dia");
    assert.equal(Math.round(j.esperados!), 7);
});

test("los esperados cruzan de una hora a otra por la parte que toca", () => {
    const r = ritmoDe(lectora());
    // 09:30 a 10:30 UTC: media hora a 1/h y media hora a 80/h
    assert.equal(esperadosEntre(r, a("2026-12-14T09:30:00Z"), a("2026-12-14T10:30:00Z")), 40.5);
    assert.equal(esperadosEntre(r, a("2026-12-14T10:30:00Z"), a("2026-12-14T10:30:00Z")), 0);
});

test("sin historia confiable no se adivina: vale el tope fijo de siempre", () => {
    const poco = ritmoDe(lectora(3)); // tres días no alcanzan
    assert.equal(poco.solido, false);
    assert.equal(juzgar(a("2026-12-14T12:00:00Z"), a("2026-12-14T14:00:00Z"), poco, 8).estado, "sin-base");
    assert.equal(juzgar(a("2026-12-14T12:00:00Z"), a("2026-12-14T21:00:00Z"), poco, 8).estado, "callado");
    assert.equal(juzgar(a("2026-12-14T12:00:00Z"), a("2026-12-14T21:00:00Z"), null, 8).estado, "callado");
    // Una perimetral tranquila: pocos eventos por día no dan ritmo
    const tranquila = ritmoDe(Array.from({ length: 14 }, (_, d) => ({ dia: `d${d}`, hora: 3, n: 2 })));
    assert.equal(tranquila.solido, false);
});

test("los que se callaron juntos van en un grupo; el que se calló a otra hora, aparte", () => {
    const g = agruparCallados([
        { id: "salida", ultimo: a("2026-12-14T12:12:10Z") },
        { id: "otra", ultimo: a("2026-12-14T15:40:00Z") },
        { id: "entrada", ultimo: a("2026-12-14T12:12:00Z") },
        { id: "matricula", ultimo: a("2026-12-14T12:13:30Z") },
    ]);
    assert.deepEqual(g.map((x) => x.map((y) => y.id)), [["entrada", "salida", "matricula"], ["otra"]]);
});

test("el lapso se dice como lo diría una persona", () => {
    assert.deepEqual([lapsoLegible(35), lapsoLegible(60 * 6), lapsoLegible(60 * 72)], ["35 min", "6 h", "3 días"]);
});
