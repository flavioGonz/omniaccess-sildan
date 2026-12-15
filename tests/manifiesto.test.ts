// El manifiesto de procesos está al día: declarado = explicado = existe (15/12).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { declaradosEn, desfaseDelManifiesto } from "../src/lib/tareas/manifiesto";
import { SERVICIOS } from "../src/lib/tareas/catalogo";

const raiz = path.join(__dirname, "..");
const ecosystem = JSON.parse(fs.readFileSync(path.join(raiz, "ecosystem.config.json"), "utf8")) as { apps: { name: string; script: string }[] };

test("el desfase dice qué corre sin estar declarado y qué está declarado y no corre", () => {
    const d = desfaseDelManifiesto(["web", "bot", "vigia"], [{ nombre: "web", vivo: true }, { nombre: "vigia", vivo: false }, { nombre: "a-mano", vivo: true }]);
    assert.deepEqual(d, { sinDeclarar: ["a-mano"], sinCorrer: ["bot", "vigia"] });
    assert.deepEqual(desfaseDelManifiesto(["web"], [{ nombre: "web", vivo: true }]), { sinDeclarar: [], sinCorrer: [] });
});

test("un manifiesto ilegible no declara nada (y no rompe)", () => {
    assert.deepEqual(declaradosEn(null), []);
    assert.deepEqual(declaradosEn({ apps: [{ name: "a" }, {}, { name: 3 }] }), ["a"]);
});

test("cada proceso declarado tiene su archivo y su explicación en el catálogo", () => {
    const nombres = declaradosEn(ecosystem);
    assert.equal(new Set(nombres).size, nombres.length, "hay un nombre repetido en el manifiesto");
    for (const a of ecosystem.apps) {
        if (a.script !== "npm") assert.ok(fs.existsSync(path.join(raiz, a.script)), `${a.name}: no existe ${a.script}`);
        assert.ok(SERVICIOS[a.name], `${a.name} no está explicado en src/lib/tareas/catalogo.ts`);
    }
});

test("camara-log está declarado: un servidor rearmado desde el manifiesto no sale sin él", () => {
    assert.ok(declaradosEn(ecosystem).includes("camara-log"));
});
