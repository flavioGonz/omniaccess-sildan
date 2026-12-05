"use client";

import dynamic from "next/dynamic";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";

// Prototipo de mapa con MapLibre (6/12). No toca /admin/mapa (el real, en Leaflet).
const MapaNuevo = dynamic(() => import("@/components/MapaNuevo"), {
    ssr: false,
    loading: () => (
        <div className="h-full w-full flex items-center justify-center text-muted-foreground">
            <Loader2 className="animate-spin mr-2" size={18} /> Cargando prototipo…
        </div>
    ),
});

export default function MapaNuevoPage() {
    return (
        <div className="h-[calc(100vh-0px)] w-full">
            <MapaNuevo />
        </div>
    );
}
