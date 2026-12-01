/**
 * Qué claves de Setting son secretas (openspec roles-y-permisos, «Leer un secreto»): `getSetting`
 * las devuelve sólo a quien tiene Ajustes. Antes cualquier sesión podía pedir el token de Telegram,
 * las claves del almacenamiento o la de WhatsApp desde la consola del navegador.
 * Por el nombre: lo que guarda una credencial lleva una de estas palabras.
 */
// `_PASS$` (30/11): la clave del correo de los avisos se llama SMTP_PASS y no llevaba ninguna de
// estas palabras, así que cualquier sesión del panel podía pedirla.
const SECRETO = /(TOKEN|SECRET|PASSWORD|PASSWD|_PASS$|API_KEY|APIKEY|ACCESS_KEY|_KEY$|TOPFLY_CLAVE|DATABASE_URL|CLAVE_DATOS|PRIVATE)/i;

export const esClaveSecreta = (clave: string) => !clave.startsWith("GUARD_") && SECRETO.test(clave);
