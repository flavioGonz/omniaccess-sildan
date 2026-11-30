"use server";

import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { leerObservados, vueltaDePrefijos, type ObservadosGuardados } from "@/lib/prefijos-servidor";
import { JUEZ_OMNIVISION, juicioDeOmniVision, type JuicioOmni, type MotivoSombra } from "@/lib/prefijos-observados";

/**
 * Los prefijos observados y la corrección en sombra, para Procesamiento LPR (28/11). Las reglas
 * están en lib/prefijos-observados; la cuenta la hace la vuelta del proceso de despachos
 * (lib/prefijos-servidor). Acá se lee lo guardado y se anota el veredicto de quien miró la foto.
 *
 * Desde el 30/11 el veredicto lo da primero OmniVision, que releyó la misma foto (la vuelta de
 * lib/prefijos-servidor); una persona puede corregirlo, y lo suyo no se pisa. Acá se cuenta aparte
 * lo que juzgó cada uno, porque el acierto que mide un lector automático no vale lo mismo que el
 * que mide alguien mirando la foto.
 *
 * El veredicto NO cambia el evento: es la medición con la que se decide si la corrección por
 * prefijo se puede prender. Corregir un evento sigue siendo «Cargar matrícula».
 */

/** Los prefijos observados. Si todavía no hubo ninguna vuelta, hace una. */
export async function prefijosObservados(): Promise<ObservadosGuardados | null> {
    const ya = await leerObservados();
    if (ya) return ya;
    await vueltaDePrefijos();
    return leerObservados();
}

export type Veredicto = "bien" | "mal" | "duda";
export type FilaSombra = {
    id: string; eventoId: string; cuando: string; camara: string | null;
    leida: string; sugerida: string; costo: number; motivo: MotivoSombra; padron: boolean; lecturas: number;
    veredicto: Veredicto | null; revisadaPor: string | null;
    /** Quién dio el veredicto: OmniVision sola, o una persona mirando la foto. */
    juez: "omnivision" | "persona" | null;
    /** Lo que leyó OmniVision en la misma foto, y qué dice eso de la corrección. */
    omni: { juicio: JuicioOmni; plate: string | null; confianza: number | null; segura: boolean };
    /** La foto del evento, si sigue en el historial. */
    foto: string | null;
};
type BienMal = { bien: number; mal: number };
export type CuentasSombra = {
    total: number; pendientes: number; bien: number; mal: number; duda: number;
    /** Por motivo y por parecido: cuántas se revisaron y cuántas estaban bien. Es lo que dice si se puede prender. */
    porMotivo: { clave: string; total: number; bien: number; mal: number }[];
    porParecido: { clave: string; total: number; bien: number; mal: number }[];
    desde: string | null;
    /** Quién dio los veredictos. Los de OmniVision, partidos por si leyó segura o con dudas. */
    porJuez: { persona: BienMal; omniSegura: BienMal; omniDudas: BienMal };
    /** Por qué las pendientes siguen pendientes: qué pudo decir OmniVision de cada una. */
    sinJuicio: { otra: number; sinChapa: number; sinRelectura: number };
    /** Donde opinaron los dos: cuántas veces la persona dijo lo mismo que habría dicho OmniVision. Es la medida de cuánto se le puede creer. */
    acuerdo: { comparadas: number; coinciden: number };
};

const VEREDICTOS = ["bien", "mal", "duda"] as const;
const tramo = (costo: number) => (costo <= 0.35 ? "Una confusión típica" : costo < 1 ? "Varias confusiones" : "Una letra cualquiera");

/** Las correcciones en sombra, las más nuevas primero, con sus cuentas. */
export async function correccionesSombra(f: { veredicto?: "pendientes" | Veredicto | "todas"; motivo?: string } = {}): Promise<{ filas: FilaSombra[]; cuentas: CuentasSombra }> {
    const todas = await prisma.correccionSombra.findMany({ orderBy: { cuando: "desc" }, take: 5000 });
    const cuentas: CuentasSombra = {
        total: todas.length, pendientes: 0, bien: 0, mal: 0, duda: 0, porMotivo: [], porParecido: [], desde: todas.length ? todas[todas.length - 1].cuando.toISOString() : null,
        porJuez: { persona: { bien: 0, mal: 0 }, omniSegura: { bien: 0, mal: 0 }, omniDudas: { bien: 0, mal: 0 } }, sinJuicio: { otra: 0, sinChapa: 0, sinRelectura: 0 }, acuerdo: { comparadas: 0, coinciden: 0 },
    };
    // Lo que leyó OmniVision en la foto de cada una. En tandas: son hasta cinco mil ids.
    const relecturas = new Map<string, { estado: string; plate: string | null; confianza: number | null }>();
    for (let i = 0; i < todas.length; i += 1000) {
        const r = await prisma.relectura.findMany({ where: { accessEventId: { in: todas.slice(i, i + 1000).map((c) => c.eventoId) } }, select: { accessEventId: true, estado: true, plate: true, confianza: true } });
        for (const x of r) relecturas.set(x.accessEventId, x);
    }
    const juicios = new Map(todas.map((c) => [c.id, juicioDeOmniVision(c.leida, c.sugerida, relecturas.get(c.eventoId))]));
    const m = new Map<string, { total: number; bien: number; mal: number }>(), p = new Map<string, { total: number; bien: number; mal: number }>();
    const sumar = (mapa: typeof m, k: string, v: string | null) => { const x = mapa.get(k) || { total: 0, bien: 0, mal: 0 }; x.total++; if (v === "bien") x.bien++; if (v === "mal") x.mal++; mapa.set(k, x); };
    for (const c of todas) {
        if (c.veredicto === "bien") cuentas.bien++; else if (c.veredicto === "mal") cuentas.mal++; else if (c.veredicto === "duda") cuentas.duda++; else cuentas.pendientes++;
        sumar(m, c.motivo, c.veredicto); sumar(p, tramo(c.costo), c.veredicto);
        const j = juicios.get(c.id)!;
        if (c.veredicto === "bien" || c.veredicto === "mal") {
            if (c.revisadaPor === JUEZ_OMNIVISION) cuentas.porJuez[j.segura ? "omniSegura" : "omniDudas"][c.veredicto]++;
            else {
                cuentas.porJuez.persona[c.veredicto]++;
                if (j.veredicto) { cuentas.acuerdo.comparadas++; if (j.veredicto === c.veredicto) cuentas.acuerdo.coinciden++; }
            }
        } else if (!c.veredicto) {
            if (j.juicio === "leyo-otra") cuentas.sinJuicio.otra++; else if (j.juicio === "sin-chapa") cuentas.sinJuicio.sinChapa++; else if (j.juicio === "sin-relectura") cuentas.sinJuicio.sinRelectura++;
        }
    }
    cuentas.porMotivo = [...m.entries()].map(([clave, v]) => ({ clave, ...v }));
    cuentas.porParecido = [...p.entries()].map(([clave, v]) => ({ clave, ...v }));

    const quiere = f.veredicto || "pendientes";
    const vistas = todas.filter((c) => (quiere === "todas" || (quiere === "pendientes" ? !c.veredicto : c.veredicto === quiere)) && (!f.motivo || c.motivo === f.motivo)).slice(0, 300);
    const [eventos, equipos] = await Promise.all([
        prisma.accessEvent.findMany({ where: { id: { in: vistas.map((c) => c.eventoId) } }, select: { id: true, imagePath: true, snapshotPath: true } }),
        prisma.device.findMany({ where: { id: { in: [...new Set(vistas.map((c) => c.deviceId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } }),
    ]);
    const foto = new Map(eventos.map((e) => [e.id, e.snapshotPath || e.imagePath || null])), nombre = new Map(equipos.map((d) => [d.id, d.name]));
    return {
        cuentas,
        filas: vistas.map((c) => ({
            id: c.id, eventoId: c.eventoId, cuando: c.cuando.toISOString(), camara: c.deviceId ? nombre.get(c.deviceId) || null : null,
            leida: c.leida, sugerida: c.sugerida, costo: c.costo, motivo: c.motivo as MotivoSombra, padron: c.padron, lecturas: c.lecturas,
            veredicto: (VEREDICTOS as readonly string[]).includes(c.veredicto || "") ? (c.veredicto as Veredicto) : null, revisadaPor: c.revisadaPor, foto: foto.get(c.eventoId) || null,
            juez: !c.veredicto ? null : c.revisadaPor === JUEZ_OMNIVISION ? "omnivision" : "persona",
            omni: (() => { const j = juicios.get(c.id)!; return { juicio: j.juicio, plate: relecturas.get(c.eventoId)?.plate || null, confianza: j.confianza, segura: j.segura }; })(),
        })),
    };
}

/** Lo que dijo quien miró la foto: acertó, no acertó, o no se puede saber. `null` lo deja sin revisar. */
export async function veredictoSombra(id: string, veredicto: Veredicto | null): Promise<{ ok: boolean; error?: string }> {
    if (veredicto !== null && !(VEREDICTOS as readonly string[]).includes(veredicto)) return { ok: false, error: "Ese veredicto no existe." };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- la sesión es el JWT crudo
    const s: any = await getSession().catch(() => null);
    const quien = s ? String(s.name || s.sub || "") || null : null;
    const r = await prisma.correccionSombra.updateMany({ where: { id }, data: { veredicto, revisadaPor: veredicto ? quien : null, revisadaAt: veredicto ? new Date() : null } });
    return r.count ? { ok: true } : { ok: false, error: "Esa corrección ya no está." };
}
