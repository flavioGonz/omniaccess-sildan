"use server";

import { saludDeLectura, saludEntre, type SaludLectura } from "@/lib/salud-lectura-servidor";

/**
 * La salud de lectura de las lectoras, para Procesamiento LPR › Salud de lectura (30/11). Las
 * reglas están en lib/salud-lectura; la cuenta la hace la vuelta de cada hora
 * (lib/salud-lectura-servidor). Acá sólo se lee lo guardado.
 */
const DIAS_MAX = 90;

/** Los últimos `dias` días, con hoy. */
export async function saludLectura(dias = 30): Promise<SaludLectura> {
    return saludDeLectura(Math.min(DIAS_MAX, Math.max(1, Math.round(Number(dias) || 30))));
}

/** Un mes entero («YYYY-MM»), para ver antes de bajar el informe. */
export async function saludDelMes(mes: string): Promise<SaludLectura | null> {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes))) return null;
    const [a, m] = mes.split("-").map(Number);
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return saludEntre(`${mes}-01`, `${mes}-${String(ultimo).padStart(2, "0")}`);
}
