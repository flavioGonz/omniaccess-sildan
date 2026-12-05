"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import type L from "leaflet";
import { ubicacionesDeLotes, type UbicacionDeLote } from "@/app/actions/administraciones";

/**
 * Los lotes del padrón en el mapa (25/11).
 *
 * Se muestran como un CÍRCULO DISCRETO en la ubicación del lote, sin el nombre escrito (5/12, Nico:
 * «el lote debe ser un círculo discreto, sin el nombre de la administración»). Antes iba el nombre de
 * cada uno como etiqueta y, con más de cuatrocientos, tapaban el barrio entero. El nombre aparece al
 * pasar el mouse por encima.
 *
 * La ubicación es la del croquis calibrado, o la que corrigió la administración a mano. Sólo de cerca
 * —desde el zoom 16— y sólo lo que está en pantalla.
 */
const ZOOM_MIN = 16;

export function CapaUbicacionLotes({ zoom, bounds }: { zoom: number; bounds: L.LatLngBounds | null }) {
    const [lotes, setLotes] = useState<UbicacionDeLote[]>([]);
    useEffect(() => { let vivo = true; ubicacionesDeLotes().then((l) => { if (vivo) setLotes(l); }).catch(() => { }); return () => { vivo = false; }; }, []);
    const visibles = useMemo(() => (zoom >= ZOOM_MIN ? lotes.filter((l) => !bounds || bounds.contains([l.lat, l.lng])) : []), [lotes, bounds, zoom]);
    return <>{visibles.map((l) => (
        <CircleMarker key={`n_${l.id}`} center={[l.lat, l.lng]} radius={3.5}
            pathOptions={{ color: "#ffffff", weight: 1, opacity: 0.9, fillColor: "#38bdf8", fillOpacity: 0.85 }} pane="markerPane">
            <Tooltip direction="top" offset={[0, -4]} opacity={1} className="lote-ubic-tip">{l.nombre}</Tooltip>
        </CircleMarker>
    ))}</>;
}
