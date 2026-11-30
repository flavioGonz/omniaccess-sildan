import { notFound } from "next/navigation";
import { funcionActiva } from "@/app/actions/funciones";
import { prisma } from "@/lib/prisma";
import { Formulario } from "./Formulario";
import { ClaveNoSirve } from "./ClaveNoSirve";

export const dynamic = "force-dynamic";

/**
 * La puerta del censo. La función «Auto-registro del padrón» viene apagada de fábrica: esta
 * dirección es pública y escribe en la base, así que se enciende cuando el barrio lo pidió.
 *
 * Apagada no se explica: se contesta como cualquier dirección que no existe. Una página que dice
 * «el censo está deshabilitado» le confirma a cualquiera que acá hay un censo.
 *
 * Con la clave por lote prendida (CENSO_CON_CLAVE), esta dirección sin clave no muestra el
 * formulario: pide la clave que llegó por correo. El formulario abierto queda para los barrios
 * que usan sólo el QR.
 *
 * El formulario no pide la ubicación del lote (30/11) y esta página pública no lee nada del mapa
 * del barrio: ni el centro, ni los lotes, ni dónde está cada cámara.
 */
export default async function Registro() {
    if (!(await funcionActiva("PADRON_CENSO"))) notFound();
    const conClave = (await prisma.setting.findUnique({ where: { key: "CENSO_CON_CLAVE" } }).catch(() => null))?.value === "true";
    if (conClave) return <ClaveNoSirve pidiendo />;
    return <Formulario />;
}
