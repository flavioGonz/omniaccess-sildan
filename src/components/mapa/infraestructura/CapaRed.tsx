"use client";
/**
 * La red de cámaras sobre el mapa (14/12): cajas estancas y tramos de cable. Sólo se monta para
 * quien tiene «Infraestructura de cámaras» (el servidor ni siquiera manda la red a los demás).
 *
 *  · Caja metálica: cuadrado relleno del color de su administración. Plástica: cuadrado blanco con
 *    borde de ese color. La diferencia no depende sólo del color.
 *  · Una caja montada en un poste se dibuja al lado del poste, corrida abajo a la izquierda, para
 *    no tapar su número ni sus cámaras.
 *  · Fibra: trazo lleno y grueso. Ethernet: trazo punteado y fino. También independiente del color.
 *  · Los vértices de un tramo se editan sólo con el tramo elegido y en modo edición: con todos los
 *    tiradores a la vista, el mapa se llena de puntos y se pone lento.
 */
import { Fragment } from "react";
import { CircleMarker, Marker, Polyline, Tooltip as LTooltip } from "react-leaflet";
import L from "leaflet";
import { COLOR_SIN_ADMINISTRACION, type AdministracionDelMapa } from "@/lib/administracion-color";
import type { CajaInfra, EnlaceInfra } from "@/lib/infraestructura-servidor";
import type { LL } from "@/lib/mapa-geo";
import type { Infra } from "./useInfraestructura";
import type { SeleccionInfra } from "./CapaPuntos";

export const ESTILO_TRAMO = {
    fibra: { weight: 3.5, dashArray: undefined as string | undefined },
    ethernet: { weight: 2, dashArray: "6 5" },
} as const;

/** Dónde se dibuja cada extremo: el punto, el poste de la cámara, la caja (propia o la de su poste). */
export function posicionDe(datos: Infra, tipo: string, id: string): LL | null {
    if (tipo === "punto") { const p = datos.puntos.find((x) => x.id === id); return p ? [p.lat, p.lng] : null; }
    if (tipo === "camara") { const c = datos.camaras.find((x) => x.id === id); const p = c && datos.puntos.find((x) => x.id === c.puntoId); return p ? [p.lat, p.lng] : null; }
    const k = datos.red?.cajas.find((x) => x.id === id);
    if (!k) return null;
    if (k.lat != null && k.lng != null) return [k.lat, k.lng];
    const p = k.puntoId ? datos.puntos.find((x) => x.id === k.puntoId) : null;
    return p ? [p.lat, p.lng] : null;
}

export function trazoDe(datos: Infra, e: EnlaceInfra): LL[] | null {
    const a = posicionDe(datos, e.desdeTipo, e.desdeId), b = posicionDe(datos, e.hastaTipo, e.hastaId);
    return a && b ? [a, ...e.vertices, b] : null;
}

const cajaHtml = (k: CajaInfra, color: string, elegida: boolean, cabecera: boolean) => {
    const metalica = k.material !== "plastica";
    const fondo = metalica ? color : "#ffffff";
    const borde = metalica ? "#ffffff" : color;
    const anillo = elegida ? "0 0 0 3px var(--accion-en-oscuro, #60a5fa)," : "";
    const estrella = cabecera ? `<span style="position:absolute;top:-7px;right:-7px;font-size:10px;line-height:1">★</span>` : "";
    return `<div style="position:relative;width:16px;height:16px;border-radius:3px;background:${fondo};border:2px solid ${borde};box-shadow:${anillo}0 1px 4px rgba(0,0,0,.55)">${estrella}</div>`;
};

export function CapaRed({
    datos, admPorId, visible, enVista, editando, herramientaSeleccion, seleccion, resaltados,
    alElegir, alMenu, alMoverCaja, alMoverVertices,
}: {
    datos: Infra;
    admPorId: Record<string, AdministracionDelMapa | undefined>;
    visible: (adminId: string | null) => boolean;
    enVista: (ll: LL) => boolean;
    editando: boolean;
    herramientaSeleccion: boolean;
    seleccion: SeleccionInfra;
    /** El recorrido resaltado: estos tramos fuertes, el resto atenuado. Null = sin recorrido. */
    resaltados: Set<string> | null;
    alElegir: (s: SeleccionInfra) => void;
    alMenu: (e: L.LeafletMouseEvent, tipo: "caja" | "enlace", id: string) => void;
    alMoverCaja: (id: string, ll: LL) => void;
    alMoverVertices: (id: string, vertices: LL[]) => void;
}) {
    if (!datos.red) return null;
    const colorDe = (adminId: string | null) => (adminId && admPorId[adminId]?.color) || COLOR_SIN_ADMINISTRACION;
    const puedeMover = editando && herramientaSeleccion && datos.puede.red;

    return (
        <>
            {datos.red.enlaces.filter((e) => visible(e.administracionId)).map((e) => {
                const t = trazoDe(datos, e);
                if (!t || !t.some(enVista)) return null;
                const elegido = seleccion?.tipo === "enlace" && seleccion.id === e.id;
                const enRecorrido = resaltados?.has(e.id);
                const est = ESTILO_TRAMO[e.tipo as keyof typeof ESTILO_TRAMO] || ESTILO_TRAMO.ethernet;
                const opacidad = resaltados ? (enRecorrido ? 1 : 0.15) : 0.9;
                return (
                    <Fragment key={`en_${e.id}`}>
                        {/* Un trazo ancho e invisible debajo: así el tramo fino se puede tocar sin puntería de cirujano. */}
                        <Polyline positions={t} pathOptions={{ color: "#000", opacity: 0, weight: 14 }}
                            eventHandlers={{ click: () => alElegir({ tipo: "enlace", id: e.id }), contextmenu: (ev) => alMenu(ev, "enlace", e.id) }} />
                        <Polyline positions={t} interactive={false}
                            pathOptions={{ color: colorDe(e.administracionId), weight: est.weight + (elegido || enRecorrido ? 2 : 0), dashArray: est.dashArray, opacity: opacidad, lineCap: "round", lineJoin: "round" }} />
                        {elegido && puedeMover && e.vertices.map((v, i) => (
                            <Marker key={`v_${e.id}_${i}_${v[0]}_${v[1]}`} position={v} draggable zIndexOffset={1200}
                                icon={L.divIcon({ className: "bg-transparent border-0", html: `<div style="width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid ${colorDe(e.administracionId)}"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] })}
                                eventHandlers={{
                                    dragend: (ev) => { const ll = (ev.target as L.Marker).getLatLng(); const nv = e.vertices.map((x, k) => (k === i ? [ll.lat, ll.lng] as LL : x)); alMoverVertices(e.id, nv); },
                                    // Clic derecho en una esquina la quita.
                                    contextmenu: (ev) => { L.DomEvent.stopPropagation(ev); alMoverVertices(e.id, e.vertices.filter((_, k) => k !== i)); },
                                }} />
                        ))}
                        {/* Entre cada par de puntos, un tirador chico: arrastrarlo agrega una esquina ahí. */}
                        {elegido && puedeMover && t.slice(1).map((b, i) => {
                            const a = t[i]; const m: LL = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
                            return (
                                <CircleMarker key={`m_${e.id}_${i}_${m[0]}`} center={m} radius={4} pathOptions={{ color: colorDe(e.administracionId), weight: 1.5, fillColor: "#fff", fillOpacity: 0.9 }}
                                    eventHandlers={{
                                        mousedown: (ev) => {
                                            // Se convierte en esquina al tocarla; después se arrastra como cualquier otra.
                                            L.DomEvent.stopPropagation(ev);
                                            const nv = [...e.vertices]; nv.splice(i, 0, [ev.latlng.lat, ev.latlng.lng]); alMoverVertices(e.id, nv);
                                        },
                                    }} />
                            );
                        })}
                    </Fragment>
                );
            })}

            {datos.red.cajas.filter((k) => visible(k.administracionId)).map((k) => {
                const montada = k.lat == null || k.lng == null;
                const pos = posicionDe(datos, "caja", k.id);
                if (!pos || !enVista(pos)) return null;
                const elegida = seleccion?.tipo === "caja" && seleccion.id === k.id;
                // Montada en un poste: al costado, para no tapar el poste. Suelta: centrada en su lugar.
                const ancla: [number, number] = montada ? [24, -6] : [8, 8];
                const atenuada = !!resaltados && !resaltados.has(`caja:${k.id}`);
                return (
                    <Marker key={`cj_${k.id}_${k.material}_${k.cabecera}`} position={pos} draggable={puedeMover} zIndexOffset={elegida ? 1100 : 700}
                        opacity={atenuada ? 0.35 : 1}
                        icon={L.divIcon({ className: "bg-transparent border-0", html: cajaHtml(k, colorDe(k.administracionId), elegida, k.cabecera), iconSize: [16, 16], iconAnchor: ancla })}
                        eventHandlers={{
                            click: () => alElegir({ tipo: "caja", id: k.id }),
                            contextmenu: (ev) => alMenu(ev, "caja", k.id),
                            dragend: (ev) => { const ll = (ev.target as L.Marker).getLatLng(); alMoverCaja(k.id, [ll.lat, ll.lng]); },
                        }}>
                        <LTooltip direction="top" offset={[0, -10]}>
                            {`Caja ${k.nombre} · ${k.material === "plastica" ? "plástica" : "metálica"}${k.equipos.length ? ` · ${k.equipos.length} ${k.equipos.length === 1 ? "equipo" : "equipos"}` : ""}${k.cabecera ? " · cabecera" : ""}`}
                        </LTooltip>
                    </Marker>
                );
            })}
        </>
    );
}

/** La leyenda de la capa: los dos trazos y los dos materiales, sin depender del color. */
export function LeyendaRed() {
    return (
        <div className="space-y-1 text-[11px]">
            <div className="flex items-center gap-2"><svg width="28" height="6" aria-hidden><line x1="1" y1="3" x2="27" y2="3" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" /></svg> Fibra</div>
            <div className="flex items-center gap-2"><svg width="28" height="6" aria-hidden><line x1="1" y1="3" x2="27" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray="6 5" /></svg> Ethernet</div>
            <div className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-[3px] bg-foreground/70" /> Caja metálica</div>
            <div className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-[3px] border-2 border-foreground/70 bg-white" /> Caja plástica</div>
        </div>
    );
}
