/**
 * Una sola cuenta de correo (30/11): el correo del sistema usa la del canal Email de Notificaciones,
 * y el remitente lleva la dirección de la cuenta que manda. Direcciones inventadas.
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { partesDeRemitente, remitenteAlineado } from "@/lib/correo-remitente";
import { esClaveSecreta } from "@/lib/ajustes-secretos";

test("remitente: conserva el nombre y usa la dirección de la cuenta cuando el dominio no coincide", () => {
    assert.equal(remitenteAlineado('"OmniAccess · Barrio" <avisos@otrodominio.com>', "no-reply@empresa.com"), '"OmniAccess · Barrio" <no-reply@empresa.com>');
    assert.equal(remitenteAlineado("OmniAccess · Barrio <avisos@otrodominio.com>", "no-reply@empresa.com"), '"OmniAccess · Barrio" <no-reply@empresa.com>');
    assert.equal(remitenteAlineado("avisos@otrodominio.com", "no-reply@empresa.com"), "no-reply@empresa.com");
    // Mismo dominio: se respeta entero (una cuenta puede mandar como un alias suyo).
    assert.equal(remitenteAlineado('"Censo" <censo@empresa.com>', "no-reply@empresa.com"), '"Censo" <censo@empresa.com>');
    assert.equal(remitenteAlineado("Censo <CENSO@Empresa.com>", "no-reply@empresa.com"), '"Censo" <CENSO@Empresa.com>');
    // Sólo el nombre, o nada: la dirección es la de la cuenta.
    assert.equal(remitenteAlineado("OmniAccess · Barrio", "no-reply@empresa.com"), '"OmniAccess · Barrio" <no-reply@empresa.com>');
    assert.equal(remitenteAlineado("", "no-reply@empresa.com"), "no-reply@empresa.com");
    // Un usuario que no es una casilla: no hay con qué alinear, se deja lo escrito.
    assert.equal(remitenteAlineado('"Censo" <censo@empresa.com>', "usuario-smtp"), '"Censo" <censo@empresa.com>');
    assert.equal(remitenteAlineado("", "usuario-smtp"), "usuario-smtp");
    assert.equal(remitenteAlineado("", ""), "");
    assert.deepEqual(partesDeRemitente('"A B" <a@b.com>'), { nombre: "A B", direccion: "a@b.com" });
    assert.deepEqual(partesDeRemitente("a@b.com"), { nombre: "", direccion: "a@b.com" });
});

test("la clave del correo de los avisos es secreta, como las demás", () => {
    for (const k of ["SMTP_PASS", "SMTP_PASSWORD", "NVR_PASS", "TELEGRAM_BOT_TOKEN"]) assert.equal(esClaveSecreta(k), true, k);
    for (const k of ["SMTP_HOST", "SMTP_USER", "SMTP_TO", "SMTP_DESDE", "SMTP_COPIA", "PASSTHROUGH_MODO"]) assert.equal(esClaveSecreta(k), false, k);
});

/** `configCorreo` con una base de mentira: sólo la tabla de ajustes. */
async function configCon(ajustes: Record<string, string>) {
    const RAIZ = path.join(__dirname, "..");
    const poner = (modulo: string, exports: unknown) => { const a = require.resolve(path.join(RAIZ, "src", modulo)); require.cache[a] = { id: a, filename: a, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module; };
    poner("lib/prisma.ts", { prisma: { setting: { findMany: async ({ where }: { where: { key: { in: string[] } } }) => where.key.in.filter((k) => k in ajustes).map((k) => ({ key: k, value: ajustes[k] })) } } });
    delete require.cache[require.resolve(path.join(RAIZ, "src", "lib/correo.ts"))];
    const { configCorreo } = require(path.join(RAIZ, "src", "lib/correo.ts")) as typeof import("@/lib/correo");
    return configCorreo();
}

test("correo del sistema: usa la cuenta del canal Email; la de la pantalla vieja sólo si aquélla está vacía", async () => {
    // Lo que pasó: las dos cuentas cargadas, con el servidor de la nueva. Manda la nueva, entera.
    const mezcla = await configCon({ SMTP_HOST: "mail.empresa.com", SMTP_PORT: "465", SMTP_SEGURO: "true", SMTP_USER: "no-reply@empresa.com", SMTP_PASS: "nueva", SMTP_USUARIO: "vieja@otrodominio.com", SMTP_PASSWORD: "vieja", SMTP_DESDE: '"OmniAccess · Barrio" <vieja@otrodominio.com>', SMTP_COPIA: "copia@empresa.com" });
    assert.deepEqual(mezcla, { host: "mail.empresa.com", puerto: 465, seguro: true, usuario: "no-reply@empresa.com", clave: "nueva", desde: '"OmniAccess · Barrio" <no-reply@empresa.com>', copia: "copia@empresa.com" });
    // Con la cuenta del canal, la seguridad la decide el puerto (587 arranca en claro), aunque haya quedado SMTP_SEGURO de antes.
    const p587 = await configCon({ SMTP_HOST: "mail.empresa.com", SMTP_PORT: "587", SMTP_SEGURO: "true", SMTP_USER: "no-reply@empresa.com", SMTP_PASS: "x" });
    assert.deepEqual([p587?.puerto, p587?.seguro, p587?.desde], [587, false, "no-reply@empresa.com"]);
    // Una instalación que sólo tenía la pantalla vieja sigue mandando igual que antes.
    const vieja = await configCon({ SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_SEGURO: "true", SMTP_USUARIO: "censo@barrio.com", SMTP_PASSWORD: "vieja", SMTP_DESDE: "Censo <censo@barrio.com>" });
    assert.deepEqual(vieja, { host: "smtp.gmail.com", puerto: 465, seguro: true, usuario: "censo@barrio.com", clave: "vieja", desde: '"Censo" <censo@barrio.com>', copia: "" });
    // Sin servidor no hay configuración.
    assert.equal(await configCon({ SMTP_USER: "no-reply@empresa.com" }), null);
});
