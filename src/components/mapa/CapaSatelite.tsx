"use client";

import { useEffect, useState } from "react";
import { TileLayer, useMap } from "react-leaflet";
import { NATIVO_MAX, SATELITE_URL, nativoEn } from "@/lib/teselas-satelite";

/**
 * La foto de satélite de los mapas, sin el cartel gris de «Map data not yet available» (lib/teselas-satelite
 * cuenta por qué). Pregunta hasta qué nivel hay foto donde está parado el mapa y, de ahí para adentro,
 * estira la última que existe. Vuelve a preguntar cuando el mapa se mueve: un cliente puede estar en
 * Montevideo y el siguiente en el campo.
 */
export default function CapaSatelite({ maxZoom = 21 }: { maxZoom?: number }) {
    const mapa = useMap();
    const [nativo, setNativo] = useState(NATIVO_MAX);
    useEffect(() => {
        let vivo = true;
        let espera: ReturnType<typeof setTimeout> | undefined;
        const mirar = () => {
            clearTimeout(espera);
            espera = setTimeout(async () => {
                const c = mapa.getCenter();
                const z = await nativoEn(c.lat, c.lng);
                // Sin respuesta no se sabe: el mapa queda como estaba.
                if (vivo && z !== null) setNativo(z);
            }, 200);
        };
        mirar();
        mapa.on("moveend", mirar);
        return () => { vivo = false; clearTimeout(espera); mapa.off("moveend", mirar); };
    }, [mapa]);
    // Leaflet no deja cambiarle el nivel a una capa ya creada: con otra `key` se arma de nuevo.
    return <TileLayer key={nativo} attribution="&copy; Esri" maxNativeZoom={nativo} maxZoom={maxZoom} url={SATELITE_URL} />;
}
