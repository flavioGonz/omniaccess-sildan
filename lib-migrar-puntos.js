// Planifica la copia de los puntos relevados del JSON del mapa (BARRIO_MAP.puntos) a la tabla
// PuntoInstalacion (14/12). Es lógica pura, sin base de datos, para poder probarla; el script
// scripts/migrar-infraestructura.js la usa y es quien escribe.
//
// Reglas, y por qué:
//  · El id se conserva ("p12"): la galería de cada punto cuelga de ese id, y conservarlo evita
//    reescribir filas de GaleriaItem y mover archivos.
//  · Es idempotente: lo que ya está en la tabla no se vuelve a crear ni se pisa. Correrlo dos
//    veces no hace daño, y la segunda vez informa 0 creados.
//  · Los equipos enlazados al punto (deviceIds) NO se convierten en cámaras instaladas: una
//    cámara instalada necesita su número físico, y ese número viene de la planilla de campo.
//    Inventarlo sería peor que dejarlo pendiente. Sólo se cuentan, para informarlos.
//  · Una administración que ya no existe se deja en null en vez de fallar toda la migración.

"use strict";

const ID_VALIDO = /^[A-Za-z0-9_-]{1,64}$/;

function numeroValido(x) {
    return typeof x === "number" && Number.isFinite(x);
}

/**
 * @param {unknown} puntos lo que hay en BARRIO_MAP.puntos
 * @param {{ ids: Iterable<string>, numeros: Iterable<number>, administraciones: Iterable<string> }} existentes
 * @returns {{ crear: Array<{id:string,n:number,lat:number,lng:number,administracionId:string|null,nota:string|null}>,
 *             yaEstaban: number, invalidos: number, enlacesPendientes: number, adminDesconocida: number }}
 */
function planMigracion(puntos, existentes) {
    const ids = new Set(existentes.ids);
    const numeros = new Set(existentes.numeros);
    const admins = new Set(existentes.administraciones);
    const r = { crear: [], yaEstaban: 0, invalidos: 0, enlacesPendientes: 0, adminDesconocida: 0 };
    if (!Array.isArray(puntos)) return r;
    for (const p of puntos) {
        if (!p || typeof p !== "object") { r.invalidos++; continue; }
        const id = typeof p.id === "string" ? p.id : "";
        if (!ID_VALIDO.test(id) || !Number.isInteger(p.n) || !numeroValido(p.lat) || !numeroValido(p.lng)
            || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) { r.invalidos++; continue; }
        if (Array.isArray(p.deviceIds)) r.enlacesPendientes += p.deviceIds.filter((d) => typeof d === "string" && d).length;
        if (ids.has(id)) { r.yaEstaban++; continue; }
        // Mismo número con otro id: no se crea (n es único); cuenta como inválido para que se vea.
        if (numeros.has(p.n)) { r.invalidos++; continue; }
        let administracionId = typeof p.administracionId === "string" && p.administracionId ? p.administracionId : null;
        if (administracionId && !admins.has(administracionId)) { r.adminDesconocida++; administracionId = null; }
        const nota = typeof p.nota === "string" && p.nota.trim() ? p.nota.trim().slice(0, 500) : null;
        r.crear.push({ id, n: p.n, lat: p.lat, lng: p.lng, administracionId, nota });
        ids.add(id); numeros.add(p.n);
    }
    return r;
}

/**
 * Mientras el mapa viejo siga escribiendo el JSON, lo que se edite ahí (mover, cambiar de
 * administración) no llega a la tabla. Antes de pasar la pantalla a la tabla se sincroniza: a los
 * puntos que NADIE tocó todavía en el sistema nuevo (updatedAt igual a createdAt) se les copia
 * posición, administración y nota del JSON. Los que ya se editaron en la tabla mandan: no se pisan.
 *
 * @param {unknown} puntos BARRIO_MAP.puntos
 * @param {Array<{id:string,lat:number,lng:number,administracionId:string|null,nota:string|null,sinTocar:boolean}>} tabla
 * @param {Iterable<string>} administraciones ids válidos
 * @returns {{ actualizar: Array<{id:string,lat:number,lng:number,administracionId:string|null,nota:string|null}>, editadosEnLaTabla: number, iguales: number }}
 */
function planSincronizacion(puntos, tabla, administraciones) {
    const admins = new Set(administraciones);
    const porId = new Map(tabla.map((t) => [t.id, t]));
    const r = { actualizar: [], editadosEnLaTabla: 0, iguales: 0 };
    if (!Array.isArray(puntos)) return r;
    // Diferencias menores a esto son ruido de punto flotante, no un punto movido (~1 mm).
    const EPS = 1e-8;
    for (const p of puntos) {
        const t = p && porId.get(p.id);
        if (!t || !numeroValido(p.lat) || !numeroValido(p.lng)) continue;
        let administracionId = typeof p.administracionId === "string" && p.administracionId ? p.administracionId : null;
        if (administracionId && !admins.has(administracionId)) administracionId = null;
        const nota = typeof p.nota === "string" && p.nota.trim() ? p.nota.trim().slice(0, 500) : null;
        const igual = Math.abs(t.lat - p.lat) < EPS && Math.abs(t.lng - p.lng) < EPS && (t.administracionId || null) === administracionId && (t.nota || null) === nota;
        if (igual) { r.iguales++; continue; }
        if (!t.sinTocar) { r.editadosEnLaTabla++; continue; }
        r.actualizar.push({ id: t.id, lat: p.lat, lng: p.lng, administracionId, nota });
    }
    return r;
}

module.exports = { planMigracion, planSincronizacion };
