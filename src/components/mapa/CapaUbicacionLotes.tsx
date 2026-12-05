"use client";

import { useMemo } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import type L from "leaflet";
import type { UbicacionDeLote } from "@/app/actions/administraciones";

/**
 * Los lotes del padrón en el mapa (25/11).
 *
 * Se muestran como un CÍRCULO DISCRETO en la ubicación del lote, sin el nombre escrito (5/12, Nico:
 * «el lote debe ser un círculo discreto, sin el nombre de la administración»). Antes iba el nombre de
 * cada uno como etiqueta y, con más de cuatrocientos, tapaban el barrio entero. El nombre aparece al
 * pasar el mouse por encima.
 *
 * La lista viene izada desde el mapa (6/12): el padrón es la fuente de los NOMBRES REALES —los «Lote 1,
 * Lote 2…» dibujados a mano eran los viejos y se retiran—, y el mapa la usa además para el buscador.
 * Cada punto tiene su menú contextual (clic derecho → `onCtx`) y se resalta cuando el buscador lo ubica
 * (`locatedId`).
 *
 * La ubicación es la del croquis calibrado, o la que corrigió la administración a mano. Sólo de cerca
 * —desde el zoom 16— y sólo lo que está en pantalla.
 */
const ZOOM_MIN = 16;

export function CapaUbicacionLotes({ lotes, zoom, bounds, locatedId, onCtx }: {
    lotes: UbicacionDeLote[];
    zoom: number;
    bounds: L.LatLngBounds | null;
    locatedId?: string | null;
    onCtx?: (e: L.LeafletMouseEvent, id: string) => void;
}) {
    const visibles = useMemo(() => (zoom >= ZOOM_MIN ? lotes.filter((l) => !bounds || bounds.contains([l.lat, l.lng])) : []), [lotes, bounds, zoom]);
    return <>{visibles.map((l) => {
        const on = locatedId === l.id;
        return (
            <CircleMarker key={`n_${l.id}`} center={[l.lat, l.lng]} radius={on ? 7 : 3.5} pane="markerPane"
                pathOptions={{ color: on ? "#f59e0b" : "#ffffff", weight: on ? 2 : 1, opacity: 0.95, fillColor: on ? "#f59e0b" : "#38bdf8", fillOpacity: on ? 0.95 : 0.85, className: on ? "lote-ubic-on" : undefined }}
                eventHandlers={onCtx ? { contextmenu: (e: L.LeafletMouseEvent) => onCtx(e, l.id) } : undefined}>
                <Tooltip direction="top" offset={[0, -4]} opacity={1} className="lote-ubic-tip">{l.nombre}</Tooltip>
            </CircleMarker>
        );
    })}</>;
}
