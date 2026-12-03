"use server";

import { exigirPermiso } from "@/lib/permiso-servidor";
import { prisma } from "@/lib/prisma";
import { guardarAjuste } from "@/lib/ajustes-db";

/*
 * El almacén de los eventos de intrusión en Ajustes → Almacenamiento (3/12, SST). La pantalla
 * mostraba sólo el bucket del «modo» puesto; en una instalación sin modos (SST) no mostraba nada, y
 * el bucket `intrusion` —el que de verdad crece, ~550 MB por día por sitio— no se veía ni se podía
 * ajustar. Lo gobiernan dos topes (lib-retencion-intrusion.js): días y tamaño.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ret = () => require("../../../lib-retencion-intrusion.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const s3 = () => require("../../../lib-s3.js");

export type AlmacenIntrusion = { bucket: string; archivos: number; bytes: number; viejo: string | null; dias: number; topeGb: number; porDia: number | null; diasReales: number | null };

export async function leerAlmacenIntrusion(): Promise<AlmacenIntrusion | { error: string }> {
    await exigirPermiso(["ajustes", "intrusion.reglas"], "ver el almacén de intrusión");
    try {
        const r = await ret().leerRetencion(prisma);
        const { s3: cli } = await s3().clienteS3();
        const bucket = await s3().bucketDe("intrusion");
        const m = await s3().medirBucket(cli, bucket);
        // Cuánto entra por día, con lo de los últimos 7 días: y con eso, cuántos días alcanza el tope.
        const desde = Date.now() - 7 * 86_400_000;
        const recientes = (m.objetos as { t: number; s: number }[]).filter((o) => o.t >= desde);
        const dias = m.viejo ? Math.min(7, Math.max(1, (Date.now() - new Date(m.viejo).getTime()) / 86_400_000)) : 0;
        const porDia = dias ? recientes.reduce((n, o) => n + o.s, 0) / dias : null;
        const diasReales = porDia ? Math.min(r.dias, Math.floor((r.topeGb * 1e9) / porDia)) : null;
        return { bucket, archivos: m.n, bytes: m.bytes, viejo: m.viejo, dias: r.dias, topeGb: r.topeGb, porDia, diasReales };
    } catch (e: any) { return { error: e?.message || "No se pudo leer el almacén." }; }
}

export async function guardarAlmacenIntrusion(dias: number, topeGb: number): Promise<{ ok: boolean; error?: string; dicho?: string[] }> {
    await exigirPermiso("ajustes", "retención del almacén de intrusión");
    const d = Math.round(Number(dias)), t = Math.round(Number(topeGb));
    if (!(d >= 7 && d <= 730)) return { ok: false, error: "Los días van de 7 a 730." };
    if (!(t >= 1 && t <= 500)) return { ok: false, error: "El tope va de 1 a 500 GB." };
    await guardarAjuste(ret().AJUSTE_DIAS, String(d));
    await guardarAjuste(ret().AJUSTE_TOPE_GB, String(t));
    try { const r = await ret().cuidarAlmacen(prisma); return { ok: true, dicho: r.dicho }; }
    catch (e: any) { return { ok: false, error: `Se guardó, pero no se pudo aplicar ahora: ${e?.message || e}` }; }
}
