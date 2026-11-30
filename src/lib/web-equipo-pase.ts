/**
 * El pase para la web de un equipo (lib/web-equipo-reglas.ts): una cookie firmada que dice a qué
 * equipo le está hablando este navegador. La emite /api/equipo-web/abrir, después de mirar la sesión
 * y el permiso, y la lee el intermediario en cada pedido.
 *
 * No reemplaza a la sesión del panel: el intermediario pide las dos. Sirve para saber CUÁL equipo, y
 * vence sola a las dos horas.
 */
import { SignJWT, jwtVerify } from "jose";

const HORAS = 2;
const clave = () => { const s = process.env.JWT_SECRET; return s ? new TextEncoder().encode(s) : null; };

export async function emitirPase(equipoId: string, quien: string): Promise<string | null> {
    const k = clave();
    if (!k) return null;
    return new SignJWT({ tipo: "web-equipo", d: equipoId, u: quien }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${HORAS}h`).sign(k);
}

/** A qué equipo y de quién es el pase, o null si no vale. */
export async function leerPase(token: string | null | undefined): Promise<{ equipoId: string; quien: string } | null> {
    const k = clave();
    if (!k || !token) return null;
    try {
        const { payload } = await jwtVerify(token, k, { algorithms: ["HS256"] });
        return payload.tipo === "web-equipo" && typeof payload.d === "string" ? { equipoId: payload.d, quien: String(payload.u || "") } : null;
    } catch { return null; }
}

export const SEGUNDOS_DEL_PASE = HORAS * 3600;
