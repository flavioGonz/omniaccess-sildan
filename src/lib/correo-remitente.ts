/**
 * El remitente que ve quien recibe, alineado con la cuenta que manda (30/11).
 *
 * El servidor de correo tenía dos pantallas —Sistema › Correo y Notificaciones › Canales › Email—
 * que compartían servidor y puerto pero no la cuenta. Al cargar una casilla nueva en una, la otra
 * quedó con el servidor de una y el usuario de otra, y con un remitente de un dominio que ya no
 * era el de la cuenta. Un correo que sale de `no-reply@ies…` diciendo ser de `…@otrodominio` no
 * pasa SPF ni DMARC del otro dominio: llega a spam o no llega.
 *
 * Por eso el remitente conserva el NOMBRE que se le puso («OmniAccess · San Nicolás») pero la
 * dirección es la de la cuenta cuando el dominio no coincide. Si coincide, se respeta entero (una
 * cuenta puede mandar como un alias de su mismo dominio).
 *
 * Sin base ni red: lo usan `lib/correo` y las pruebas.
 */
const dominio = (dir: string) => dir.trim().toLowerCase().split("@")[1] || "";

/** «Nombre <dir@dominio>», «dir@dominio» o sólo «Nombre»: el nombre y la dirección, cada uno o vacío. */
export function partesDeRemitente(desde: string): { nombre: string; direccion: string } {
    const t = String(desde || "").trim();
    const m = t.match(/^(.*?)<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/);
    if (m) return { nombre: m[1].trim().replace(/^"|"$/g, "").trim(), direccion: m[2].trim() };
    if (/^[^\s<>"]+@[^\s<>"]+$/.test(t)) return { nombre: "", direccion: t };
    return { nombre: t.replace(/^"|"$/g, "").trim(), direccion: "" };
}

export function remitenteAlineado(desde: string, usuario: string): string {
    const cuenta = String(usuario || "").trim();
    const { nombre, direccion } = partesDeRemitente(desde);
    // Un usuario que no es una casilla (algunos servidores usan un nombre de usuario): no hay con qué alinear.
    if (!cuenta.includes("@")) return direccion ? String(desde).trim() : cuenta;
    const usar = direccion && dominio(direccion) === dominio(cuenta) ? direccion : cuenta;
    return nombre ? `"${nombre.replace(/"/g, "")}" <${usar}>` : usar;
}
