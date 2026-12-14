"use server";
/**
 * Acciones de la infraestructura de CCTV del mapa (14/12): puntos de instalación, cámaras con su
 * número físico, cajas estancas con sus equipos y los tramos de cable.
 *
 * Cada acción cambia una sola cosa (mover = sólo lat/lng), a diferencia del mapa viejo que
 * reescribía el JSON entero: así dos personas editando a la vez no se pisan.
 *
 * Las reglas duras las impone la base (número único, un equipo por cámara); acá se traducen los
 * choques a un mensaje que diga dónde está lo que choca. Leer va por /api/infraestructura, que
 * filtra la red según el permiso: las lecturas por acción quedan abiertas a cualquier sesión.
 */
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { accesoInfra, puede, MENSAJE_SIN_PERMISO, type QueInfra } from "@/lib/infraestructura-acceso";
import {
    esLatLng, esMaterialCaja, esTipoEnlace, esTipoEquipo, esTipoExtremo, esTipoPunto, normalizarRumbo, sanearVertices,
    type TipoExtremo,
} from "@/lib/infraestructura";
import { borrarGaleriaDelPunto } from "@/lib/galeria-servidor";

type Resultado<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function exigir(que: QueInfra): Promise<string | null> {
    const a = await accesoInfra();
    if (!a) return "Sin sesión.";
    return puede(a, que) ? null : MENSAJE_SIN_PERMISO[que];
}

const texto = (x: unknown, max = 500) => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : null);
const entero = (x: unknown, min: number, max: number): number | null | undefined => {
    if (x === null || x === "") return null;
    if (x === undefined) return undefined;
    const n = typeof x === "string" ? Number(x) : x;
    return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

async function adminValida(id: unknown): Promise<string | null | false> {
    if (id === null || id === "" || id === undefined) return null;
    if (typeof id !== "string") return false;
    return (await prisma.administracion.findUnique({ where: { id }, select: { id: true } })) ? id : false;
}

/** Borra los tramos que salen o llegan a estos extremos. Se llama dentro de la misma transacción del borrado. */
function borrarEnlacesDe(tx: Prisma.TransactionClient, tipo: TipoExtremo, ids: string[]) {
    if (!ids.length) return Promise.resolve({ count: 0 });
    return tx.enlace.deleteMany({ where: { OR: [{ desdeTipo: tipo, desdeId: { in: ids } }, { hastaTipo: tipo, hastaId: { in: ids } }] } });
}

// ─── Puntos ──────────────────────────────────────────────────────────────────────────────────

export async function crearPunto(o: { lat: number; lng: number; tipo?: string; administracionId?: string | null; nota?: string }): Promise<Resultado<{ id: string; n: number }>> {
    const e = await exigir("editar"); if (e) return no(e);
    if (!esLatLng(o?.lat, o?.lng)) return no("Posición inválida.");
    const admin = await adminValida(o.administracionId); if (admin === false) return no("Esa administración no existe.");
    // El número siguiente al mayor. Si dos lo piden a la vez, el índice único hace fallar a uno y se reintenta.
    for (let intento = 0; intento < 3; intento++) {
        const max = await prisma.puntoInstalacion.aggregate({ _max: { n: true } });
        const n = (max._max.n ?? 0) + 1;
        try {
            const p = await prisma.puntoInstalacion.create({
                data: { n, lat: o.lat, lng: o.lng, tipo: esTipoPunto(o.tipo) ? o.tipo : "poste", administracionId: admin, nota: texto(o.nota) },
                select: { id: true, n: true },
            });
            return { ok: true, data: p };
        } catch (err) {
            if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) return no("No se pudo crear el punto.");
        }
    }
    return no("No se pudo crear el punto: probá de nuevo.");
}

export async function moverPunto(id: string, lat: number, lng: number): Promise<Resultado> {
    const e = await exigir("editar"); if (e) return no(e);
    if (!esLatLng(lat, lng)) return no("Posición inválida.");
    const r = await prisma.puntoInstalacion.updateMany({ where: { id: String(id) }, data: { lat, lng } });
    return r.count ? { ok: true, data: null } : no("Ese punto ya no existe.");
}

export async function editarPunto(id: string, o: { tipo?: string; administracionId?: string | null; nota?: string | null }): Promise<Resultado> {
    const e = await exigir("editar"); if (e) return no(e);
    const data: Prisma.PuntoInstalacionUncheckedUpdateInput = {};
    if (o.tipo !== undefined) { if (!esTipoPunto(o.tipo)) return no("Tipo inválido."); data.tipo = o.tipo; }
    if (o.administracionId !== undefined) {
        const admin = await adminValida(o.administracionId); if (admin === false) return no("Esa administración no existe.");
        data.administracionId = admin;
    }
    if (o.nota !== undefined) data.nota = texto(o.nota);
    const r = await prisma.puntoInstalacion.updateMany({ where: { id: String(id) }, data });
    return r.count ? { ok: true, data: null } : no("Ese punto ya no existe.");
}

/** Lo que se pierde si se borra el punto: para la confirmación. */
export async function queSePierdeConPunto(id: string): Promise<Resultado<{ camaras: number; cajas: number; archivos: number; enlaces: number }>> {
    const e = await exigir("editar"); if (e) return no(e);
    const p = await prisma.puntoInstalacion.findUnique({ where: { id: String(id) }, select: { id: true, camaras: { select: { id: true } }, cajas: { select: { id: true } } } });
    if (!p) return no("Ese punto ya no existe.");
    const cams = p.camaras.map((c) => c.id), cajas = p.cajas.map((c) => c.id);
    const [archivos, enlaces] = await Promise.all([
        prisma.galeriaItem.count({ where: { OR: [{ clase: "punto", puntoId: p.id }, ...(cajas.length ? [{ clase: "caja", puntoId: { in: cajas } }] : [])] } }),
        prisma.enlace.count({ where: { OR: [
            { desdeTipo: "punto", desdeId: p.id }, { hastaTipo: "punto", hastaId: p.id },
            { desdeTipo: "camara", desdeId: { in: cams } }, { hastaTipo: "camara", hastaId: { in: cams } },
            { desdeTipo: "caja", desdeId: { in: cajas } }, { hastaTipo: "caja", hastaId: { in: cajas } },
        ] } }),
    ]);
    return { ok: true, data: { camaras: cams.length, cajas: cajas.length, archivos, enlaces } };
}

/** Borra el punto con sus cámaras, sus cajas, los tramos que tocan todo eso y su galería. La interfaz confirma antes. */
export async function borrarPunto(id: string): Promise<Resultado<{ camaras: number; cajas: number; archivos: number }>> {
    const e = await exigir("editar"); if (e) return no(e);
    const p = await prisma.puntoInstalacion.findUnique({ where: { id: String(id) }, select: { id: true, camaras: { select: { id: true } }, cajas: { select: { id: true } } } });
    if (!p) return no("Ese punto ya no existe.");
    const cams = p.camaras.map((c) => c.id), cajas = p.cajas.map((c) => c.id);
    // Un poste con cajas también borra red: eso pide el permiso de la red.
    if (cajas.length) { const e2 = await exigir("red"); if (e2) return no("Este poste tiene cajas de la red: borrarlo pide el permiso de infraestructura."); }
    await prisma.$transaction(async (tx) => {
        await borrarEnlacesDe(tx, "camara", cams);
        await borrarEnlacesDe(tx, "caja", cajas);
        await borrarEnlacesDe(tx, "punto", [p.id]);
        await tx.camaraInstalada.deleteMany({ where: { puntoId: p.id } });
        await tx.cajaConexion.deleteMany({ where: { id: { in: cajas } } });
        await tx.puntoInstalacion.delete({ where: { id: p.id } });
    });
    let archivos = await borrarGaleriaDelPunto("punto", p.id);
    for (const c of cajas) archivos += await borrarGaleriaDelPunto("caja", c);
    return { ok: true, data: { camaras: cams.length, cajas: cajas.length, archivos } };
}

// ─── Cámaras instaladas ──────────────────────────────────────────────────────────────────────

/** El mensaje de un número repetido dice dónde está la otra: sin eso, el usuario tiene que salir a buscarla. */
async function mensajeNumeroRepetido(numero: number): Promise<string> {
    const otra = await prisma.camaraInstalada.findUnique({ where: { numero }, select: { punto: { select: { n: true } } } });
    return otra ? `La cámara ${numero} ya existe, en el punto #${otra.punto.n}.` : `La cámara ${numero} ya existe.`;
}
async function mensajeEquipoRepetido(deviceId: string): Promise<string> {
    const otra = await prisma.camaraInstalada.findUnique({ where: { deviceId }, select: { numero: true } });
    return otra ? `Ese equipo ya es la cámara ${otra.numero}.` : "Ese equipo ya está enlazado a otra cámara.";
}

export async function crearCamara(o: { puntoId: string; numero: number; rumbo?: number | null; administracionId?: string | null; deviceId?: string | null; nota?: string }): Promise<Resultado<{ id: string }>> {
    const e = await exigir("editar"); if (e) return no(e);
    const numero = entero(o?.numero, 1, 999999);
    if (typeof numero !== "number") return no("El número de la cámara tiene que ser un entero positivo.");
    const punto = await prisma.puntoInstalacion.findUnique({ where: { id: String(o.puntoId) }, select: { id: true, administracionId: true, _count: { select: { camaras: true } } } });
    if (!punto) return no("Ese punto ya no existe.");
    // La administración se hereda del poste salvo que se diga otra (poste compartido).
    let admin: string | null = punto.administracionId;
    if (o.administracionId !== undefined) { const a = await adminValida(o.administracionId); if (a === false) return no("Esa administración no existe."); admin = a; }
    const deviceId = texto(o.deviceId, 64);
    if (deviceId && !(await prisma.device.findUnique({ where: { id: deviceId }, select: { id: true } }))) return no("Ese equipo no existe.");
    try {
        const c = await prisma.camaraInstalada.create({
            data: { numero, puntoId: punto.id, administracionId: admin, deviceId, rumbo: o.rumbo == null ? null : normalizarRumbo(o.rumbo), nota: texto(o.nota), orden: punto._count.camaras },
            select: { id: true },
        });
        return { ok: true, data: c };
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            const campo = String((err.meta as { target?: unknown })?.target || "");
            return no(campo.includes("deviceId") && deviceId ? await mensajeEquipoRepetido(deviceId) : await mensajeNumeroRepetido(numero));
        }
        return no("No se pudo crear la cámara.");
    }
}

export async function editarCamara(id: string, o: {
    numero?: number; puntoId?: string; administracionId?: string | null; rumbo?: number | null; fov?: number | null; alcance?: number | null; nota?: string | null; orden?: number;
}): Promise<Resultado> {
    const e = await exigir("editar"); if (e) return no(e);
    const data: Prisma.CamaraInstaladaUncheckedUpdateInput = {};
    if (o.numero !== undefined) { const n = entero(o.numero, 1, 999999); if (typeof n !== "number") return no("El número tiene que ser un entero positivo."); data.numero = n; }
    if (o.puntoId !== undefined) {
        if (!(await prisma.puntoInstalacion.findUnique({ where: { id: String(o.puntoId) }, select: { id: true } }))) return no("Ese punto ya no existe.");
        data.puntoId = String(o.puntoId);
    }
    if (o.administracionId !== undefined) { const a = await adminValida(o.administracionId); if (a === false) return no("Esa administración no existe."); data.administracionId = a; }
    if (o.rumbo !== undefined) data.rumbo = o.rumbo === null ? null : normalizarRumbo(o.rumbo);
    if (o.fov !== undefined) { const f = entero(o.fov, 5, 360); if (f === undefined) return no("El campo de visión va de 5 a 360 grados."); data.fov = f; }
    if (o.alcance !== undefined) { const a = entero(o.alcance, 5, 500); if (a === undefined) return no("El alcance va de 5 a 500 metros."); data.alcance = a; }
    if (o.nota !== undefined) data.nota = texto(o.nota);
    if (o.orden !== undefined) { const n = entero(o.orden, 0, 999); if (typeof n === "number") data.orden = n; }
    try {
        const r = await prisma.camaraInstalada.updateMany({ where: { id: String(id) }, data });
        return r.count ? { ok: true, data: null } : no("Esa cámara ya no existe.");
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && typeof data.numero === "number") return no(await mensajeNumeroRepetido(data.numero));
        return no("No se pudo guardar la cámara.");
    }
}

/** Enlaza la cámara con un equipo del sistema, o la desenlaza con `null`. */
export async function enlazarEquipoCamara(id: string, deviceId: string | null): Promise<Resultado> {
    const e = await exigir("editar"); if (e) return no(e);
    const d = texto(deviceId, 64);
    if (d && !(await prisma.device.findUnique({ where: { id: d }, select: { id: true } }))) return no("Ese equipo no existe.");
    if (d) {
        const otra = await prisma.camaraInstalada.findUnique({ where: { deviceId: d }, select: { id: true, numero: true } });
        if (otra && otra.id !== id) return no(`Ese equipo ya es la cámara ${otra.numero}.`);
    }
    try {
        const r = await prisma.camaraInstalada.updateMany({ where: { id: String(id) }, data: { deviceId: d } });
        return r.count ? { ok: true, data: null } : no("Esa cámara ya no existe.");
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && d) return no(await mensajeEquipoRepetido(d));
        return no("No se pudo enlazar el equipo.");
    }
}

export async function borrarCamara(id: string): Promise<Resultado> {
    const e = await exigir("editar"); if (e) return no(e);
    const c = await prisma.camaraInstalada.findUnique({ where: { id: String(id) }, select: { id: true } });
    if (!c) return no("Esa cámara ya no existe.");
    await prisma.$transaction(async (tx) => {
        await borrarEnlacesDe(tx, "camara", [c.id]);
        await tx.camaraInstalada.delete({ where: { id: c.id } });
    });
    return { ok: true, data: null };
}

// ─── Cajas ───────────────────────────────────────────────────────────────────────────────────

/** «C-01», «C-02»…: el primero libre. */
async function nombreLibreDeCaja(): Promise<string> {
    const usados = new Set((await prisma.cajaConexion.findMany({ select: { nombre: true } })).map((c) => c.nombre));
    for (let i = 1; i < 10000; i++) { const n = `C-${String(i).padStart(2, "0")}`; if (!usados.has(n)) return n; }
    return `C-${Date.now()}`;
}

export async function crearCaja(o: { puntoId?: string | null; lat?: number; lng?: number; material?: string; administracionId?: string | null; nombre?: string; nota?: string }): Promise<Resultado<{ id: string; nombre: string }>> {
    const e = await exigir("red"); if (e) return no(e);
    let puntoId: string | null = null, lat: number | null = null, lng: number | null = null, admin: string | null = null;
    if (o?.puntoId) {
        const p = await prisma.puntoInstalacion.findUnique({ where: { id: String(o.puntoId) }, select: { id: true, administracionId: true } });
        if (!p) return no("Ese punto ya no existe.");
        puntoId = p.id; admin = p.administracionId;
    } else {
        if (!esLatLng(o?.lat, o?.lng)) return no("Posición inválida.");
        lat = o.lat!; lng = o.lng!;
    }
    if (o.administracionId !== undefined) { const a = await adminValida(o.administracionId); if (a === false) return no("Esa administración no existe."); admin = a; }
    const nombre = texto(o.nombre, 40) || await nombreLibreDeCaja();
    try {
        const c = await prisma.cajaConexion.create({
            data: { nombre, puntoId, lat, lng, administracionId: admin, material: esMaterialCaja(o.material) ? o.material : "metalica", nota: texto(o.nota) },
            select: { id: true, nombre: true },
        });
        return { ok: true, data: c };
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return no(`Ya hay una caja llamada ${nombre}.`);
        return no("No se pudo crear la caja.");
    }
}

export async function editarCaja(id: string, o: { nombre?: string; material?: string; administracionId?: string | null; cabecera?: boolean; nota?: string | null; puntoId?: string | null }): Promise<Resultado> {
    const e = await exigir("red"); if (e) return no(e);
    const data: Prisma.CajaConexionUncheckedUpdateInput = {};
    if (o.nombre !== undefined) { const n = texto(o.nombre, 40); if (!n) return no("La caja necesita un nombre."); data.nombre = n; }
    if (o.material !== undefined) { if (!esMaterialCaja(o.material)) return no("Material inválido."); data.material = o.material; }
    if (o.administracionId !== undefined) { const a = await adminValida(o.administracionId); if (a === false) return no("Esa administración no existe."); data.administracionId = a; }
    if (o.cabecera !== undefined) data.cabecera = !!o.cabecera;
    if (o.nota !== undefined) data.nota = texto(o.nota);
    if (o.puntoId !== undefined && o.puntoId !== null) {
        if (!(await prisma.puntoInstalacion.findUnique({ where: { id: String(o.puntoId) }, select: { id: true } }))) return no("Ese punto ya no existe.");
        data.puntoId = String(o.puntoId); data.lat = null; data.lng = null;
    }
    try {
        const r = await prisma.cajaConexion.updateMany({ where: { id: String(id) }, data });
        return r.count ? { ok: true, data: null } : no("Esa caja ya no existe.");
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return no("Ya hay una caja con ese nombre.");
        return no("No se pudo guardar la caja.");
    }
}

/** Mover una caja la deja con su propia posición: si estaba montada en un poste, se suelta de él. */
export async function moverCaja(id: string, lat: number, lng: number): Promise<Resultado> {
    const e = await exigir("red"); if (e) return no(e);
    if (!esLatLng(lat, lng)) return no("Posición inválida.");
    const r = await prisma.cajaConexion.updateMany({ where: { id: String(id) }, data: { lat, lng, puntoId: null } });
    return r.count ? { ok: true, data: null } : no("Esa caja ya no existe.");
}

export async function borrarCaja(id: string): Promise<Resultado<{ archivos: number }>> {
    const e = await exigir("red"); if (e) return no(e);
    const c = await prisma.cajaConexion.findUnique({ where: { id: String(id) }, select: { id: true } });
    if (!c) return no("Esa caja ya no existe.");
    await prisma.$transaction(async (tx) => {
        await borrarEnlacesDe(tx, "caja", [c.id]);
        await tx.cajaConexion.delete({ where: { id: c.id } }); // sus equipos se van en cascada
    });
    return { ok: true, data: { archivos: await borrarGaleriaDelPunto("caja", c.id) } };
}

export async function guardarEquipoCaja(cajaId: string, o: { id?: string; tipo: string; marca?: string | null; modelo?: string | null; puertos?: number | null; cantidad?: number; nota?: string | null }): Promise<Resultado<{ id: string }>> {
    const e = await exigir("red"); if (e) return no(e);
    if (!esTipoEquipo(o?.tipo)) return no("Tipo de equipo inválido.");
    const puertos = entero(o.puertos ?? null, 1, 512); if (puertos === undefined) return no("Los puertos van de 1 a 512.");
    const cantidad = entero(o.cantidad ?? 1, 1, 99); if (typeof cantidad !== "number") return no("La cantidad va de 1 a 99.");
    const data = { tipo: o.tipo, marca: texto(o.marca, 60), modelo: texto(o.modelo, 60), puertos, cantidad, nota: texto(o.nota) };
    if (o.id) {
        const r = await prisma.equipoCaja.updateMany({ where: { id: String(o.id), cajaId: String(cajaId) }, data });
        return r.count ? { ok: true, data: { id: String(o.id) } } : no("Ese equipo ya no está en la caja.");
    }
    const caja = await prisma.cajaConexion.findUnique({ where: { id: String(cajaId) }, select: { id: true, _count: { select: { equipos: true } } } });
    if (!caja) return no("Esa caja ya no existe.");
    const eq = await prisma.equipoCaja.create({ data: { ...data, cajaId: caja.id, orden: caja._count.equipos }, select: { id: true } });
    return { ok: true, data: eq };
}

export async function borrarEquipoCaja(id: string): Promise<Resultado> {
    const e = await exigir("red"); if (e) return no(e);
    const r = await prisma.equipoCaja.deleteMany({ where: { id: String(id) } });
    return r.count ? { ok: true, data: null } : no("Ese equipo ya no existe.");
}

// ─── Tramos ──────────────────────────────────────────────────────────────────────────────────

type ExtremoIn = { tipo: string; id: string };

/** Que el extremo exista, y su administración (el tramo la hereda del origen). */
async function extremo(x: ExtremoIn): Promise<{ admin: string | null } | null> {
    if (!x || !esTipoExtremo(x.tipo) || typeof x.id !== "string") return null;
    const sel = { administracionId: true } as const;
    const r = x.tipo === "caja" ? await prisma.cajaConexion.findUnique({ where: { id: x.id }, select: sel })
        : x.tipo === "camara" ? await prisma.camaraInstalada.findUnique({ where: { id: x.id }, select: sel })
            : await prisma.puntoInstalacion.findUnique({ where: { id: x.id }, select: sel });
    return r ? { admin: r.administracionId } : null;
}

export async function crearEnlace(o: { tipo: string; desde: ExtremoIn; hasta: ExtremoIn; vertices?: unknown; administracionId?: string | null; nota?: string }): Promise<Resultado<{ id: string }>> {
    const e = await exigir("red"); if (e) return no(e);
    if (!esTipoEnlace(o?.tipo)) return no("El tramo es de fibra o de ethernet.");
    if (o.desde?.tipo === o.hasta?.tipo && o.desde?.id === o.hasta?.id) return no("Un tramo une dos cosas distintas.");
    const [a, b] = await Promise.all([extremo(o.desde), extremo(o.hasta)]);
    if (!a || !b) return no("Uno de los extremos ya no existe.");
    let admin = a.admin ?? b.admin;
    if (o.administracionId !== undefined) { const x = await adminValida(o.administracionId); if (x === false) return no("Esa administración no existe."); admin = x; }
    const en = await prisma.enlace.create({
        data: { tipo: o.tipo, desdeTipo: o.desde.tipo, desdeId: o.desde.id, hastaTipo: o.hasta.tipo, hastaId: o.hasta.id, vertices: sanearVertices(o.vertices), administracionId: admin, nota: texto(o.nota) },
        select: { id: true },
    });
    return { ok: true, data: en };
}

export async function editarEnlace(id: string, o: { tipo?: string; vertices?: unknown; administracionId?: string | null; nota?: string | null }): Promise<Resultado> {
    const e = await exigir("red"); if (e) return no(e);
    const data: Prisma.EnlaceUncheckedUpdateInput = {};
    if (o.tipo !== undefined) { if (!esTipoEnlace(o.tipo)) return no("El tramo es de fibra o de ethernet."); data.tipo = o.tipo; }
    if (o.vertices !== undefined) data.vertices = sanearVertices(o.vertices);
    if (o.administracionId !== undefined) { const a = await adminValida(o.administracionId); if (a === false) return no("Esa administración no existe."); data.administracionId = a; }
    if (o.nota !== undefined) data.nota = texto(o.nota);
    const r = await prisma.enlace.updateMany({ where: { id: String(id) }, data });
    return r.count ? { ok: true, data: null } : no("Ese tramo ya no existe.");
}

export async function borrarEnlace(id: string): Promise<Resultado> {
    const e = await exigir("red"); if (e) return no(e);
    const r = await prisma.enlace.deleteMany({ where: { id: String(id) } });
    return r.count ? { ok: true, data: null } : no("Ese tramo ya no existe.");
}
