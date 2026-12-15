"use client";
/**
 * Los datos de la infraestructura de CCTV del mapa (14/12): lo que devuelve /api/infraestructura,
 * y las acciones envueltas para que la pantalla se entere.
 *
 * Mover y orientar se aplican primero en pantalla (optimista) y después se guardan: arrastrar un
 * poste y verlo volver a su lugar hasta que contesta el servidor se siente roto. Si el servidor
 * dice que no, se vuelve a leer todo y se avisa. El resto (altas, bajas) espera la respuesta y
 * vuelve a leer, porque el servidor decide cosas (el número siguiente, el nombre de la caja).
 */
import { useCallback, useEffect, useState } from "react";
import { sileo as toast } from "sileo";
import * as A from "@/app/actions/infraestructura";
import type { CamaraInfra, PuntoInfra, RedInfra } from "@/lib/infraestructura-servidor";

export type Infra = {
    puntos: PuntoInfra[];
    camaras: CamaraInfra[];
    red: RedInfra | null;
    puede: { editar: boolean; red: boolean };
};

type Estado = { datos: Infra | null; cargando: boolean; error: string | null };
type Res<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

/** Lee todo. Pura: sin estado de React, para que el efecto la pueda cancelar sin carreras. */
async function leer(): Promise<Estado> {
    try {
        const r = await fetch("/api/infraestructura", { cache: "no-store" });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j?.ok) return { datos: null, cargando: false, error: j?.error || "No se pudo leer la infraestructura." };
        return { datos: { puntos: j.puntos, camaras: j.camaras, red: j.red, puede: j.puede }, cargando: false, error: null };
    } catch {
        return { datos: null, cargando: false, error: "Sin conexión con el servidor." };
    }
}

export function useInfraestructura(activo = true) {
    const [estado, setEstado] = useState<Estado>({ datos: null, cargando: true, error: null });
    // Releer = subir la versión. El efecto descarta la respuesta de una lectura que quedó vieja.
    const [version, setVersion] = useState(0);
    const recargar = useCallback(() => setVersion((v) => v + 1), []);

    useEffect(() => {
        if (!activo) return;
        let vigente = true;
        void leer().then((r) => {
            if (!vigente) return;
            // Un error al RELEER no borra lo que ya se ve: se conserva y se informa.
            setEstado((e) => (r.datos ? r : { ...e, cargando: false, error: r.error }));
        });
        return () => { vigente = false; };
    }, [activo, version]);

    /** Corre una acción; si falla avisa y relee. Devuelve el resultado para quien necesite el id nuevo. */
    const correr = useCallback(async <T,>(accion: () => Promise<Res<T>>, titulo?: string): Promise<Res<T>> => {
        let r: Res<T>;
        try { r = await accion(); } catch { r = { ok: false, error: "Sin conexión con el servidor." }; }
        if (!r.ok) toast.error({ title: titulo || "No se pudo guardar", description: r.error });
        recargar();
        return r;
    }, [recargar]);

    /** Cambio optimista: se ve ya, y si el servidor no lo acepta, `correr` relee. */
    const optimista = useCallback((f: (d: Infra) => Infra) => setEstado((e) => (e.datos ? { ...e, datos: f(e.datos) } : e)), []);

    const ops = {
        moverPunto: (id: string, lat: number, lng: number) => {
            optimista((d) => ({ ...d, puntos: d.puntos.map((p) => (p.id === id ? { ...p, lat, lng } : p)) }));
            return correr(() => A.moverPunto(id, lat, lng), "No se pudo mover el punto");
        },
        orientar: (id: string, rumbo: number) => {
            optimista((d) => ({ ...d, camaras: d.camaras.map((c) => (c.id === id ? { ...c, rumbo } : c)) }));
            return correr(() => A.editarCamara(id, { rumbo }), "No se pudo orientar la cámara");
        },
        /** Rumbo, apertura y alcance juntos, como quedan al soltar un cono: se ve ya y se guarda. */
        ajustarCamara: (id: string, v: { rumbo?: number | null; fov?: number | null; alcance?: number | null }) => {
            optimista((d) => ({ ...d, camaras: d.camaras.map((c) => (c.id === id ? { ...c, ...v } : c)) }));
            return correr(() => A.editarCamara(id, v), "No se pudo orientar la cámara");
        },
        moverCaja: (id: string, lat: number, lng: number) => {
            optimista((d) => (d.red ? { ...d, red: { ...d.red, cajas: d.red.cajas.map((c) => (c.id === id ? { ...c, lat, lng, puntoId: null } : c)) } } : d));
            return correr(() => A.moverCaja(id, lat, lng), "No se pudo mover la caja");
        },
        editarEnlaceVertices: (id: string, vertices: [number, number][]) => {
            optimista((d) => (d.red ? { ...d, red: { ...d.red, enlaces: d.red.enlaces.map((e) => (e.id === id ? { ...e, vertices } : e)) } } : d));
            return correr(() => A.editarEnlace(id, { vertices }), "No se pudo guardar el tramo");
        },
        crearPunto: (o: Parameters<typeof A.crearPunto>[0]) => correr(() => A.crearPunto(o), "No se pudo crear el punto"),
        editarPunto: (id: string, o: Parameters<typeof A.editarPunto>[1]) => correr(() => A.editarPunto(id, o), "No se pudo guardar el punto"),
        queSePierde: (id: string) => A.queSePierdeConPunto(id),
        borrarPunto: (id: string) => correr(() => A.borrarPunto(id), "No se pudo borrar el punto"),
        crearCamara: (o: Parameters<typeof A.crearCamara>[0]) => correr(() => A.crearCamara(o), "No se pudo agregar la cámara"),
        editarCamara: (id: string, o: Parameters<typeof A.editarCamara>[1]) => correr(() => A.editarCamara(id, o), "No se pudo guardar la cámara"),
        enlazarEquipo: (id: string, deviceId: string | null) => correr(() => A.enlazarEquipoCamara(id, deviceId), "No se pudo enlazar el equipo"),
        borrarCamara: (id: string) => correr(() => A.borrarCamara(id), "No se pudo quitar la cámara"),
        crearCaja: (o: Parameters<typeof A.crearCaja>[0]) => correr(() => A.crearCaja(o), "No se pudo crear la caja"),
        editarCaja: (id: string, o: Parameters<typeof A.editarCaja>[1]) => correr(() => A.editarCaja(id, o), "No se pudo guardar la caja"),
        borrarCaja: (id: string) => correr(() => A.borrarCaja(id), "No se pudo borrar la caja"),
        guardarEquipo: (cajaId: string, o: Parameters<typeof A.guardarEquipoCaja>[1]) => correr(() => A.guardarEquipoCaja(cajaId, o), "No se pudo guardar el equipo"),
        borrarEquipo: (id: string) => correr(() => A.borrarEquipoCaja(id), "No se pudo quitar el equipo"),
        crearEnlace: (o: Parameters<typeof A.crearEnlace>[0]) => correr(() => A.crearEnlace(o), "No se pudo crear el tramo"),
        editarEnlace: (id: string, o: Parameters<typeof A.editarEnlace>[1]) => correr(() => A.editarEnlace(id, o), "No se pudo guardar el tramo"),
        borrarEnlace: (id: string) => correr(() => A.borrarEnlace(id), "No se pudo borrar el tramo"),
    };

    return { ...estado, recargar, ops };
}

export type OpsInfra = ReturnType<typeof useInfraestructura>["ops"];
