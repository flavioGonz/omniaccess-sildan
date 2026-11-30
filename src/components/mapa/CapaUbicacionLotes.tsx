"use client";

import { useEffect, useMemo, useState } from "react";
import { Marker } from "react-leaflet";
import L from "leaflet";
import { ubicacionesDeLotes, type UbicacionDeLote } from "@/app/actions/administraciones";

/**
 * Los lotes del padrón en el mapa, con su nombre en su lugar (25/11).
 *
 * El nombre va en la ubicación del lote: la del croquis calibrado, o la que corrigió la
 * administración a mano. Sólo de cerca —desde el zoom 17— y sólo lo que está en pantalla: son más de
 * cuatrocientos.
 *
 * Acá también se dibujaba, como un punto celeste, lo que cada vecino había marcado en el censo, con
 * un botón para tomarlo como válido. Se retiró (30/11, Nico: «el GPS que solicitamos en la
 * autogestión marca mal en el mapa; retiremos del mapa esos registros que no nos sirven»). Medido en
 * el lab: de 171 cargas con punto, 135 eran el punto del croquis sin tocar, 20 caían a hasta media
 * cuadra y 13 a más de tres kilómetros del barrio: el GPS de donde estaba la persona, no de su casa.
 */
const ZOOM_NOMBRES = 17;
const icono = (texto: string) => L.divIcon({ className: "lote-ubic-nombre", html: `<span>${texto.replace(/[<>&"]/g, "")}</span>`, iconSize: null as unknown as L.PointExpression, iconAnchor: [0, 0] });

export function CapaUbicacionLotes({ zoom, bounds }: { zoom: number; bounds: L.LatLngBounds | null }) {
    const [lotes, setLotes] = useState<UbicacionDeLote[]>([]);
    useEffect(() => { let vivo = true; ubicacionesDeLotes().then((l) => { if (vivo) setLotes(l); }).catch(() => { }); return () => { vivo = false; }; }, []);
    const visibles = useMemo(() => (zoom >= ZOOM_NOMBRES ? lotes.filter((l) => !bounds || bounds.contains([l.lat, l.lng])) : []), [lotes, bounds, zoom]);
    return <>{visibles.map((l) => <Marker key={`n_${l.id}`} position={[l.lat, l.lng]} icon={icono(l.nombre)} interactive={false} zIndexOffset={300} />)}</>;
}
