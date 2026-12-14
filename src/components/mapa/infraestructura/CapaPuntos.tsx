"use client";
/**
 * Puntos de instalación y sus cámaras sobre el mapa (14/12).
 *
 *  · El punto es el círculo con su número de relevamiento (la columna, un cuadrado redondeado),
 *    del color de su administración: igual que antes, para que nadie tenga que volver a aprender.
 *  · Cada cámara del poste es una insignia con su NÚMERO FÍSICO, corrida 16 px desde el centro
 *    hacia donde apunta. El corrimiento es en píxeles y no en metros, así no se superponen con
 *    ningún zoom. Sin rumbo todavía, se reparten alrededor del poste para poder agarrarlas.
 *  · Orientar = arrastrar la insignia alrededor del poste. Mientras se arrastra gira el cono (vista
 *    previa); al soltar se guarda el rumbo y la insignia vuelve a su lugar junto al poste. La
 *    cuenta se hace en píxeles de pantalla: lo que se arrastra es lo que se ve, no el ancla.
 *  · Una cámara sin equipo en el sistema lleva borde punteado: existe en el campo y falta acá.
 */
import { Marker, Polygon, Tooltip as LTooltip } from "react-leaflet";
import L from "leaflet";
import { tintaSobre, COLOR_SIN_ADMINISTRACION, type AdministracionDelMapa } from "@/lib/administracion-color";
import { ALCANCE_POR_DEFECTO, FOV_POR_DEFECTO } from "@/lib/infraestructura";
import { destPoint, type LL } from "@/lib/mapa-geo";
import type { Infra } from "./useInfraestructura";
import type { CamaraInfra } from "@/lib/infraestructura-servidor";

const DESVIO_PX = 16;
const INSIGNIA = 18;

const puntoHtml = (n: number, color: string, tipo: string, elegido: boolean) => {
    const tinta = tintaSobre(color);
    const radio = tipo === "columna" ? "6px" : "50%";
    const anillo = elegido ? "0 0 0 3px var(--accion-en-oscuro, #60a5fa)," : "";
    return `<div style="width:24px;height:24px;border-radius:${radio};background:${color};border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:${anillo}0 2px 6px rgba(0,0,0,.45);font-family:Outfit,system-ui,sans-serif;font-size:11px;font-weight:800;color:${tinta}">${n}</div>`;
};

const insigniaHtml = (numero: number, color: string, conEquipo: boolean, elegida: boolean) => {
    const tinta = tintaSobre(color);
    const borde = conEquipo ? "1.5px solid #fff" : "1.5px dashed #fff";
    const anillo = elegida ? "0 0 0 2.5px var(--accion-en-oscuro, #60a5fa)," : "";
    return `<div style="min-width:${INSIGNIA}px;height:${INSIGNIA}px;padding:0 3px;border-radius:5px;background:${color};border:${borde};display:flex;align-items:center;justify-content:center;box-shadow:${anillo}0 1px 4px rgba(0,0,0,.5);font-family:Outfit,system-ui,sans-serif;font-size:9.5px;font-weight:800;color:${tinta};font-variant-numeric:tabular-nums;cursor:grab">${numero}</div>`;
};

/** Hacia dónde se dibuja la insignia: su rumbo, o un lugar repartido si todavía no tiene. */
export function anguloDeInsignia(c: CamaraInfra, i: number, total: number): number {
    return c.rumbo ?? ((360 / Math.max(1, total)) * i + 45) % 360;
}

export type SeleccionInfra = { tipo: "punto" | "camara" | "caja" | "enlace"; id: string } | null;

export function CapaPuntos({
    datos, admPorId, enVista, visible = () => true, destacadas, editando, herramientaSeleccion, mostrarConos, resaltada, seleccion,
    rumboDe, alMoverPunto, alApuntar, alSoltarApunte, alElegir, alMenu,
}: {
    datos: Infra;
    admPorId: Record<string, AdministracionDelMapa | undefined>;
    enVista: (ll: LL) => boolean;
    /** El filtro por administración: lo oculto no se dibuja (el resaltado, en cambio, atenúa). */
    visible?: (adminId: string | null) => boolean;
    /** Cámaras a señalar (las «sin equipo» del resumen): llevan el anillo de selección. */
    destacadas?: Set<string> | null;
    editando: boolean;
    /** La herramienta activa es la de seleccionar: sólo así se arrastra. */
    herramientaSeleccion: boolean;
    mostrarConos: boolean;
    /** Administración resaltada en el filtro («sin» = sin administración): lo demás se atenúa. */
    resaltada: string | null;
    seleccion: SeleccionInfra;
    rumboDe: (id: string, guardado: number | null) => number | null;
    alMoverPunto: (id: string, ll: LL) => void;
    alApuntar: (camaraId: string, poste: LL, hacia: LL) => void;
    alSoltarApunte: (camaraId: string, poste: LL, hacia: LL) => void;
    alElegir: (s: SeleccionInfra) => void;
    alMenu: (e: L.LeafletMouseEvent, tipo: "punto" | "camara", id: string) => void;
}) {
    const puedeMover = editando && herramientaSeleccion && datos.puede.editar;
    const colorDe = (adminId: string | null) => (adminId && admPorId[adminId]?.color) || COLOR_SIN_ADMINISTRACION;
    const atenuar = (adminId: string | null) => !!resaltada && ((adminId && admPorId[adminId] ? adminId : "sin") !== resaltada);
    const camsPorPunto = new Map<string, CamaraInfra[]>();
    for (const c of datos.camaras) { const l = camsPorPunto.get(c.puntoId) || []; l.push(c); camsPorPunto.set(c.puntoId, l); }

    /** Lo que se ve de la insignia, en píxeles respecto del poste: el ancla más el corrimiento. */
    const visualDe = (m: L.Map, poste: LL, ancla: L.LatLng, ang: number): LL => {
        const pPoste = m.latLngToContainerPoint(poste), pAncla = m.latLngToContainerPoint(ancla);
        const x = pAncla.x + DESVIO_PX * Math.sin((ang * Math.PI) / 180), y = pAncla.y - DESVIO_PX * Math.cos((ang * Math.PI) / 180);
        // Si la insignia cayó encima del poste, no hay rumbo que leer: se devuelve el poste y quien llama lo ignora.
        if (Math.hypot(x - pPoste.x, y - pPoste.y) < 4) return poste;
        const ll = m.containerPointToLatLng([x, y]);
        return [ll.lat, ll.lng];
    };

    return (
        <>
            {/* Conos primero, para que queden debajo de los marcadores. */}
            {datos.camaras.map((c) => {
                const p = datos.puntos.find((x) => x.id === c.puntoId);
                if (!p || !enVista([p.lat, p.lng]) || !visible(c.administracionId)) return null;
                const elegida = seleccion?.tipo === "camara" && seleccion.id === c.id;
                const delPunto = seleccion?.tipo === "punto" && seleccion.id === p.id;
                const h = rumboDe(c.id, c.rumbo);
                if (h == null || !(mostrarConos || elegida || delPunto)) return null;
                const a = (c.fov ?? FOV_POR_DEFECTO) / 2, r = c.alcance ?? ALCANCE_POR_DEFECTO;
                const pasos = Math.max(2, Math.round((a * 2) / 12));
                const arco: LL[] = [];
                for (let i = 0; i <= pasos; i++) arco.push(destPoint(p.lat, p.lng, h - a + (2 * a * i) / pasos, r));
                const col = colorDe(c.administracionId);
                const fuerte = elegida || delPunto;
                return <Polygon key={`cono_${c.id}`} positions={[[p.lat, p.lng], ...arco]} interactive={false}
                    pathOptions={{ color: col, weight: fuerte ? 1.5 : 1, opacity: atenuar(c.administracionId) ? 0.1 : fuerte ? 0.7 : 0.35, fillColor: col, fillOpacity: atenuar(c.administracionId) ? 0.02 : fuerte ? 0.16 : 0.07 }} />;
            })}

            {datos.puntos.filter((p) => enVista([p.lat, p.lng]) && visible(p.administracionId)).map((p) => {
                const adm = p.administracionId ? admPorId[p.administracionId] : undefined;
                const cams = camsPorPunto.get(p.id) || [];
                const elegido = seleccion?.tipo === "punto" && seleccion.id === p.id;
                return (
                    <Marker key={`pi_${p.id}`} position={[p.lat, p.lng]} draggable={puedeMover} zIndexOffset={elegido ? 900 : 0}
                        opacity={atenuar(p.administracionId) ? 0.3 : 1}
                        icon={L.divIcon({ className: "bg-transparent border-0", html: puntoHtml(p.n, colorDe(p.administracionId), p.tipo, elegido), iconSize: [24, 24], iconAnchor: [12, 12] })}
                        eventHandlers={{
                            click: () => alElegir({ tipo: "punto", id: p.id }),
                            contextmenu: (e) => alMenu(e, "punto", p.id),
                            dragend: (e) => { const ll = (e.target as L.Marker).getLatLng(); alMoverPunto(p.id, [ll.lat, ll.lng]); },
                        }}>
                        <LTooltip direction="top" offset={[0, -12]}>
                            {`#${p.n}${adm ? ` · Etapa ${adm.sigla}` : " · sin administración"}${cams.length ? ` · ${cams.length} ${cams.length === 1 ? "cámara" : "cámaras"}` : ""}${p.nota ? ` · ${p.nota}` : ""}`}
                        </LTooltip>
                    </Marker>
                );
            })}

            {datos.puntos.filter((p) => enVista([p.lat, p.lng])).flatMap((p) => {
                const cams = (camsPorPunto.get(p.id) || []).filter((c) => visible(c.administracionId));
                const poste: LL = [p.lat, p.lng];
                return cams.map((c, i) => {
                    const ang = anguloDeInsignia(c, i, cams.length);
                    const dx = DESVIO_PX * Math.sin((ang * Math.PI) / 180), dy = -DESVIO_PX * Math.cos((ang * Math.PI) / 180);
                    const elegida = (seleccion?.tipo === "camara" && seleccion.id === c.id) || !!destacadas?.has(c.id);
                    return (
                        <Marker key={`ci_${c.id}_${ang}`} position={poste} draggable={puedeMover} zIndexOffset={elegida ? 1000 : 600}
                            opacity={atenuar(c.administracionId) ? 0.3 : 1}
                            icon={L.divIcon({ className: "bg-transparent border-0", html: insigniaHtml(c.numero, colorDe(c.administracionId), !!c.deviceId, elegida), iconSize: [INSIGNIA, INSIGNIA], iconAnchor: [INSIGNIA / 2 - dx, INSIGNIA / 2 - dy] })}
                            eventHandlers={{
                                click: () => alElegir({ tipo: "camara", id: c.id }),
                                contextmenu: (e) => alMenu(e, "camara", c.id),
                                drag: (e) => { const m = (e.target as L.Marker & { _map?: L.Map })._map; if (!m) return; const v = visualDe(m, poste, (e.target as L.Marker).getLatLng(), ang); if (v !== poste) alApuntar(c.id, poste, v); },
                                dragend: (e) => {
                                    const mk = e.target as L.Marker & { _map?: L.Map }; const m = mk._map;
                                    const v = m ? visualDe(m, poste, mk.getLatLng(), ang) : poste;
                                    mk.setLatLng(poste); // la insignia vuelve a su lugar: lo que cambió es hacia dónde mira
                                    if (v !== poste) alSoltarApunte(c.id, poste, v);
                                },
                            }}>
                            <LTooltip direction="top" offset={[0, -10]}>
                                {`Cámara ${c.numero}${c.deviceName ? ` · ${c.deviceName}` : " · sin equipo en el sistema"}${c.rumbo != null ? ` · ${c.rumbo}°` : ""}`}
                            </LTooltip>
                        </Marker>
                    );
                });
            })}
        </>
    );
}
