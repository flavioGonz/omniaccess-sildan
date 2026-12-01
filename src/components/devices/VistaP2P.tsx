"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { HardDrive, Radio, Settings2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip } from "@/components/ui/estados";
import { Momento, Nada } from "@/components/ui/celdas";
import { AsociarP2P } from "./AsociarP2P";

/**
 * Equipos P2P (SST, 1/12, Mauricio: «clasificar los dispositivos que recibimos por P2P»): los que
 * no esperan que OmniAccess los vaya a buscar sino que llaman ellos al centro (hoy, el registro
 * automático de Dahua, dahua-registro.js). Es una vista y no un tipo de equipo: un grabador P2P
 * sigue siendo un grabador y sigue estando en su área y en «NVR». Acá se ve cómo está su canal, y
 * los que se presentaron sin estar cargados, para darlos de alta.
 */
export type DatosP2P = {
    ajuste: { activo: boolean; puerto: number }; host?: string;
    servicio: { corre: boolean; escuchando: boolean; puerto: number | null; error: string | null };
    grabadores: { id: string; nombre: string; idRegistro: string; conectado: boolean; ip: string | null; desde: string | null; eventos: number; ultimoEvento: string | null; suscrito: boolean; rechazo: boolean; ultimoContacto?: string | null; cortes?: number; soloP2P?: boolean; cliente?: { id: string; nombre: string; color: string } | null }[];
    clientes?: { id: string; nombre: string }[];
    desconocidos: { id: string; ip: string; visto: string }[];
};
type Fila = { clave: string; nombre: string; idRegistro: string; estado: "conectado" | "sin-conectar" | "rechazo" | "sin-alta"; ip: string | null; desde: string | null; eventos: number; ultimoEvento: string | null; deviceId: string | null; contacto: string | null; cortes: number; cliente: { nombre: string; color: string } | null; soloP2P: boolean };

/** Cuántos equipos tiene la vista: los que tienen ID de registro más los que se presentaron sin alta. */
export const cuentaP2P = (d: DatosP2P | null) => (d ? d.grabadores.filter((g) => g.idRegistro).length + d.desconocidos.length : 0);

export function VistaP2P({ datos, busqueda, alAbrir, alCambiar }: { datos: DatosP2P | null; busqueda: string; alAbrir: (deviceId: string) => void; alCambiar: () => void }) {
    /** El cajón de asociar: `null` cerrado, "" para uno que todavía no se presentó, o el ID con que se presentó. */
    const [asociar, setAsociar] = useState<string | null>(null);
    const alDarDeAlta = setAsociar;
    const filas = useMemo<Fila[]>(() => {
        if (!datos) return [];
        const t = busqueda.trim().toLowerCase();
        const suyas: Fila[] = datos.grabadores.filter((g) => g.idRegistro).map((g) => ({
            clave: g.id, nombre: g.nombre, idRegistro: g.idRegistro, estado: g.rechazo ? "rechazo" : g.conectado ? "conectado" : "sin-conectar",
            ip: g.ip, desde: g.desde, eventos: g.eventos, ultimoEvento: g.ultimoEvento, deviceId: g.id,
            contacto: g.ultimoContacto || null, cortes: g.cortes || 0, cliente: g.cliente || null, soloP2P: !!g.soloP2P,
        }));
        const ajenas: Fila[] = datos.desconocidos.map((d) => ({ clave: `x:${d.id}`, nombre: "Sin dar de alta", idRegistro: d.id, estado: "sin-alta", ip: d.ip, desde: d.visto, eventos: 0, ultimoEvento: null, deviceId: null, contacto: d.visto, cortes: 0, cliente: null, soloP2P: false }));
        return [...suyas, ...ajenas].filter((f) => !t || `${f.nombre} ${f.idRegistro} ${f.ip || ""}`.toLowerCase().includes(t));
    }, [datos, busqueda]);

    const columnas = useMemo<ColumnaTabla<Fila>[]>(() => [
        { clave: "equipo", titulo: "Equipo", icono: HardDrive, valor: (f) => f.nombre, celda: (f) => (
            <div className="min-w-0"><div className={f.deviceId ? "truncate font-semibold" : "truncate text-muted-foreground"}>{f.nombre}</div>{f.soloP2P && <div className="text-[11px] text-muted-foreground">Sólo P2P · sin dirección propia</div>}</div>
        ) },
        { clave: "cliente", titulo: "Cliente", ancho: 170, valor: (f) => f.cliente?.nombre || "", celda: (f) => (f.cliente ? <span className="inline-flex items-center gap-2 min-w-0"><span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: f.cliente.color }} /><span className="truncate">{f.cliente.nombre}</span></span> : f.deviceId ? <span className="tono-aviso text-[12.5px]">Sin cliente</span> : <Nada />) },
        { clave: "id", titulo: "ID de registro", ancho: 190, valor: (f) => f.idRegistro, celda: (f) => <span className="font-mono text-[12.5px]">{f.idRegistro}</span> },
        { clave: "estado", titulo: "Canal", ancho: 150, valor: (f) => f.estado, celda: (f) => f.estado === "conectado" ? <Chip tono="bien">Conectado</Chip> : f.estado === "rechazo" ? <Chip tono="mal">Rechazó la clave</Chip> : f.estado === "sin-alta" ? <Chip tono="info">Se presentó</Chip> : <Chip tono="aviso">Sin conectar</Chip> },
        { clave: "contacto", titulo: "Último contacto", ancho: 160, valor: (f) => f.contacto || "", celda: (f) => (f.contacto ? <div><Momento t={f.contacto} />{f.cortes > 0 && <div className="text-[11px] text-muted-foreground tabular-nums">{f.cortes} {f.cortes === 1 ? "corte" : "cortes"} desde que arrancó</div>}</div> : <span className="text-[12.5px] text-muted-foreground">Nunca llamó</span>) },
        { clave: "ip", titulo: "Llama desde", ancho: 150, valor: (f) => f.ip || "", celda: (f) => (f.ip ? <span className="tabular-nums">{f.ip}</span> : <Nada />) },
        { clave: "desde", titulo: "Conectado desde", ancho: 150, valor: (f) => f.desde || "", celda: (f) => (f.desde && f.estado !== "sin-conectar" ? <Momento t={f.desde} /> : <Nada />) },
        { clave: "eventos", titulo: "Eventos por el canal", ancho: 170, valor: (f) => f.eventos, celda: (f) => (f.deviceId ? <span className="tabular-nums">{f.eventos}{f.ultimoEvento ? <span className="text-muted-foreground"> · último <Momento t={f.ultimoEvento} /></span> : null}</span> : <Nada />) },
        { clave: "accion", titulo: "", ancho: 130, auxiliar: true, celda: (f) => (f.deviceId ? null : <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); alDarDeAlta(f.idRegistro); }}><Plus size={14} /> Asociar</Button>) },
    ], [alDarDeAlta]);

    const s = datos?.servicio;
    return (
        <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-[10px] border border-border px-3 py-2.5">
                <Radio size={16} className="shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
                    <span className="font-semibold">Equipos que llaman al centro.</span>{" "}
                    <span className="text-muted-foreground">No hay que abrir puertos en el sitio: el equipo se conecta solo y por ahí llegan sus eventos. Siguen estando en su tipo y en su área.</span>
                </div>
                {datos && (!s?.corre ? <Chip tono="mal">El servicio no corre</Chip> : !datos.ajuste.activo ? <Chip tono="neutro">Apagado</Chip> : s.error ? <Chip tono="mal">No abrió el puerto</Chip> : <Chip tono="bien" className="tabular-nums">Escuchando en el {s.puerto}</Chip>)}
                <Button variant="outline" size="sm" asChild><Link href="/admin/settings?seccion=drivers"><Settings2 size={14} /> Puerto e IDs</Link></Button>
                <Button size="sm" disabled={!datos} onClick={() => setAsociar("")}><Plus size={14} /> Asociar grabador</Button>
            </div>
            <Tabla<Fila> id="equipos-p2p" seleccionCeldas={false} cargando={!datos} filas={filas} clave={(f) => f.clave} columnas={columnas}
                alClickFila={(f) => { if (f.deviceId) alAbrir(f.deviceId); }}
                vacio={{ titulo: busqueda.trim() ? "Ningún equipo P2P con esa búsqueda" : "Todavía no hay equipos P2P", ayuda: busqueda.trim() ? undefined : "Con «Asociar grabador» se carga uno y OmniAccess te dice qué poner en el equipo. Los que se presenten solos también aparecen acá." }}
                pie={<span className="tabular-nums">{filas.length} {filas.length === 1 ? "equipo" : "equipos"}</span>} />
            {asociar !== null && datos && <AsociarP2P idPresentado={asociar || null} datos={datos} host={datos.host || ""} alCerrar={() => { setAsociar(null); alCambiar(); }} alCambiar={alCambiar} />}
        </div>
    );
}
