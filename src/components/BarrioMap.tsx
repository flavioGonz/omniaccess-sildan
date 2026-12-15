"use client";

import { lineasDe, zonasDe, tieneGeom, type GeomVarias } from "@/lib/geom-intrusion";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Pane, Popup, Tooltip as LTooltip, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import {
    MousePointer2, Hexagon, Video, Trash2, Save, Pencil, X, Check,
    MapPin, Undo2, Radio, Pencil as PencilIcon, LandPlot,
    Layers3, ChevronDown, Plus, Minus, Crosshair, Maximize2, Minimize2, Search, Eye, EyeOff, SquareParking, Move, RotateCw, VideoOff,
    Camera as CamIco, Hexagon as PerimIco, Shield as GuardIco, Type as TypeIco, LandPlot as LoteIco,
    MapPinPlus, Box, Cable, EthernetPort, FileSpreadsheet, BookText, LocateFixed, Tag, User as UserIcon, Fence, Car, Clock, StickyNote, Palette, Compass, Home, Route, ShieldAlert, Volume2, VolumeX, Play, Activity, ListFilter,
} from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { sileo as toast } from "sileo";
import { getBarrioMap, type BarrioMapData } from "@/app/actions/barriomap";
import { getParkingSlots, getPlateSlotMap } from "@/app/actions/parking";
import { getSlotDetail, type SlotDetail } from "@/app/actions/plazas";
import { getBitacoraPage } from "@/app/actions/bitacora";
import { io } from "socket.io-client";
import { FlowAnims, FlowColumn, useFlow } from "@/components/barrio/FlowLayer";
import { CircleDashed, Copy, Images, LogIn, LogOut, MoreHorizontal, SlidersHorizontal } from "lucide-react";
import { GaleriaPunto, type PuntoGaleria } from "@/components/mapa/GaleriaPunto";
import { useConfirmar } from "@/components/ui/use-confirmar";
import type { ResumenGaleria } from "@/lib/galeria";
import { claveDeFiltros, FILTROS_MAPA, guardarFiltros, leerFiltros } from "@/lib/mapa-filtros";
import { COLOR_SIN_ADMINISTRACION, tintaSobre, type AdministracionDelMapa } from "@/lib/administracion-color";
import { getAdministracionesDelMapa } from "@/app/actions/barriomap";
import { pedirGeocerca, useHayRastreadores } from "@/lib/gps-puente";
import { getDevices } from "@/app/actions/devices";
import { getIntrusionCameras, getAnalyticsGeometryBatch, ackAlarms, getDetectionHistory, getTodayIntrusionCounts, type IntrusionCam } from "@/app/actions/detections";
import { LiveModal } from "@/components/intrusion/LiveModal";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { montarVivo, type EstadoVivo } from "@/lib/vivo";
import { BotonFijar, useVivo } from "@/components/vivo/PanelVivo";
import { useRouter } from "next/navigation";
import { CapaGps } from "@/components/mapa/CapaGps";
import { useFuncion } from "@/lib/funciones-cliente";
import { CapaUbicacionLotes } from "@/components/mapa/CapaUbicacionLotes";
import { bearingOf, destPoint, useApuntar } from "@/lib/mapa-geo";
import { useInfraestructura } from "@/components/mapa/infraestructura/useInfraestructura";
import { CapaPuntos, type SeleccionInfra } from "@/components/mapa/infraestructura/CapaPuntos";
import { MenuPunto } from "@/components/mapa/infraestructura/MenuPunto";
import { DrawerPunto } from "@/components/mapa/infraestructura/DrawerPunto";
import { AsociarAPunto, type CamaraSuelta } from "@/components/mapa/infraestructura/AsociarAPunto";
import { CapaRed, LeyendaRed, posicionDe } from "@/components/mapa/infraestructura/CapaRed";
import { DrawerCaja } from "@/components/mapa/infraestructura/SeccionCaja";
import { PanelAdministraciones, claveAdm, guardarOcultas, leerOcultas } from "@/components/mapa/infraestructura/PanelAdministraciones";
import { ImportarPlanilla } from "@/components/mapa/infraestructura/ImportarPlanilla";
import { metrosTramo, recorrido as calcularRecorrido } from "@/lib/infraestructura";
import { cercaDe, textoCoordenadas } from "@/lib/mapa-menu";
import { ubicacionesDeLotes, type UbicacionDeLote } from "@/app/actions/administraciones";

type Tool = "select" | "perimeter" | "camera" | "lote" | "division" | "street" | "garita" | "punto" | "caja" | "fibra" | "ethernet";
type Garita = { id: string; name: string; lat: number; lng: number; administracionId?: string | null };
type LL = [number, number];
type Base = "Táctico" | "Satélite" | "Híbrido" | "Calles";
type SelKind = "street" | "camera" | "lote";
type CtxKind = "street" | "camera" | "lote" | "lotep" | "guard" | "division" | "map" | "intr" | "garita" | "punto" | "camInst" | "caja" | "enlace";
type DivTipo = "pared" | "tejido" | "alambrado";

// Estilo de cada tipo de división (línea)
const DIV_STYLE: Record<DivTipo, { color: string; weight: number; dashArray?: string; label: string }> = {
    pared: { color: "#a8a29e", weight: 5, label: "Pared" },
    tejido: { color: "#93c5fd", weight: 3, dashArray: "10 6", label: "Tejido" },
    alambrado: { color: "#fcd34d", weight: 2, dashArray: "2 7", label: "Alambrado" },
};

const CAM_COLORS = ["#2563eb", "#ef4444", "#22c55e", "#f59e0b", "#a855f7", "#06b6d4", "#e5e7eb", "#111827"];
// La cámara en el mapa es un CÍRCULO DISCRETO (6/12, Nico), con una muesca que marca hacia
// dónde apunta. El tamaño/color siguen siendo configurables; el diámetro del círculo sale del size.
const camDiam = (size: number) => Math.max(12, Math.round(size * 0.55));
const camGlyph = (size: number, color: string) => {
    const d = camDiam(size);
    return `<span class="cam-glyph" style="width:${d}px;height:${d}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,.5)"></span>`;
};
// Muesca de dirección (hacia dónde apunta) sobre el borde del círculo, según el rumbo (0 = norte).
const camArrow = (size: number, color: string, rumbo?: number | null) => rumbo == null ? "" : `
  <span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(${Math.round(rumbo)}deg);pointer-events:none">
    <span style="display:block;transform:translateY(-${Math.round(camDiam(size) / 2 + 4)}px)">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="${color}" stroke="#fff" stroke-width="2.2"><path d="M12 3 L20 20 L12 15 L4 20 Z"/></svg>
    </span>
  </span>`;
const camHtml = (o?: { rumbo?: number | null; size?: number; color?: string }) => {
    const size = o?.size || 30, color = o?.color || "#2563eb";
    return `<div style="position:relative;display:flex;align-items:center;justify-content:center">${camArrow(size, color, o?.rumbo)}<span class="cam-breath"></span>${camGlyph(size, color)}</div>`;
};
const camIconDe = (o?: { rumbo?: number | null; size?: number; color?: string }, extra = "") => {
    const d = camDiam(o?.size || 30), box = d + 24; // deja aire para la muesca
    return L.divIcon({ className: "bg-transparent border-0 " + extra, html: camHtml(o), iconSize: [box, box], iconAnchor: [box / 2, box / 2], popupAnchor: [0, -Math.round(d / 2 + 6)] });
};

const guardIconHtml = (name: string, heading?: number | null) => `
<div style="display:flex;flex-direction:column;align-items:center;transform:translateY(-2px)">
  <span style="margin-bottom:2px;padding:1px 6px;border-radius:6px;background:rgba(16,185,129,.95);color:#fff;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.4)">${name}</span>
  <span style="position:relative;width:30px;height:30px;border-radius:50%;background:#10b981;border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 8px rgba(0,0,0,.45)">
    ${heading != null ? `<span style="position:absolute;top:-9px;left:50%;transform:translateX(-50%) rotate(${Math.round(heading)}deg);transform-origin:50% 24px"><svg width="14" height="14" viewBox="0 0 24 24" fill="#10b981" stroke="#fff" stroke-width="1.5"><path d="M12 2 L19 21 L12 17 L5 21 Z"/></svg></span>` : ``}
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>
  </span>
</div>`;

/** La garita/puesto del guardia: una casita en un cuadrado azul, con su nombre arriba. */
// La garita se pinta del color de su administración (9/12) y lleva su sigla al lado del nombre: el
// color solo obligaría a acordarse de cuál es cuál. Sin administraciones en uso, el azul de siempre.
const GARITA_AZUL = "#0a63b8";
const limpio = (t: string) => t.replace(/[<>&"]/g, "");
const garitaIconHtml = (name: string, color = GARITA_AZUL, sigla = "") => {
    const tinta = tintaSobre(color);
    return `
<div style="display:flex;flex-direction:column;align-items:center;transform:translateY(-2px)">
  <span style="margin-bottom:2px;padding:1px 6px;border-radius:6px;background:${color};color:${tinta};font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.4)">${limpio(name)}${sigla ? `<span style="margin-left:5px;padding-left:5px;border-left:1px solid ${tinta}55;font-weight:600;opacity:.85">${limpio(sigla)}</span>` : ""}</span>
  <span style="width:28px;height:28px;border-radius:8px;background:${color};border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 8px rgba(0,0,0,.45)">
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${tinta}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5 12 3l9 6.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/></svg>
  </span>
</div>`;
};


// Nombre de la calle escrito SOBRE la línea y rotado como en Google. Halo negro para que se lea sobre el satélite.
const calleLabelHtml = (name: string, rot: number) => `
<div style="transform:translate(-50%,-50%) rotate(${rot}deg);white-space:nowrap;font-family:Outfit,system-ui,sans-serif;font-size:11px;font-weight:600;letter-spacing:.02em;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000,0 1px 2px rgba(0,0,0,.95);opacity:.96;pointer-events:none">${name.replace(/[<>&"]/g, "")}</div>`;

const centroid = (pts: LL[]): LL => {
    if (!pts.length) return [0, 0];
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
        const f = x1 * y2 - x2 * y1; a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
    }
    if (Math.abs(a) < 1e-12) { const s = pts.reduce((p, c) => [p[0] + c[0], p[1] + c[1]], [0, 0]); return [s[0] / pts.length, s[1] / pts.length]; }
    a *= 0.5; return [cx / (6 * a), cy / (6 * a)];
};

// ── Ruteo por calles ──────────────────────────────────────────────────────
// Distancia métrica aproximada (haversine) entre dos coordenadas.
const RAD = Math.PI / 180;
function hav(a: LL, b: LL): number {
    const R = 6371000;
    const dLat = (b[0] - a[0]) * RAD, dLng = (b[1] - a[1]) * RAD;
    const la1 = a[0] * RAD, la2 = b[0] * RAD;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}
// Proyección de un punto p sobre el segmento a-b (planar a escala de barrio).
function projSeg(p: LL, a: LL, b: LL): LL {
    const ay = a[0], ax = a[1], by = b[0], bx = b[1], py = p[0], px = p[1];
    const dx = bx - ax, dy = by - ay; const L2 = dx * dx + dy * dy;
    let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
    return [ay + t * dy, ax + t * dx];
}
type Street = { id: string; name?: string; points: LL[] };
const gkey = (ll: LL) => `${ll[0].toFixed(5)},${ll[1].toFixed(5)}`;
type GraphBase = { coords: Map<string, LL>; adj: Map<string, [string, number][]>; segs: [LL, LL][] };
// El grafo base (nodos+aristas de las calles) es CARO de armar (fusión O(V²) de nodos cercanos).
// Se cachea por firma de las calles y se reutiliza en cada ruteo (solo se agregan los accesos).
let _gbSig = ""; let _gbBase: GraphBase | null = null;
function buildBase(list: Street[]): GraphBase {
    const coords = new Map<string, LL>();
    const adj = new Map<string, [string, number][]>();
    const node = (ll: LL) => { const k = gkey(ll); if (!coords.has(k)) { coords.set(k, ll); adj.set(k, []); } return k; };
    const edge = (k1: string, k2: string, w: number) => { if (k1 === k2) return; adj.get(k1)!.push([k2, w]); adj.get(k2)!.push([k1, w]); };
    const segs: [LL, LL][] = [];
    for (const s of list) {
        const pts = s.points; let prev: string | null = null;
        for (const pt of pts) { const k = node(pt); if (prev) edge(prev, k, hav(coords.get(prev)!, pt)); prev = k; }
        for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1]]);
    }
    const ks = [...coords.keys()];
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
        const d = hav(coords.get(ks[i])!, coords.get(ks[j])!); if (d > 0 && d < 8) edge(ks[i], ks[j], d);
    }
    return { coords, adj, segs };
}
// Calcula la ruta siguiendo la red de calles (Dijkstra). Sin calles o sin camino → recta directa.
function routeOnStreets(streets: Street[] | undefined, from: LL, to: LL): LL[] {
    const list = (streets || []).filter((s) => (s.points || []).length >= 2);
    if (!list.length) return [from, to];
    const sig = list.length + ":" + list.reduce((a, s) => a + s.points.length, 0) + ":" + (list[0].id || "") + ":" + (list[list.length - 1].id || "");
    if (_gbSig !== sig || !_gbBase) { _gbBase = buildBase(list); _gbSig = sig; }
    const base = _gbBase;
    // Copia liviana del grafo para insertar los nodos de acceso sin tocar la caché.
    const coords = new Map(base.coords);
    const adj = new Map<string, [string, number][]>();
    for (const [k, v] of base.adj) adj.set(k, v.slice());
    const edge = (k1: string, k2: string, w: number) => { if (!adj.has(k1)) adj.set(k1, []); if (!adj.has(k2)) adj.set(k2, []); adj.get(k1)!.push([k2, w]); adj.get(k2)!.push([k1, w]); };
    const access = (p: LL, name: string): string => {
        let best: { d: number; a: LL; b: LL; point: LL } | null = null;
        for (const [a, b] of base.segs) { const point = projSeg(p, a, b); const d = hav(p, point); if (!best || d < best.d) best = { d, a, b, point }; }
        if (!best) { coords.set(name, p); adj.set(name, []); return name; }
        coords.set(name, best.point); adj.set(name, []);
        edge(name, gkey(best.a), hav(best.point, best.a));
        edge(name, gkey(best.b), hav(best.point, best.b));
        return name;
    };
    const kf = access(from, "__from"), kt = access(to, "__to");
    const dist = new Map<string, number>(), prev = new Map<string, string | null>(), seen = new Set<string>();
    for (const k of adj.keys()) dist.set(k, Infinity);
    dist.set(kf, 0); prev.set(kf, null);
    while (true) {
        let u: string | null = null, ud = Infinity;
        for (const [k, dv] of dist) if (!seen.has(k) && dv < ud) { ud = dv; u = k; }
        if (u == null || u === kt) break; seen.add(u);
        for (const [v, w] of adj.get(u) || []) { if (seen.has(v)) continue; const nd = ud + w; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); } }
    }
    if ((dist.get(kt) ?? Infinity) === Infinity) return [from, to];
    const mid: LL[] = []; let c: string | null = kt;
    while (c != null) { const cc = coords.get(c); if (cc) mid.unshift(cc); c = prev.get(c) ?? null; }
    return cleanPath([from, ...mid, to]);
}
// Limpia la ruta: quita puntos casi repetidos y "espolones" (donde el camino se devuelve
// sobre sí mismo formando una U/gancho), que son los errores visibles en la línea.
function cleanPath(path: LL[]): LL[] {
    const p: LL[] = [];
    for (const pt of path) { if (!p.length || hav(p[p.length - 1], pt) > 1.5) p.push(pt); }
    let changed = true;
    while (changed && p.length > 2) {
        changed = false;
        for (let i = 1; i < p.length - 1; i++) {
            const a = p[i - 1], b = p[i], c = p[i + 1];
            const v1x = b[0] - a[0], v1y = b[1] - a[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
            const m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
            if (m1 > 0 && m2 > 0) {
                const cos = (v1x * v2x + v1y * v2y) / (m1 * m2);
                if (cos < -0.6) { p.splice(i, 1); changed = true; break; } // gancho / reversa → quitar
            }
        }
    }
    return p;
}
// Recorta la ruta a los primeros `maxM` metros (para mostrar solo un tramo desde el origen).
function headPath(path: LL[], maxM: number): LL[] {
    if (path.length < 2) return path;
    const out: LL[] = [path[0]]; let acc = 0;
    for (let i = 1; i < path.length; i++) {
        const d = hav(path[i - 1], path[i]);
        if (acc + d >= maxM) { const t = (maxM - acc) / d; out.push([path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t]); return out; }
        acc += d; out.push(path[i]);
    }
    return out;
}
// Recorta la ruta a los últimos `maxM` metros (termina en el destino).
function tailPath(path: LL[], maxM: number): LL[] {
    return headPath([...path].reverse(), maxM).reverse();
}

function MapRefGrabber({ onMap }: { onMap: (m: L.Map) => void }) {
    const map = useMap();
    useEffect(() => { onMap(map); }, [map, onMap]);
    return null;
}
function ClickHandler({ onClick }: { onClick: (ll: LL) => void }) {
    useMapEvents({ click(e) { onClick([e.latlng.lat, e.latlng.lng]); } });
    return null;
}
function MapCtxMenu({ onCtx }: { onCtx: (oe: MouseEvent, ll: LL) => void }) {
    useMapEvents({ contextmenu(e: any) {
        const oe = e.originalEvent as MouseEvent; try { oe?.preventDefault?.(); } catch { }
        const t = oe?.target as HTMLElement | null;
        if (t && (t.closest?.(".leaflet-marker-pane") || ["path", "polyline", "polygon", "image"].includes((t.tagName || "").toLowerCase()))) return;
        onCtx(oe, [e.latlng.lat, e.latlng.lng]);
    } });
    return null;
}
type MiniGeom = GeomVarias;
function MiniGeomOverlay({ geom }: { geom?: MiniGeom }) {
    if (!tieneGeom(geom)) return null;
    return (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
            {zonasDe(geom).map((z, i) => <polygon key={`z${i}`} points={z.map((p) => `${p.x},${p.y}`).join(" ")} fill="rgba(244,63,94,0.18)" stroke="#f43f5e" strokeWidth={1.4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
            {lineasDe(geom).map((l, i) => <line key={`l${i}`} x1={l[0].x} y1={l[0].y} x2={l[1].x} y2={l[1].y} stroke="#38bdf8" strokeWidth={2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
        </svg>
    );
}
function ZoomTracker({ onZoom }: { onZoom: (z: number) => void }) {
    const map = useMapEvents({ zoomend: () => onZoom(map.getZoom()) });
    useEffect(() => { onZoom(map.getZoom()); /* eslint-disable-next-line */ }, []);
    return null;
}
// Publica los límites visibles (con margen) para hacer culling de lotes fuera de pantalla.
function BoundsTracker({ onBounds }: { onBounds: (b: L.LatLngBounds) => void }) {
    const map = useMapEvents({ moveend: () => onBounds(map.getBounds().pad(0.25)), zoomend: () => onBounds(map.getBounds().pad(0.25)) });
    useEffect(() => { onBounds(map.getBounds().pad(0.25)); /* eslint-disable-next-line */ }, []);
    return null;
}
// Recuerda el último encuadre del mapa (centro/zoom) y lo restaura al recargar.
function ViewPersist() {
    const save = (map: L.Map) => { try { const c = map.getCenter(); localStorage.setItem("omni.mapView", JSON.stringify({ lat: c.lat, lng: c.lng, z: map.getZoom() })); } catch { } };
    const map = useMapEvents({ moveend: () => save(map), zoomend: () => save(map) });
    useEffect(() => { try { const v = JSON.parse(localStorage.getItem("omni.mapView") || "null"); if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng)) map.setView([v.lat, v.lng], Number.isFinite(v.z) ? v.z : map.getZoom(), { animate: false }); } catch { } /* eslint-disable-next-line */ }, []);
    return null;
}

function LiveMp4({ deviceId, className }: { deviceId: string; className?: string }) {
    const ref = useRef<HTMLVideoElement>(null);
    const [nonce, setNonce] = useState(0);
    const [estado, setEstado] = useState<EstadoVivo>("cargando");
    // montarVivo avisa "cargando" al arrancar; no se llama setEstado directo acá (evita el render en cascada).
    useEffect(() => { const v = ref.current; if (!v) return; return montarVivo(v, deviceId, 2, "sd", setEstado); }, [deviceId, nonce]);
    return (
        <div className={cn("relative block group/vid", className || "w-full h-full")}>
            <video ref={ref} muted autoPlay playsInline className="block w-full h-full object-cover bg-black" />
            {estado === "caido" && (
                <div className="absolute inset-0 grid place-items-center bg-black/80 text-center px-2">
                    <div><VideoOff size={18} className="mx-auto text-muted-foreground mb-1" /><div className="text-[11px] font-semibold text-white/80">Sin conexión</div></div>
                </div>
            )}
            <button onClick={(e) => { e.stopPropagation(); setNonce((n) => n + 1); }} title="Refrescar video"
                className="absolute top-1 right-1 z-[10] h-6 w-6 rounded-md bg-black/55 text-white/85 hover:bg-black/85 hover:text-white flex items-center justify-center opacity-0 group-hover/vid:opacity-100 transition-opacity">
                <RotateCw size={12} />
            </button>
        </div>
    );
}

/* ── Capa de lotes memoizada: no se re-renderiza cuando se actualizan guardias/flujo,
 *    solo cuando cambian los lotes, la selección, el zoom o el lote localizado.
 *    Las etiquetas de nombre se muestran solo con zoom alto (rendimiento con muchos lotes). */
// Ancla invisible: el nombre lo dibuja un Tooltip permanente (Leaflet lo mantiene pegado
// al punto durante zoom/pan, sin el "salto" que tenían los divIcon con transform).
const emptyPin = L.divIcon({ className: "bg-transparent border-0", html: "", iconSize: [0, 0], iconAnchor: [0, 0] });
// Manija (vértice) para editar los puntos de una división guardada.
const vertexIcon = L.divIcon({ className: "bg-transparent border-0", html: `<span style="display:block;width:14px;height:14px;border-radius:50%;background:#f59e0b;border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.55);cursor:grab"></span>`, iconSize: [14, 14], iconAnchor: [7, 7] });
// Ficha del evento de intrusión: imagen a sangre (sin borde) con datos y botones como overlay, borde rojo animado.
function IntrAlertCard({ card, clip, onAck, onClose, onViewRec, soloLectura }: { card: { deviceId: string; ms: number; id?: string; type: string; label?: string | null; name?: string }; clip: string | null; onAck: (id: string, k: "real" | "false") => void; onClose: () => void; onViewRec?: () => void; soloLectura?: boolean }) {
    return (
        <div className="intr-alert-card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/snapshot/${card.deviceId}?t=${card.id || card.ms}`} alt="" className="intr-alert-img" />
            <div className="absolute top-0 inset-x-0 flex items-center justify-between px-3 py-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent z-10">
                <div className="flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-wide text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,.9)" }}><span className="flex items-center gap-1.5"><ShieldAlert size={14} className="text-red-400" /> {card.type === "LINECROSS" ? "Cruce de línea" : card.type === "INTRUSION" ? "Intrusión" : "Detección"}</span>{card.label ? <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-black" style={{ background: card.label === "vehicle" ? "#06b6d4" : "#f59e0b", color: "#06121f", textShadow: "none" }}>{card.label === "vehicle" ? <Car size={12} /> : <UserIcon size={12} />}{card.label === "vehicle" ? "AUTO" : "PERSONA"}</span> : null}</div>
                <button onClick={onClose} className="p-1 rounded text-white/90 hover:bg-white/20"><X size={14} /></button>
            </div>
            <div className="absolute bottom-0 inset-x-0 px-3 pt-10 pb-2.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent z-10">
                <div className="text-[13px] font-bold text-white truncate" style={{ textShadow: "0 1px 3px rgba(0,0,0,.9)" }}>{card.name || "Cámara"}</div>
                <div className="text-[11px] text-white/80 tabular-nums" style={{ textShadow: "0 1px 3px rgba(0,0,0,.9)" }}>{new Date(card.ms).toLocaleString("es-UY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</div>
                {soloLectura ? (
                    <div className="mt-2 text-[11px] font-bold uppercase tracking-wide text-red-200">Se resuelve desde el panel</div>
                ) : (
                    <div className="mt-2 flex gap-2">
                        <button onClick={() => onAck(card.deviceId, "real")} className="flex-1 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-500 shadow-lg">Real</button>
                        <button onClick={() => onAck(card.deviceId, "false")} className="flex-1 py-1.5 rounded-lg bg-white/15 backdrop-blur-sm text-white text-xs font-bold hover:bg-white/25 border border-white/20">Falsa alarma</button>
                        <button onClick={(e) => { e.stopPropagation(); onViewRec?.(); }} title="Ver grabación del evento" className="shrink-0 w-9 py-1.5 grid place-items-center rounded-lg bg-sky-600 text-white hover:bg-sky-500 shadow-lg"><Eye size={15} /></button>
                    </div>
                )}
            </div>
        </div>
    );
}
// Burbuja HTML anclada por proyección sobre la cámara (no usa Popup de Leaflet -> no parpadea).
function IntrAlertBubble({ card, camList, cam, onAck, onClose, onViewRec, soloLectura }: { card: { deviceId: string; ms: number; id?: string; type: string; label?: string | null; name?: string }; camList: any[]; cam: { lat: number; lng: number }; onAck: (id: string, k: "real" | "false") => void; onClose: () => void; onViewRec?: () => void; soloLectura?: boolean }) {
    const map = useMap();
    const ref = useRef<HTMLDivElement | null>(null);
    const posRef = useRef({ lat: cam.lat, lng: cam.lng });
    posRef.current = { lat: cam.lat, lng: cam.lng };
    const ubicar = useCallback(() => {
        const el = ref.current; if (!el) return;
        const tam = map.getSize();
        let p: L.Point; try { p = map.latLngToContainerPoint([posRef.current.lat, posRef.current.lng]); } catch { return; }
        const W = 320, H = 196;
        const x = Math.max(W / 2 + 8, Math.min(tam.x - W / 2 - 8, p.x));
        const y = Math.max(H + 16, p.y - 20);
        el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
    }, [map]);
    useMapEvents({ move: ubicar, zoom: ubicar, resize: ubicar });
    useEffect(() => { ubicar(); });
    const meta = camList.find((c) => c.id === card.deviceId);
    const clip = meta && meta.ch != null && meta.nvrId ? `/api/nvr/playback?ch=${meta.ch}&t=${Math.floor(card.ms)}&pre=4&dur=12&nvr=${meta.nvrId}` : null;
    return createPortal(
        <div ref={ref} className="absolute left-0 top-0 pointer-events-auto" style={{ zIndex: 660, willChange: "transform" }}>
            <IntrAlertCard card={card} clip={clip} onAck={onAck} onClose={onClose} onViewRec={onViewRec} soloLectura={soloLectura} />
            <span className="block mx-auto w-3 h-3 rotate-45 -mt-1.5 bg-red-600 shadow-lg" />
        </div>,
        map.getContainer()
    );
}
// Modal completo del evento sobre el mapa: Vivo / Grabación / Evidencia (no navega al módulo).
function RecModal({ card, camList, onClose }: { card: { deviceId: string; ms: number; id?: string; name?: string }; camList: any[]; onClose: () => void }) {
    const [tab, setTab] = useState<"live" | "rec" | "evi">("rec");
    const cam = camList.find((c) => c.id === card.deviceId);
    const clip = cam && cam.ch != null && cam.nvrId ? `/api/nvr/playback?ch=${cam.ch}&t=${Math.floor(card.ms)}&nvr=${cam.nvrId}` : null;
    const snap = `/api/snapshot/${card.deviceId}?t=${card.id || card.ms}`;
    const tabs = [{ k: "live", label: "Vivo", Icon: Video }, { k: "rec", label: "Grabación", Icon: Play }, { k: "evi", label: "Evidencia", Icon: Eye }] as const;
    return createPortal(
        <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
            <div className="relative w-full max-w-3xl bg-card rounded-2xl overflow-hidden shadow-2xl border border-border" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-border">
                    <div className="text-sm font-bold flex items-center gap-2 min-w-0"><ShieldAlert size={15} className="text-sky-500 shrink-0" /> <span className="truncate">{card.name || "Cámara"}</span> <span className="text-xs font-normal text-muted-foreground tabular-nums shrink-0">{new Date(card.ms).toLocaleString("es-UY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span></div>
                    <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-accent shrink-0"><X size={16} /></button>
                </div>
                <div className="flex items-center gap-1 px-3 py-2 border-b border-border">
                    {tabs.map((t) => (
                        <button key={t.k} onClick={() => setTab(t.k)} className={cn("flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors", tab === t.k ? "bg-sky-600 text-white" : "text-muted-foreground hover:bg-accent")}><t.Icon size={14} /> {t.label}</button>
                    ))}
                </div>
                <div className="relative w-full aspect-video bg-black">
                    {tab === "live" && <LiveMp4 deviceId={card.deviceId} className="absolute inset-0 w-full h-full object-contain bg-black" />}
                    {tab === "rec" && (clip ? (
                        // eslint-disable-next-line jsx-a11y/media-has-caption
                        <video key={clip} src={clip} autoPlay muted controls playsInline poster={snap} className="absolute inset-0 w-full h-full object-contain" />
                    ) : (
                        <div className="absolute inset-0 grid place-items-center text-white/50 text-sm">Sin NVR/canal para reproducir la grabación.</div>
                    ))}
                    {tab === "evi" && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={snap} alt="" className="absolute inset-0 w-full h-full object-contain" />
                    )}
                </div>
                {tab === "rec" && clip && <div className="px-4 py-2 flex justify-end"><a href={`${clip}&download=1`} download className="text-xs font-bold px-3 py-1.5 rounded-lg bg-accent hover:bg-accent/70">Descargar clip</a></div>}
            </div>
        </div>,
        document.body
    );
}
const intrPulseIcon = L.divIcon({ className: "bg-transparent border-0", html: `<span class="intr-pulse"></span>`, iconSize: [0, 0], iconAnchor: [0, 0] });
const sleepIcon = (cond: any) => L.divIcon({ className: "bg-transparent border-0", html: `<span style="display:inline-flex;align-items:center;gap:3px;padding:1px 7px;border-radius:9px;background:rgba(15,23,42,.82);color:#cbd5e1;font:700 9px/1 sans-serif;border:1px solid rgba(148,163,184,.4);white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.5)">💤 ${cond?.from && cond?.to ? cond.from + "–" + cond.to : "dormida"}</span>`, iconSize: [0, 0], iconAnchor: [0, -4] });
const countBadgeIcon = (n: number) => L.divIcon({ className: "bg-transparent border-0", html: `<span style="display:inline-flex;align-items:center;justify-content:center;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:rgba(0,0,0,.72);color:#fff;font:800 10px/1 sans-serif;border:1px solid rgba(255,255,255,.35);box-shadow:0 1px 4px rgba(0,0,0,.5)">${n}</span>`, iconSize: [0, 0], iconAnchor: [9, 9] });
const ARROW1 = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 L19 12 L14 12 L14 21 L10 21 L10 12 L5 12 Z"/></svg>`;
const ARROW2 = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 L17 8 L13 8 L13 16 L17 16 L12 22 L7 16 L11 16 L11 8 L7 8 Z"/></svg>`;
const dirArrowIcon = (deg: number, double: boolean, color: string) => L.divIcon({ className: "bg-transparent border-0", html: `<div style="transform:rotate(${deg}deg);color:${color};filter:drop-shadow(0 1px 2px rgba(0,0,0,.65))">${double ? ARROW2 : ARROW1}</div>`, iconSize: [0, 0], iconAnchor: [10, 10] });
function condAllows(cond: any, label?: string | null): boolean {
    if (!cond) return true;
    if (cond.cls && cond.cls !== "all" && label !== cond.cls) return false;
    if (cond.from && cond.to) { const d = new Date(); const cur = d.getHours() * 60 + d.getMinutes(); const [fh, fm] = String(cond.from).split(":").map(Number); const [th, tm] = String(cond.to).split(":").map(Number); const f = fh * 60 + fm, t = th * 60 + tm; const inRange = f <= t ? (cur >= f && cur <= t) : (cur >= f || cur <= t); if (!inRange) return false; }
    return true;
}
// ¿La geometría está armada ahora según su franja horaria? (sin franja => siempre armada)
function isArmedNow(cond: any): boolean {
    if (!cond || !cond.from || !cond.to) return true;
    const d = new Date(); const cur = d.getHours() * 60 + d.getMinutes();
    const [fh, fm] = String(cond.from).split(":").map(Number); const [th, tm] = String(cond.to).split(":").map(Number);
    const f = fh * 60 + fm, t = th * 60 + tm;
    return f <= t ? (cur >= f && cur <= t) : (cur >= f || cur <= t);
}
function sigOf(geom: any, kind: "line" | "zone"): string { const arr = kind === "line" ? (geom?.line || []) : (geom?.field || []); return JSON.stringify((arr as any[]).map((p: any) => [Math.round(p.x), Math.round(p.y)])); }

const LotesLayer = React.memo(function LotesLayer({ lotes, selectedId, showNames, showPolys, zoom, bounds, locatedId, onSelect, onEdit, onCtx }: {
    lotes: { id: string; name?: string; points: LL[]; parkingSlotId?: string }[];
    selectedId: string | null; showNames: boolean; showPolys: boolean; zoom: number; bounds: L.LatLngBounds | null; locatedId: string | null;
    onSelect: (id: string) => void; onEdit: (id: string) => void; onCtx: (e: any, id: string) => void;
}) {
    // Culling por viewport: solo procesamos los lotes visibles (clave con muchos lotes).
    const items = useMemo(() => {
        const out: { id: string; name?: string; points: LL[]; parkingSlotId?: string; c: LL }[] = [];
        for (const lo of lotes) {
            if (!lo.points || lo.points.length < 3) continue;
            const c = centroid(lo.points);
            if (bounds && !bounds.contains(c as any)) continue;
            out.push({ ...lo, c });
        }
        return out;
    }, [lotes, bounds]);
    const verNombres = showNames && zoom >= 16;
    return (
        <>
            {showPolys && items.map((lo) => (
                <Polygon key={lo.id} positions={lo.points}
                    pathOptions={{
                        className: locatedId === lo.id ? "lote-blink" : undefined,
                        color: selectedId === lo.id ? "#f59e0b" : lo.parkingSlotId ? "#22c55e" : "#a855f7",
                        weight: selectedId === lo.id ? 3 : 1.5,
                        fillColor: lo.parkingSlotId ? "#22c55e" : "#a855f7",
                        fillOpacity: selectedId === lo.id ? 0.3 : 0.14,
                    }}
                    eventHandlers={{ click: () => onSelect(lo.id), dblclick: () => onEdit(lo.id), contextmenu: (e) => onCtx(e, lo.id) }} />
            ))}
            {/* Etiquetas: ancla invisible + Tooltip permanente (estable en zoom/pan). Clicable. */}
            {verNombres && items.map((lo) => (
                <Marker key={`ln_${lo.id}`} position={lo.c} icon={emptyPin} interactive={false}>
                    <LTooltip permanent interactive direction="center" offset={[0, 0]}
                        className={cn("lote-lbl", selectedId === lo.id && "sel", locatedId === lo.id && "loc", lo.parkingSlotId ? "ok" : "na")}>
                        <span onClick={() => onSelect(lo.id)} onDoubleClick={() => onEdit(lo.id)} onContextMenu={(e) => onCtx(e, lo.id)}>{lo.name || "·"}</span>
                    </LTooltip>
                </Marker>
            ))}
        </>
    );
});

/* ── Bloque colapsable del drawer (a nivel de módulo para no remontar el input) ── */
function DrawerBlock({ open, onToggle, icon: Icon, titulo, children }: { open: boolean; onToggle: () => void; icon: any; titulo: string; children: React.ReactNode }) {
    return (
        <div className="rounded-xl border border-border bg-background/40 overflow-hidden">
            <button onClick={onToggle} className="w-full flex items-center gap-2 px-3 h-10 text-left hover:bg-accent/50 transition-colors">
                <Icon size={14} className="text-purple-500 shrink-0" />
                <span className="text-[11px] font-black uppercase tracking-widest text-muted-foreground flex-1">{titulo}</span>
                <ChevronDown size={14} className={cn("text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }}>
                        <div className="px-3 pb-3 pt-1">{children}</div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

/* ── Drawer de edición de lote: SVG animado, bloques separados y colapsables, adaptable light/dark ── */
function LoteDrawer({ value, slots, onChange, onSave, onClose, onDelete }: {
    value: { mode: "create" | "edit"; id?: string; name: string; parkingSlotId: string; points: LL[] };
    slots: any[];
    onChange: (patch: Partial<{ name: string; parkingSlotId: string }>) => void;
    onSave: () => void; onClose: () => void; onDelete?: () => void;
}) {
    const [abre, setAbre] = useState({ datos: true, plaza: true });
    const slot = slots.find((s: any) => s.id === value.parkingSlotId);
    return (
        <div className="fixed inset-0 z-[620] flex justify-end" onClick={onClose}>
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
            <motion.div initial={{ x: 380, opacity: 0.6 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 380, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}
                onClick={(e) => e.stopPropagation()}
                className="relative h-full w-[360px] max-w-[92vw] bg-card border-l border-border shadow-2xl flex flex-col">
                {/* Header con SVG animado */}
                <div className="flex items-center gap-3 px-4 py-4 border-b border-border">
                    <span className="relative h-10 w-10 flex items-center justify-center shrink-0">
                        <span className="absolute inset-0 rounded-2xl bg-purple-500/15 animate-ping" />
                        <span className="relative h-10 w-10 rounded-2xl bg-purple-500/15 flex items-center justify-center"><LandPlot size={20} className="text-purple-500" /></span>
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-foreground leading-tight">{value.mode === "create" ? "Nuevo lote" : "Editar lote"}</p>
                        <p className="text-[11px] text-muted-foreground leading-tight truncate">{value.name || "Sin nombre"}{slot ? ` · ${slot.label}` : ""}</p>
                    </div>
                    <button onClick={onClose} className="h-8 w-8 rounded-lg hover:bg-accent flex items-center justify-center text-muted-foreground shrink-0"><X size={16} /></button>
                </div>

                {/* Cuerpo */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3">
                    <DrawerBlock open={abre.datos} onToggle={() => setAbre((a) => ({ ...a, datos: !a.datos }))} icon={Tag} titulo="Identificación">
                        <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wide">Nombre / número</label>
                        <input autoFocus value={value.name} onChange={(e) => onChange({ name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") onSave(); }}
                            placeholder="Ej: Lote 12" className="mt-1 w-full bg-background border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-purple-500 transition-colors" />
                    </DrawerBlock>

                    <DrawerBlock open={abre.plaza} onToggle={() => setAbre((a) => ({ ...a, plaza: !a.plaza }))} icon={SquareParking} titulo="Plaza de parking">
                        <select value={value.parkingSlotId} onChange={(e) => onChange({ parkingSlotId: e.target.value })}
                            className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-purple-500 transition-colors">
                            <option value="">— Sin vincular —</option>
                            {slots.map((s: any) => <option key={s.id} value={s.id}>{s.label}{s.user?.name ? ` · ${s.user.name}` : ""}</option>)}
                        </select>
                        {slot ? (
                            <div className="mt-2 flex items-center gap-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-2">
                                <UserIcon size={13} className="text-emerald-500 shrink-0" />
                                <span className="text-[12px] text-foreground/90 truncate">{slot.user?.name ? slot.user.name : "Plaza sin residente asignado"}</span>
                            </div>
                        ) : (
                            <p className="mt-1.5 text-[10px] text-muted-foreground">Vinculá el lote a una plaza para reflejar ocupación y residente.</p>
                        )}
                    </DrawerBlock>
                </div>

                {/* Footer */}
                <div className="flex items-center gap-2 px-3 py-3 border-t border-border">
                    {value.mode === "edit" && onDelete && (
                        <button onClick={onDelete} className="h-9 w-9 rounded-lg text-red-500 hover:bg-red-500/10 flex items-center justify-center shrink-0" title="Borrar lote"><Trash2 size={16} /></button>
                    )}
                    <button onClick={onClose} className="flex-1 h-9 rounded-lg text-xs font-bold text-muted-foreground hover:bg-accent transition-colors">Cancelar</button>
                    <button onClick={onSave} className="flex-1 h-9 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-500 flex items-center justify-center gap-1.5 transition-colors"><Check size={14} /> Guardar</button>
                </div>
            </motion.div>
        </div>
    );
}

/* ── Shell de drawer genérico del mapa (ficha de lote, bitácora), adaptable light/dark ── */
function MapDrawer({ title, subtitle, icon: Icon, accent = "blue", onClose, children }: {
    title: string; subtitle?: string; icon: any; accent?: "blue" | "emerald" | "purple"; onClose: () => void; children: React.ReactNode;
}) {
    const accentCls = accent === "emerald" ? "text-emerald-500 bg-emerald-500/15" : accent === "purple" ? "text-purple-500 bg-purple-500/15" : "text-blue-500 bg-blue-500/15";
    return (
        <div className="fixed inset-0 z-[625] flex justify-end" onClick={onClose}>
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
            <motion.div initial={{ x: 400, opacity: 0.6 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 400, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}
                onClick={(e) => e.stopPropagation()} className="relative h-full w-[380px] max-w-[94vw] bg-card border-l border-border shadow-2xl flex flex-col">
                <div className="flex items-center gap-3 px-4 py-4 border-b border-border">
                    <span className={cn("h-10 w-10 rounded-2xl flex items-center justify-center shrink-0", accentCls)}><Icon size={20} /></span>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-foreground leading-tight truncate">{title}</p>
                        {subtitle && <p className="text-[11px] text-muted-foreground leading-tight truncate">{subtitle}</p>}
                    </div>
                    <button onClick={onClose} className="h-8 w-8 rounded-lg hover:bg-accent flex items-center justify-center text-muted-foreground shrink-0"><X size={16} /></button>
                </div>
                <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3">{children}</div>
            </motion.div>
        </div>
    );
}

const fechaHora = (iso: string) => { try { return new Date(iso).toLocaleString("es-UY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }); } catch { return ""; } };

/* ── Burbujas de video en vivo, cada una sobre su cámara en el mapa (clon de San Nicolás) ── */
const BURBUJA_MEDIO = 118;
const BURBUJA_ALTO = 168;
const BURBUJA_SUBE = 34;
const PICO_TOLERANCIA = 2;

function BurbujasVivo({ camaras, nombre, onCerrarUna }: {
    camaras: { deviceId: string; lat: number; lng: number }[];
    nombre: (id: string) => string;
    onCerrarUna: (id: string) => void;
}) {
    const map = useMap();
    const { esFija } = useVivo();
    const nodos = useRef(new Map<string, HTMLDivElement>());
    const picos = useRef(new Map<string, HTMLSpanElement>());
    const lista = useRef<{ deviceId: string; lat: number; lng: number }[]>([]);

    const ubicar = useCallback(() => {
        const tam = map.getSize();
        for (const c of lista.current) {
            const el = nodos.current.get(c.deviceId);
            if (!el) continue;
            let p: L.Point;
            try { p = map.latLngToContainerPoint([c.lat, c.lng]); } catch { continue; }
            const x = Math.max(BURBUJA_MEDIO + 6, Math.min(tam.x - BURBUJA_MEDIO - 6, p.x));
            const y = Math.max(BURBUJA_ALTO + 6, p.y - BURBUJA_SUBE);
            el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
            const pico = picos.current.get(c.deviceId);
            if (pico) pico.style.visibility = Math.abs(x - p.x) < PICO_TOLERANCIA ? "visible" : "hidden";
        }
    }, [map]);

    useMapEvents({ move: ubicar, zoom: ubicar, resize: ubicar });

    const utiles = camaras.filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng) && !esFija(c.deviceId));
    lista.current = utiles;

    useEffect(() => { ubicar(); });
    if (!utiles.length) return null;

    return createPortal(
        <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 640 }}>
            {utiles.map((c) => (
                <div key={c.deviceId}
                    ref={(el) => { if (el) nodos.current.set(c.deviceId, el); else { nodos.current.delete(c.deviceId); picos.current.delete(c.deviceId); } }}
                    className="absolute left-0 top-0 pointer-events-auto" style={{ willChange: "transform" }}>
                    <motion.div initial={{ opacity: 0, scale: 0.9, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}>
                        <div className="rounded-xl overflow-hidden border border-white/15 shadow-2xl shadow-black/70 bg-[#0a0d12]">
                            <div className="relative w-[224px] h-[126px]"><LiveMp4 deviceId={c.deviceId} /></div>
                            <div className="px-2 py-1 bg-black/85 flex items-center gap-1.5">
                                <Radio size={10} className="text-red-400 shrink-0 animate-pulse" />
                                <span className="text-[11px] font-bold text-white truncate">{nombre(c.deviceId)}</span>
                                <span className="ml-auto flex items-center gap-0.5 shrink-0">
                                    <BotonFijar deviceId={c.deviceId} nombre={nombre(c.deviceId)} />
                                    <button onClick={() => onCerrarUna(c.deviceId)} title="Ocultar esta cámara"
                                        className="w-5 h-5 rounded text-white/45 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"><X size={11} /></button>
                                </span>
                            </div>
                        </div>
                        <span ref={(el) => { if (el) picos.current.set(c.deviceId, el); }}
                            className="block mx-auto w-2 h-2 rotate-45 -mt-1 bg-black/85 border-r border-b border-white/15" />
                    </motion.div>
                </div>
            ))}
        </div>,
        map.getContainer(),
    );
}

/**
 * De dónde saca sus datos el mapa.
 *
 * En el panel, de los server actions. En una pantalla de pared abierta con un enlace de
 * pantalla NO hay sesión y el middleware rechaza todo POST (que es como viajan las server
 * actions), así que la vista Mapa le pasa una fuente que lee de /api/monitor/mapa. Las
 * firmas son las de las actions para que el resto del componente no sepa la diferencia.
 */
export type FuenteMapa = {
    barrio: typeof getBarrioMap;
    dispositivos: typeof getDevices;
    plazas: typeof getParkingSlots;
    chapasPorPlaza: typeof getPlateSlotMap;
    camarasIntrusion: typeof getIntrusionCameras;
    geometria: typeof getAnalyticsGeometryBatch;
    detecciones: typeof getDetectionHistory;
    conteosIntrusion: typeof getTodayIntrusionCounts;
};
const FUENTE_PANEL: FuenteMapa = { barrio: getBarrioMap, dispositivos: getDevices, plazas: getParkingSlots, chapasPorPlaza: getPlateSlotMap, camarasIntrusion: getIntrusionCameras, geometria: getAnalyticsGeometryBatch, detecciones: getDetectionHistory, conteosIntrusion: getTodayIntrusionCounts };

export default function BarrioMap({ modo = "panel", fuente }: { modo?: "panel" | "pantalla"; fuente?: FuenteMapa } = {}) {
    /** Pantalla de pared: sin edición, sin buscador, sin menús, sin acciones. Sólo mirar. */
    const pared = modo === "pantalla";
    const F = fuente || FUENTE_PANEL;
    const router = useRouter();
    const [data, setData] = useState<BarrioMapData | null>(null);
    const [devices, setDevices] = useState<any[]>([]);
    const [slots, setSlots] = useState<any[]>([]);
    const [editing, setEditing] = useState(false);
    const [tool, setTool] = useState<Tool>("select");
    const [draftPerimeter, setDraftPerimeter] = useState<LL[]>([]);
    const [draftLote, setDraftLote] = useState<LL[]>([]);
    const [draftDivision, setDraftDivision] = useState<LL[]>([]);
    const [divTipo, setDivTipo] = useState<DivTipo>("pared");
    const [pendingCam, setPendingCam] = useState<string>("");
    const [selected, setSelected] = useState<{ type: SelKind; id: string } | null>(null);
    const [saving, setSaving] = useState(false);
    const [ctx, setCtx] = useState<{ x: number; y: number; type: CtxKind; id: string; ll?: LL } | null>(null);
    // Dónde se hizo el clic derecho que abrió «Colocar cámara»: la que se elija va ahí, sin otro clic (15/12).
    const [colocarEn, setColocarEn] = useState<LL | null>(null);
    /** Hay rastreadores GPS en el mapa: el menú del plano ofrece sus geocercas. */
    const hayGps = useHayRastreadores();
    const mapRef = useRef<L.Map | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const [guards, setGuards] = useState<any[]>([]);
    const [liveSocket, setLiveSocket] = useState<any>(null);

    const [base, setBase] = useState<Base>("Satélite");
    const [menuCapas, setMenuCapas] = useState(false);
    /** El menú «Más» de la barra: lo secundario (vivo, resaltar, sonido, feeds) que antes flotaba suelto y se pisaba. */
    const [menuMas, setMenuMas] = useState(false);
    /** Los filtros (qué se muestra en el mapa): su propio control premium en la barra, aparte del mapa de fondo. */
    const [menuFiltros, setMenuFiltros] = useState(false);
    // Por rendimiento: por defecto NO se dibujan los polígonos de lotes, solo los nombres.
    /* Con la característica Rastreo GPS apagada (25/11), los vehículos no se dibujan. */
    const gpsOn = useFuncion("FUNC_GPS");
    // Qué se ve y con qué fondo: quedan como se dejaron, en este navegador (9/12; ver lib/mapa-filtros).
    // `filtrosLeidos` es estado y no una ref a propósito: el guardado tiene que esperar al dibujo que ya
    // trae lo leído. Con una ref, el primer dibujo guardaba los de fábrica ENCIMA de lo recordado.
    const [show, setShow] = useState(FILTROS_MAPA);
    const [filtrosLeidos, setFiltrosLeidos] = useState(false);
    useEffect(() => {
        try { const g = leerFiltros(localStorage.getItem(claveDeFiltros(pared))); setShow(g.show); if (g.fondo) setBase(g.fondo); } catch { }
        setFiltrosLeidos(true);
    }, [pared]);
    useEffect(() => {
        if (!filtrosLeidos) return;
        try { localStorage.setItem(claveDeFiltros(pared), guardarFiltros(show, base)); } catch { }
    }, [show, base, filtrosLeidos, pared]);
    const [mapBounds, setMapBounds] = useState<L.LatLngBounds | null>(null);
    const [openCamPopup, setOpenCamPopup] = useState<string | null>(null); // cámara con popup de video abierto (lazy)
    const [pantalla, setPantalla] = useState(false);
    const [q, setQ] = useState("");
    /** El buscador vive en la barra de arriba, plegado en un ícono: abajo le pisaba el panel del recorrido del GPS (21/11). */
    const [buscando, setBuscando] = useState(false);
    /** Lotes del padrón (posiciones reales importadas), con su nombre real. Se traen una vez y se usan
     *  para dibujarlos (CapaUbicacionLotes), para el buscador y para su menú contextual (6/12, Nico). */
    const [padron, setPadron] = useState<UbicacionDeLote[]>([]);
    useEffect(() => { let vivo = true; ubicacionesDeLotes().then((l) => { if (vivo) setPadron(l); }).catch(() => { }); return () => { vivo = false; }; }, []);
    const [zoom, setZoom] = useState(16);
    const [movingCam, setMovingCam] = useState<string | null>(null);
    const [located, setLocated] = useState<{ type: "lote" | "camera"; id: string } | null>(null);
    const [padronLoc, setPadronLoc] = useState<string | null>(null); // lote del padrón resaltado por el buscador
    // Vista previa del rumbo mientras se apunta una cámara arrastrando (lib/mapa-geo, compartida con las cámaras de los postes).
    const apuntar = useApuntar();
    const locateTimer = useRef<any>(null);

    const [loteModal, setLoteModal] = useState<{ mode: "create" | "edit"; id?: string; name: string; parkingSlotId: string; points: LL[] } | null>(null);
    // De qué administración es cada garita (9/12, Nico: «asociar garitas a una administración,
    // diferenciarla por colores, tener claro qué color es qué administración»). El vínculo vive en la
    // garita (`administracionId`, dentro del mapa); el color, en la administración. `resaltada` es la
    // que se tocó en la referencia: las demás garitas se apagan para verla sola.
    const [administraciones, setAdministraciones] = useState<AdministracionDelMapa[]>([]);
    const [resaltada, setResaltada] = useState<string | null>(null);
    useEffect(() => { let vivo = true; getAdministracionesDelMapa().then((l) => { if (vivo) setAdministraciones(l); }).catch(() => { }); return () => { vivo = false; }; }, []);
    // La galería de una garita o de una cámara (9/12): fotos y videos de cómo quedó instalada. `enGaleria`
    // es cuántos tiene cada punto, para decirlo en el menú sin abrirla; quien no puede verla recibe un
    // 403 y el menú queda sin número, que es lo correcto.
    const [galeria, setGaleria] = useState<PuntoGaleria | null>(null);
    // Ver el vivo de las cámaras de un punto (13/12).
    const [vivoPunto, setVivoPunto] = useState<string | null>(null);
    // Infraestructura de CCTV (14/12): los puntos viven en su tabla (/api/infraestructura). El JSON
    // `data.puntos` queda congelado como respaldo; de él sólo se leen los equipos que se enlazaron
    // a un punto en el mapa viejo sin número físico, para ofrecer pasarlos a cámaras.
    const infra = useInfraestructura(!pared);
    const [selInfra, setSelInfra] = useState<SeleccionInfra>(null);
    const [drawerPunto, setDrawerPunto] = useState<string | null>(null);
    const [asociando, setAsociando] = useState<CamaraSuelta | null>(null);
    // Los equipos que ya son una cámara de un poste: su versión suelta del JSON deja de dibujarse
    // (la dibuja el poste), pero no se borra.
    // Trazar un tramo (14/12): origen, esquinas y destino. Esc cancela.
    const [trazo, setTrazo] = useState<{ tipo: "fibra" | "ethernet"; desde: { tipo: "punto" | "camara" | "caja"; id: string } | null; vertices: LL[] } | null>(null);
    const [recorridoVis, setRecorridoVis] = useState<{ camara: number; set: Set<string>; llega: boolean; corte: string | null } | null>(null);
    const [cajaDrawer, setCajaDrawer] = useState<string | null>(null);
    const [importando, setImportando] = useState(false);
    const [destacadas, setDestacadas] = useState<Set<string> | null>(null);
    // El filtro por administración: lo oculto no se dibuja. Se recuerda en este navegador.
    const [admOcultas, setAdmOcultas] = useState<Set<string>>(() => leerOcultas());
    const alternarOculta = (clave: string) => setAdmOcultas((o) => { const n = new Set(o); if (n.has(clave)) n.delete(clave); else n.add(clave); guardarOcultas(n); return n; });
    useEffect(() => {
        if (!trazo) return;
        const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setTrazo((t) => (t ? { ...t, desde: null, vertices: [] } : t)); };
        window.addEventListener("keydown", tecla);
        return () => window.removeEventListener("keydown", tecla);
    }, [trazo]);
    // 15/12: links directos (los de la planilla de relevamiento): /admin/mapa?punto=51, ?camara=41,
    // ?caja=C-07. Centra, elige y abre su cajón. Números y nombres, no ids: se leen y no cambian.
    const linkAtendido = useRef(false);
    useEffect(() => {
        if (linkAtendido.current || !infra.datos || !mapRef.current || typeof window === "undefined") return;
        const q = new URLSearchParams(window.location.search);
        const nPunto = Number(q.get("punto")), nCam = Number(q.get("camara")), nomCaja = q.get("caja");
        if (!nPunto && !nCam && !nomCaja) { linkAtendido.current = true; return; }
        const d = infra.datos;
        const cam = nCam ? d.camaras.find((c) => c.numero === nCam) : undefined;
        const caja = nomCaja ? d.red?.cajas.find((k) => k.nombre.toLowerCase() === nomCaja.toLowerCase()) : undefined;
        const punto = nPunto ? d.puntos.find((x) => x.n === nPunto) : cam ? d.puntos.find((x) => x.id === cam.puntoId) : caja?.puntoId ? d.puntos.find((x) => x.id === caja.puntoId) : undefined;
        const ll: LL | null = punto ? [punto.lat, punto.lng] : caja?.lat != null && caja.lng != null ? [caja.lat, caja.lng] : null;
        linkAtendido.current = true;
        if (!ll) { toast.error({ title: "No encontré eso en el mapa", description: "El link nombra un punto, una cámara o una caja que ya no existe." }); return; }
        const t = setTimeout(() => {
            mapRef.current?.setView(ll, Math.max(mapRef.current.getZoom(), 19));
            if (cam) { setSelInfra({ tipo: "camara", id: cam.id }); setDrawerPunto(cam.puntoId); }
            else if (caja) { setSelInfra({ tipo: "caja", id: caja.id }); if (caja.puntoId) setDrawerPunto(caja.puntoId); else setCajaDrawer(caja.id); }
            else if (punto) { setSelInfra({ tipo: "punto", id: punto.id }); setDrawerPunto(punto.id); }
        }, 0);
        return () => clearTimeout(t);
    }, [infra.datos]);
    const enPoste = useMemo(() => new Set((infra.datos?.camaras || []).map((c) => c.deviceId).filter(Boolean) as string[]), [infra.datos]);
    const [enGaleria, setEnGaleria] = useState<ResumenGaleria>({ garita: {}, camara: {}, punto: {}, caja: {} });
    const { confirmar, elemento: confirmacion } = useConfirmar();
    useEffect(() => {
        if (pared) return;
        let vivo = true;
        fetch("/api/galeria", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (vivo && j?.ok && j.resumen) setEnGaleria(j.resumen); }).catch(() => { });
        return () => { vivo = false; };
    }, [pared]);
    const [renEl, setRenEl] = useState<{ kind: "garita" | "calle"; id: string; name: string } | null>(null); // renombrar puesto o calle desde el menú contextual
    const [loteDetail, setLoteDetail] = useState<{ lote: any; loading: boolean; data: SlotDetail | null } | null>(null);
    const [bitacora, setBitacora] = useState<{ guardName: string; loading: boolean; entries: any[] } | null>(null);
    const [camCustom, setCamCustom] = useState<{ deviceId: string; rumbo: number; size: number; color: string } | null>(null);
    const [divCustom, setDivCustom] = useState<{ id: string; tipo: DivTipo; color: string; weight: number } | null>(null);
    const [extendDiv, setExtendDiv] = useState<string | null>(null);
    const [editDivPts, setEditDivPts] = useState<string | null>(null); // id de la división cuyos vértices se editan
    const [vivoTodas, setVivoTodas] = useState(false);
    const [ocultas, setOcultas] = useState<string[]>([]);
    const oscura = base !== "Calles";
    const editingRef = useRef(editing); editingRef.current = editing;
    const lotesRef = useRef<any[]>([]);
    const camerasRef = useRef<any[]>([]);
    const intrGeomsRef = useRef<any[]>([]);
    const plateMapRef = useRef<Record<string, string>>({});
    const streetsRef = useRef<Street[]>([]);
    const centerRef = useRef<LL>([-34.9, -56.1]);
    const autoRef = useRef(false);
    const alertDevRef = useRef<string | null>(null);
    const [, setNowMin] = useState(0);
    const autoLastRef = useRef(0);
    const rutaTimer = useRef<any>(null);
    const [autoResaltar, setAutoResaltar] = useState(false);
    autoRef.current = autoResaltar;
    // Persistimos el toggle de auto-resaltado (botón casa) para que sobreviva al F5.
    useEffect(() => { try { if (localStorage.getItem("omni.autoResaltar") === "1") setAutoResaltar(true); } catch { } }, []);
    useEffect(() => { try { localStorage.setItem("omni.autoResaltar", autoResaltar ? "1" : "0"); } catch { } }, [autoResaltar]);
    const [ruta, setRuta] = useState<{ path: LL[]; key: number; dir?: string } | null>(null);
    const [draftStreet, setDraftStreet] = useState<LL[]>([]);
    const [importingOsm, setImportingOsm] = useState(false);
    // ── Alertas de intrusión en vivo sobre el mapa (cruce de línea / zona) ──
    const [intrAlerts, setIntrAlerts] = useState<Record<string, { ts: number; ms?: number; id?: string; type: string; label?: string | null; name?: string }>>({});
    const [alertCard, setAlertCard] = useState<null | { deviceId: string; ms: number; id?: string; type: string; label?: string | null; name?: string }>(null);
    const [recModal, setRecModal] = useState<null | { cam: any; ms: number }>(null);
    const [soundOn, setSoundOn] = useState(true);
    const [recentIntr, setRecentIntr] = useState<any[]>([]);
    const [intrCounts, setIntrCounts] = useState<Record<string, number>>({});
    useEffect(() => { F.conteosIntrusion().then(setIntrCounts).catch(() => { }); const iv = setInterval(() => F.conteosIntrusion().then(setIntrCounts).catch(() => { }), 120000); return () => clearInterval(iv); }, []);
    const [feedOpen, setFeedOpen] = useState(false);
    useEffect(() => { try { if (localStorage.getItem("omni.intrFeed") === "1") setFeedOpen(true); } catch { } }, []);
    useEffect(() => { try { localStorage.setItem("omni.intrFeed", feedOpen ? "1" : "0"); } catch { } }, [feedOpen]);
    const [lprFeedOn, setLprFeedOn] = useState(true);
    useEffect(() => { try { const v = localStorage.getItem("omni.lprFeed"); if (v != null) setLprFeedOn(v === "1"); } catch { } }, []);
    useEffect(() => { try { localStorage.setItem("omni.lprFeed", lprFeedOn ? "1" : "0"); } catch { } }, [lprFeedOn]);
    useEffect(() => { F.detecciones({ pageSize: 14 }).then((r: any) => setRecentIntr((r.items || []).map((it: any) => ({ id: it.id, deviceId: it.deviceId, name: it.deviceName, type: it.type, label: it.label, ms: new Date(it.timestamp).getTime() })))).catch(() => { }); }, []);
    const soundRef = useRef(true);
    useEffect(() => { soundRef.current = soundOn; }, [soundOn]);
    useEffect(() => { try { if (localStorage.getItem("omni.intrSound") === "0") setSoundOn(false); } catch { } }, []);
    useEffect(() => { try { localStorage.setItem("omni.intrSound", soundOn ? "1" : "0"); } catch { } }, [soundOn]);
    const [draftIntr, setDraftIntr] = useState<LL[]>([]);
    const [intrDraw, setIntrDraw] = useState<{ kind: "line" | "zone"; deviceId: string } | null>(null);
    const [intrPick, setIntrPick] = useState<{ kind: "line" | "zone" } | null>(null);
    const [intrPickCam, setIntrPickCam] = useState<string>("");
    const [intrCamList, setIntrCamList] = useState<IntrusionCam[]>([]);
    const [intrGeomPrev, setIntrGeomPrev] = useState<Record<string, MiniGeom>>({});
    const [geomLoading, setGeomLoading] = useState(false);
    const geomLoadedRef = useRef(false);
    useEffect(() => { F.camarasIntrusion().then((c) => setIntrCamList(c || [])).catch(() => { }); }, []);
    useEffect(() => { if (!intrPickCam || intrGeomPrev[intrPickCam]) return; F.geometria([intrPickCam]).then((g: any) => setIntrGeomPrev((p) => ({ ...p, ...g }))).catch(() => { }); }, [intrPickCam, intrGeomPrev]);
    // En modo edición, en segundo plano, traemos la analítica (línea/zona) real de cada canal para
    // poder listar/clasificar SOLO las cámaras que tienen un cruce o una zona configurada.
    useEffect(() => {
        if (!editing || geomLoadedRef.current || !intrCamList.length) return;
        geomLoadedRef.current = true; setGeomLoading(true);
        const ids = intrCamList.filter((c) => c.ch != null).map((c) => c.id);
        (async () => {
            for (let i = 0; i < ids.length; i += 10) {
                try { const g = await F.geometria(ids.slice(i, i + 10)); setIntrGeomPrev((p) => ({ ...p, ...g })); } catch { }
            }
            setGeomLoading(false);
        })();
    }, [editing, intrCamList]);
    const geomKinds = useCallback((id: string) => { const g = intrGeomPrev[id]; return { line: lineasDe(g).length > 0, zone: zonasDe(g).length > 0 }; }, [intrGeomPrev]);
    const [intrMenu, setIntrMenu] = useState(false);
    const [intrDrawer, setIntrDrawer] = useState<null | "line" | "zone">(null);
    const [condEdit, setCondEdit] = useState<null | { deviceId: string; kind: "line" | "zone" }>(null);
    const [condForm, setCondForm] = useState<{ from: string; to: string; cls: string }>({ from: "", to: "", cls: "all" });
    const [schedEdit, setSchedEdit] = useState<null | { deviceId: string; kind: "line" | "zone"; x: number; y: number; from: string; to: string; cls: string }>(null);
    const [camSearch, setCamSearch] = useState("");
    const [camOpen, setCamOpen] = useState(false);
    const [placeSearch, setPlaceSearch] = useState("");
    const [placeDrawer, setPlaceDrawer] = useState(false);
    const beepRef = useRef<AudioContext | null>(null);
    const lastBeepRef = useRef<Record<string, number>>({});
    const playBeep = useCallback((label?: string | null) => { try { const AC = (window.AudioContext || (window as any).webkitAudioContext); if (!AC) return; const ac = beepRef.current || (beepRef.current = new AC()); if (ac.state === "suspended") ac.resume().catch(() => { }); const seq: [number, number, number][] = label === "human" ? [[1046, 0, 0.13], [1318, 0.17, 0.13]] : [[660, 0, 0.2]]; for (const [f, at, du] of seq) { const o = ac.createOscillator(); const g = ac.createGain(); o.type = "square"; o.frequency.value = f; o.connect(g); g.connect(ac.destination); const t = ac.currentTime + at; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(label === "human" ? 0.28 : 0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + du); o.start(t); o.stop(t + du + 0.03); } } catch { } }, []);
    const speakAlert = useCallback((label?: string | null, name?: string | null) => { try { const w: any = window; if (!w.speechSynthesis) return; const who = label === "vehicle" ? "Vehículo" : label === "human" ? "Persona" : "Detección"; const u = new SpeechSynthesisUtterance(`${who} en ${name || "cámara"}`); u.lang = "es-UY"; u.rate = 1.08; w.speechSynthesis.cancel(); w.speechSynthesis.speak(u); } catch { } }, []);
    const ackAlert = useCallback(async (deviceId: string, kind: "real" | "false") => { if (pared) return; try { await ackAlarms(deviceId, kind); } catch { } setAlertCard(null); alertDevRef.current = null; setIntrAlerts((p) => { const o = { ...p }; delete o[deviceId]; return o; }); setRecentIntr((prev) => prev.filter((it) => it.deviceId !== deviceId)); toast.success({ title: kind === "real" ? "Alarma confirmada" : "Marcada como falsa" }); }, []);
    useEffect(() => { const iv = setInterval(() => { setIntrAlerts((prev) => { const now = Date.now(); const out: typeof prev = {}; let ch = false; for (const k in prev) { if (now - prev[k].ts < 9000) out[k] = prev[k]; else ch = true; } return ch ? out : prev; }); }, 1000); return () => clearInterval(iv); }, []);
    useEffect(() => { const iv = setInterval(() => setNowMin((m) => (m + 1) % 1440), 30000); return () => clearInterval(iv); }, []);

    useEffect(() => {
        const s = io(window.location.origin, { path: "/io/socket.io", transports: ["polling"], upgrade: false, reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 8000 });
        s.on("guard_locations", (data: any[]) => setGuards(Array.isArray(data) ? data.filter((g) => g.lat != null) : []));
        s.on("general_detection", (d: any) => {
            if (!d || !d.deviceId) return;
            const ms = d.timestamp ? new Date(d.timestamp).getTime() : Date.now();
            setRecentIntr((prev) => [{ id: d.id, deviceId: d.deviceId, name: d.deviceName, type: d.type, label: d.label, ms }, ...prev].slice(0, 14));
            setIntrCounts((p) => ({ ...p, [d.deviceId]: (p[d.deviceId] || 0) + 1 }));
            const kindForType = (d.type === "INTRUSION" || d.type === "REGION_ENTER" || d.type === "REGION_EXIT") ? "zone" : "line";
            const gs = intrGeomsRef.current.filter((g: any) => g.deviceId === d.deviceId);
            const geom = gs.find((g: any) => g.kind === kindForType) || gs[0];
            if (!condAllows(geom && geom.cond, d.label)) return;
            setIntrAlerts((prev) => ({ ...prev, [d.deviceId]: { ts: Date.now(), ms, id: d.id, type: d.type, label: d.label, name: d.deviceName } }));
            try { const lb = lastBeepRef.current[d.deviceId] || 0; if (soundRef.current && Date.now() - lb > 6000) { lastBeepRef.current[d.deviceId] = Date.now(); playBeep(d.label); speakAlert(d.label, d.deviceName); } } catch { }
            setAlertCard((prev) => prev && prev.deviceId === d.deviceId ? prev : { deviceId: d.deviceId, ms, id: d.id, type: d.type, label: d.label, name: d.deviceName });
            if (autoRef.current && alertDevRef.current !== d.deviceId) { const cam = camerasRef.current.find((c: any) => c.deviceId === d.deviceId); if (cam && mapRef.current) { try { mapRef.current.setView([cam.lat, cam.lng], Math.max(mapRef.current.getZoom(), 18), { animate: true }); } catch { } } }
            alertDevRef.current = d.deviceId;
        });
        s.on("connect", () => s.emit("get_guard_locations"));
        setLiveSocket(s);
        const iv = setInterval(() => { if (s.connected) s.emit("get_guard_locations"); }, 30000);
        return () => { clearInterval(iv); setLiveSocket(null); s.disconnect(); };
    }, []);

    useEffect(() => {
        F.barrio().then((d) => { setData(d); setZoom(d.zoom || 16); }).catch(() => setData(null));
        F.dispositivos().then((d: any) => setDevices((d || []).filter((x: any) => x.deviceType === "LPR_CAMERA" || x.deviceType === "CAMERA" || x.deviceType === "LPR_INTERIOR"))).catch(() => { });
        F.plazas().then((s: any) => setSlots(s || [])).catch(() => { });
        F.chapasPorPlaza().then((m: any) => { plateMapRef.current = m || {}; }).catch(() => { });
    }, []);
    useEffect(() => {
        const close = () => { setCtx(null); setIntrMenu(false); setSchedEdit(null); setMenuMas(false); setMenuFiltros(false); };
        window.addEventListener("click", close);
        return () => window.removeEventListener("click", close);
    }, []);
    useEffect(() => {
        const onFs = () => setPantalla(!!document.fullscreenElement);
        document.addEventListener("fullscreenchange", onFs);
        return () => document.removeEventListener("fullscreenchange", onFs);
    }, []);

    const devById = useMemo(() => Object.fromEntries(devices.map((d) => [d.id, d])), [devices]);
    const admPorId = useMemo(() => Object.fromEntries(administraciones.map((a) => [a.id, a])) as Record<string, AdministracionDelMapa | undefined>, [administraciones]);
    // La referencia: cuántas garitas tiene cada administración. Sólo existe si alguna garita está
    // vinculada; antes de eso las garitas siguen del azul de siempre y no hay nada que explicar.
    const referencia = useMemo(() => {
        const gs: Garita[] = data?.garitas || [];
        const de = (g: Garita) => (g.administracionId && admPorId[g.administracionId] ? g.administracionId : "sin");
        if (!gs.some((g) => de(g) !== "sin")) return null;
        const filas = administraciones.map((a) => ({ id: a.id, nombre: a.nombre, sigla: a.sigla, color: a.color, garitas: gs.filter((g) => de(g) === a.id).length })).filter((f) => f.garitas > 0);
        const sin = gs.filter((g) => de(g) === "sin").length;
        return sin ? [...filas, { id: "sin", nombre: "Sin administración", sigla: "", color: COLOR_SIN_ADMINISTRACION, garitas: sin }] : filas;
    }, [data?.garitas, administraciones, admPorId]);
    // Si la resaltada dejó de existir (se reasignó su última garita), no queda todo apagado.
    // Con la infraestructura, una administración se resalta aunque no tenga garitas (9/12 → 14/12).
    const resaltadaViva = resaltada && (resaltada === "sin" || admPorId[resaltada] || referencia?.some((f) => f.id === resaltada)) ? resaltada : null;
    const visibleAdm = (id: string | null) => !admOcultas.has(claveAdm(id, admPorId));
    /** Tocar un poste, una cámara o una caja con «Fibra»/«Ethernet» activo: es un extremo del tramo. */
    const tocarExtremo = (sel: { tipo: string; id: string } | null): boolean => {
        if (!trazo || !sel || !(sel.tipo === "punto" || sel.tipo === "camara" || sel.tipo === "caja")) return false;
        const ext = { tipo: sel.tipo as "punto" | "camara" | "caja", id: sel.id };
        if (!trazo.desde) { setTrazo({ ...trazo, desde: ext, vertices: [] }); return true; }
        if (trazo.desde.tipo === ext.tipo && trazo.desde.id === ext.id) return true;
        const t = trazo;
        setTrazo({ ...t, desde: null, vertices: [] });
        void infra.ops.crearEnlace({ tipo: t.tipo, desde: t.desde!, hasta: ext, vertices: t.vertices }).then((r) => { if (r.ok) { setSelInfra({ tipo: "enlace", id: r.data.id }); toast.success({ title: t.tipo === "fibra" ? "Tramo de fibra agregado" : "Tramo de ethernet agregado" }); } });
        return true;
    };
    const colorDeGarita = (g: Garita) => (!referencia ? undefined : (g.administracionId && admPorId[g.administracionId]?.color) || COLOR_SIN_ADMINISTRACION);
    const camsNamed = useMemo(() => (data?.cameras || []).map((c) => ({ ...c, name: (devById as any)[c.deviceId]?.name })), [data, devById]);
    const flow = useFlow(data?.streets || [], camsNamed, liveSocket);
    const animateRef = useRef<((ev: any) => void) | null>(null);
    animateRef.current = flow.animateEvent;
    const clearRef = useRef<(() => void) | null>(null);
    clearRef.current = flow.clearAnims;
    const placedIds = useMemo(() => new Set((data?.cameras || []).map((c) => c.deviceId)), [data]);
    const unplaced = devices.filter((d) => !placedIds.has(d.id));
    const placeFiltered = placeSearch.trim() ? unplaced.filter((d) => (d.name || "").toLowerCase().includes(placeSearch.trim().toLowerCase())) : unplaced;
    const placeCamera = (id: string, ll: LL) => { setData((d) => d ? { ...d, cameras: [...d.cameras.filter((c) => c.deviceId !== id), { deviceId: id, lat: ll[0], lng: ll[1] }] } : d); };

    // Guarda TODO el mapa (API route POST — pasa el proxy sin problema)
    const persistNow = useCallback(async (next: BarrioMapData, okMsg = "Guardado") => {
        const m = mapRef.current;
        const payload: BarrioMapData = { ...next, center: m ? [m.getCenter().lat, m.getCenter().lng] : next.center, zoom: m ? m.getZoom() : next.zoom };
        setData(payload);
        try {
            const r = await fetch("/api/barriomap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
            const j = await r.json().catch(() => ({}));
            if (r.ok && j.ok) toast.success({ title: okMsg });
            else toast.error({ title: "Error al guardar", description: j.error || `HTTP ${r.status}` });
        } catch (e: any) { toast.error({ title: "Error al guardar", description: String(e?.message || e) }); }
    }, []);

    const editLote = useCallback((id: string) => {
        setData((cur) => {
            const l = (cur?.lotes || []).find((x) => x.id === id);
            if (l) setLoteModal({ mode: "edit", id, name: l.name || "", parkingSlotId: l.parkingSlotId || "", points: l.points });
            return cur;
        });
    }, []);
    const abrirLoteDetalle = useCallback((id: string) => {
        if (pared) return; // la ficha del lote pide datos con sesión; en la pared no hay ficha
        const lo = lotesRef.current.find((x: any) => x.id === id);
        if (!lo) return;
        setLoteDetail({ lote: lo, loading: !!lo.parkingSlotId, data: null });
        if (lo.parkingSlotId) {
            getSlotDetail(lo.parkingSlotId)
                .then((d) => setLoteDetail((cur) => cur && cur.lote.id === id ? { ...cur, loading: false, data: d } : cur))
                .catch(() => setLoteDetail((cur) => cur && cur.lote.id === id ? { ...cur, loading: false } : cur));
        }
    }, []);
    const abrirBitacora = useCallback(async (guardName: string) => {
        if (pared) return;
        setBitacora({ guardName, loading: true, entries: [] });
        try {
            const r: any = await getBitacoraPage(0, 40, "", guardName);
            const entries = Array.isArray(r) ? r : (r?.entries || []);
            setBitacora({ guardName, loading: false, entries });
        } catch { setBitacora({ guardName, loading: false, entries: [] }); }
    }, []);
    const onSelectLote = useCallback((id: string) => {
        if (editingRef.current) setSelected({ type: "lote", id });
        else abrirLoteDetalle(id);
    }, [abrirLoteDetalle]);
    const openCtx = useCallback((e: any, type: CtxKind, id: string) => {
        const oe = e.originalEvent || e; oe.preventDefault?.(); oe.stopPropagation?.();
        setCtx({ x: oe.clientX, y: oe.clientY, type, id });
    }, []);
    const onCtxLote = useCallback((e: any, id: string) => openCtx(e, "lote", id), [openCtx]);

    const localizar = useCallback((type: "lote" | "camera", id: string) => {
        setLocated({ type, id });
        if (locateTimer.current) clearTimeout(locateTimer.current);
        locateTimer.current = setTimeout(() => setLocated(null), 6000);
    }, []);

    // Al tocar/detectar una matrícula: resalta el lote del residente y anima la ruta cámara→casa.
    // auto=true (evento LPR en vivo): NO reencuadra el mapa (evita el salto/lag continuo).
    const onPlate = useCallback((ev: any, auto = false) => {
        const plate = (ev?.plateDetected || "").toUpperCase();
        if (!plate) return;
        // Al elegir otra matrícula, borramos el recorrido anterior de inmediato.
        if (rutaTimer.current) clearTimeout(rutaTimer.current);
        setRuta(null);
        clearRef.current?.();
        const dir = (ev?.direction || "").toUpperCase(); // ENTRY (entrada) | EXIT (salida)
        const devId0 = ev?.device?.id || ev?.deviceId;
        const cam0 = devId0 ? camerasRef.current.find((c: any) => c.deviceId === devId0) : null;
        const gate0 = cam0 ? ([cam0.lat, cam0.lng] as LL) : null;
        const slotId = plateMapRef.current[plate];
        // Matrícula desconocida (no es de un residente): igual dibujamos su recorrido de
        // entrada/salida entre la cámara y el interior del barrio, siguiendo las calles.
        if (!slotId) {
            if (gate0) {
                const inner = centerRef.current;
                // Recorrido corto y prolijo desde/hacia la cámara (no sabemos el destino exacto).
                const full = dir === "EXIT"
                    ? routeOnStreets(streetsRef.current, inner, gate0)  // interior → cámara de salida
                    : routeOnStreets(streetsRef.current, gate0, inner); // cámara de entrada → interior
                const path = dir === "EXIT" ? tailPath(full, 260) : headPath(full, 260);
                setRuta({ path, key: Date.now(), dir });
                rutaTimer.current = setTimeout(() => setRuta(null), 9000);
                if (!auto && mapRef.current) { try { mapRef.current.fitBounds(L.latLngBounds(path as any), { padding: [90, 90], maxZoom: 19 }); } catch { } }
            } else {
                animateRef.current?.(ev);
            }
            return;
        }
        const lote = lotesRef.current.find((l: any) => l.parkingSlotId === slotId);
        if (!lote || !lote.points?.length) { animateRef.current?.(ev); return; }
        const house = centroid(lote.points);
        const devId = ev?.device?.id || ev?.deviceId;
        const cam = devId ? camerasRef.current.find((c: any) => c.deviceId === devId) : null;
        const gate = cam ? ([cam.lat, cam.lng] as LL) : null;
        localizar("lote", lote.id);
        if (gate) {
            // ENTRADA: de la cámara de entrada → la casa. SALIDA: de la casa → la cámara de salida.
            const from = dir === "EXIT" ? house : gate;
            const to = dir === "EXIT" ? gate : house;
            const path = routeOnStreets(streetsRef.current, from, to); // sigue las calles
            setRuta({ path, key: Date.now(), dir });
            rutaTimer.current = setTimeout(() => setRuta(null), 9000);
            if (!auto && mapRef.current) { try { mapRef.current.fitBounds(L.latLngBounds(path as any), { padding: [90, 90], maxZoom: 19 }); } catch { } }
        } else if (!auto && mapRef.current) {
            mapRef.current.setView(house, Math.max(mapRef.current.getZoom(), 18));
        }
    }, [localizar]);

    // Resaltado automático: al entrar una matrícula de residente por LPR (si el toggle está activo)
    useEffect(() => {
        if (!liveSocket) return;
        const onEv = (raw: any) => {
            if (!autoRef.current) return;
            if (raw?.accessType !== "PLATE") return;
            const d = (raw?.direction || "").toUpperCase();
            if (d !== "ENTRY" && d !== "EXIT") return; // dibuja tanto entradas como salidas
            const plate = (raw.plateDetected || "").toUpperCase();
            if (!plate || plate === "NO_LEIDA" || plate.startsWith("DOOR_")) return;
            // Throttle: como máximo un recorrido cada 2s (evita recalcular en ráfaga y lag).
            const now = Date.now();
            if (now - autoLastRef.current < 2000) return;
            autoLastRef.current = now;
            // Dibuja el recorrido de TODA matrícula (residente → casa, desconocida → cámara↔interior).
            // auto=true → no reencuadra el mapa.
            onPlate(raw, true);
        };
        liveSocket.on("access_event", onEv);
        return () => liveSocket.off("access_event", onEv);
    }, [liveSocket, onPlate]);

    if (!data) return <div className="h-full w-full flex items-center justify-center text-muted-foreground"><Loader2 className="animate-spin mr-2" size={18} /> Cargando mapa…</div>;

    const lotes = data.lotes || [];
    lotesRef.current = lotes;
    camerasRef.current = data.cameras;
    intrGeomsRef.current = (data as any).intrusions || [];
    streetsRef.current = data.streets;
    centerRef.current = (data.perimeter && data.perimeter.length >= 3) ? centroid(data.perimeter) : (data.center as LL);

    const onMapClick = (ll: LL) => {
        // Mover cámara (menú contextual → editar posición) — funciona aún fuera de edición
        if (movingCam) {
            const next = { ...data, cameras: data.cameras.map((c) => c.deviceId === movingCam ? { ...c, lat: ll[0], lng: ll[1] } : c) };
            setMovingCam(null);
            persistNow(next, "Posición actualizada");
            return;
        }
        if (intrDraw) { setDraftIntr((p) => [...p, ll]); return; }
        if (extendDiv) {
            setData((d) => d ? ({ ...d, divisions: ((d as any).divisions || []).map((x: any) => x.id === extendDiv ? { ...x, points: [...x.points, ll] } : x) }) as any : d);
            return;
        }
        if (!editing) return;
        if (tool === "perimeter") setDraftPerimeter((p) => [...p, ll]);
        else if (tool === "lote") setDraftLote((p) => [...p, ll]);
        else if (tool === "division") setDraftDivision((p) => [...p, ll]);
        else if (tool === "street") setDraftStreet((p) => [...p, ll]);
        else if (tool === "camera") {
            if (!pendingCam) { toast.error({ title: "Elegí una cámara primero" }); return; }
            setData((d) => d ? { ...d, cameras: [...d.cameras.filter((c) => c.deviceId !== pendingCam), { deviceId: pendingCam, lat: ll[0], lng: ll[1] }] } : d);
            setPendingCam(""); setTool("select");
        }
        else if (tool === "garita") { placeGarita(ll); setTool("select"); }
        else if (tool === "caja") {
            setTool("select");
            void infra.ops.crearCaja({ lat: ll[0], lng: ll[1] }).then((r) => { if (r.ok) { setSelInfra({ tipo: "caja", id: r.data.id }); setCajaDrawer(r.data.id); } });
        }
        else if (tool === "fibra" || tool === "ethernet") {
            if (!trazo?.desde) { toast.info({ title: "Tocá primero dónde empieza el tramo", description: "Un poste, una cámara o una caja." }); return; }
            setTrazo({ ...trazo, vertices: [...trazo.vertices, ll] });
        }
        else if (tool === "punto") {
            setTool("select");
            void infra.ops.crearPunto({ lat: ll[0], lng: ll[1] }).then((r) => { if (r.ok) { setSelInfra({ tipo: "punto", id: r.data.id }); setDrawerPunto(r.data.id); } });
        }
    };
    // Garitas / puestos del guardia. Se guardan al instante (no esperan a «Guardar»), como un elemento más del mapa.
    const placeGarita = (ll: LL) => {
        const gs = data.garitas || [];
        const n = Math.max(0, ...gs.map((g) => parseInt(String(g.name).replace(/\D/g, ""), 10) || 0)) + 1;
        persistNow({ ...data, garitas: [...gs, { id: `g_${Date.now()}`, name: `Puesto ${n}`, lat: ll[0], lng: ll[1] }] }, `Puesto ${n} colocado`);
    };
    const removeGarita = (id: string) => persistNow({ ...data, garitas: (data.garitas || []).filter((g) => g.id !== id) }, "Puesto borrado");
    const asignarGarita = (id: string, administracionId: string | null) => {
        const adm = administraciones.find((x) => x.id === administracionId);
        persistNow({ ...data, garitas: (data.garitas || []).map((g) => g.id === id ? { ...g, administracionId } : g) }, adm ? `Puesto de ${adm.nombre}` : "Puesto sin administración");
    };
    // Un puesto con galería no se borra de un clic: el material se va con él y no vuelve (9/12).
    const borrarGarita = async (id: string) => {
        const n = enGaleria.garita[id] || 0;
        if (n) {
            const nombre = (data.garitas || []).find((g) => g.id === id)?.name || "este puesto";
            if (!(await confirmar({ titulo: `¿Borrar ${nombre}?`, descripcion: `Tiene ${n} ${n === 1 ? "archivo" : "archivos"} en su galería. Se ${n === 1 ? "borra" : "borran"} con el puesto y no se ${n === 1 ? "puede" : "pueden"} recuperar.`, accion: "Borrar puesto y galería" }))) return;
            const r = await fetch(`/api/galeria?clase=garita&punto=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
            const j = r ? await r.json().catch(() => null) : null;
            if (!r?.ok || !j?.ok) { toast.error({ title: "No se pudo borrar la galería del puesto", description: j?.error || "El puesto queda como estaba." }); return; }
            setEnGaleria((e) => { const garita = { ...e.garita }; delete garita[id]; return { ...e, garita }; });
        }
        removeGarita(id);
    };
    const moveGarita = (id: string, ll: LL) => persistNow({ ...data, garitas: (data.garitas || []).map((g) => g.id === id ? { ...g, lat: ll[0], lng: ll[1] } : g) }, "Puesto movido");
    const renameGarita = (id: string, name: string) => setData((d) => d ? { ...d, garitas: (d.garitas || []).map((g) => g.id === id ? { ...g, name } : g) } : d);
    // Puntos de instalación (14/12): viven en su tabla. Borrar uno avisa todo lo que se lleva
    // (cámaras, cajas, tramos, fotos) antes de hacerlo; sin nada adentro, se borra de un clic.
    const legadoDe = (id: string): string[] => ((data.puntos || []).find((x) => x.id === id)?.deviceIds || []);
    const idsVivoDe = (id: string): string[] => {
        const propias = (infra.datos?.camaras || []).filter((c) => c.puntoId === id && c.deviceId).sort((a, b) => a.numero - b.numero).map((c) => c.deviceId as string);
        return [...new Set([...propias, ...legadoDe(id)])];
    };
    const borrarPunto = async (id: string) => {
        const q = await infra.ops.queSePierde(id);
        if (!q.ok) { toast.error({ title: "No se pudo borrar el punto", description: q.error }); return; }
        const p = infra.datos?.puntos.find((x) => x.id === id);
        const n = (k: number, uno: string, varios: string) => `${k} ${k === 1 ? uno : varios}`;
        const partes = [
            q.data.camaras && n(q.data.camaras, "cámara", "cámaras"), q.data.cajas && n(q.data.cajas, "caja", "cajas"),
            q.data.enlaces && n(q.data.enlaces, "tramo de cable", "tramos de cable"), q.data.archivos && n(q.data.archivos, "archivo de la galería", "archivos de la galería"),
        ].filter(Boolean) as string[];
        if (partes.length && !(await confirmar({ titulo: `¿Borrar el punto #${p?.n}?`, descripcion: `Se ${partes.length === 1 && partes[0].startsWith("1 ") ? "borra" : "borran"} con él ${partes.join(", ")}. No se puede deshacer.`, accion: "Borrar el punto" }))) return;
        const r = await infra.ops.borrarPunto(id);
        if (!r.ok) return;
        setEnGaleria((e) => { const punto = { ...e.punto }; delete punto[id]; return { ...e, punto }; });
        if (drawerPunto === id) setDrawerPunto(null);
        setSelInfra(null);
        toast.success({ title: `Punto #${p?.n} borrado` });
    };
    const commitPerimeter = () => { if (draftPerimeter.length >= 3) setData((d) => d ? { ...d, perimeter: draftPerimeter } : d); setDraftPerimeter([]); setTool("select"); };
    const commitLote = () => {
        if (draftLote.length >= 3) setLoteModal({ mode: "create", name: "", parkingSlotId: "", points: draftLote });
        setDraftLote([]); setTool("select");
    };
    const commitDivision = () => {
        if (draftDivision.length >= 2) setData((d) => d ? { ...d, divisions: [...((d as any).divisions || []), { id: `d_${Date.now()}`, tipo: divTipo, points: draftDivision }] } as any : d);
        setDraftDivision([]); setTool("select");
    };
    const commitStreet = () => {
        if (draftStreet.length >= 2) setData((d) => d ? { ...d, streets: [...d.streets, { id: `st_${Date.now()}`, name: "", points: draftStreet }] } : d);
        setDraftStreet([]); setTool("select");
    };
    const commitIntr = () => {
        if (!intrDraw) return;
        const min = intrDraw.kind === "zone" ? 3 : 2;
        if (draftIntr.length >= min) {
            const next = { ...data, intrusions: [...((data as any).intrusions || []).filter((x: any) => !(x.deviceId === intrDraw.deviceId && x.kind === intrDraw.kind)), { id: `intr_${Date.now()}`, deviceId: intrDraw.deviceId, kind: intrDraw.kind, points: draftIntr, nvrSig: intrGeomPrev[intrDraw.deviceId] ? sigOf(intrGeomPrev[intrDraw.deviceId], intrDraw.kind) : undefined }] } as any;
            persistNow(next, intrDraw.kind === "zone" ? "Zona de intrusión guardada" : "Cruce de línea guardado");
        }
        setDraftIntr([]); setIntrDraw(null);
    };
    const removeIntr = (id: string) => { const next = { ...data, intrusions: ((data as any).intrusions || []).filter((x: any) => x.id !== id) } as any; persistNow(next, "Eliminado"); };
    const suggestGeom = (deviceId: string, kind: "line" | "zone") => {
        const cam = data.cameras.find((c) => c.deviceId === deviceId);
        if (!cam) { toast.error({ title: "Colocá la cámara en el mapa primero" }); return; }
        const h = (cam as any).rumbo ?? 0;
        let points: LL[];
        if (kind === "line") { const f = destPoint(cam.lat, cam.lng, h, 28); points = [destPoint(f[0], f[1], h + 90, 16), destPoint(f[0], f[1], h - 90, 16)]; }
        else { const a = destPoint(cam.lat, cam.lng, h + 90, 13); const b = destPoint(cam.lat, cam.lng, h - 90, 13); const af = destPoint(a[0], a[1], h, 30); const bf = destPoint(b[0], b[1], h, 30); const a0 = destPoint(a[0], a[1], h, 8); const b0 = destPoint(b[0], b[1], h, 8); points = [a0, af, bf, b0]; }
        const next = { ...data, intrusions: [...((data as any).intrusions || []).filter((x: any) => !(x.deviceId === deviceId && x.kind === kind)), { id: `intr_${Date.now()}`, deviceId, kind, points, nvrSig: intrGeomPrev[deviceId] ? sigOf(intrGeomPrev[deviceId], kind) : undefined }] } as any;
        persistNow(next, "Sugerencia creada — ajustá con Redibujar si hace falta");
    };
    const setGeomCond = (deviceId: string, kind: "line" | "zone", cond: any) => { const next = { ...data, intrusions: ((data as any).intrusions || []).map((x: any) => (x.deviceId === deviceId && x.kind === kind) ? { ...x, cond } : x) } as any; persistNow(next, cond ? "Condición guardada" : "Condición quitada"); };
    const setGeomDir = (deviceId: string, dir: string) => { const next = { ...data, intrusions: ((data as any).intrusions || []).map((x: any) => (x.deviceId === deviceId && x.kind === "line") ? { ...x, dir } : x) } as any; persistNow(next, "Dirección guardada"); };
    const removeDivision = (id: string) => setData((d) => d ? { ...d, divisions: ((d as any).divisions || []).filter((x: any) => x.id !== id) } as any : d);
    // Edición de vértices de una división (tejido/pared/alambrado) ya guardada.
    const setDivPoint = (divId: string, idx: number, ll: LL) => setData((d) => d ? ({ ...d, divisions: ((d as any).divisions || []).map((x: any) => x.id === divId ? { ...x, points: x.points.map((p: LL, i: number) => i === idx ? ll : p) } : x) }) as any : d);
    const removeDivPoint = (divId: string, idx: number) => setData((d) => d ? ({ ...d, divisions: ((d as any).divisions || []).map((x: any) => x.id === divId ? { ...x, points: x.points.length > 2 ? x.points.filter((_: LL, i: number) => i !== idx) : x.points } : x) }) as any : d);
    const removeCamera = (id: string) => setData((d) => d ? { ...d, cameras: d.cameras.filter((c) => c.deviceId !== id) } : d);
    const removeCameraPersist = (id: string) => persistNow({ ...data, cameras: data.cameras.filter((c) => c.deviceId !== id) }, "Cámara quitada del mapa");
    const removeStreet = (id: string) => setData((d) => d ? { ...d, streets: d.streets.filter((s) => s.id !== id) } : d);
    const removeLote = async (id: string) => { const next = { ...data, lotes: (data.lotes || []).filter((l) => l.id !== id) }; await persistNow(next, "Lote eliminado"); };
    const renameStreet = (id: string) => setRenEl({ kind: "calle", id, name: (data.streets.find((s) => s.id === id)?.name) || "" });
    const deleteSelected = () => { if (!selected) return; if (selected.type === "camera") removeCamera(selected.id); else if (selected.type === "street") removeStreet(selected.id); else removeLote(selected.id); setSelected(null); };

    const saveLoteModal = async () => {
        if (!loteModal) return;
        const nm = loteModal.name.trim();
        const psid = loteModal.parkingSlotId || undefined;
        let next: BarrioMapData;
        if (loteModal.mode === "create") {
            next = { ...data, lotes: [...(data.lotes || []), { id: `l_${Date.now()}`, name: nm, points: loteModal.points, parkingSlotId: psid }] };
        } else {
            next = { ...data, lotes: (data.lotes || []).map((l) => l.id === loteModal.id ? { ...l, name: nm, parkingSlotId: psid } : l) };
        }
        setLoteModal(null);
        await persistNow(next, loteModal.mode === "create" ? "Lote creado" : "Lote actualizado");
    };

    const save = async () => {
        setSaving(true);
        await persistNow(data, "Mapa guardado");
        setSaving(false); setEditing(false); setTool("select");
    };

    // Trae la red de calles REAL del barrio desde OpenStreetMap (Overpass) para la vista
    // actual del mapa y la guarda como grafo de ruteo. Reemplaza el dibujo manual de calles.
    const importOsmStreets = async () => {
        const m = mapRef.current; if (!m) return;
        const b = m.getBounds();
        const bbox = `${b.getSouth()},${b.getWest()},${b.getNorth()},${b.getEast()}`;
        const ql = `[out:json][timeout:25];(way["highway"~"^(residential|living_street|service|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|road|track)$"](${bbox}););out geom;`;
        setImportingOsm(true);
        toast.info({ title: "Importando calles…", description: "Consultando OpenStreetMap para esta vista." });
        try {
            // overpass-api.de se satura y tira 502/504 seguido. Se prueban varios espejos hasta que uno conteste.
            const ESPEJOS = [
                "https://overpass-api.de/api/interpreter",
                "https://overpass.kumi.systems/api/interpreter",
                "https://overpass.private.coffee/api/interpreter",
                "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
            ];
            let d: { elements?: unknown[] } | null = null, ultimo = "";
            for (const url of ESPEJOS) {
                try {
                    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: ql });
                    if (!r.ok) { ultimo = `HTTP ${r.status}`; continue; }
                    d = await r.json(); break;
                } catch (err) { ultimo = err instanceof Error ? err.message : String(err); }
            }
            if (!d) throw new Error(`Ningún servidor de OSM respondió (${ultimo})`);
            const streets = (d.elements || [])
                .filter((e: any) => e.type === "way" && Array.isArray(e.geometry) && e.geometry.length >= 2)
                .map((e: any) => ({ id: `osm_${e.id}`, name: e.tags?.name || "", points: e.geometry.map((g: any) => [g.lat, g.lon] as LL) }));
            if (!streets.length) { toast.error({ title: "Sin calles", description: "OSM no devolvió calles en esta vista. Acercá o centrá el barrio y reintentá." }); return; }
            await persistNow({ ...data, streets }, `Calles importadas de OSM (${streets.length})`);
        } catch (e: any) {
            toast.error({ title: "No se pudieron importar", description: String(e?.message || e) });
        } finally { setImportingOsm(false); }
    };

    const acercar = (d: number) => { const m = mapRef.current; if (m) m.setZoom(m.getZoom() + d); };
    const centrar = () => { const m = mapRef.current; if (m) m.setView(data.center, data.zoom); };
    const hasActiveAlert = !!alertCard || Object.keys(intrAlerts).length > 0;
    const eventosHoy = Object.values(intrCounts).reduce((a, b) => a + (b || 0), 0);
    const rightPanelOpen = feedOpen || !!camCustom || placeDrawer || !!intrDrawer;
    const alternarPantalla = () => {
        const el = wrapRef.current; if (!el) return;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
        else el.requestFullscreen?.().catch(() => { });
    };
    const toggleVivo = () => { setOcultas([]); setVivoTodas((v) => !v); };
    // Lleva el mapa a un lote del padrón (posición real) y lo resalta un rato.
    const irAPadron = (p: UbicacionDeLote) => { if (!mapRef.current) return; mapRef.current.setView([p.lat, p.lng], Math.max(mapRef.current.getZoom(), 19)); setPadronLoc(p.id); if (locateTimer.current) clearTimeout(locateTimer.current); locateTimer.current = setTimeout(() => setPadronLoc(null), 4500); };
    const buscar = (raw?: string) => {
        const s = (raw ?? q).trim().toUpperCase(); if (!s || !mapRef.current) return;
        // El padrón (nombres reales importados) va PRIMERO: es lo que el barrio llama por su nombre.
        const pd = padron.find((p) => (p.nombre || "").toUpperCase() === s) || padron.find((p) => (p.nombre || "").toUpperCase().includes(s));
        if (pd) { irAPadron(pd); setBuscando(false); return; }
        const lo = lotes.find((l) => (l.name || "").toUpperCase().includes(s));
        if (lo && lo.points.length) { mapRef.current.setView(centroid(lo.points), Math.max(mapRef.current.getZoom(), 19)); localizar("lote", lo.id); return; }
        const cam = data.cameras.find((c) => (devById[c.deviceId]?.name || "").toUpperCase().includes(s));
        if (cam) { mapRef.current.setView([cam.lat, cam.lng], Math.max(mapRef.current.getZoom(), 18)); localizar("camera", cam.deviceId); return; }
        const st = data.streets.find((x) => (x.name || "").toUpperCase().includes(s));
        if (st && st.points.length) { mapRef.current.setView(st.points[Math.floor(st.points.length / 2)] as any, 18); return; }
        toast.error({ title: "Sin coincidencias", description: "No encontré ese lote, cámara o calle." });
    };
    // Sugerencias en vivo del buscador: padrón + lotes dibujados + cámaras + calles. Máx. 8, para no tapar el mapa.
    // No es un hook a propósito: así puede vivir junto a buscar() (después de los early returns del componente) y,
    // como corta apenas la caja está vacía, no recorre nada en el render común.
    type Sug = { kind: string; id: string; label: string; sub: string; go: () => void };
    const sugerencias: Sug[] = ((): Sug[] => {
        const s = q.trim().toUpperCase(); if (!s) return [];
        const out: Sug[] = [];
        for (const p of padron) { if ((p.nombre || "").toUpperCase().includes(s)) out.push({ kind: "lote", id: `p_${p.id}`, label: p.nombre || "Lote", sub: "Lote", go: () => { irAPadron(p); setBuscando(false); setQ(""); } }); if (out.length >= 8) break; }
        if (out.length < 8) for (const l of lotes) { if ((l.name || "").toUpperCase().includes(s) && l.points.length) { out.push({ kind: "lote", id: `l_${l.id}`, label: l.name || "Lote", sub: "Lote (polígono)", go: () => { mapRef.current?.setView(centroid(l.points), Math.max(mapRef.current.getZoom(), 19)); localizar("lote", l.id); setBuscando(false); setQ(""); } }); if (out.length >= 8) break; } }
        if (out.length < 8) for (const c of data.cameras) { const nm = devById[c.deviceId]?.name || ""; if (nm.toUpperCase().includes(s)) { out.push({ kind: "cam", id: c.deviceId, label: nm || "Cámara", sub: "Cámara", go: () => { mapRef.current?.setView([c.lat, c.lng], Math.max(mapRef.current.getZoom(), 18)); localizar("camera", c.deviceId); setBuscando(false); setQ(""); } }); if (out.length >= 8) break; } }
        if (out.length < 8) for (const x of data.streets) { if ((x.name || "").toUpperCase().includes(s) && x.points.length) { const mid = x.points[Math.floor(x.points.length / 2)]; out.push({ kind: "calle", id: x.id, label: x.name || "Calle", sub: "Calle", go: () => { mapRef.current?.setView(mid, 18); setBuscando(false); setQ(""); } }); if (out.length >= 8) break; } }
        return out;
    })();

    const tools: { id: Tool; icon: any; label: string }[] = [
        { id: "select", icon: MousePointer2, label: "Seleccionar" },
        { id: "lote", icon: LandPlot, label: "Dibujar lote" },
        { id: "division", icon: Fence, label: "Dibujar división (pared/tejido/alambrado)" },
        { id: "perimeter", icon: Hexagon, label: "Dibujar perímetro" },
        { id: "garita", icon: Home, label: "Colocar garita / puesto del guardia" },
        // 14/12: la infraestructura de cámaras. Clic en el mapa crea el punto y abre su edición.
        ...(infra.datos?.puede.editar ? [{ id: "punto" as Tool, icon: MapPinPlus, label: "Agregar punto de instalación (poste o columna)" }] : []),
        ...(infra.datos?.puede.red ? [
            { id: "caja" as Tool, icon: Box, label: "Agregar caja estanca" },
            { id: "fibra" as Tool, icon: Cable, label: "Trazar tramo de fibra: tocá el origen, las esquinas y el destino (Esc cancela)" },
            { id: "ethernet" as Tool, icon: EthernetPort, label: "Trazar tramo de ethernet: tocá el origen, las esquinas y el destino (Esc cancela)" },
        ] : []),
    ];
    const fondos: Base[] = ["Satélite", "Híbrido", "Táctico", "Calles"];
    const capas: { key: keyof typeof show; label: string; Icon: any }[] = [
        { key: "cameras", label: "Cámaras", Icon: CamIco },
        { key: "puntos", label: "Puntos de instalación", Icon: CamIco },
        ...(infra.datos?.puede.red ? [{ key: "red" as const, label: "Red: cajas y tramos", Icon: Cable }] : []),
        { key: "intrusion", label: "Cruces / Zonas", Icon: ShieldAlert },
        { key: "fov", label: "Campo de visión", Icon: Eye },
        { key: "lotes", label: "Lotes (polígonos)", Icon: LoteIco },
        { key: "loteNames", label: "Nombres de lotes", Icon: TypeIco },
        /* Los lotes del padrón en su ubicación (25/11). La capa «Ubicación del censo» se retiró el 30/11. */
        { key: "ubicLotes", label: "Lotes del padrón", Icon: TypeIco },
        { key: "divisions", label: "Divisiones", Icon: Fence },
        { key: "perimeter", label: "Perímetro", Icon: PerimIco },
        { key: "guards", label: "Guardias", Icon: GuardIco },
        { key: "garitas", label: "Puestos", Icon: Home },
        { key: "names", label: "Nombres", Icon: TypeIco },
    ];
    /** Cuántos filtros están prendidos (para el badge del botón «Filtros»). */
    const capasOn = capas.filter((c) => show[c.key]).length;
    const gbtn = "h-9 w-9 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-white/10 transition-colors disabled:opacity-30";
    // Barra al estilo de la de Monitor CCTV: una sola cápsula de vidrio con botones redondos, el activo
    // en tinta plena (como las píldoras del monitor), y un solo azul de acción (DESIGN.md).
    const VIDRIO = "border border-foreground/10 bg-popover/85 backdrop-blur-xl shadow-[var(--sombra-flotante)]";
    const pill = "h-9 w-9 grid place-items-center rounded-full text-foreground/70 hover:text-foreground hover:bg-foreground/10 transition-colors disabled:opacity-30 shrink-0";
    const pillOn = "bg-foreground text-background hover:bg-foreground hover:text-background";
    const corte = "mx-0.5 h-5 w-px bg-foreground/15 shrink-0";
    const primario = "h-9 px-3.5 flex items-center gap-1.5 rounded-full text-xs font-bold text-white bg-[var(--accion)] hover:brightness-110 transition-[filter] shrink-0";
    /** El interruptor de los menús (capas, más): prendido en el azul de acción. */
    const sw = (on: boolean) => (
        <span className={cn("relative inline-flex h-4 w-7 items-center rounded-full transition-colors shrink-0", on ? "bg-[var(--accion)]" : "bg-muted-foreground/25")}>
            <span className={cn("inline-block h-3 w-3 rounded-full bg-white transition-transform", on ? "translate-x-3.5" : "translate-x-0.5")} />
        </span>
    );
    const locatedLoteId = located?.type === "lote" ? located.id : null;

    return (
        <TooltipProvider delayDuration={150}>
            <style>{`
                .cam-live-popup .leaflet-popup-content-wrapper{background:transparent;box-shadow:none;padding:0;border:0}
                .cam-live-popup .leaflet-popup-content{margin:0}
                .cam-live-popup .leaflet-popup-tip{display:none}
                .cam-live-popup a.leaflet-popup-close-button{color:#fff;top:4px;right:6px}
                .cam-name-tip{background:rgba(17,17,17,.85);color:#fff;border:0;box-shadow:none;font-size:10px;font-weight:700;padding:1px 6px;border-radius:6px}
                .cam-name-tip:before{display:none}
                .lote-tip{background:rgba(168,85,247,.92);color:#fff;border:0;box-shadow:none;font-size:10px;font-weight:800;padding:1px 6px;border-radius:6px}
                .lote-tip:before{display:none}
                /* Etiqueta de lote como tooltip permanente (estable en zoom, sin jitter). */
                .lote-lbl{background:rgba(168,85,247,.92);color:#fff;border:0;box-shadow:0 1px 3px rgba(0,0,0,.45);font-size:10px;font-weight:800;line-height:1;padding:2px 6px;border-radius:6px;white-space:nowrap}
                .lote-lbl:before{display:none !important}
                .lote-lbl span{cursor:pointer;display:inline-block}
                .lote-lbl.ok{background:rgba(34,197,94,.92)}
                .lote-lbl.na{background:rgba(168,85,247,.92)}
                .lote-lbl.sel{outline:2px solid #f59e0b;outline-offset:1px}
                @keyframes loteLblBlink{0%,100%{box-shadow:0 0 0 0 rgba(245,158,11,.6)}50%{box-shadow:0 0 0 8px rgba(245,158,11,0)}}
                .lote-lbl.loc{background:#f59e0b;animation:loteLblBlink 0.9s ease-in-out infinite}
                @keyframes loteBlink{0%,100%{stroke-opacity:1;fill-opacity:.15;stroke-width:2}50%{stroke-opacity:.25;fill-opacity:.5;stroke-width:5}}
                .lote-blink{stroke:#f59e0b !important;fill:#f59e0b !important;animation:loteBlink 0.9s ease-in-out infinite}
                @keyframes rutaDash{to{stroke-dashoffset:-34}}
                .ruta-anim{animation:rutaDash 0.9s linear 1.15s infinite}
                /* La línea se dibuja de inicio a fin (reveal por stroke-dashoffset). */
                @keyframes rutaDraw{from{stroke-dashoffset:6000}to{stroke-dashoffset:0}}
                .ruta-draw{stroke-dasharray:6000 !important;stroke-dashoffset:6000;animation:rutaDraw 1.15s cubic-bezier(.4,0,.2,1) forwards}
                .cam-locate .cam-glyph{animation:loteBlink 0.9s ease-in-out infinite}
                .map-tactico .leaflet-tile-pane{filter:grayscale(.65) contrast(1.05) brightness(.72)}
                /* Arrastre premium: la cámara/garita movible muestra la mano de «agarrar», y al tomarla «agarrando». */
                .leaflet-marker-draggable{cursor:grab}
                .leaflet-marker-draggable:active{cursor:grabbing}
                .leaflet-dragging .leaflet-marker-draggable{cursor:grabbing}
                .leaflet-drag-target{filter:drop-shadow(0 8px 14px rgba(0,0,0,.5));transition:filter .12s ease}
                /* Lote del padrón que el buscador acaba de ubicar: late unos segundos para que el ojo lo encuentre. */
                @keyframes loteUbicPulse{0%,100%{opacity:1}50%{opacity:.35}}
                .lote-ubic-on{animation:loteUbicPulse .8s ease-in-out infinite}
                /* Cursor flecha (no manito) mientras se dibuja en el mapa */
                .map-draw .leaflet-grab,.map-draw.leaflet-dragging .leaflet-grab{cursor:default !important}
                .map-draw .leaflet-container{cursor:default !important}
                .omni-reticula{position:absolute;inset:0;pointer-events:none;z-index:400;background-image:linear-gradient(rgba(255,255,255,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.04) 1px,transparent 1px);background-size:44px 44px}
                .omni-vineta{position:absolute;inset:0;pointer-events:none;z-index:400;box-shadow:inset 0 0 200px 40px rgba(0,0,0,.55)}
                .intr-pulse{position:absolute;left:-7px;top:-7px;width:14px;height:14px;border-radius:50%;background:#ef4444;box-shadow:0 0 0 0 rgba(239,68,68,.75);animation:intrPulse 1.1s ease-out infinite}
                @keyframes intrPulse{0%{box-shadow:0 0 0 0 rgba(239,68,68,.75)}70%{box-shadow:0 0 0 30px rgba(239,68,68,0)}100%{box-shadow:0 0 0 0 rgba(239,68,68,0)}}
                @keyframes intrBanner{0%,100%{opacity:1}50%{opacity:.62}}
                @keyframes intrGeomBlink{0%,100%{opacity:1}50%{opacity:.3}}
                .intr-geom-blink{animation:intrGeomBlink 0.8s ease-in-out infinite}
                .intr-alert-tip{background:#dc2626;color:#fff;border:0;font-weight:800;font-size:10px;line-height:1;padding:3px 7px;border-radius:7px;box-shadow:0 2px 8px rgba(0,0,0,.5);animation:intrGeomBlink 0.9s ease-in-out infinite;white-space:nowrap}
                .intr-alert-tip:before{display:none !important}
                /* Mapa que respira: latido suave de camaras en reposo */
                .cam-breath{position:absolute;left:50%;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:rgba(34,197,94,.5);opacity:0;pointer-events:none;z-index:0}
                .map-armed .cam-breath{animation:camBreath 2.8s ease-in-out infinite}
                .map-alerting .cam-breath{animation:none;opacity:0}
                @keyframes camBreath{0%{transform:scale(.5);opacity:0}45%{opacity:.5}100%{transform:scale(2.6);opacity:0}}
                .perim-breath{animation:perimBreath 3.4s ease-in-out infinite}
                @keyframes perimBreath{0%,100%{stroke-opacity:.45}50%{stroke-opacity:1}}
                .map-alerting .perim-breath{animation:perimAlert 0.9s ease-in-out infinite}
                @keyframes perimAlert{0%,100%{stroke-opacity:.5;stroke:#22c55e}50%{stroke-opacity:1;stroke:#ef4444}}
                .hud-breathe{animation:hudBreathe 2.8s ease-in-out infinite}
                @keyframes hudBreathe{0%,100%{transform:scale(1);opacity:.55}50%{transform:scale(1.9);opacity:0}}
                .omni-alert-veil{position:absolute;inset:0;pointer-events:none;z-index:401;box-shadow:inset 0 0 220px 60px rgba(220,38,38,.36);animation:veilBreathe 1.4s ease-in-out infinite}
                @keyframes veilBreathe{0%,100%{opacity:.5}50%{opacity:1}}
            `}</style>
            <div ref={wrapRef} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData("text/camId"); if (!id || !mapRef.current) return; e.preventDefault(); try { const ll = (mapRef.current as any).mouseEventToLatLng(e.nativeEvent); setEditing(true); placeCamera(id, [ll.lat, ll.lng]); } catch { } }} className={cn("relative h-full w-full bg-black", base === "Táctico" && "map-tactico", ((editing && tool !== "select") || movingCam || extendDiv || intrDraw) && "map-draw", !editing && show.cameras && "map-armed", hasActiveAlert && "map-alerting")}>
                <MapContainer center={data.center} zoom={data.zoom} className="h-full w-full z-0" zoomControl={false} scrollWheelZoom>
                    <MapRefGrabber onMap={(m) => (mapRef.current = m)} />
                    <ViewPersist />
                    <ZoomTracker onZoom={setZoom} />
                    <BoundsTracker onBounds={setMapBounds} />
                    {/* Los rastreadores GPS: se dibujan solos donde estén, aunque sea lejos del barrio. */}
                    {gpsOn !== false && <CapaGps />}
                    {(movingCam || extendDiv || intrDraw || (editing && tool !== "select")) && <ClickHandler onClick={onMapClick} />}
                    <MapCtxMenu onCtx={(oe, ll) => setCtx({ x: oe.clientX, y: oe.clientY, type: "map", id: "", ll })} />

                    {(base === "Satélite" || base === "Híbrido") && (
                        <TileLayer key="esri" attribution="&copy; Esri" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" maxNativeZoom={19} maxZoom={21} />
                    )}
                    {/* Híbrido = satélite + etiquetas de Esri (calles, lugares, límites), como el híbrido de Google.
                        Son teselas transparentes que se montan ENCIMA de la imagen. Van en dos capas: lugares/límites
                        y transporte (donde viven los nombres de calle). En un barrio privado las calles internas pueden
                        no tener nombre en el dato de Esri; para esas queda la herramienta de trazar y nombrar calles. */}
                    {base === "Híbrido" && (<>
                        <TileLayer key="esri-ref" attribution="&copy; Esri" url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}" maxNativeZoom={19} maxZoom={21} zIndex={350} />
                        <TileLayer key="esri-tr" attribution="&copy; Esri" url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}" maxNativeZoom={19} maxZoom={21} zIndex={351} />
                    </>)}
                    {(base === "Calles" || base === "Táctico") && (
                        <TileLayer key="osm" attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxNativeZoom={19} maxZoom={21} />
                    )}

                    {show.perimeter && data.perimeter.length >= 3 && <Polygon positions={data.perimeter} pathOptions={{ color: "#22c55e", weight: 2, fillOpacity: 0.08, className: "perim-breath" }} />}
                    {draftPerimeter.length > 0 && <Polyline positions={draftPerimeter} pathOptions={{ color: "#22c55e", weight: 2, dashArray: "6 6" }} />}

                    {modo === "panel" && show.ubicLotes && <CapaUbicacionLotes lotes={padron} zoom={zoom} bounds={mapBounds} locatedId={padronLoc} onCtx={(e, id) => openCtx(e, "lotep", id)} />}
                    {(show.lotes || show.loteNames) && (
                        <LotesLayer lotes={lotes} selectedId={selected?.type === "lote" ? selected.id : null} showNames={show.loteNames} showPolys={show.lotes} zoom={zoom} bounds={mapBounds}
                            locatedId={locatedLoteId} onSelect={onSelectLote} onEdit={editLote} onCtx={onCtxLote} />
                    )}
                    {draftLote.length > 0 && <Polygon positions={draftLote} pathOptions={{ color: "#a855f7", weight: 2, dashArray: "6 6", fillOpacity: 0.1 }} />}

                    {/* Calles: son la red de ruteo (OSM). NO se dibujan en la vista normal;
                        solo se muestran tenues al editar, como referencia del grafo por donde
                        se calculan las rutas de las matrículas. */}
                    {editing && data.streets.map((s) => (
                        <Polyline key={s.id} positions={s.points}
                            pathOptions={{ color: selected?.id === s.id ? "#f59e0b" : "#38bdf8", weight: selected?.id === s.id ? 5 : 2, opacity: selected?.id === s.id ? 0.9 : 0.45, dashArray: selected?.id === s.id ? undefined : "3 7" }}
                            eventHandlers={{
                                click: () => tool === "select" && setSelected({ type: "street", id: s.id }),
                                contextmenu: (e) => openCtx(e, "street", s.id),
                            }}>
                        </Polyline>
                    ))}

                    {/* Nombre de cada calle escrito SOBRE la línea y rotado (como Google), visible siempre.
                        OSM parte una calle en muchos tramos con el MISMO nombre; si se rotulara cada tramo, el
                        nombre se repetiría y quedaba amontonado (6/12, Nico: «parece poco profesional»). Por eso se
                        rotula UNA vez por nombre, en el tramo de mayor extensión. */}
                    {/* Van en su propio plano, DEBAJO de los marcadores (9/12, Nico: «las calles quedan superpuestas
                        a los elementos posicionados»). Antes iban en el plano de los marcadores con 340 de ventaja:
                        ahí el orden lo da la altura en pantalla, así que un nombre de calle tapaba a cualquier
                        garita o cámara que tuviera hasta 340 px más abajo. Quedan sobre las líneas (400) y bajo
                        todo lo que se posiciona (600). */}
                    <Pane name="rotulos-de-calle" style={{ zIndex: 450, pointerEvents: "none" }}>
                    {show.names && zoom >= 16 && (() => {
                        const ext2 = (s: { points: LL[] }) => { const a = s.points[0], b = s.points[s.points.length - 1]; const dx = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180); const dy = b[0] - a[0]; return dx * dx + dy * dy; };
                        const mejor = new Map<string, typeof data.streets[number]>();
                        for (const s of data.streets) { if (!s.name || s.points.length < 2) continue; const p = mejor.get(s.name); if (!p || ext2(s) > ext2(p)) mejor.set(s.name, s); }
                        return [...mejor.values()].filter((s) => !mapBounds || s.points.some((p) => mapBounds.contains(p))).map((s) => {
                            const i = Math.max(1, Math.floor(s.points.length / 2));
                            const a = s.points[i - 1], b = s.points[Math.min(s.points.length - 1, i)];
                            let rot = bearingOf(a, b) - 90; if (rot > 90) rot -= 180; if (rot < -90) rot += 180;
                            const mid: LL = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
                            return <Marker key={`stlbl_${s.name}`} position={mid} interactive={false}
                                icon={L.divIcon({ className: "bg-transparent border-0", html: calleLabelHtml(s.name!, rot), iconSize: [0, 0], iconAnchor: [0, 0] })} />;
                        });
                    })()}
                    </Pane>

                    {/* Divisiones (pared / tejido / alambrado) */}
                    {show.divisions && ((data as any).divisions || []).map((dv: any) => {
                        const st = DIV_STYLE[(dv.tipo as DivTipo)] || DIV_STYLE.pared;
                        const color = dv.color || st.color; const weight = dv.weight || st.weight;
                        return (
                            <Polyline key={`${dv.id}_${color}_${weight}_${dv.points.length}`} positions={dv.points}
                                pathOptions={{ color, weight, dashArray: st.dashArray, opacity: 0.95, lineCap: "round" }}
                                eventHandlers={{ contextmenu: (e) => openCtx(e, "division", dv.id) }}>
                                {show.names && <LTooltip sticky className="cam-name-tip">{st.label}</LTooltip>}
                            </Polyline>
                        );
                    })}
                    {/* Manijas para editar los vértices de una división guardada. */}
                    {editDivPts && (((data as any).divisions || []).find((x: any) => x.id === editDivPts)?.points || []).map((p: LL, i: number) => (
                        <Marker key={`dvp_${editDivPts}_${i}`} position={p} draggable icon={vertexIcon}
                            eventHandlers={{
                                drag: (e: any) => { const ll = e.target.getLatLng(); setDivPoint(editDivPts, i, [ll.lat, ll.lng]); },
                                contextmenu: (e: any) => { e.originalEvent?.preventDefault?.(); e.originalEvent?.stopPropagation?.(); removeDivPoint(editDivPts, i); },
                            }} />
                    ))}
                    {draftDivision.length > 0 && <Polyline positions={draftDivision} pathOptions={{ color: DIV_STYLE[divTipo].color, weight: DIV_STYLE[divTipo].weight, dashArray: DIV_STYLE[divTipo].dashArray || "4 4", opacity: 0.8 }} />}
                    {draftStreet.length > 0 && <Polyline positions={draftStreet} pathOptions={{ color: "#38bdf8", weight: 4, dashArray: "6 6", opacity: 0.85, lineCap: "round" }} />}
                    {/* Campo de visión: siempre si el toggle está puesto, y además el de la cámara seleccionada,
                        para ver hacia dónde apunta al tocarla (6/12). Usa el color de la cámara. */}
                    {data.cameras.filter((c) => !enPoste.has(c.deviceId)).map((c) => {
                        const sel = selected?.type === "camera" && selected.id === c.deviceId;
                        if (!show.fov && !sel) return null;
                        const h = apuntar.rumboDe(c.deviceId, c.rumbo);
                        if (h == null) return null;
                        const r = 42, a = 26;
                        const pL = destPoint(c.lat, c.lng, h - a, r), pM = destPoint(c.lat, c.lng, h, r), pR = destPoint(c.lat, c.lng, h + a, r);
                        const col = c.color || "#38bdf8";
                        return <Polygon key={`fov_${c.deviceId}`} positions={[[c.lat, c.lng], pL, pM, pR]} pathOptions={{ color: col, weight: sel ? 1.5 : 1, opacity: sel ? 0.6 : 0.35, fillColor: col, fillOpacity: sel ? 0.14 : 0.07 }} interactive={false} />;
                    })}
                    {/* Tirador para APUNTAR arrastrando: aparece en la cámara seleccionada en edición. Se arrastra
                        alrededor y la cámara gira hacia ahí. La posición del tirador cuelga del rumbo (no de la vista
                        previa), para que el arrastre no pelee con el re-render. */}
                    {editing && selected?.type === "camera" && (() => {
                        const c = data.cameras.find((x) => x.deviceId === selected.id); if (!c) return null;
                        const h = c.rumbo ?? 0;
                        const col = c.color || "#38bdf8";
                        const tip = destPoint(c.lat, c.lng, h, 46);
                        return <>
                            <Polyline positions={[[c.lat, c.lng], tip]} pathOptions={{ color: col, weight: 1.5, opacity: 0.5, dashArray: "4 5" }} interactive={false} />
                            <Marker key={`aim_${c.deviceId}`} position={tip} draggable zIndexOffset={1200}
                                icon={L.divIcon({ className: "bg-transparent border-0", html: `<div style="width:16px;height:16px;border-radius:50%;background:${col};border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,.5);cursor:grab"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] })}
                                eventHandlers={{
                                    drag: (e) => { const ll = (e.target as L.Marker).getLatLng(); apuntar.mover(c.deviceId, [c.lat, c.lng], [ll.lat, ll.lng]); },
                                    dragend: (e) => { const ll = (e.target as L.Marker).getLatLng(); const deg = apuntar.soltar([c.lat, c.lng], [ll.lat, ll.lng]); persistNow({ ...data, cameras: data.cameras.map((x) => x.deviceId === c.deviceId ? { ...x, rumbo: deg } : x) }, "Cámara apuntada"); },
                                }} />
                        </>;
                    })()}
                    {show.intrusion && ((data as any).intrusions || []).map((g: any) => {
                        const active = !!intrAlerts[g.deviceId];
                        const armed = isArmedNow(g.cond);
                        const baseCol = g.kind === "zone" ? "#f59e0b" : "#3b82f6";
                        const col = active ? "#ef4444" : armed ? baseCol : "#64748b";
                        const cls = active ? "intr-geom-blink" : undefined;
                        const handlers = { contextmenu: (e: any) => openCtx(e, "intr", g.id), click: () => { const a = intrAlerts[g.deviceId]; if (a) setAlertCard({ deviceId: g.deviceId, ms: a.ms || a.ts, id: a.id, type: a.type, label: a.label, name: a.name }); } };
                        const tip = active ? <LTooltip permanent direction="top" className="intr-alert-tip">⚠ {g.kind === "zone" ? "Intrusión" : "Cruce"} · tocÃ¡ para aceptar</LTooltip> : null;
                        return g.kind === "zone"
                            ? <Polygon key={g.id} positions={g.points} pathOptions={{ color: col, weight: active ? 4 : armed ? 2.5 : 2, opacity: active || armed ? 0.95 : 0.6, fillColor: col, fillOpacity: active ? 0.3 : armed ? 0.12 : 0.045, dashArray: active || armed ? undefined : "6 8", className: cls }} eventHandlers={handlers}>{tip}</Polygon>
                            : <Polyline key={g.id} positions={g.points} pathOptions={{ color: col, weight: active ? 7 : armed ? 3.5 : 2.5, opacity: active ? 0.98 : armed ? 0.95 : 0.6, lineCap: "round", dashArray: active || armed ? undefined : "6 8", className: cls }} eventHandlers={handlers}>{tip}</Polyline>;
                    })}
                    {show.intrusion && ((data as any).intrusions || []).map((g: any) => { if (g.kind !== "line" || !g.points || g.points.length < 2) return null; const dir = g.dir || "both"; if (dir === "none") return null; const a = g.points[0], b = g.points[1]; const mid: LL = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; const lb = bearingOf(a, b); const active = !!intrAlerts[g.deviceId]; const col = active ? "#ef4444" : (isArmedNow(g.cond) ? "#3b82f6" : "#64748b"); const deg = dir === "rev" ? lb - 90 : lb + 90; return <Marker key={`dir_${g.id}`} position={mid} icon={dirArrowIcon(deg, dir === "both", col)} interactive={false} zIndexOffset={450} />; })}
                    {show.intrusion && ((data as any).intrusions || []).map((g: any) => { const n = intrCounts[g.deviceId] || 0; if (!n || !g.points?.length) return null; return <Marker key={`cnt_${g.id}`} position={g.points[0]} icon={countBadgeIcon(n)} interactive={false} zIndexOffset={500} />; })}
                    {show.intrusion && ((data as any).intrusions || []).map((g: any) => { if (!g.points?.length || !g.cond || isArmedNow(g.cond) || !!intrAlerts[g.deviceId]) return null; const pos = g.kind === "zone" ? centroid(g.points) : g.points[0]; return <Marker key={`zzz_${g.id}`} position={pos} icon={sleepIcon(g.cond)} interactive={false} zIndexOffset={470} />; })}
                    {draftIntr.length > 0 && (intrDraw?.kind === "zone"
                        ? <Polygon positions={draftIntr} pathOptions={{ color: "#3b82f6", weight: 2, dashArray: "6 6", fillOpacity: 0.08 }} />
                        : <Polyline positions={draftIntr} pathOptions={{ color: "#3b82f6", weight: 3, dashArray: "6 6", lineCap: "round" }} />)}

                    {show.guards && guards.map((g) => (
                        <Marker key={"g" + g.id} position={[g.lat, g.lng]}
                            icon={L.divIcon({ className: "bg-transparent border-0", html: guardIconHtml(g.guardName || g.name || "Guardia", g.heading), iconSize: [60, 52], iconAnchor: [30, 44] })}
                            eventHandlers={{ contextmenu: (e) => openCtx(e, "guard", String(g.id)) }}>
                            <Popup>
                                <div style={{ minWidth: 140 }}>
                                    <b>{g.guardName || "Guardia"}</b><br />
                                    <span style={{ fontSize: 11, opacity: .7 }}>{g.deviceInfo || "Tablet"} · hace {Math.max(0, Math.round((Date.now() - (g.ts || Date.now())) / 1000))}s</span>
                                    {g.accuracy ? <><br /><span style={{ fontSize: 10, opacity: .5 }}>±{Math.round(g.accuracy)}m</span></> : null}
                                    {(g.battery != null || g.signal != null || g.heading != null || g.steps != null) && (
                                        <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: 6, fontSize: 10, fontWeight: 700 }}>
                                            {g.battery != null && <span style={{ padding: "2px 6px", borderRadius: 6, background: g.battery <= 20 ? "#fee2e2" : "#dcfce7", color: g.battery <= 20 ? "#dc2626" : "#16a34a" }}>🔋 {g.battery}%{g.charging ? "⚡" : ""}</span>}
                                            {g.signal != null && g.signal >= 0 && <span style={{ padding: "2px 6px", borderRadius: 6, background: "#e0e7ff", color: "#4338ca" }}>📶 {g.signal}/4</span>}
                                            {g.heading != null && <span style={{ padding: "2px 6px", borderRadius: 6, background: "#f1f5f9", color: "#475569" }}>🧭 {Math.round(g.heading)}°</span>}
                                            {g.steps != null && g.steps > 0 && <span style={{ padding: "2px 6px", borderRadius: 6, background: "#f1f5f9", color: "#475569" }}>👣 {g.steps}</span>}
                                        </div>
                                    )}
                                </div>
                            </Popup>
                        </Marker>
                    ))}

                    {show.puntos && infra.datos && (
                        <CapaPuntos datos={infra.datos} admPorId={admPorId} enVista={(ll) => !mapBounds || mapBounds.contains(ll)} visible={visibleAdm} destacadas={destacadas}
                            editando={editing} herramientaSeleccion={tool === "select"} mostrarConos={show.fov} resaltada={resaltadaViva}
                            seleccion={selInfra} rumboDe={apuntar.rumboDe}
                            alMoverPunto={(id, ll) => void infra.ops.moverPunto(id, ll[0], ll[1])}
                            alApuntar={(id, poste, v) => apuntar.mover(id, poste, v)}
                            alSoltarApunte={(id, poste, v) => { const deg = apuntar.soltar(poste, v); void infra.ops.orientar(id, deg); }}
                            alElegir={(sel) => {
                                if (tocarExtremo(sel)) return;
                                setSelInfra(sel);
                                // Con el cajón abierto, tocar una cámara de otro poste lleva el cajón a ese poste.
                                if (drawerPunto && sel?.tipo === "camara") { const c = infra.datos?.camaras.find((x) => x.id === sel.id); if (c) setDrawerPunto(c.puntoId); }
                                if (drawerPunto && sel?.tipo === "punto") setDrawerPunto(sel.id);
                            }}
                            alMenu={(e, tipo, id) => openCtx(e, tipo === "punto" ? "punto" : "camInst", id)} />
                    )}
                    {show.red && infra.datos?.red && (
                        <CapaRed datos={infra.datos} admPorId={admPorId} visible={visibleAdm} enVista={(ll) => !mapBounds || mapBounds.contains(ll)}
                            editando={editing} herramientaSeleccion={tool === "select"} seleccion={selInfra} resaltados={recorridoVis?.set ?? null}
                            alElegir={(sel) => { if (tocarExtremo(sel)) return; setSelInfra(sel); }}
                            alMenu={(e, tipo, id) => openCtx(e, tipo, id)}
                            alMoverCaja={(id, ll) => void infra.ops.moverCaja(id, ll[0], ll[1])}
                            alMoverVertices={(id, v) => void infra.ops.editarEnlaceVertices(id, v)} />
                    )}
                    {/* El tramo que se está trazando: del origen por las esquinas tocadas. */}
                    {trazo?.desde && infra.datos && (() => {
                        const o = posicionDe(infra.datos, trazo.desde.tipo, trazo.desde.id); if (!o) return null;
                        return <Polyline positions={[o, ...trazo.vertices]} interactive={false} pathOptions={{ color: "#60a5fa", weight: trazo.tipo === "fibra" ? 3.5 : 2, dashArray: trazo.tipo === "fibra" ? "2 6" : "6 5", opacity: 0.95 }} />;
                    })()}

                    {show.garitas && (data.garitas || []).filter((g) => !mapBounds || mapBounds.contains([g.lat, g.lng] as LL)).map((g: Garita) => (
                        <Marker key={g.id} position={[g.lat, g.lng]} draggable={editing && tool === "select"}
                            opacity={resaltadaViva && (g.administracionId && admPorId[g.administracionId] ? g.administracionId : "sin") !== resaltadaViva ? 0.3 : 1}
                            icon={L.divIcon({ className: "bg-transparent border-0", html: garitaIconHtml(g.name || "Puesto", colorDeGarita(g), (g.administracionId && admPorId[g.administracionId]?.sigla) || ""), iconSize: [90, 48], iconAnchor: [45, 44] })}
                            eventHandlers={{ contextmenu: (e) => openCtx(e, "garita", g.id), dragend: (e) => { const ll = (e.target as L.Marker).getLatLng(); moveGarita(g.id, [ll.lat, ll.lng]); } }}>
                            {editing && (
                                <Popup>
                                    <div className="p-1 w-[180px]">
                                        <label className="block text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-1">Nombre del puesto</label>
                                        <input defaultValue={g.name} onChange={(e) => renameGarita(g.id, e.target.value)} onBlur={() => persistNow(data, "Puesto renombrado")}
                                            className="w-full h-8 px-2 rounded-lg border border-border bg-background text-sm font-semibold outline-none focus:ring-2 focus:ring-[var(--accion)]" placeholder="Puesto 1, Delta…" />
                                        <p className="mt-1.5 text-[10.5px] text-muted-foreground">Arrastrá la garita para moverla. Clic derecho para borrarla.</p>
                                    </div>
                                </Popup>
                            )}
                        </Marker>
                    ))}

                    {show.cameras && data.cameras.filter((c) => !enPoste.has(c.deviceId) && (!mapBounds || mapBounds.contains([c.lat, c.lng] as any))).map((c) => (
                        <Marker key={`${c.deviceId}_${(c as any).rumbo ?? "n"}_${(c as any).size ?? 30}_${(c as any).color ?? "d"}`} position={[c.lat, c.lng]}
                            draggable={editing && tool === "select"}
                            icon={camIconDe({ rumbo: (c as any).rumbo, size: (c as any).size, color: (c as any).color }, located?.type === "camera" && located.id === c.deviceId ? "cam-locate" : "")}
                            eventHandlers={{
                                click: () => { if (editing && tool === "select") setSelected({ type: "camera", id: c.deviceId }); },
                                contextmenu: (e) => openCtx(e, "camera", c.deviceId),
                                // Arrastre directo: se agarra la cámara y se suelta donde va. Persiste al soltar (6/12, Nico:
                                // «drag and drop, soltarlas fácilmente»). El flujo viejo (clic derecho → editar posición) sigue sirviendo.
                                dragstart: () => setSelected({ type: "camera", id: c.deviceId }),
                                dragend: (e) => { const ll = (e.target as L.Marker).getLatLng(); persistNow({ ...data, cameras: data.cameras.map((x) => x.deviceId === c.deviceId ? { ...x, lat: ll.lat, lng: ll.lng } : x) }, "Posición de la cámara actualizada"); },
                                popupopen: () => setOpenCamPopup(c.deviceId),
                                popupclose: () => setOpenCamPopup((v) => v === c.deviceId ? null : v),
                            }}>
                            {/* El nombre de la cámara (largo: "Cremona hacia puesto 4 - c15") se muestra al pasar el
                                mouse o en la seleccionada, no fijo sobre todas: fijos se pisaban entre sí y con los
                                nombres de calle (6/12). */}
                            {(selected?.type === "camera" && selected.id === c.deviceId)
                                ? <LTooltip permanent direction="top" offset={[0, -14]} className="cam-name-tip">{devById[c.deviceId]?.name || "Cámara"}</LTooltip>
                                : <LTooltip direction="top" offset={[0, -14]} className="cam-name-tip">{devById[c.deviceId]?.name || "Cámara"}</LTooltip>}
                            {!editing && !movingCam && (
                                <Popup className="cam-live-popup" maxWidth={280} minWidth={260}>
                                    <div className="rounded-lg overflow-hidden">
                                        {/* El video se monta solo cuando este popup está abierto (evita 12 streams a la vez). */}
                                        {openCamPopup === c.deviceId
                                            ? <LiveMp4 deviceId={c.deviceId} className="block w-[260px] h-[150px] object-cover bg-black" />
                                            : <div className="w-[260px] h-[150px] bg-black" />}
                                        <div className="px-2 py-1 bg-black/80 text-white text-[11px] font-bold flex items-center gap-1.5"><Radio size={11} className="text-red-400" /> {devById[c.deviceId]?.name || "Cámara"}</div>
                                    </div>
                                </Popup>
                            )}
                        </Marker>
                    ))}
                    {/* Alerta de intrusión: halo rojo pulsante sobre la cámara que se activó */}
                    {Object.keys(intrAlerts).map((devId) => { const cam = data.cameras.find((c) => c.deviceId === devId); if (!cam) return null; return <Marker key={`intr_${devId}`} position={[cam.lat, cam.lng]} icon={intrPulseIcon} interactive={false} zIndexOffset={2000} />; })}
                    {/* Ficha del evento anclada sobre la cámara (overlay HTML por proyección, sin popup) */}
                    {alertCard && (() => { const cam = data.cameras.find((c) => c.deviceId === alertCard.deviceId); if (!cam) return null; return (
                        <IntrAlertBubble key={`alert_${alertCard.deviceId}`} card={alertCard} camList={intrCamList} cam={cam} onAck={ackAlert} onClose={() => setAlertCard(null)} soloLectura={pared} onViewRec={() => { if (pared) return; const cm = intrCamList.find((c) => c.id === alertCard.deviceId); if (cm) setRecModal({ cam: cm, ms: alertCard.ms }); }} />
                    ); })()}
                    {/* Ruta animada cámara → casa (estilo Uber: azul sólido con casing blanco) */}
                    {ruta && ruta.path.length >= 2 && (
                        <>
                            {/* Casing blanco + núcleo (azul=entrada, naranja=salida). Ambos se dibujan
                                de inicio a fin; encima, guiones blancos que fluyen tras el trazado. */}
                            <Polyline key={`rw${ruta.key}`} positions={ruta.path} interactive={false} pathOptions={{ color: "#ffffff", weight: 8, opacity: 0.9, lineCap: "round", lineJoin: "round", className: "ruta-draw" }} />
                            <Polyline key={`rb${ruta.key}`} positions={ruta.path} interactive={false} pathOptions={{ color: ruta.dir === "EXIT" ? "#f97316" : "#2563eb", weight: 5, opacity: 1, lineCap: "round", lineJoin: "round", className: "ruta-draw" }} />
                            <Polyline key={`ra${ruta.key}`} positions={ruta.path} interactive={false} pathOptions={{ color: "#ffffff", weight: 2.5, opacity: 0.95, dashArray: "1 16", lineCap: "round", lineJoin: "round", className: "ruta-anim" }} />
                        </>
                    )}

                    {vivoTodas && !editing && (
                        <BurbujasVivo
                            camaras={data.cameras.filter((c) => !ocultas.includes(c.deviceId))}
                            nombre={(id) => devById[id]?.name || "Cámara"}
                            onCerrarUna={(id) => setOcultas((o) => [...o, id])}
                        />
                    )}
                </MapContainer>

                {/* Velo rojo que respira durante una alerta activa */}
                {hasActiveAlert && <div className="omni-alert-veil" />}
                {/* En la pared (sin barra) el estado del sistema va suelto; en el panel vive dentro de la barra de arriba. */}
                {pared && <div className={cn("absolute top-4 left-1/2 -translate-x-1/2 z-[605] flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-extrabold tracking-wide backdrop-blur-md shadow-lg border transition-colors", hasActiveAlert ? "bg-red-600/90 text-white border-red-300" : "bg-black/55 text-white border-white/15")}>
                    <span className="relative flex h-2.5 w-2.5">
                        <span className={cn("absolute inline-flex h-full w-full rounded-full", hasActiveAlert ? "bg-red-300 animate-ping" : "bg-emerald-400 hud-breathe")} />
                        <span className={cn("relative inline-flex rounded-full h-2.5 w-2.5", hasActiveAlert ? "bg-red-100" : "bg-emerald-400")} />
                    </span>
                    {hasActiveAlert ? "INTRUSIÓN ACTIVA" : "SISTEMA ARMADO"}
                    <span className="opacity-60 font-semibold">· {eventosHoy} hoy</span>
                </div>}
                {feedOpen && !camCustom && !placeDrawer && !intrDrawer && (
                    <div className="absolute top-4 right-4 bottom-4 z-[600] w-[270px] bg-card/95 backdrop-blur-xl border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-2.5 border-b border-border shrink-0">
                            <div className="text-[13px] font-bold flex items-center gap-2"><Activity size={14} className="text-red-500" /> Intrusiones recientes</div>
                            <button onClick={() => setFeedOpen(false)} className={gbtn}><X size={14} /></button>
                        </div>
                        <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                            {recentIntr.length === 0 && <div className="text-xs text-muted-foreground p-3 text-center">Sin eventos recientes.</div>}
                            {recentIntr.map((it) => (
                                <button key={it.id || it.ms} onClick={() => { setAlertCard({ deviceId: it.deviceId, ms: it.ms, id: it.id, type: it.type, label: it.label, name: it.name }); const cam = camerasRef.current.find((c: any) => c.deviceId === it.deviceId); if (cam && mapRef.current) { try { mapRef.current.setView([cam.lat, cam.lng], Math.max(mapRef.current.getZoom(), 18), { animate: true }); } catch { } } }}
                                    className="w-full flex items-center gap-2 rounded-xl border border-border bg-background/60 p-1.5 hover:bg-accent/40 transition-colors text-left">
                                    <div className="relative w-[64px] h-[40px] rounded-md overflow-hidden bg-black shrink-0 ring-1 ring-border">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={`/api/snapshot/${it.deviceId}?w=320&t=${it.id || it.ms}`} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="text-[11.5px] font-bold truncate flex items-center gap-1">{it.type === "INTRUSION" ? <ShieldAlert size={11} className="text-red-500 shrink-0" /> : <Route size={11} className="text-sky-500 shrink-0" />}{it.type === "INTRUSION" ? "Intrusión" : it.type === "LINECROSS" ? "Cruce" : "Detección"}{it.label ? <span className="text-muted-foreground">· {it.label === "vehicle" ? "Auto" : "Persona"}</span> : null}</div>
                                        <div className="text-[10px] text-muted-foreground truncate">{it.name || "Cámara"}</div>
                                        <div className="text-[9.5px] text-muted-foreground tabular-nums">{new Date(it.ms).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                {/* Fallback: ficha fija SOLO si la cámara no está colocada en el mapa */}
                {alertCard && !data.cameras.find((c) => c.deviceId === alertCard.deviceId) && (() => { const meta = intrCamList.find((c) => c.id === alertCard.deviceId); const clip = meta && meta.ch != null && meta.nvrId ? `/api/nvr/playback?ch=${meta.ch}&t=${Math.floor(alertCard.ms)}&pre=4&dur=12&nvr=${meta.nvrId}` : null; return (
                    <div className="absolute top-16 left-4 z-[690]">
                        <IntrAlertCard card={alertCard} clip={clip} onAck={ackAlert} onClose={() => setAlertCard(null)} soloLectura={pared} onViewRec={() => { if (pared) return; const cm = intrCamList.find((c) => c.id === alertCard.deviceId); if (cm) setRecModal({ cam: cm, ms: alertCard.ms }); }} />
                    </div>
                ); })()}
                {recModal && <LiveModal cam={recModal.cam} cams={intrCamList} initialTab="rec" initialRecMs={recModal.ms} onClose={() => setRecModal(null)} />}

                {oscura && <><div className="omni-reticula" /><div className="omni-vineta" /></>}

                {/* Aviso de mover cámara */}
                {movingCam && (
                    <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[540] flex items-center gap-2 bg-blue-600 text-white rounded-xl shadow-2xl px-3 py-2 text-xs font-bold">
                        <Move size={14} /> Hacé clic en la nueva posición de la cámara
                        <button onClick={() => setMovingCam(null)} className="ml-1 hover:bg-white/20 rounded p-0.5"><X size={13} /></button>
                    </div>
                )}
                {/* Aviso de extender línea */}
                {extendDiv && (
                    <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[540] flex items-center gap-2 bg-blue-600 text-white rounded-xl shadow-2xl px-3 py-2 text-xs font-bold">
                        <Plus size={14} /> Clic para agregar puntos a la línea
                        <button onClick={() => { const d = data; setExtendDiv(null); persistNow(d, "Línea actualizada"); }} className="ml-1 px-2 py-0.5 rounded bg-white/20 hover:bg-white/30">Listo</button>
                    </div>
                )}
                {/* Edición de vértices de una división */}
                {editDivPts && (
                    <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[540] flex items-center gap-2 bg-amber-500 text-white rounded-xl shadow-2xl px-3 py-2 text-xs font-bold">
                        <Move size={14} /> Arrastrá los puntos · clic derecho en un punto para quitarlo
                        <button onClick={() => { const d = data; setEditDivPts(null); persistNow(d, "Línea actualizada"); }} className="ml-1 px-2 py-0.5 rounded bg-white/20 hover:bg-white/30">Listo</button>
                        <button onClick={() => { setEditDivPts(null); F.barrio().then(setData); }} className="px-2 py-0.5 rounded bg-black/20 hover:bg-black/30">Cancelar</button>
                    </div>
                )}

                {/* Columnas de flujo en vivo */}
                {!editing && lprFeedOn && (
                    <>
                        <FlowColumn side="left" title="Entradas" icon={LogIn} accent="emerald" events={flow.entries} onPick={(ev) => onPlate(ev)} />
                        {!rightPanelOpen && <FlowColumn side="right" title="Salidas" icon={LogOut} accent="orange" events={flow.exits} onPick={(ev) => onPlate(ev)} />}
                    </>
                )}

                {/* ── Barra superior: una sola cápsula, al estilo de Monitor CCTV ──
                    Antes había tres grupos sueltos arriba (estado, botones de la izquierda y la barra) que se
                    pisaban (5/12, Nico). Ahora todo vive en una cápsula; lo secundario pasa a «Más». En la pared
                    no se edita ni se elige, así que no va. */}
                {!pared && <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[530] flex flex-col items-center gap-2 max-w-[calc(100vw-1.5rem)]">
                    <div className={cn(VIDRIO, "flex items-center gap-0.5 rounded-full p-1.5 max-w-full")}>
                        {/* Estado del sistema (antes flotaba aparte y se superponía) */}
                        <div title={hasActiveAlert ? `Intrusión activa · ${eventosHoy} hoy` : `Sistema armado · ${eventosHoy} eventos hoy`} className="flex items-center gap-1.5 h-9 pl-2 pr-1 shrink-0">
                            <span className="relative flex h-2.5 w-2.5">
                                <span className={cn("absolute inline-flex h-full w-full rounded-full", hasActiveAlert ? "bg-red-400 animate-ping" : "bg-emerald-400 hud-breathe")} />
                                <span className={cn("relative inline-flex rounded-full h-2.5 w-2.5", hasActiveAlert ? "bg-red-500" : "bg-emerald-400")} />
                            </span>
                            <span className={cn("hidden md:inline text-[11px] font-extrabold uppercase tracking-wide", hasActiveAlert ? "text-[var(--mal)]" : "text-foreground/80")}>{hasActiveAlert ? "Intrusión" : "Armado"}</span>
                            <span className="hidden sm:inline text-[11px] font-semibold text-foreground/45 tabular-nums">· {eventosHoy}</span>
                        </div>
                        <div className={corte} />
                        {/* Capas y mapa de fondo */}
                        <button onClick={(e) => { e.stopPropagation(); setMenuMas(false); setMenuFiltros(false); setMenuCapas((v) => !v); }}
                            className={cn("h-9 pl-2.5 pr-2 flex items-center gap-1.5 rounded-full text-xs font-bold transition-colors shrink-0", menuCapas ? pillOn : "text-foreground/70 hover:text-foreground hover:bg-foreground/10")}>
                            <Layers3 size={15} /> <span className="hidden sm:inline">{base}</span> <ChevronDown size={12} className={cn("transition-transform", menuCapas && "rotate-180")} />
                        </button>
                        {/* Filtros: qué capas se ven en el mapa, premium, en la barra (5/12, Nico). */}
                        <Tooltip><TooltipTrigger asChild>
                            <button onClick={(e) => { e.stopPropagation(); setMenuCapas(false); setMenuMas(false); setMenuFiltros((v) => !v); }}
                                className={cn("h-9 px-2.5 flex items-center gap-1.5 rounded-full text-xs font-bold transition-colors shrink-0", menuFiltros ? pillOn : "text-foreground/70 hover:text-foreground hover:bg-foreground/10")}>
                                <SlidersHorizontal size={15} /> <span className="hidden md:inline">Filtros</span>{capasOn > 0 && <span className={cn("ml-0.5 rounded-full px-1.5 text-[10px] font-black tabular-nums", menuFiltros ? "bg-background/20 text-background" : "bg-[var(--accion)] text-white")}>{capasOn}</span>}
                            </button>
                        </TooltipTrigger><TooltipContent>Filtros: qué se muestra en el mapa</TooltipContent></Tooltip>
                        <div className={corte} />

                        {editing ? (
                            <>
                                {tools.map((t) => (
                                    <Tooltip key={t.id}><TooltipTrigger asChild>
                                        <button onClick={() => { setTool(t.id); setSelected(null); setTrazo(t.id === "fibra" || t.id === "ethernet" ? { tipo: t.id, desde: null, vertices: [] } : null); }} className={cn(pill, tool === t.id && pillOn)}><t.icon size={16} /></button>
                                    </TooltipTrigger><TooltipContent>{t.label}</TooltipContent></Tooltip>
                                ))}
                                <div className="relative shrink-0">
                                    <Tooltip><TooltipTrigger asChild>
                                        <button onClick={(e) => { e.stopPropagation(); setIntrMenu((v) => !v); }} className={cn(pill, intrMenu && pillOn)}><Video size={16} /></button>
                                    </TooltipTrigger><TooltipContent>Cámaras: cruces y zonas</TooltipContent></Tooltip>
                                    {intrMenu && (
                                        <div className={cn(VIDRIO, "absolute top-full mt-2 left-0 z-[560] rounded-xl py-1 min-w-[180px]")} onClick={(e) => e.stopPropagation()}>
                                            <button onClick={() => { setColocarEn(null); setPlaceDrawer(true); setIntrMenu(false); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-xs font-bold"><Video size={13} className="text-[var(--accion)]" /> Colocar cámara</button>
                                            <div className="h-px bg-border my-1" />
                                            <button onClick={() => { setIntrDrawer("line"); setIntrMenu(false); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-xs font-bold"><Route size={13} className="text-sky-400" /> Cruces de línea</button>
                                            <button onClick={() => { setIntrDrawer("zone"); setIntrMenu(false); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-xs font-bold"><ShieldAlert size={13} className="text-sky-400" /> Zonas de intrusión</button>
                                        </div>
                                    )}
                                </div>
                                <div className={corte} />
                                <Tooltip><TooltipTrigger asChild><button onClick={importOsmStreets} disabled={importingOsm} className={cn(pill, "text-sky-400 hover:text-sky-300")}>{importingOsm ? <Loader2 size={16} className="animate-spin" /> : <Route size={16} />}</button></TooltipTrigger><TooltipContent>Importar calles reales del barrio (OpenStreetMap) para el ruteo</TooltipContent></Tooltip>
                                <Tooltip><TooltipTrigger asChild><button onClick={deleteSelected} disabled={!selected} className={cn(pill, selected && "text-[var(--mal)] hover:text-[var(--mal)]")}><Trash2 size={16} /></button></TooltipTrigger><TooltipContent>Borrar seleccionado</TooltipContent></Tooltip>
                                <div className={corte} />
                                <button onClick={save} disabled={saving} className={cn(primario, "ml-0.5")}>{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar</button>
                                <button onClick={() => { setEditing(false); setTool("select"); setDraftPerimeter([]); setDraftLote([]); setDraftDivision([]); setDraftStreet([]); setSelected(null); F.barrio().then(setData); }} className={pill}><X size={16} /></button>
                            </>
                        ) : (
                            <>
                                <Tooltip><TooltipTrigger asChild><button onClick={() => acercar(1)} className={pill}><Plus size={16} /></button></TooltipTrigger><TooltipContent>Acercar</TooltipContent></Tooltip>
                                <Tooltip><TooltipTrigger asChild><button onClick={() => acercar(-1)} className={pill}><Minus size={16} /></button></TooltipTrigger><TooltipContent>Alejar</TooltipContent></Tooltip>
                                <Tooltip><TooltipTrigger asChild><button onClick={centrar} className={pill}><Crosshair size={16} /></button></TooltipTrigger><TooltipContent>Centrar en el barrio</TooltipContent></Tooltip>
                                <Tooltip><TooltipTrigger asChild><button onClick={alternarPantalla} className={pill}>{pantalla ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button></TooltipTrigger><TooltipContent>{pantalla ? "Salir de pantalla completa" : "Pantalla completa"}</TooltipContent></Tooltip>
                                {/* El buscador: un ícono que se despliega acá mismo. Escape o la cruz lo cierran y limpian lo buscado. */}
                                {buscando ? (
                                    <div className="relative shrink-0">
                                        <div className="flex items-center gap-1 h-9 pl-2.5 pr-1 rounded-full border border-border bg-background/70">
                                            <Search size={14} className="text-muted-foreground shrink-0" />
                                            <input autoFocus value={q} onChange={(e) => setQ(e.target.value.toUpperCase())}
                                                onKeyDown={(e) => { if (e.key === "Enter") { if (sugerencias[0]) sugerencias[0].go(); else buscar(); } if (e.key === "Escape") { setBuscando(false); setQ(""); setLocated(null); setPadronLoc(null); } }}
                                                placeholder="Lote, cámara o calle…" aria-label="Buscar en el mapa"
                                                className="w-[150px] sm:w-[190px] bg-transparent outline-none text-xs font-medium placeholder:text-muted-foreground/60" />
                                            <button onClick={() => buscar()} aria-label="Ir" className="h-7 w-7 rounded-full bg-[var(--accion)] text-white grid place-items-center hover:brightness-110"><LocateFixed size={13} /></button>
                                            <button onClick={() => { setBuscando(false); setQ(""); setLocated(null); setPadronLoc(null); }} aria-label="Cerrar el buscador" className="h-7 w-7 rounded-full grid place-items-center text-muted-foreground hover:text-foreground hover:bg-accent"><X size={14} /></button>
                                        </div>
                                        {/* Sugerencias en vivo: lo que se escribe se resuelve contra el padrón, los lotes, las cámaras y las calles. */}
                                        {q.trim() && sugerencias.length > 0 && (
                                            <div className="absolute top-[calc(100%+6px)] left-0 w-[230px] sm:w-[270px] max-h-[320px] overflow-auto rounded-xl border border-border bg-popover shadow-xl py-1 z-[1200]">
                                                {sugerencias.map((su) => (
                                                    <button key={`${su.kind}_${su.id}`} onClick={su.go} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2">
                                                        {su.kind === "cam" ? <Video size={13} className="text-blue-400 shrink-0" /> : su.kind === "calle" ? <Route size={13} className="text-sky-400 shrink-0" /> : <LandPlot size={13} className="text-amber-500 shrink-0" />}
                                                        <span className="text-xs font-semibold truncate flex-1">{su.label}</span>
                                                        <span className="text-[10px] text-muted-foreground shrink-0">{su.sub}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                        {q.trim() && sugerencias.length === 0 && (
                                            <div className="absolute top-[calc(100%+6px)] left-0 w-[230px] sm:w-[270px] rounded-xl border border-border bg-popover shadow-xl px-3 py-2.5 text-[11px] text-muted-foreground z-[1200]">Sin coincidencias.</div>
                                        )}
                                    </div>
                                ) : (
                                    <Tooltip><TooltipTrigger asChild><button onClick={() => setBuscando(true)} className={pill}><Search size={16} /></button></TooltipTrigger><TooltipContent>Buscar un lote, una cámara o una calle</TooltipContent></Tooltip>
                                )}
                                <div className={corte} />
                                {/* Más: lo secundario (vivo, resaltar, sonido, feeds), para que la barra no se amontone */}
                                <Tooltip><TooltipTrigger asChild><button onClick={(e) => { e.stopPropagation(); setMenuCapas(false); setMenuFiltros(false); setMenuMas((v) => !v); }} className={cn(pill, menuMas && pillOn)}><MoreHorizontal size={18} /></button></TooltipTrigger><TooltipContent>Más opciones</TooltipContent></Tooltip>
                                <button onClick={() => { setMenuCapas(false); setMenuMas(false); setMenuFiltros(false); setVivoTodas(false); setEditing(true); }} className={primario}><Pencil size={14} /> <span className="hidden sm:inline">Editar mapa</span></button>
                            </>
                        )}
                    </div>

                    {menuCapas && (
                        <div onClick={(e) => e.stopPropagation()} className={cn(VIDRIO, "w-[230px] p-2 rounded-2xl")}>
                            <p className="px-2 pt-1 pb-1.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Mapa de fondo</p>
                            <div className="grid grid-cols-3 gap-1">
                                {fondos.map((f) => (
                                    <button key={f} onClick={() => setBase(f)}
                                        className={cn("h-9 rounded-xl text-[11px] font-bold transition-colors", base === f ? pillOn : "bg-foreground/5 text-muted-foreground hover:text-foreground hover:bg-foreground/10")}>{f}</button>
                                ))}
                            </div>
                        </div>
                    )}

                    {menuFiltros && (
                        <div onClick={(e) => e.stopPropagation()} className={cn(VIDRIO, "w-[232px] p-2 rounded-2xl")}>
                            <div className="flex items-center justify-between px-2 pt-1 pb-1.5">
                                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Filtros · qué se ve</p>
                                <button onClick={() => setShow((s) => { const todo = capas.every((c) => s[c.key]); const n = { ...s }; for (const c of capas) n[c.key] = !todo; if (!todo) n.ubicLotes = false; return n; })}
                                    className="text-[10px] font-bold text-[var(--accion)] hover:underline">{capas.every((c) => show[c.key]) ? "Ninguno" : "Todos"}</button>
                            </div>
                            <div className="space-y-0.5">
                                {capas.map(({ key, label, Icon }) => (
                                    <button key={key} onClick={() => setShow((s) => {
                                        const v = !s[key];
                                        // Los nombres de lotes salían DOS VECES (5/12, Nico): la capa de nombres de los lotes
                                        // dibujados y la del padrón escriben el mismo nombre encima. Son excluyentes: prender
                                        // una apaga la otra.
                                        if (v && key === "loteNames") return { ...s, loteNames: true, ubicLotes: false };
                                        if (v && key === "ubicLotes") return { ...s, ubicLotes: true, loteNames: false };
                                        return { ...s, [key]: v };
                                    })}
                                        className="w-full flex items-center gap-2.5 px-2 h-9 rounded-xl hover:bg-foreground/10 transition-colors text-left">
                                        <Icon size={14} className={show[key] ? "text-[var(--accion)]" : "text-muted-foreground/50"} />
                                        <span className={cn("text-xs font-semibold flex-1", show[key] ? "text-foreground" : "text-muted-foreground/60")}>{label}</span>
                                        {sw(!!show[key])}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {menuMas && !editing && (
                        <div onClick={(e) => e.stopPropagation()} className={cn(VIDRIO, "w-[230px] p-2 rounded-2xl")}>
                            <p className="px-2 pt-1 pb-1.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Más</p>
                            <div className="space-y-0.5">
                                <button onClick={() => toggleVivo()} disabled={!data.cameras.length} className="w-full flex items-center gap-2.5 px-2 h-9 rounded-xl hover:bg-foreground/10 transition-colors text-left disabled:opacity-40">
                                    {vivoTodas ? <EyeOff size={14} className="text-[var(--accion)]" /> : <Eye size={14} className="text-muted-foreground/50" />}
                                    <span className={cn("text-xs font-semibold flex-1", vivoTodas ? "text-foreground" : "text-muted-foreground/60")}>Ver todas en vivo</span>{sw(vivoTodas)}
                                </button>
                                <button onClick={() => setAutoResaltar((v) => !v)} className="w-full flex items-center gap-2.5 px-2 h-9 rounded-xl hover:bg-foreground/10 transition-colors text-left">
                                    <Home size={14} className={autoResaltar ? "text-[var(--accion)]" : "text-muted-foreground/50"} />
                                    <span className={cn("text-xs font-semibold flex-1", autoResaltar ? "text-foreground" : "text-muted-foreground/60")}>Resaltar la casa al detectar</span>{sw(autoResaltar)}
                                </button>
                                <button onClick={() => setSoundOn((v) => !v)} className="w-full flex items-center gap-2.5 px-2 h-9 rounded-xl hover:bg-foreground/10 transition-colors text-left">
                                    {soundOn ? <Volume2 size={14} className="text-[var(--accion)]" /> : <VolumeX size={14} className="text-[var(--mal)]" />}
                                    <span className={cn("text-xs font-semibold flex-1", soundOn ? "text-foreground" : "text-muted-foreground/60")}>Sonido de alertas</span>{sw(soundOn)}
                                </button>
                                <button onClick={() => setFeedOpen((v) => !v)} className="w-full flex items-center gap-2.5 px-2 h-9 rounded-xl hover:bg-foreground/10 transition-colors text-left">
                                    <Activity size={14} className={feedOpen ? "text-[var(--accion)]" : "text-muted-foreground/50"} />
                                    <span className={cn("text-xs font-semibold flex-1", feedOpen ? "text-foreground" : "text-muted-foreground/60")}>Feed de intrusiones</span>{sw(feedOpen)}
                                </button>
                                <button onClick={() => setLprFeedOn((v) => !v)} className="w-full flex items-center gap-2.5 px-2 h-9 rounded-xl hover:bg-foreground/10 transition-colors text-left">
                                    <Car size={14} className={lprFeedOn ? "text-[var(--accion)]" : "text-muted-foreground/50"} />
                                    <span className={cn("text-xs font-semibold flex-1", lprFeedOn ? "text-foreground" : "text-muted-foreground/60")}>Feed de matrículas</span>{sw(lprFeedOn)}
                                </button>
                            </div>
                        </div>
                    )}
                </div>}

                {/* Por administración (9/12 → 14/12): resaltar, mostrar u ocultar, su resumen y exportar.
                    No se muestra editando: ese rincón es del panel de edición. */}
                {!editing && !pared && (referencia || (infra.datos?.puntos.length ?? 0) > 0) && (
                    <PanelAdministraciones administraciones={administraciones} garitas={Object.fromEntries((referencia || []).map((f) => [f.id, f.garitas]))}
                        datos={infra.datos} ocultas={admOcultas} resaltada={resaltadaViva} alAlternar={alternarOculta} alResaltar={setResaltada}
                        alVerSinEquipo={(ids) => { setDestacadas(new Set(ids)); toast.info({ title: `${ids.length} ${ids.length === 1 ? "cámara" : "cámaras"} sin equipo en el sistema`, description: "Están marcadas en el mapa." }); }}
                        pie={infra.datos?.puede.red ? (
                            <div className="space-y-2">
                                {show.red && <LeyendaRed />}
                                <a href="/api/infraestructura/exportar" download className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--accion)] hover:underline"><FileSpreadsheet size={12} /> Descargar planilla completa</a>
                                <button type="button" onClick={() => setImportando(true)} className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--accion)] hover:underline"><FileSpreadsheet size={12} /> Importar planilla de cámaras</button>
                            </div>
                        ) : undefined} />
                )}
                {/* El recorrido resaltado o las cámaras señaladas: qué se está viendo y cómo salir. */}
                {(recorridoVis || destacadas) && (
                    <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[560] flex items-center gap-2 rounded-full border border-border bg-card/95 pl-3 pr-1 py-1 text-[12px] backdrop-blur">
                        <span className={cn("font-semibold", recorridoVis && (recorridoVis.llega ? "tono-bien" : "tono-mal"))}>
                            {recorridoVis
                                ? (recorridoVis.llega ? `Cámara ${recorridoVis.camara}: llega a la cabecera` : `Cámara ${recorridoVis.camara}: el recorrido se corta en ${recorridoVis.corte}`)
                                : `${destacadas!.size} ${destacadas!.size === 1 ? "cámara" : "cámaras"} sin equipo en el sistema`}
                        </span>
                        <button type="button" onClick={() => { setRecorridoVis(null); setDestacadas(null); }} aria-label="Dejar de resaltar" className="size-6 grid place-items-center rounded-full hover:bg-accent"><X size={13} /></button>
                    </div>
                )}

                {/* Panel contextual de edición */}
                {editing && (
                    <div className="absolute bottom-4 left-4 z-[500] bg-card/95 backdrop-blur border border-border rounded-xl shadow-lg p-3 w-64 text-xs space-y-2">
                        {tool === "lote" && (<>
                            <p className="font-bold flex items-center gap-1.5"><LandPlot size={13} className="text-purple-400" /> Lote</p>
                            <p className="text-muted-foreground">Clic en el mapa para marcar las esquinas del lote ({draftLote.length}). Al cerrar te pido el nombre y la plaza.</p>
                            <div className="flex gap-2"><button onClick={commitLote} disabled={draftLote.length < 3} className="flex-1 py-1.5 rounded-md bg-purple-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1"><Check size={13} /> Cerrar lote</button><button onClick={() => setDraftLote((p) => p.slice(0, -1))} className="px-2 py-1.5 rounded-md bg-accent"><Undo2 size={13} /></button></div>
                        </>)}
                        {tool === "division" && (<>
                            <p className="font-bold flex items-center gap-1.5"><Fence size={13} className="text-stone-400" /> División</p>
                            <div className="flex gap-1">
                                {(["pared", "tejido", "alambrado"] as DivTipo[]).map((tp) => (
                                    <button key={tp} onClick={() => setDivTipo(tp)}
                                        className={cn("flex-1 py-1 rounded-md text-[11px] font-bold border transition-colors", divTipo === tp ? "bg-blue-600 text-white border-blue-600" : "bg-background border-border text-muted-foreground hover:text-foreground")}>{DIV_STYLE[tp].label}</button>
                                ))}
                            </div>
                            <p className="text-muted-foreground">Clic para trazar la línea ({draftDivision.length} puntos).</p>
                            <div className="flex gap-2"><button onClick={commitDivision} disabled={draftDivision.length < 2} className="flex-1 py-1.5 rounded-md bg-blue-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1"><Check size={13} /> Finalizar</button><button onClick={() => setDraftDivision((p) => p.slice(0, -1))} className="px-2 py-1.5 rounded-md bg-accent"><Undo2 size={13} /></button></div>
                        </>)}
                        {tool === "street" && (<>
                            <p className="font-bold flex items-center gap-1.5"><Route size={13} className="text-sky-400" /> Calle</p>
                            <p className="text-muted-foreground">Trazá el eje de la calle con clics ({draftStreet.length} puntos). La ruta de las matrículas va a seguir estas calles. En los cruces, tocá sobre otra calle para que queden conectadas.</p>
                            <div className="flex gap-2"><button onClick={commitStreet} disabled={draftStreet.length < 2} className="flex-1 py-1.5 rounded-md bg-sky-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1"><Check size={13} /> Finalizar calle</button><button onClick={() => setDraftStreet((p) => p.slice(0, -1))} className="px-2 py-1.5 rounded-md bg-accent"><Undo2 size={13} /></button></div>
                        </>)}
                        {tool === "perimeter" && (<>
                            <p className="font-bold flex items-center gap-1.5"><Hexagon size={13} className="text-emerald-400" /> Perímetro</p>
                            <p className="text-muted-foreground">Clic en el mapa para agregar vértices ({draftPerimeter.length}).</p>
                            <div className="flex gap-2"><button onClick={commitPerimeter} disabled={draftPerimeter.length < 3} className="flex-1 py-1.5 rounded-md bg-emerald-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1"><Check size={13} /> Cerrar</button><button onClick={() => setDraftPerimeter((p) => p.slice(0, -1))} className="px-2 py-1.5 rounded-md bg-accent"><Undo2 size={13} /></button></div>
                        </>)}
                        {tool === "camera" && (<>
                            <p className="font-bold flex items-center gap-1.5"><Video size={13} className="text-blue-400" /> Soltar cámara</p>
                            <p className="text-muted-foreground">{pendingCam ? `Clic en el mapa para ubicar ${devById[pendingCam]?.name || "la cámara"}.` : "Elegí una cámara en el panel (o arrastrala al mapa)."}</p>
                        </>)}
                        {tool === "select" && (<p className="text-muted-foreground flex items-center gap-1.5"><MapPin size={13} /> {selected ? `Seleccionado: ${selected.type === "camera" ? (devById[selected.id]?.name || "cámara") : selected.type === "lote" ? (lotes.find((l) => l.id === selected.id)?.name || "lote") : "calle"}` : "Tocá un lote (doble clic para editar) o cámara · clic derecho para menú."}</p>)}
                    </div>
                )}

                {/* Menú contextual */}
                {ctx && !pared && (
                    <div ref={(el) => {
                        // Con «Agregar acá» el menú del mapa creció: cerca del borde de abajo o de la derecha se
                        // salía de la pantalla. Se corre hacia adentro lo justo, después de medirlo.
                        if (!el) return; const r = el.getBoundingClientRect();
                        if (r.bottom > window.innerHeight - 8) el.style.top = `${Math.max(8, window.innerHeight - 8 - r.height)}px`;
                        if (r.right > window.innerWidth - 8) el.style.left = `${Math.max(8, window.innerWidth - 8 - r.width)}px`;
                    }} className="fixed z-[600] bg-popover border border-border rounded-lg shadow-xl py-1 text-xs min-w-[180px] max-h-[calc(100vh-16px)] overflow-y-auto" style={{ left: ctx.x, top: ctx.y }} onClick={(e) => e.stopPropagation()}>
                        {ctx.type === "camera" ? (<>
                            <button onClick={() => { const cam = data.cameras.find((c) => c.deviceId === ctx.id); if (cam && mapRef.current) mapRef.current.setView([cam.lat, cam.lng], Math.max(mapRef.current.getZoom(), 18)); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Radio size={13} className="text-red-400" /> Centrar / ver</button>
                            <button onClick={() => { setGaleria({ clase: "camara", id: ctx.id, nombre: devById[ctx.id]?.name || "Cámara" }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Images size={13} className="text-blue-400" /> Galería{enGaleria.camara[ctx.id] ? <span className="ml-auto text-[10.5px] font-semibold text-muted-foreground tabular-nums">{enGaleria.camara[ctx.id]}</span> : null}</button>
                            <button onClick={() => { setMovingCam(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Move size={13} className="text-blue-400" /> Editar posición</button>
                            <button onClick={() => { const c = data.cameras.find((x) => x.deviceId === ctx.id); if (c) setCamCustom({ deviceId: c.deviceId, rumbo: (c as any).rumbo ?? 0, size: (c as any).size ?? 30, color: (c as any).color ?? "#2563eb" }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Compass size={13} className="text-purple-400" /> Dirección / tamaño / color</button>
                            {infra.datos?.puede.editar && <button onClick={() => { const c = data.cameras.find((x) => x.deviceId === ctx.id); if (c) setAsociando({ deviceId: c.deviceId, nombre: devById[c.deviceId]?.name || "Cámara", lat: c.lat, lng: c.lng, rumbo: (c as { rumbo?: number | null }).rumbo ?? null }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><MapPinPlus size={13} className="text-blue-400" /> Asociar a un punto</button>}
                            <button onClick={() => { removeCameraPersist(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Eliminar del mapa</button>
                        </>) : ctx.type === "punto" ? (() => {
                            const p = infra.datos?.puntos.find((x) => x.id === ctx.id);
                            if (!p) return null;
                            return (
                                <MenuPunto punto={p} administraciones={administraciones}
                                    camaras={(infra.datos?.camaras || []).filter((c) => c.puntoId === p.id).length}
                                    fotos={enGaleria.punto?.[p.id] || 0} hayVivo={idsVivoDe(p.id).length > 0} puedeEditar={!!infra.datos?.puede.editar}
                                    alCentrar={() => { if (mapRef.current) mapRef.current.setView([p.lat, p.lng], Math.max(mapRef.current.getZoom(), 18)); setCtx(null); }}
                                    alGaleria={() => { setGaleria({ clase: "punto", id: p.id, nombre: `Punto #${p.n}` }); setCtx(null); }}
                                    alEditar={() => { setDrawerPunto(p.id); setSelInfra({ tipo: "punto", id: p.id }); setCtx(null); }}
                                    alVivo={() => { setVivoPunto(p.id); setCtx(null); }}
                                    alCambiarAdmin={(id) => { void infra.ops.editarPunto(p.id, { administracionId: id }); setCtx(null); }}
                                    alMover={() => { setEditing(true); setTool("select"); setCtx(null); }}
                                    alBorrar={() => { setCtx(null); void borrarPunto(p.id); }} />
                            );
                        })() : ctx.type === "camInst" ? (() => {
                            const c = infra.datos?.camaras.find((x) => x.id === ctx.id);
                            if (!c) return null;
                            const p = infra.datos?.puntos.find((x) => x.id === c.puntoId);
                            const puede = !!infra.datos?.puede.editar;
                            return (<>
                                <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-foreground truncate">Cámara {c.numero}{c.deviceName ? <span className="font-semibold text-muted-foreground"> · {c.deviceName}</span> : null}</div>
                                {!c.deviceId && <div className="px-3 pb-1 text-[11px] text-[var(--aviso)]">Sin equipo en el sistema</div>}
                                {puede && <button onClick={() => { setDrawerPunto(c.puntoId); setSelInfra({ tipo: "camara", id: c.id }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><SlidersHorizontal size={13} /> Editar en el punto #{p?.n}</button>}
                                {infra.datos?.puede.red && infra.datos.red && <button onClick={() => {
                                    const red = infra.datos!.red!;
                                    const r = calcularRecorrido({ tipo: "camara", id: c.id }, red.enlaces, red.cajas.filter((k) => k.cabecera).map((k) => k.id), {
                                        camaras: Object.fromEntries(infra.datos!.camaras.map((x) => [x.id, x.puntoId])),
                                        cajas: Object.fromEntries(red.cajas.map((k) => [k.id, k.puntoId])),
                                    });
                                    const corte = r.corteEn ? (r.corteEn.tipo === "caja" ? `la caja ${red.cajas.find((k) => k.id === r.corteEn!.id)?.nombre}` : r.corteEn.tipo === "punto" ? `el punto #${infra.datos!.puntos.find((x) => x.id === r.corteEn!.id)?.n}` : "la cámara") : null;
                                    setRecorridoVis({ camara: c.numero, set: new Set([...r.enlaces, ...r.nodos]), llega: r.llega, corte });
                                    setCtx(null);
                                }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Route size={13} /> Ver recorrido</button>}
                                {c.deviceId && <button onClick={() => { setVivoPunto(c.puntoId); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Radio size={13} className="text-red-400" /> Ver vivo</button>}
                                {c.deviceId && <button onClick={() => { setGaleria({ clase: "camara", id: c.deviceId as string, nombre: c.deviceName || `Cámara ${c.numero}` }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Images size={13} /> Galería del equipo</button>}
                                {puede && <button onClick={() => { void infra.ops.borrarCamara(c.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Quitar del punto</button>}
                            </>);
                        })() : ctx.type === "caja" ? (() => {
                            const k = infra.datos?.red?.cajas.find((x) => x.id === ctx.id);
                            if (!k) return null;
                            const fila = "w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2";
                            const empezar = (tipo: "fibra" | "ethernet") => { setEditing(true); setTool(tipo); setTrazo({ tipo, desde: { tipo: "caja", id: k.id }, vertices: [] }); setCtx(null); };
                            return (<>
                                <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-foreground truncate">Caja {k.nombre}<span className="font-semibold text-muted-foreground"> · {k.material === "plastica" ? "plástica" : "metálica"}{k.cabecera ? " · cabecera" : ""}</span></div>
                                <button onClick={() => { if (k.puntoId) { setDrawerPunto(k.puntoId); setSelInfra({ tipo: "caja", id: k.id }); } else setCajaDrawer(k.id); setCtx(null); }} className={fila}><SlidersHorizontal size={13} /> Editar caja</button>
                                <button onClick={() => empezar("fibra")} className={fila}><Cable size={13} /> Conectar con fibra</button>
                                <button onClick={() => empezar("ethernet")} className={fila}><EthernetPort size={13} /> Conectar con ethernet</button>
                                <button onClick={() => { setGaleria({ clase: "caja", id: k.id, nombre: `Caja ${k.nombre}` }); setCtx(null); }} className={fila}><Images size={13} /> Galería</button>
                                <div className="h-px bg-border my-1" />
                                <button onClick={() => { void infra.ops.borrarCaja(k.id); setCtx(null); }} className={`${fila} text-red-400`}><Trash2 size={13} /> Borrar caja</button>
                            </>);
                        })() : ctx.type === "enlace" ? (() => {
                            const e = infra.datos?.red?.enlaces.find((x) => x.id === ctx.id);
                            if (!e || !infra.datos) return null;
                            const a = posicionDe(infra.datos, e.desdeTipo, e.desdeId), b = posicionDe(infra.datos, e.hastaTipo, e.hastaId);
                            const m = a && b ? metrosTramo([a, ...e.vertices, b]) : null;
                            const fila = "w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2";
                            const otro = e.tipo === "fibra" ? "ethernet" : "fibra";
                            return (<>
                                <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-foreground truncate">{e.tipo === "fibra" ? "Fibra" : "Ethernet"}{m != null ? <span className="font-semibold text-muted-foreground tabular-nums"> · {m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`} aprox.</span> : null}</div>
                                <button onClick={() => { setSelInfra({ tipo: "enlace", id: e.id }); setEditing(true); setTool("select"); setCtx(null); }} className={fila}><Move size={13} /> Editar el recorrido</button>
                                <button onClick={() => { void infra.ops.editarEnlace(e.id, { tipo: otro }); setCtx(null); }} className={fila}>{otro === "fibra" ? <Cable size={13} /> : <EthernetPort size={13} />} Cambiar a {otro}</button>
                                <div className="h-px bg-border my-1" />
                                <button onClick={() => { void infra.ops.borrarEnlace(e.id); setCtx(null); }} className={`${fila} text-red-400`}><Trash2 size={13} /> Borrar tramo</button>
                            </>);
                        })() : ctx.type === "guard" ? (<>
                            <button onClick={() => { const g = guards.find((x) => String(x.id) === ctx.id); abrirBitacora(g?.guardName || ""); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><BookText size={13} className="text-emerald-500" /> Bitácora</button>
                            <button onClick={() => { const g = guards.find((x) => String(x.id) === ctx.id); if (g && mapRef.current) mapRef.current.setView([g.lat, g.lng], Math.max(mapRef.current.getZoom(), 18)); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Crosshair size={13} /> Centrar en el guardia</button>
                        </>) : ctx.type === "garita" ? (<>
                            <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-foreground truncate">{(data.garitas || []).find((x) => x.id === ctx.id)?.name || "Puesto"}</div>
                            <button onClick={() => { const g = (data.garitas || []).find((x) => x.id === ctx.id); if (g && mapRef.current) mapRef.current.setView([g.lat, g.lng], Math.max(mapRef.current.getZoom(), 18)); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Crosshair size={13} /> Centrar en el puesto</button>
                            <button onClick={() => { const g = (data.garitas || []).find((x) => x.id === ctx.id); setGaleria({ clase: "garita", id: ctx.id, nombre: g?.name || "Puesto" }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Images size={13} className="text-blue-400" /> Galería{enGaleria.garita[ctx.id] ? <span className="ml-auto text-[10.5px] font-semibold text-muted-foreground tabular-nums">{enGaleria.garita[ctx.id]}</span> : null}</button>
                            <button onClick={() => { const g = (data.garitas || []).find((x) => x.id === ctx.id); setRenEl({ kind: "garita", id: ctx.id, name: g?.name || "" }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><PencilIcon size={13} className="text-blue-400" /> Renombrar</button>
                            {administraciones.length > 0 && (() => {
                                const actual = (data.garitas || []).find((x) => x.id === ctx.id)?.administracionId || null;
                                const opcion = (id: string | null, rotulo: string, color: string, sigla?: string) => (
                                    <button key={id || "sin"} role="menuitemradio" aria-checked={actual === id || (!id && !admPorId[actual || ""])} onClick={() => { asignarGarita(ctx.id, id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2">
                                        <span aria-hidden className="size-3 shrink-0 rounded-[4px] ring-1 ring-white/30" style={{ background: color }} />
                                        <span className="min-w-0 truncate">{rotulo}</span>{sigla && <span className="text-[10.5px] text-muted-foreground tabular-nums">{sigla}</span>}
                                        {(actual === id || (!id && !admPorId[actual || ""])) && <Check size={13} className="ml-auto shrink-0 text-[var(--accion)]" />}
                                    </button>
                                );
                                return (<>
                                    <div className="h-px bg-border my-1" />
                                    <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Administración</div>
                                    {administraciones.map((a) => opcion(a.id, a.nombre, a.color, a.sigla))}
                                    {opcion(null, "Sin administración", COLOR_SIN_ADMINISTRACION)}
                                    <div className="h-px bg-border my-1" />
                                </>);
                            })()}
                            <button onClick={() => { setEditing(true); setTool("select"); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Move size={13} className="text-amber-400" /> Mover (arrastrar en edición)</button>
                            <button onClick={() => { borrarGarita(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Borrar puesto</button>
                        </>) : ctx.type === "lote" ? (<>
                            <button onClick={() => { editLote(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><PencilIcon size={13} /> Editar lote / plaza</button>
                            <button onClick={() => { const lo = lotes.find((l) => l.id === ctx.id); if (lo && mapRef.current) { mapRef.current.setView(centroid(lo.points), Math.max(mapRef.current.getZoom(), 19)); localizar("lote", lo.id); } setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><LocateFixed size={13} className="text-amber-500" /> Localizar</button>
                            <button onClick={() => { removeLote(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Borrar lote</button>
                        </>) : ctx.type === "lotep" ? (<>
                            {/* Lote del padrón (posición real importada, nombre real). 6/12. */}
                            <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-foreground truncate">{padron.find((p) => p.id === ctx.id)?.nombre || "Lote"}</div>
                            <button onClick={() => { const p = padron.find((x) => x.id === ctx.id); if (p) irAPadron(p); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><LocateFixed size={13} className="text-amber-500" /> Localizar</button>
                            <button onClick={() => { const p = padron.find((x) => x.id === ctx.id); if (p?.nombre) { navigator.clipboard?.writeText(p.nombre).catch(() => { }); toast.success({ title: "Nombre copiado", description: p.nombre }); } setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><TypeIco size={13} className="text-sky-500" /> Copiar nombre</button>
                        </>) : ctx.type === "division" ? (<>
                            <button onClick={() => { setExtendDiv(null); setEditDivPts(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Move size={13} className="text-amber-400" /> Editar puntos (mover / quitar)</button>
                            <button onClick={() => { setEditDivPts(null); setExtendDiv(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Plus size={13} className="text-blue-400" /> Seguir agregando puntos</button>
                            <button onClick={() => { const dv = ((data as any).divisions || []).find((x: any) => x.id === ctx.id); if (dv) { const st = DIV_STYLE[dv.tipo as DivTipo] || DIV_STYLE.pared; setDivCustom({ id: dv.id, tipo: dv.tipo, color: dv.color || st.color, weight: dv.weight || st.weight }); } setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Palette size={13} className="text-purple-400" /> Color y grosor</button>
                            <button onClick={() => { removeDivision(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Borrar división</button>
                        </>) : ctx.type === "map" ? (<>
                            {/* Agregar desde el mismo clic (15/12): antes había que ir a la barra, elegir la herramienta
                                y volver a tocar el lugar. Primero, lo que ya está cerca: un poste a 4 m de otro casi
                                siempre es un clic que no cayó sobre el ícono (así nacieron los puntos 97–99). */}
                            {(() => {
                                const ll = ctx.ll;
                                const fila = "w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2";
                                const rotulo = "px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground";
                                const cerca = ll && infra.datos ? cercaDe(ll, infra.datos.puntos, infra.datos.red?.cajas || []) : [];
                                const editarInfra = !!infra.datos?.puede.editar, red = !!infra.datos?.puede.red;
                                const dibujar = (t: Tool) => {
                                    setEditing(true); setSelected(null); setTool(t);
                                    if (ll && t === "lote") setDraftLote([ll]);
                                    if (ll && t === "division") setDraftDivision([ll]);
                                    setCtx(null);
                                };
                                return (<>
                                    {cerca.length > 0 && (<>
                                        <div className={rotulo}>Cerca de acá</div>
                                        {cerca.map((c) => (
                                            <button key={c.tipo + c.id} onClick={() => { setSelInfra({ tipo: c.tipo, id: c.id }); if (c.tipo === "punto") setDrawerPunto(c.id); else setCajaDrawer(c.id); setCtx(null); }} className={fila}>
                                                {c.tipo === "punto" ? <MapPin size={13} className="text-[var(--accion)]" /> : <Box size={13} className="text-[var(--accion)]" />}
                                                <span className="min-w-0 truncate">Abrir {c.rotulo}</span>
                                                <span className="ml-auto pl-3 text-[10.5px] font-semibold text-muted-foreground tabular-nums">{Math.round(c.metros)} m</span>
                                            </button>
                                        ))}
                                        <div className="h-px bg-border my-1" />
                                    </>)}
                                    <div className={rotulo}>Agregar acá</div>
                                    {editarInfra && ll && <button onClick={() => { setCtx(null); void infra.ops.crearPunto({ lat: ll[0], lng: ll[1] }).then((r) => { if (r.ok) { setSelInfra({ tipo: "punto", id: r.data.id }); setDrawerPunto(r.data.id); } }); }} className={fila}><MapPinPlus size={13} className="text-[var(--accion)]" /> Punto de instalación <span className="text-muted-foreground">· poste o columna</span></button>}
                                    {red && ll && <button onClick={() => { setCtx(null); void infra.ops.crearCaja({ lat: ll[0], lng: ll[1] }).then((r) => { if (r.ok) { setSelInfra({ tipo: "caja", id: r.data.id }); setCajaDrawer(r.data.id); } }); }} className={fila}><Box size={13} className="text-[var(--accion)]" /> Caja estanca</button>}
                                    <button onClick={() => { setEditing(true); setColocarEn(ll || null); setPlaceDrawer(true); setCtx(null); }} className={fila}><Video size={13} className="text-[var(--accion)]" /> Cámara…</button>
                                    {ll && <button onClick={() => { placeGarita(ll); setCtx(null); }} className={fila}><Home size={13} className="text-[var(--accion)]" /> Puesto del guardia</button>}
                                    <div className="h-px bg-border my-1" />
                                    <div className={rotulo}>Dibujar desde acá</div>
                                    <button onClick={() => dibujar("lote")} className={fila}><LandPlot size={13} className="text-muted-foreground" /> Lote</button>
                                    <button onClick={() => dibujar("division")} className={fila}><Fence size={13} className="text-muted-foreground" /> División <span className="text-muted-foreground">· pared, tejido, alambrado</span></button>
                                    {red && <button onClick={() => { setEditing(true); setSelected(null); setTool("fibra"); setTrazo({ tipo: "fibra", desde: null, vertices: [] }); setCtx(null); toast.info({ title: "Tramo de fibra", description: "Tocá dónde empieza: un poste, una cámara o una caja." }); }} className={fila}><Cable size={13} className="text-muted-foreground" /> Tramo de fibra</button>}
                                    {red && <button onClick={() => { setEditing(true); setSelected(null); setTool("ethernet"); setTrazo({ tipo: "ethernet", desde: null, vertices: [] }); setCtx(null); toast.info({ title: "Tramo de ethernet", description: "Tocá dónde empieza: un poste, una cámara o una caja." }); }} className={fila}><EthernetPort size={13} className="text-muted-foreground" /> Tramo de ethernet</button>}
                                </>);
                            })()}
                            <div className="h-px bg-border my-1" />
                            <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Intrusión</div>
                            <button onClick={() => { setEditing(true); setIntrDrawer("line"); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Route size={13} className="text-sky-400" /> Definir cruce de línea</button>
                            <button onClick={() => { setEditing(true); setIntrDrawer("zone"); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><ShieldAlert size={13} className="text-sky-400" /> Definir zona de intrusión</button>
                            {/* Geocercas de los rastreadores GPS (22/11): desde el clic derecho en el plano, con el
                                centro —o el primer vértice— donde se hizo clic. Sólo si hay rastreadores: sin
                                ninguno no hay a quién avisarle que entró o salió. */}
                            {hayGps && (<>
                                <div className="h-px bg-border my-1" />
                                <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Geocercas GPS</div>
                                <button onClick={() => { pedirGeocerca({ que: "circulo", x: ctx.x, y: ctx.y }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><CircleDashed size={13} className="text-violet-400" /> Nueva geocerca acá</button>
                                <button onClick={() => { pedirGeocerca({ que: "libre", x: ctx.x, y: ctx.y }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Hexagon size={13} className="text-violet-400" /> Nueva de forma libre, desde acá</button>
                                <button onClick={() => { pedirGeocerca({ que: "ver" }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-muted-foreground">Ver las geocercas</button>
                            </>)}
                            {ctx.ll && (<>
                                <div className="h-px bg-border my-1" />
                                <button onClick={() => { const t = textoCoordenadas(ctx.ll!); navigator.clipboard?.writeText(t).catch(() => { }); toast.success({ title: "Coordenadas copiadas", description: t }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-muted-foreground"><Copy size={13} /> Copiar coordenadas <span className="ml-auto pl-3 text-[10.5px] tabular-nums">{textoCoordenadas(ctx.ll)}</span></button>
                            </>)}
                        </>) : ctx.type === "intr" ? (() => {
                            const g = ((data as any).intrusions || []).find((x: any) => x.id === ctx.id);
                            if (!g) return <button onClick={() => { removeIntr(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Borrar</button>;
                            return (<>
                                <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">{g.kind === "zone" ? <ShieldAlert size={11} className="text-sky-500" /> : <Route size={11} className="text-sky-500" />}{g.kind === "zone" ? "Zona de intrusión" : "Cruce de línea"}</div>
                                <button onClick={() => { setSchedEdit({ deviceId: g.deviceId, kind: g.kind, x: ctx.x, y: ctx.y, from: g.cond?.from || "", to: g.cond?.to || "", cls: g.cond?.cls || "all" }); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Clock size={13} className="text-sky-400" /> Horario de armado / reglas</button>
                                {g.kind === "line" && <button onClick={() => { const order = ["both", "fwd", "rev", "none"]; const cur = g.dir || "both"; setGeomDir(g.deviceId, order[(order.indexOf(cur) + 1) % order.length]); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><Compass size={13} className="text-emerald-400" /> Cambiar dirección ({(g.dir || "both") === "both" ? "ambas" : (g.dir === "fwd" ? "una" : g.dir === "rev" ? "otra" : "sin flecha")})</button>}
                                <button onClick={() => { setEditing(true); setIntrDrawer(g.kind); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><PencilIcon size={13} className="text-blue-400" /> Editar en panel</button>
                                <div className="h-px bg-border my-1" />
                                <button onClick={() => { removeIntr(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Borrar {g.kind === "zone" ? "zona" : "cruce"}</button>
                            </>);
                        })() : (<>
                            <button onClick={() => { renameStreet(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2"><PencilIcon size={13} /> Renombrar calle</button>
                            {editing && <button onClick={() => { removeStreet(ctx.id); setCtx(null); }} className="w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2 text-red-400"><Trash2 size={13} /> Borrar calle</button>}
                        </>)}
                    </div>
                )}

                {schedEdit && (
                    <div className="fixed z-[602] w-[232px] bg-popover border border-border rounded-xl shadow-2xl p-2.5 space-y-2" style={{ left: Math.min(schedEdit.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 252), top: Math.min(schedEdit.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 190) }} onClick={(e) => e.stopPropagation()}>
                        <div className="text-[11px] font-bold flex items-center gap-1.5"><Clock size={12} className="text-sky-500" /> Horario de armado</div>
                        <div className="flex items-center gap-1 text-[10px]"><span className="text-muted-foreground w-5">De</span><input type="time" value={schedEdit.from} onChange={(e) => setSchedEdit((p) => p ? { ...p, from: e.target.value } : p)} className="flex-1 h-7 px-1.5 rounded bg-background border border-border text-[11px] [color-scheme:dark]" /><span className="text-muted-foreground">a</span><input type="time" value={schedEdit.to} onChange={(e) => setSchedEdit((p) => p ? { ...p, to: e.target.value } : p)} className="flex-1 h-7 px-1.5 rounded bg-background border border-border text-[11px] [color-scheme:dark]" /></div>
                        <select value={schedEdit.cls} onChange={(e) => setSchedEdit((p) => p ? { ...p, cls: e.target.value } : p)} className="w-full h-7 px-1.5 rounded bg-background border border-border text-[11px]"><option value="all">Alertar: todo</option><option value="human">Alertar: solo persona</option><option value="vehicle">Alertar: solo auto</option></select>
                        <div className="text-[9px] text-muted-foreground leading-tight">Sin horario = siempre armada. Fuera de la franja la geometría queda dormida (gris).</div>
                        <div className="flex gap-1"><button onClick={() => { setGeomCond(schedEdit.deviceId, schedEdit.kind, { from: schedEdit.from || undefined, to: schedEdit.to || undefined, cls: schedEdit.cls }); setSchedEdit(null); }} className="flex-1 py-1.5 rounded-lg bg-sky-600 text-white text-[11px] font-bold">Guardar</button><button onClick={() => { setGeomCond(schedEdit.deviceId, schedEdit.kind, undefined); setSchedEdit(null); }} className="px-2 py-1.5 rounded-lg bg-accent text-[11px] font-bold">Quitar</button><button onClick={() => setSchedEdit(null)} className="px-2 py-1.5 rounded-lg bg-accent text-[11px]"><X size={11} /></button></div>
                    </div>
                )}
                {intrPick && (() => {
                    const list: any[] = intrCamList.filter((c) => { const k = geomKinds(c.id); return k.line || k.zone; });
                    const sel = list.find((c) => c.id === intrPickCam);
                    const q = camSearch.trim().toLowerCase();
                    const filtered = q ? list.filter((c) => `${c.name} ${c.nvrName || ""} ${c.ch ?? ""}`.toLowerCase().includes(q)) : list;
                    return (
                    <div className="fixed inset-0 z-[700] bg-black/50 flex items-center justify-center" onClick={() => setIntrPick(null)}>
                        <div className="bg-popover border border-border rounded-xl shadow-2xl p-4 flex gap-4" onClick={(e) => e.stopPropagation()}>
                            <div className="w-[300px]">
                                <div className="text-sm font-bold mb-2 flex items-center gap-2">{intrPick.kind === "zone" ? <ShieldAlert size={15} className="text-sky-500" /> : <Route size={15} className="text-sky-500" />} {intrPick.kind === "zone" ? "Nueva zona de intrusión" : "Nuevo cruce de línea"}</div>
                                <div className="flex gap-1.5 mb-3">
                                    <button onClick={() => setIntrPick({ kind: "line" })} className={cn("flex-1 py-1.5 rounded-md text-xs font-bold flex items-center justify-center gap-1", intrPick.kind === "line" ? "bg-sky-600 text-white" : "bg-accent")}><Route size={13} /> Cruce</button>
                                    <button onClick={() => setIntrPick({ kind: "zone" })} className={cn("flex-1 py-1.5 rounded-md text-xs font-bold flex items-center justify-center gap-1", intrPick.kind === "zone" ? "bg-sky-600 text-white" : "bg-accent")}><ShieldAlert size={13} /> Zona</button>
                                </div>
                                <p className="text-xs text-muted-foreground mb-1.5">¿De qué cámara es?</p>
                                <div className="relative mb-3">
                                    <button type="button" onClick={() => setCamOpen((v) => !v)} className="w-full h-9 px-3 rounded-md bg-background border border-border text-sm flex items-center justify-between hover:bg-accent/50 transition-colors">
                                        <span className={cn("truncate", !sel && "text-muted-foreground")}>{sel ? `${sel.name}${sel.nvrName ? ` · ${sel.nvrName}${sel.ch != null ? " CH" + sel.ch : ""}` : ""}` : "Elegí una cámara…"}</span>
                                        <ChevronDown size={14} className={cn("text-muted-foreground shrink-0 transition-transform", camOpen && "rotate-180")} />
                                    </button>
                                    {camOpen && (
                                        <div className="absolute z-[710] mt-1 left-0 right-0 bg-popover border border-border rounded-xl shadow-2xl overflow-hidden">
                                            <div className="p-1.5 border-b border-border">
                                                <div className="relative">
                                                    <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                                                    <input autoFocus value={camSearch} onChange={(e) => setCamSearch(e.target.value)} placeholder="Buscar cámara / NVR / canal…" className="w-full h-8 pl-7 pr-2 rounded-lg bg-background border border-border text-xs focus:outline-none focus:ring-1 focus:ring-sky-500" />
                                                </div>
                                            </div>
                                            <div className="max-h-[210px] overflow-y-auto custom-scrollbar py-1">
                                                {filtered.length === 0 && <div className="px-3 py-3 text-xs text-muted-foreground text-center">{geomLoading ? "Cargando analíticas…" : "Sin resultados"}</div>}
                                                {filtered.map((c) => { const k = geomKinds(c.id); const tipo = k.line && k.zone ? "Cruce+Zona" : k.zone ? "Zona" : "Cruce"; return (
                                                    <button key={c.id} onClick={() => { setIntrPickCam(c.id); setCamOpen(false); setCamSearch(""); }} className={cn("w-full text-left px-3 py-1.5 text-xs hover:bg-accent flex items-center justify-between gap-2 transition-colors", intrPickCam === c.id && "bg-accent")}>
                                                        <span className="truncate"><span className="font-bold">{c.name}</span>{c.nvrName ? <span className="text-muted-foreground"> · {c.nvrName}{c.ch != null ? ` CH${c.ch}` : ""}</span> : null}</span>
                                                        <span className={cn("shrink-0 text-[9px] font-extrabold px-1.5 py-0.5 rounded", tipo === "Zona" ? "bg-rose-500/15 text-rose-400" : tipo === "Cruce" ? "bg-sky-500/15 text-sky-400" : "bg-violet-500/15 text-violet-400")}>{tipo}</span>
                                                    </button>
                                                ); })}
                                            </div>
                                        </div>
                                    )}
                                </div>
                                <div className="flex gap-2">
                                    <button disabled={!intrPickCam} onClick={() => { setIntrDraw({ kind: intrPick.kind, deviceId: intrPickCam }); setDraftIntr([]); setIntrPick(null); }} className="flex-1 py-1.5 rounded-md bg-sky-600 text-white font-bold text-sm disabled:opacity-40">Dibujar</button>
                                    <button onClick={() => setIntrPick(null)} className="px-3 py-1.5 rounded-md bg-accent text-sm">Cancelar</button>
                                </div>
                            </div>
                            <div className="w-[260px] flex flex-col">
                                <div className="text-[11px] font-bold text-muted-foreground mb-1.5">Analítica en la cámara</div>
                                <div className="relative w-[260px] h-[150px] bg-black rounded-lg overflow-hidden ring-1 ring-border flex items-center justify-center">
                                    {intrPickCam ? (<>
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={`/api/snapshot/${intrPickCam}?t=intr`} alt="" className="absolute inset-0 w-full h-full object-cover" />
                                        <MiniGeomOverlay geom={intrGeomPrev[intrPickCam]} />
                                        {!intrGeomPrev[intrPickCam] && <span className="relative text-[10px] text-white/70">Cargando analítica…</span>}
                                    </>) : <span className="text-[11px] text-muted-foreground px-3 text-center">Elegí una cámara para ver su línea/zona</span>}
                                </div>
                                {sel && sel.nvrName && <div className="text-[10px] text-muted-foreground mt-1.5 truncate">{sel.nvrName}{sel.ch != null ? ` · CH ${sel.ch}` : ""}</div>}
                                <p className="text-[10px] text-muted-foreground mt-auto pt-2">La referencia azul marca qué cruza la cámara: dibujá la línea/zona en el mapa con esa orientación.</p>
                            </div>
                        </div>
                    </div>
                    );
                })()}
                {intrDraw && (
                    <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-[650] bg-popover/95 border border-border rounded-xl shadow-2xl px-3 py-2 flex items-center gap-2 backdrop-blur">
                        <div className="relative w-[64px] h-[40px] rounded-md overflow-hidden bg-black ring-1 ring-border shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/snapshot/${intrDraw.deviceId}?t=ref`} alt="" className="absolute inset-0 w-full h-full object-cover" />
                            <MiniGeomOverlay geom={intrGeomPrev[intrDraw.deviceId]} />
                        </div>
                        <span className="text-xs font-bold">{intrDraw.kind === "zone" ? "Zona" : "Cruce"} · {devById[intrDraw.deviceId]?.name || intrCamList.find((c) => c.id === intrDraw.deviceId)?.name || "Cámara"} · {draftIntr.length} pts</span>
                        <button onClick={commitIntr} disabled={draftIntr.length < (intrDraw.kind === "zone" ? 3 : 2)} className="px-3 py-1.5 rounded-md bg-sky-600 text-white font-bold text-xs disabled:opacity-40 flex items-center gap-1"><Check size={13} /> Finalizar</button>
                        <button onClick={() => setDraftIntr((p) => p.slice(0, -1))} className="px-2 py-1.5 rounded-md bg-accent"><Undo2 size={13} /></button>
                        <button onClick={() => { setDraftIntr([]); setIntrDraw(null); }} className="px-2 py-1.5 rounded-md bg-accent"><X size={13} /></button>
                    </div>
                )}

{placeDrawer && !camCustom && !intrDrawer && (
                    <div className="absolute top-0 right-0 bottom-0 z-[680] w-[320px] bg-card/95 backdrop-blur-xl border-l border-border shadow-2xl flex flex-col">
                        <div className="flex items-center justify-between px-3 py-2.5 border-b border-border shrink-0">
                            <div className="text-sm font-bold flex items-center gap-2"><Video size={15} className="text-blue-400" /> Colocar cámara</div>
                            <button onClick={() => { setPlaceDrawer(false); setColocarEn(null); }} className={gbtn}><X size={15} /></button>
                        </div>
                        <div className="px-2.5 pt-2 pb-1 shrink-0">
                            <div className="relative"><Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" /><input value={placeSearch} onChange={(e) => setPlaceSearch(e.target.value)} placeholder="Buscar cámara…" className="w-full h-8 pl-7 pr-2 rounded-lg bg-background border border-border text-xs focus:outline-none focus:ring-1 focus:ring-blue-500" /></div>
                            <p className="text-[10px] text-muted-foreground mt-1.5">{colocarEn ? "La que elijas va donde hiciste clic derecho." : "Arrastrá una cámara al mapa, o tocá “Colocar” y hacé clic en el punto."}</p>
                        </div>
                        <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                            {placeFiltered.length === 0 && <div className="text-xs text-muted-foreground p-3 text-center">{unplaced.length === 0 ? "Todas las cámaras ya están ubicadas." : "Sin resultados."}</div>}
                            {placeFiltered.map((d: any) => (
                                <div key={d.id} draggable onDragStart={(e) => { e.dataTransfer.setData("text/camId", d.id); e.dataTransfer.effectAllowed = "copy"; }}
                                    className={cn("rounded-xl border border-border bg-background/60 p-1.5 flex items-center gap-2 cursor-grab active:cursor-grabbing", pendingCam === d.id && "ring-1 ring-blue-500")}>
                                    <div className="relative w-[72px] h-[44px] rounded-md overflow-hidden bg-black shrink-0 ring-1 ring-border">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={`/api/snapshot/${d.id}?w=320&t=pl`} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" draggable={false} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="text-[12px] font-bold truncate">{d.name}</div>
                                        <div className="mt-0.5"><span className={cn("text-[9px] font-bold px-1.5 py-0.5 rounded", d.deviceType === "LPR_CAMERA" ? "bg-amber-500/15 text-amber-400" : "bg-sky-500/15 text-sky-400")}>{d.deviceType === "LPR_CAMERA" ? "LPR" : "Cámara"}</span></div>
                                    </div>
                                    <button onClick={() => {
                                        setEditing(true);
                                        if (colocarEn) { const ll = colocarEn; setData((dd) => dd ? { ...dd, cameras: [...dd.cameras.filter((c) => c.deviceId !== d.id), { deviceId: d.id, lat: ll[0], lng: ll[1] }] } : dd); setColocarEn(null); setPlaceDrawer(false); toast.info({ title: `${d.name} ubicada`, description: "Guardá el mapa para que quede." }); }
                                        else { setPendingCam(d.id); setTool("camera"); }
                                    }} className="text-[10px] font-bold px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-500 shrink-0">Colocar</button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {intrDrawer && !camCustom && (() => {
                    const kind = intrDrawer;
                    const list = intrCamList.filter((c) => { const k = geomKinds(c.id); return kind === "line" ? k.line : k.zone; });
                    const drawnOf = (id: string) => ((data as any).intrusions || []).find((g: any) => g.deviceId === id && g.kind === kind);
                    const drawnCount = list.filter((c) => drawnOf(c.id)).length;
                    return (
                        <div className="absolute top-0 right-0 bottom-0 z-[680] w-[320px] bg-card/95 backdrop-blur-xl border-l border-border shadow-2xl flex flex-col">
                            <div className="flex items-center justify-between px-3 py-2.5 border-b border-border shrink-0">
                                <div className="text-sm font-bold flex items-center gap-2">{kind === "zone" ? <ShieldAlert size={15} className="text-sky-500" /> : <Route size={15} className="text-sky-500" />} {kind === "zone" ? "Zonas de intrusión" : "Cruces de línea"} <span className="text-[11px] font-semibold text-muted-foreground">{drawnCount}/{list.length}</span></div>
                                <button onClick={() => setIntrDrawer(null)} className={gbtn}><X size={15} /></button>
                            </div>
                            <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-2">
                                {geomLoading && list.length === 0 && <div className="text-xs text-muted-foreground flex items-center gap-2 p-3"><Loader2 size={14} className="animate-spin" /> Cargando analíticas…</div>}
                                {!geomLoading && list.length === 0 && <div className="text-xs text-muted-foreground p-3">Ninguna cámara con {kind === "zone" ? "zona" : "cruce"} configurado.</div>}
                                {list.map((c) => { const drawn = drawnOf(c.id); const stale = !!(drawn && drawn.nvrSig && intrGeomPrev[c.id] && drawn.nvrSig !== sigOf(intrGeomPrev[c.id], kind)); return (
                                    <div key={c.id} className="rounded-xl border border-border bg-background/60 p-2 flex gap-2">
                                        <div className="relative w-[84px] h-[52px] rounded-md overflow-hidden bg-black shrink-0 ring-1 ring-border">
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={`/api/snapshot/${c.id}?w=320&t=dr`} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" />
                                            <MiniGeomOverlay geom={intrGeomPrev[c.id]} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="text-[12px] font-bold truncate">{c.name}</div>
                                            <div className="text-[10px] text-muted-foreground truncate">{c.nvrName || "—"}{c.ch != null ? ` · CH ${c.ch}` : ""}</div>
                                            <div className="mt-0.5">{drawn ? <span className="text-[9px] font-bold uppercase text-emerald-500">● Dibujado ({drawn.points.length} pts)</span> : <span className="text-[9px] font-bold uppercase text-amber-500">● Pendiente</span>}{(intrCounts[c.id] || 0) > 0 && <span className="ml-1.5 text-[9px] font-bold text-muted-foreground">Hoy: {intrCounts[c.id]}</span>}</div>
                                            <div className="mt-1 flex gap-1 flex-wrap">{stale && <span className="w-full text-[9px] font-bold text-amber-500 flex items-center gap-1 mb-0.5"><ShieldAlert size={10} /> Desactualizada: la analítica cambió en la cámara, redibujá</span>}
                                                <button onClick={() => { setIntrDraw({ kind, deviceId: c.id }); setDraftIntr([]); setIntrPickCam(c.id); setIntrDrawer(null); }} className="text-[10px] font-bold px-2 py-0.5 rounded bg-sky-600 text-white hover:bg-sky-500">{drawn ? "Redibujar" : "Dibujar"}</button>
                                                {!drawn && placedIds.has(c.id) && <button onClick={() => suggestGeom(c.id, kind)} title="Crear una sugerencia segun la orientacion de la camara" className="text-[10px] font-bold px-2 py-0.5 rounded bg-violet-600/80 text-white hover:bg-violet-600">Sugerir</button>}
                                                {drawn && <button onClick={() => { if (mapRef.current && drawn.points[0]) mapRef.current.setView(drawn.points[0], Math.max(mapRef.current.getZoom(), 18)); }} className="text-[10px] font-bold px-2 py-0.5 rounded bg-accent">Ver</button>}
                                                {drawn && <button onClick={() => removeIntr(drawn.id)} title="Borrar del mapa" className="text-[10px] font-bold px-2 py-0.5 rounded bg-accent text-red-400"><Trash2 size={11} /></button>}
                                                {drawn && kind === "line" && <button onClick={() => { const cur = drawn.dir || "both"; const order = ["both", "fwd", "rev", "none"]; setGeomDir(c.id, order[(order.indexOf(cur) + 1) % order.length]); }} title="DirecciÃ³n de la flecha del cruce" className="text-[10px] font-bold px-2 py-0.5 rounded bg-accent">{(() => { const dd = drawn.dir || "both"; return dd === "both" ? "â Ambas" : dd === "fwd" ? "â Una" : dd === "rev" ? "â Otra" : "â Sin flecha"; })()}</button>}
                                                {drawn && <button onClick={() => { setCondEdit({ deviceId: c.id, kind }); setCondForm({ from: drawn.cond?.from || "", to: drawn.cond?.to || "", cls: drawn.cond?.cls || "all" }); }} className={cn("text-[10px] font-bold px-2 py-0.5 rounded inline-flex items-center gap-1", drawn.cond && (drawn.cond.from || (drawn.cond.cls && drawn.cond.cls !== "all")) ? "bg-sky-500/20 text-sky-400" : "bg-accent")}><Clock size={10} />{drawn.cond && (drawn.cond.from || (drawn.cond.cls && drawn.cond.cls !== "all")) ? `${drawn.cond.from && drawn.cond.to ? drawn.cond.from + "-" + drawn.cond.to : ""}${drawn.cond.cls && drawn.cond.cls !== "all" ? " " + (drawn.cond.cls === "human" ? "Pers" : "Auto") : ""}`.trim() || "Horario" : "Horario"}</button>}
                                                {condEdit && condEdit.deviceId === c.id && condEdit.kind === kind && (
                                                    <div className="w-full mt-1.5 border-t border-border pt-1.5 flex flex-col gap-1.5">
                                                        <div className="flex items-center gap-1 text-[10px]"><span className="text-muted-foreground w-5">De</span><input type="time" value={condForm.from} onChange={(e) => setCondForm((f) => ({ ...f, from: e.target.value }))} className="flex-1 h-7 px-1.5 rounded bg-background border border-border text-[11px] [color-scheme:dark]" /><span className="text-muted-foreground">a</span><input type="time" value={condForm.to} onChange={(e) => setCondForm((f) => ({ ...f, to: e.target.value }))} className="flex-1 h-7 px-1.5 rounded bg-background border border-border text-[11px] [color-scheme:dark]" /></div>
                                                        <select value={condForm.cls} onChange={(e) => setCondForm((f) => ({ ...f, cls: e.target.value }))} className="h-7 px-1.5 rounded bg-background border border-border text-[11px]"><option value="all">Alertar: todo</option><option value="human">Alertar: solo persona</option><option value="vehicle">Alertar: solo auto</option></select>
                                                        <div className="flex gap-1"><button onClick={() => { setGeomCond(c.id, kind, { from: condForm.from || undefined, to: condForm.to || undefined, cls: condForm.cls }); setCondEdit(null); }} className="flex-1 py-1 rounded bg-sky-600 text-white text-[10px] font-bold">Guardar</button><button onClick={() => { setGeomCond(c.id, kind, undefined); setCondEdit(null); }} className="px-2 py-1 rounded bg-accent text-[10px] font-bold">Quitar</button><button onClick={() => setCondEdit(null)} className="px-2 py-1 rounded bg-accent text-[10px]"><X size={10} /></button></div>
                                                        <p className="text-[9px] text-muted-foreground">Fuera de ese rango/clase, no suena ni parpadea (igual queda en el historial).</p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ); })}
                            </div>
                        </div>
                    );
                })()}

                {/* Drawer de lote (edición) */}
                <AnimatePresence>
                    {loteModal && (
                        <LoteDrawer value={loteModal} slots={slots}
                            onChange={(patch) => setLoteModal((m) => m ? { ...m, ...patch } : m)}
                            onSave={saveLoteModal}
                            onClose={() => setLoteModal(null)}
                            onDelete={loteModal.mode === "edit" && loteModal.id ? () => { const id = loteModal.id!; setLoteModal(null); removeLote(id); } : undefined}
                        />
                    )}
                </AnimatePresence>

                {/* La galería del punto elegido en el menú contextual (9/12). */}
                {!pared && <GaleriaPunto punto={galeria} alCerrar={() => setGaleria(null)}
                    alCambiar={(p, n) => setEnGaleria((e) => (e[p.clase][p.id] || 0) === n ? e : { ...e, [p.clase]: { ...e[p.clase], [p.id]: n } })} />}
                {!pared && infra.datos?.red && (
                    <DrawerCaja caja={infra.datos.red.cajas.find((k) => k.id === cajaDrawer && !k.puntoId) || null} datos={infra.datos} ops={infra.ops} alCerrar={() => setCajaDrawer(null)}
                        fotos={cajaDrawer ? enGaleria.caja[cajaDrawer] : undefined}
                        alAbrirGaleria={(k) => setGaleria({ clase: "caja", id: k.id, nombre: `Caja ${k.nombre}` })}
                        alCambiarFotos={(k, n) => setEnGaleria((e) => (e.caja[k.id] || 0) === n ? e : { ...e, caja: { ...e.caja, [k.id]: n } })} />
                )}
                {!pared && infra.datos?.puede.red && <ImportarPlanilla abierto={importando} alCerrar={() => setImportando(false)} alAplicado={() => infra.recargar()} />}
                {/* «Editar punto» (14/12): sin velo, el mapa sigue de uso detrás. */}
                {!pared && infra.datos && (
                    <DrawerPunto puntoId={drawerPunto} datos={infra.datos} ops={infra.ops} administraciones={administraciones}
                        equipos={devices.map((d: { id: string; name: string }) => ({ id: d.id, name: d.name })).sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "es"))}
                        legado={drawerPunto ? legadoDe(drawerPunto) : []} seleccion={selInfra} alElegir={setSelInfra}
                        alCerrar={() => { setDrawerPunto(null); setSelInfra(null); }}
                        fotos={drawerPunto ? enGaleria.punto[drawerPunto] : undefined}
                        alAbrirGaleria={(id, nombre) => setGaleria({ clase: "punto", id, nombre })}
                        alCambiarFotos={(id, n) => setEnGaleria((e) => (e.punto[id] || 0) === n ? e : { ...e, punto: { ...e.punto, [id]: n } })} />
                )}
                {!pared && infra.datos && (
                    <AsociarAPunto camara={asociando} puntos={infra.datos.puntos} ops={infra.ops} alCerrar={() => setAsociando(null)}
                        alListo={(puntoId) => { setAsociando(null); setDrawerPunto(puntoId); setSelInfra({ tipo: "punto", id: puntoId }); toast.success({ title: "Cámara asociada al punto" }); }} />
                )}
                {/* Ver el vivo de las cámaras de un punto (13/12). El video se monta sólo con el modal abierto. */}
                {!pared && vivoPunto && (() => {
                    const p = infra.datos?.puntos.find((x) => x.id === vivoPunto);
                    const ids = idsVivoDe(vivoPunto);
                    if (!p) return null;
                    return (
                        <div className="fixed inset-0 z-[650] bg-black/70 grid place-items-center p-4" onClick={() => setVivoPunto(null)}>
                            <div onClick={(e) => e.stopPropagation()} className="w-[min(760px,95vw)] max-h-[90vh] bg-popover border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
                                <div className="px-4 py-2.5 border-b border-border flex items-center justify-between">
                                    <p className="text-sm font-bold flex items-center gap-1.5"><Radio size={13} className="text-red-400" /> Cámaras del punto #{p.n}{p.nota ? ` · ${p.nota}` : ""}</p>
                                    <button onClick={() => setVivoPunto(null)} className="text-muted-foreground hover:text-foreground"><X size={18} /></button>
                                </div>
                                <div className={cn("p-2 grid gap-2 overflow-y-auto", ids.length <= 1 ? "grid-cols-1" : "grid-cols-2")}>
                                    {ids.map((id) => (
                                        <div key={id} className="rounded-lg overflow-hidden bg-black">
                                            <LiveMp4 deviceId={id} className="block w-full aspect-video object-cover bg-black" />
                                            <div className="px-2 py-1 bg-black/80 text-white text-[11px] font-bold truncate">{devById[id]?.name || "Cámara"}</div>
                                        </div>
                                    ))}
                                    {ids.length === 0 && <p className="text-[12px] text-muted-foreground p-6 text-center">Este punto no tiene cámaras enlazadas todavía.</p>}
                                </div>
                            </div>
                        </div>
                    );
                })()}
                {confirmacion}
                {/* Renombrar puesto o calle desde el menú contextual (6/12). Diálogo mínimo: Enter guarda, Escape cierra. */}
                {renEl && (() => {
                    const guardar = () => {
                        const n = (renEl.name || "").trim();
                        if (n) {
                            const next = renEl.kind === "garita"
                                ? { ...data, garitas: (data.garitas || []).map((g) => g.id === renEl.id ? { ...g, name: n } : g) }
                                : { ...data, streets: data.streets.map((s) => s.id === renEl.id ? { ...s, name: n } : s) };
                            persistNow(next, renEl.kind === "garita" ? "Puesto renombrado" : "Calle renombrada");
                        }
                        setRenEl(null);
                    };
                    const esCalle = renEl.kind === "calle";
                    return (
                        <div className="fixed inset-0 z-[3000] grid place-items-center bg-black/40" onClick={() => setRenEl(null)}>
                            <div className="w-[300px] rounded-2xl border border-border bg-background p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
                                <label className="block text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-1.5">{esCalle ? "Nombre de la calle" : "Nombre del puesto"}</label>
                                <input autoFocus value={renEl.name} onChange={(e) => setRenEl((r) => r ? { ...r, name: e.target.value } : r)}
                                    onKeyDown={(e) => { if (e.key === "Enter") guardar(); if (e.key === "Escape") setRenEl(null); }}
                                    placeholder={esCalle ? "Av. Principal, Calle 2…" : "Puesto 1, Delta…"} className="w-full h-9 px-3 rounded-lg border border-border bg-background text-sm font-semibold outline-none focus:ring-2 focus:ring-[var(--accion)]" />
                                <div className="mt-3 flex justify-end gap-2">
                                    <button onClick={() => setRenEl(null)} className="h-8 px-3 rounded-lg text-sm text-muted-foreground hover:bg-accent">Cancelar</button>
                                    <button onClick={guardar} className="h-8 px-3 rounded-lg text-sm font-semibold bg-[var(--accion)] text-white hover:brightness-110">Guardar</button>
                                </div>
                            </div>
                        </div>
                    );
                })()}

                {/* Drawer de ficha del lote (clic en el lote) */}
                <AnimatePresence>
                    {loteDetail && (
                        <MapDrawer title={loteDetail.lote.name || "Lote"} icon={LandPlot} accent="purple"
                            subtitle={loteDetail.data?.sector ? `Sector ${loteDetail.data.sector}${loteDetail.data.unidad ? ` · ${loteDetail.data.unidad}` : ""}` : (loteDetail.lote.parkingSlotId ? "Plaza vinculada" : "Sin plaza vinculada")}
                            onClose={() => setLoteDetail(null)}>
                            {loteDetail.loading ? (
                                <div className="flex items-center justify-center py-10 text-muted-foreground"><Loader2 size={18} className="animate-spin mr-2" /> Cargando ficha…</div>
                            ) : !loteDetail.lote.parkingSlotId ? (
                                <div className="rounded-xl border border-border bg-background/40 p-4 text-center space-y-3">
                                    <SquareParking size={22} className="mx-auto text-muted-foreground" />
                                    <p className="text-xs text-muted-foreground">Este lote no está vinculado a una plaza de parking. Vinculalo para ver residentes, matrículas y movimientos.</p>
                                    <button onClick={() => { const l = loteDetail.lote; setLoteDetail(null); setLoteModal({ mode: "edit", id: l.id, name: l.name || "", parkingSlotId: l.parkingSlotId || "", points: l.points }); }}
                                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-500">Vincular a plaza</button>
                                </div>
                            ) : (
                                <>
                                    {/* Residentes y matrículas */}
                                    <div className="rounded-xl border border-border bg-background/40 overflow-hidden">
                                        <div className="flex items-center gap-2 px-3 h-9 border-b border-border"><UserIcon size={13} className="text-blue-500" /><span className="text-[11px] font-black uppercase tracking-widest text-muted-foreground">Residentes</span></div>
                                        <div className="p-2 space-y-2">
                                            {(loteDetail.data?.residentes || []).length ? (loteDetail.data!.residentes.map((r) => (
                                                <div key={r.id} className="px-2 py-1.5 rounded-lg hover:bg-accent/40">
                                                    <p className="text-[13px] font-semibold text-foreground">{r.nombre}</p>
                                                    <div className="flex flex-wrap gap-1 mt-1">
                                                        {r.matriculas.length ? r.matriculas.map((m) => (
                                                            <span key={m} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-300 text-[11px] font-mono font-bold"><Car size={10} /> {m}</span>
                                                        )) : <span className="text-[11px] text-muted-foreground">Sin matrículas</span>}
                                                    </div>
                                                </div>
                                            ))) : <p className="px-2 py-3 text-[12px] text-muted-foreground text-center">Sin residentes asignados</p>}
                                        </div>
                                    </div>

                                    {/* Últimos movimientos */}
                                    <div className="rounded-xl border border-border bg-background/40 overflow-hidden">
                                        <div className="flex items-center gap-2 px-3 h-9 border-b border-border"><Clock size={13} className="text-emerald-500" /><span className="text-[11px] font-black uppercase tracking-widest text-muted-foreground">Últimos movimientos</span></div>
                                        <div className="p-1.5 space-y-0.5">
                                            {(loteDetail.data?.movimientos || []).length ? (loteDetail.data!.movimientos.map((m) => {
                                                const ent = m.dir === "ENTRY";
                                                return (
                                                    <div key={m.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-accent/40">
                                                        {ent ? <LogIn size={14} className="text-emerald-500 shrink-0" /> : <LogOut size={14} className="text-orange-500 shrink-0" />}
                                                        <div className="min-w-0 flex-1">
                                                            <p className="text-[12px] font-mono font-bold text-foreground truncate">{m.plate || "S/L"}</p>
                                                            <p className="text-[10px] text-muted-foreground truncate">{m.camara || ""}</p>
                                                        </div>
                                                        <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">{fechaHora(m.ts)}</span>
                                                    </div>
                                                );
                                            })) : <p className="px-2 py-3 text-[12px] text-muted-foreground text-center">Sin movimientos recientes</p>}
                                        </div>
                                    </div>

                                    <button onClick={() => { const l = loteDetail.lote; setLoteDetail(null); setLoteModal({ mode: "edit", id: l.id, name: l.name || "", parkingSlotId: l.parkingSlotId || "", points: l.points }); }}
                                        className="w-full h-9 rounded-lg text-xs font-bold text-muted-foreground border border-border hover:bg-accent flex items-center justify-center gap-1.5"><PencilIcon size={13} /> Editar lote</button>
                                </>
                            )}
                        </MapDrawer>
                    )}
                </AnimatePresence>

                {/* Drawer de bitácora (clic derecho en tablet → Bitácora) */}
                <AnimatePresence>
                    {bitacora && (
                        <MapDrawer title="Bitácora" subtitle={bitacora.guardName || "Todas"} icon={BookText} accent="emerald" onClose={() => setBitacora(null)}>
                            {bitacora.loading ? (
                                <div className="flex items-center justify-center py-10 text-muted-foreground"><Loader2 size={18} className="animate-spin mr-2" /> Cargando bitácora…</div>
                            ) : bitacora.entries.length ? (
                                bitacora.entries.map((e: any) => (
                                    <div key={e.id} className="rounded-xl border border-border bg-background/40 p-2.5">
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-[10px] font-black uppercase tracking-wide">{e.type || "NOTA"}</span>
                                            {e.plate && <span className="px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-300 text-[11px] font-mono font-bold">{e.plate}</span>}
                                            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">{fechaHora(e.timestamp)}</span>
                                        </div>
                                        {e.name && <p className="text-[12px] font-semibold text-foreground">{e.name}{e.company ? ` · ${e.company}` : ""}</p>}
                                        {e.destination && <p className="text-[11px] text-muted-foreground">→ {e.destination}</p>}
                                        {e.notes && <p className="text-[11px] text-muted-foreground mt-0.5 flex items-start gap-1"><StickyNote size={11} className="mt-0.5 shrink-0" /> {e.notes}</p>}
                                    </div>
                                ))
                            ) : (
                                <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground/60"><BookText size={22} /><span className="text-xs">Sin registros de esta tablet</span></div>
                            )}
                        </MapDrawer>
                    )}
                </AnimatePresence>

                {/* Drawer: personalizar cámara (dirección / tamaño / color) */}
                <AnimatePresence>
                    {camCustom && (() => {
                        const cc = camCustom;
                        const setCam = (patch: Partial<{ rumbo: number; size: number; color: string }>) => {
                            const next = { ...cc, ...patch };
                            setCamCustom(next);
                            setData((d) => d ? { ...d, cameras: d.cameras.map((x) => x.deviceId === cc.deviceId ? { ...x, rumbo: next.rumbo, size: next.size, color: next.color } : x) } : d);
                        };
                        const guardarCam = () => {
                            const next = { ...data, cameras: data.cameras.map((x) => x.deviceId === cc.deviceId ? { ...x, rumbo: cc.rumbo, size: cc.size, color: cc.color } : x) };
                            setCamCustom(null); persistNow(next, "Cámara personalizada");
                        };
                        const dirs: [string, number][] = [["N", 0], ["NE", 45], ["E", 90], ["SE", 135], ["S", 180], ["SO", 225], ["O", 270], ["NO", 315]];
                        return (
                            <MapDrawer title="Cámara" subtitle={devById[cc.deviceId]?.name || "Ícono"} icon={Compass} accent="purple" onClose={() => setCamCustom(null)}>
                                <div className="flex items-center justify-center py-6 rounded-xl border border-border bg-background/40" dangerouslySetInnerHTML={{ __html: `<div style="position:relative">${camHtml({ rumbo: cc.rumbo, size: cc.size, color: cc.color })}</div>` }} />
                                <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Dirección (hacia dónde apunta)</p>
                                    <div className="grid grid-cols-4 gap-1">{dirs.map(([l, d]) => <button key={l} onClick={() => setCam({ rumbo: d })} className={cn("h-8 rounded-lg text-[11px] font-bold transition-colors", Math.round(cc.rumbo) === d ? "bg-blue-600 text-white" : "bg-background border border-border text-muted-foreground hover:text-foreground")}>{l}</button>)}</div>
                                    <input type="range" min={0} max={359} value={cc.rumbo} onChange={(e) => setCam({ rumbo: +e.target.value })} className="w-full accent-blue-600" />
                                    <p className="text-[11px] text-muted-foreground text-center tabular-nums">{Math.round(cc.rumbo)}°</p>
                                </div>
                                <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tamaño</p>
                                    <input type="range" min={22} max={54} value={cc.size} onChange={(e) => setCam({ size: +e.target.value })} className="w-full accent-blue-600" />
                                </div>
                                <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Color</p>
                                    <div className="flex flex-wrap gap-2">{CAM_COLORS.map((c) => <button key={c} onClick={() => setCam({ color: c })} style={{ background: c }} className={cn("h-7 w-7 rounded-full border-2 transition-all", cc.color === c ? "border-blue-500 ring-2 ring-blue-500/40 scale-110" : "border-white/40")} />)}</div>
                                </div>
                                <div className="flex gap-2 pt-1">
                                    <button onClick={() => setCamCustom(null)} className="flex-1 h-9 rounded-lg text-xs font-bold text-muted-foreground hover:bg-accent">Cerrar</button>
                                    <button onClick={guardarCam} className="flex-1 h-9 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-500 flex items-center justify-center gap-1.5"><Check size={14} /> Guardar</button>
                                </div>
                            </MapDrawer>
                        );
                    })()}
                </AnimatePresence>

                {/* Drawer: color / grosor de la línea de división */}
                <AnimatePresence>
                    {divCustom && (() => {
                        const dc = divCustom;
                        const setDiv = (patch: Partial<{ tipo: DivTipo; color: string; weight: number }>) => {
                            const next = { ...dc, ...patch };
                            setDivCustom(next);
                            setData((d) => d ? ({ ...d, divisions: ((d as any).divisions || []).map((x: any) => x.id === dc.id ? { ...x, tipo: next.tipo, color: next.color, weight: next.weight } : x) }) as any : d);
                        };
                        const guardarDiv = () => {
                            const next = { ...data, divisions: ((data as any).divisions || []).map((x: any) => x.id === dc.id ? { ...x, tipo: dc.tipo, color: dc.color, weight: dc.weight } : x) } as any;
                            setDivCustom(null); persistNow(next, "Línea actualizada");
                        };
                        return (
                            <MapDrawer title="División" subtitle={DIV_STYLE[dc.tipo].label} icon={Fence} accent="blue" onClose={() => setDivCustom(null)}>
                                <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tipo</p>
                                    <div className="flex gap-1">{(["pared", "tejido", "alambrado"] as DivTipo[]).map((tp) => <button key={tp} onClick={() => setDiv({ tipo: tp, color: DIV_STYLE[tp].color, weight: DIV_STYLE[tp].weight })} className={cn("flex-1 h-8 rounded-lg text-[11px] font-bold border transition-colors", dc.tipo === tp ? "bg-blue-600 text-white border-blue-600" : "bg-background border-border text-muted-foreground hover:text-foreground")}>{DIV_STYLE[tp].label}</button>)}</div>
                                </div>
                                <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Color</p>
                                    <div className="flex flex-wrap gap-2">{CAM_COLORS.map((c) => <button key={c} onClick={() => setDiv({ color: c })} style={{ background: c }} className={cn("h-7 w-7 rounded-full border-2 transition-all", dc.color === c ? "border-blue-500 ring-2 ring-blue-500/40 scale-110" : "border-white/40")} />)}</div>
                                </div>
                                <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Grosor · {dc.weight}px</p>
                                    <input type="range" min={1} max={12} value={dc.weight} onChange={(e) => setDiv({ weight: +e.target.value })} className="w-full accent-blue-600" />
                                </div>
                                <button onClick={() => { setDivCustom(null); setExtendDiv(dc.id); }} className="w-full h-9 rounded-lg text-xs font-bold border border-border hover:bg-accent flex items-center justify-center gap-1.5"><Plus size={13} /> Seguir agregando puntos</button>
                                <div className="flex gap-2">
                                    <button onClick={() => setDivCustom(null)} className="flex-1 h-9 rounded-lg text-xs font-bold text-muted-foreground hover:bg-accent">Cerrar</button>
                                    <button onClick={guardarDiv} className="flex-1 h-9 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-500 flex items-center justify-center gap-1.5"><Check size={14} /> Guardar</button>
                                </div>
                            </MapDrawer>
                        );
                    })()}
                </AnimatePresence>
            </div>
        </TooltipProvider>
    );
}
