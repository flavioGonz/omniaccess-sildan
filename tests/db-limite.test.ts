/** El tope de conexiones a la base por proceso (lib-db-limite, 3/12). */
import { test } from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { conLimite, POR_DEFECTO } = require("../lib-db-limite.js");
import fs from "fs";
import path from "path";

const URL = "postgresql://u:p@127.0.0.1:5432/base";
test("le agrega el tope y la espera en fila", () => {
    assert.equal(conLimite(URL, 20), `${URL}?connection_limit=20&pool_timeout=30`);
    assert.equal(conLimite(`${URL}?schema=public`, "6"), `${URL}?schema=public&connection_limit=6&pool_timeout=30`);
});
test("sin número, o con uno que no sirve, va el de por defecto", () => {
    for (const n of [undefined, "", "abc", 0, -4]) assert.equal(conLimite(URL, n), `${URL}?connection_limit=${POR_DEFECTO}&pool_timeout=30`);
});
test("si ya trae un tope puesto a mano se respeta", () => {
    assert.equal(conLimite(`${URL}?connection_limit=9`, 20), `${URL}?connection_limit=9`);
    assert.equal(conLimite(`${URL}?pool_timeout=5`, 4), `${URL}?pool_timeout=5&connection_limit=4`);
    assert.equal(conLimite("", 4), ""); assert.equal(conLimite(undefined, 4), undefined);
});
test("todos los procesos que hablan con la base lo cargan, y la suma de lo peor entra en el tope de la base", () => {
    const eco = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "ecosystem.config.json"), "utf8"));
    /* Cuántos clientes de Prisma puede llegar a armar cada proceso (el suyo más los de las librerías
       que usa). Si un proceso suma una librería con cliente propio, sube acá y se vuelve a hacer la cuenta. */
    const CLIENTES: Record<string, number> = { "omniaccess-web": 3, "omniaccess-webhooks": 5, "vision-worker": 3, "tracking-worker": 3 };
    const TOPE_DE_LA_BASE = 200, RESERVA = 15;   // superusuario, psql, una herramienta de respaldo
    let peor = 0;
    for (const a of eco.apps) {
        if (a.name === "dahua-puente") continue;   // no usa la base
        const carga = a.script === "npm" ? /lib-db-limite/.test(a.env?.NODE_OPTIONS || "") : /lib-db-limite/.test(a.node_args || "");
        assert.ok(carga, `${a.name} no carga lib-db-limite`);
        const n = Number(a.env?.OMNI_DB_CONEXIONES);
        assert.ok(n >= 1, `${a.name} no tiene OMNI_DB_CONEXIONES`);
        peor += n * (CLIENTES[a.name] || 2);
    }
    assert.ok(peor <= TOPE_DE_LA_BASE - RESERVA, `lo peor suma ${peor} conexiones: no entra en ${TOPE_DE_LA_BASE}`);
});
