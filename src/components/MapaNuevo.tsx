"use client";

/**
 * PROTOTIPO de mapa con MapLibre GL (6/12, Nico pidió ver el "look Google": zoom suave,
 * rotación, inclinación 3D, etiquetas vectoriales). NO reemplaza el mapa real (ese sigue en
 * Leaflet, /admin/mapa). Esto es para comparar look y rendimiento.
 *
 * El fondo es el estilo "híbrido" de MapTiler (satélite fresco + calles y nombres vectoriales),
 * que necesita una clave API en NEXT_PUBLIC_MAPTILER_KEY (plan gratis de MapTiler). Sin clave,
 * la pantalla lo avisa. Encima se dibujan los datos del barrio: perímetro, lotes del padrón,
 * calles guardadas y cámaras.
 */
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { getBarrioMap } from "@/app/actions/barriomap";
import { ubicacionesDeLotes } from "@/app/actions/administraciones";

const KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY || "";
// Centro del barrio (lng, lat). Coincide con el centroide del padrón de San Nicolás.
const CENTRO: [number, number] = [-56.07437, -34.85996];

type GJ = GeoJSON.FeatureCollection;
const fc = (features: GeoJSON.Feature[]): GJ => ({ type: "FeatureCollection", features });
const pt = (lnglat: [number, number], props: Record<string, unknown>): GeoJSON.Feature => ({ type: "Feature", geometry: { type: "Point", coordinates: lnglat }, properties: props });
const line = (pts: [number, number][], props: Record<string, unknown>): GeoJSON.Feature => ({ type: "Feature", geometry: { type: "LineString", coordinates: pts.map(([la, ln]) => [ln, la]) }, properties: props });
const ring = (pts: [number, number][]): GeoJSON.Feature => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...pts.map(([la, ln]) => [ln, la]), [pts[0][1], pts[0][0]]]] }, properties: {} });

export default function MapaNuevo() {
    const ref = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const [falta] = useState(!KEY);
    const [cargando, setCargando] = useState(true);

    useEffect(() => {
        if (!ref.current || !KEY) return;
        const map = new maplibregl.Map({
            container: ref.current,
            style: `https://api.maptiler.com/maps/hybrid/style.json?key=${KEY}`,
            center: CENTRO,
            zoom: 15.4,
            pitch: 55,
            bearing: -12,
            attributionControl: { compact: true },
        });
        mapRef.current = map;
        map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
        map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

        map.on("load", async () => {
            try {
                const [bm, padron] = await Promise.all([getBarrioMap(), ubicacionesDeLotes()]);

                if (Array.isArray(bm.perimeter) && bm.perimeter.length >= 3) {
                    map.addSource("perim", { type: "geojson", data: fc([ring(bm.perimeter)]) });
                    map.addLayer({ id: "perim-l", type: "line", source: "perim", paint: { "line-color": "#22c55e", "line-width": 2, "line-opacity": 0.9 } });
                }

                const calles = (bm.streets || []).filter((s) => Array.isArray(s.points) && s.points.length >= 2);
                map.addSource("calles", { type: "geojson", data: fc(calles.map((s) => line(s.points, { name: s.name || "" }))) });
                map.addLayer({ id: "calles-l", type: "line", source: "calles", paint: { "line-color": "#38bdf8", "line-width": 2, "line-opacity": 0.45 } });

                map.addSource("lotes", { type: "geojson", data: fc(padron.map((p) => pt([p.lng, p.lat], { nombre: p.nombre }))) });
                map.addLayer({ id: "lotes-l", type: "circle", source: "lotes", paint: { "circle-radius": 3.5, "circle-color": "#38bdf8", "circle-stroke-color": "#ffffff", "circle-stroke-width": 1, "circle-opacity": 0.85 }, minzoom: 15 });

                const cams = (bm.cameras || []).filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
                map.addSource("cam", { type: "geojson", data: fc(cams.map((c) => pt([c.lng, c.lat], { color: c.color || "#2563eb" }))) });
                map.addLayer({ id: "cam-l", type: "circle", source: "cam", paint: { "circle-radius": 6, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });

                // Nombre del lote al pasar el mouse.
                const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });
                map.on("mouseenter", "lotes-l", (e: maplibregl.MapLayerMouseEvent) => {
                    map.getCanvas().style.cursor = "pointer";
                    const f = e.features?.[0]; if (!f || f.geometry.type !== "Point") return;
                    pop.setLngLat(f.geometry.coordinates as [number, number]).setHTML(`<b style="font:600 12px Outfit">${String(f.properties?.nombre || "Lote").replace(/[<>&]/g, "")}</b>`).addTo(map);
                });
                map.on("mouseleave", "lotes-l", () => { map.getCanvas().style.cursor = ""; pop.remove(); });
            } catch (e) {
                console.error("[MapaNuevo] datos:", e);
            } finally { setCargando(false); }
        });

        return () => { map.remove(); mapRef.current = null; };
    }, []);

    if (falta) {
        return (
            <div className="h-full w-full grid place-items-center bg-background p-6 text-center">
                <div className="max-w-sm">
                    <h2 className="text-base font-bold mb-2">Prototipo de mapa (MapLibre + MapTiler)</h2>
                    <p className="text-sm text-muted-foreground">Falta la clave de MapTiler. Cargá una clave (plan gratis de MapTiler) en <code className="text-xs">NEXT_PUBLIC_MAPTILER_KEY</code> del <code className="text-xs">.env</code> y reconstruí: ahí se ve el satélite fresco con calles, zoom suave, rotación e inclinación 3D.</p>
                </div>
            </div>
        );
    }
    return (
        <div className="relative h-full w-full">
            <div ref={ref} className="absolute inset-0" />
            {cargando && <div className="absolute top-3 left-3 z-10 rounded-full bg-background/80 border border-border px-3 py-1 text-xs font-semibold">Cargando datos del barrio…</div>}
            <div className="absolute bottom-3 right-3 z-10 rounded-lg bg-background/80 border border-border px-3 py-1.5 text-[11px] text-muted-foreground max-w-[220px]">Prototipo. Clic derecho + arrastrar = rotar/inclinar. Rueda = zoom suave.</div>
        </div>
    );
}
