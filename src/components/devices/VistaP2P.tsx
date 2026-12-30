"use client";

import { useEffect, useMemo, useState } from "react";
import { HardDrive, Radio, RadioTower, Plus, Cctv, Megaphone, Fingerprint, DoorOpen, Box } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip } from "@/components/ui/estados";
import { Momento, Nada } from "@/components/ui/celdas";
import { AsociarP2P } from "./AsociarP2P";
import { HistorialConexion, porciento } from "./HistorialConexion";
import { duracion } from "@/lib/tablero-reglas";

/**
 * Equipos P2P (SST, 1/12, Mauricio: «clasificar los dispositivos que recibimos por P2P»): los que
 * no esperan que OmniAccess los vaya a buscar sino que llaman ellos al centro (hoy, el registro
 * automático de Dahua, dahua-registro.js). Es una vista y no un tipo de equipo: un grabador P2P
 * sigue siendo un grabador y sigue estando en su área y en «NVR». Acá se ve cómo está su canal, y
 * los que se presentaron sin estar cargados, para darlos de alta.
 */
/** La clase de equipo, en palabras: sale del tipo con que está dado de alta. */
const CLASES: Record<string, { rotulo: string; icono: typeof HardDrive }> = {
    NVR: { rotulo: "Grabador (NVR)", icono: HardDrive }, CAMERA: { rotulo: "Cámara", icono: Cctv }, LPR_CAMERA: { rotulo: "Cámara LPR", icono: Cctv }, LPR_INTERIOR: { rotulo: "Cámara LPR", icono: Cctv },
    SPEAKER: { rotulo: "Altavoz", icono: Megaphone }, FACE_TERMINAL: { rotulo: "Terminal facial", icono: Fingerprint }, ACCESS_CONTROL: { rotulo: "Control de acceso", icono: DoorOpen }, DOOR_INTERCOM: { rotulo: "Portero", icono: DoorOpen },
};
const claseDe = (f: { clase?: string; camara?: boolean }) => CLASES[String(f.clase || "")] || (f.clase ? { rotulo: f.clase.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()), icono: Box } : f.camara ? CLASES.CAMERA : CLASES.NVR);

export type DatosP2P = {
    ajuste: { activo: boolean; puerto: number }; host?: string;
    /** Una por protocolo P2P: quién escucha, en qué puerto y cómo está. */
    escuchas?: { marca: string; protocolo: string; puerto: number | null; estado: "escuchando" | "apagado" | "error" | "caido" }[];
    servicio: { corre: boolean; escuchando: boolean; puerto: number | null; error: string | null };
    grabadores: { id: string; nombre: string; idRegistro: string; conectado: boolean; ip: string | null; desde: string | null; eventos: number; ultimoEvento: string | null; suscrito: boolean; rechazo: boolean; ultimoContacto?: string | null; cortes?: number; conexion?: { disponibilidad: number; cortes: number; peorSeg: number; abajoSeg: number; afueraDesde: string | null; medidoDesde: string } | null; soloP2P?: boolean; tipo?: "grabador" | "camara"; marca?: string; modelo?: string | null; clase?: string; cliente?: { id: string; nombre: string; color: string } | null }[];
    clientes?: { id: string; nombre: string }[];
    desconocidos: { id: string; ip: string; visto: string; marca?: string; modelo?: string | null; serie?: string | null; tipo?: "grabador" | "camara" | null; nombre?: string | null }[];
    /** Lo que se carga en un equipo Hikvision (ISUP). La clave sólo llega a quien puede dar de alta. */
    isup?: { puerto: number; puertoAlarmas: number; clave: string | null };
};
type Fila = { clave: string; nombre: string; idRegistro: string; estado: "conectado" | "sin-conectar" | "rechazo" | "sin-alta"; ip: string | null; desde: string | null; eventos: number; ultimoEvento: string | null; deviceId: string | null; contacto: string | null; cortes: number; conexion: NonNullable<DatosP2P["grabadores"][number]["conexion"]> | null; cliente: { nombre: string; color: string } | null; soloP2P: boolean ; camara?: boolean; marca?: string; modelo?: string | null; clase?: string };

/** Cuántos equipos tiene la vista: los que tienen ID de registro más los que se presentaron sin alta. */
export const cuentaP2P = (d: DatosP2P | null) => (d ? d.grabadores.filter((g) => g.idRegistro).length + d.desconocidos.length : 0);

export function VistaP2P({ datos, busqueda, alAbrir, alCambiar, pedidoAsociar = 0 }: { datos: DatosP2P | null; busqueda: string; alAbrir: (deviceId: string) => void; alCambiar: () => void; /** Sube con cada «Agregar» de la página: abre el cajón de asociar. */ pedidoAsociar?: number }) {
    /** El cajón de asociar: `null` cerrado, "" para uno que todavía no se presentó, o el ID con que se presentó. */
    const [asociar, setAsociar] = useState<string | null>(null);
    const alDarDeAlta = setAsociar;
    /** El equipo del que se está mirando el historial de conexión (29/12). */
    const [historial, setHistorial] = useState<string | null>(null);
    useEffect(() => { if (pedidoAsociar > 0) setAsociar(""); }, [pedidoAsociar]);
    const filas = useMemo<Fila[]>(() => {
        if (!datos) return [];
        const t = busqueda.trim().toLowerCase();
        const suyas: Fila[] = datos.grabadores.filter((g) => g.idRegistro).map((g) => ({
            clave: g.id, nombre: g.nombre, idRegistro: g.idRegistro, estado: g.rechazo ? "rechazo" : g.conectado ? "conectado" : "sin-conectar",
            ip: g.ip, desde: g.desde, eventos: g.eventos, ultimoEvento: g.ultimoEvento, deviceId: g.id,
            contacto: g.ultimoContacto || null, cortes: g.cortes || 0, conexion: g.conexion || null, cliente: g.cliente || null, soloP2P: !!g.soloP2P, camara: g.tipo === "camara", marca: g.marca, modelo: g.modelo, clase: g.clase,
        }));
        return suyas.filter((f) => !t || `${f.nombre} ${f.idRegistro} ${f.ip || ""}`.toLowerCase().includes(t));
    }, [datos, busqueda]);

    const columnas = useMemo<ColumnaTabla<Fila>[]>(() => [
        { clave: "equipo", titulo: "Equipo", icono: HardDrive, valor: (f) => f.nombre, celda: (f) => (
            <div className="min-w-0"><div className={f.deviceId ? "truncate font-semibold" : "truncate text-muted-foreground"}>{f.nombre}</div><div className="truncate text-[11px] text-muted-foreground">{[f.marca, f.modelo].filter(Boolean).join(" · ") || (f.soloP2P ? "Sólo P2P, sin dirección propia" : "")}</div></div>
        ) },
        // Qué clase de equipo es (8/12): cámara, grabador, altavoz o lo que sea, a la vista y ordenable.
        { clave: "clase", titulo: "Dispositivo", ancho: 150, valor: (f) => claseDe(f).rotulo, celda: (f) => { const c = claseDe(f); return f.deviceId ? <span className="inline-flex items-center gap-2"><c.icono size={15} className="shrink-0 text-muted-foreground" /><span className="truncate">{c.rotulo}</span></span> : <Nada />; } },
        { clave: "cliente", titulo: "Cliente", ancho: 170, valor: (f) => f.cliente?.nombre || "", celda: (f) => (f.cliente ? <span className="inline-flex items-center gap-2 min-w-0"><span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: f.cliente.color }} /><span className="truncate">{f.cliente.nombre}</span></span> : f.deviceId ? <span className="tono-aviso text-[12.5px]">Sin cliente</span> : <Nada />) },
        { clave: "id", titulo: "ID de registro", ancho: 190, valor: (f) => f.idRegistro, celda: (f) => <span className="font-mono text-[12.5px]">{f.idRegistro}</span> },
        { clave: "estado", titulo: "Canal", ancho: 150, valor: (f) => f.estado, celda: (f) => f.estado === "conectado" ? <Chip tono="bien">Conectado</Chip> : f.estado === "rechazo" ? <Chip tono="mal">Rechazó la clave</Chip> : f.estado === "sin-alta" ? <Chip tono="info">Se presentó</Chip> : <Chip tono="aviso">Sin conectar</Chip> },
        { clave: "contacto", titulo: "Último contacto", ancho: 160, valor: (f) => f.contacto || "", celda: (f) => (f.contacto ? <div><Momento t={f.contacto} /></div> : <span className="text-[12.5px] text-muted-foreground">Nunca llamó</span>) },
        // Disponibilidad de los últimos 7 días, del historial de cortes (29/12). Se abre el detalle con un clic.
        // Sin historial todavía se muestra «—»: un 100 % que nadie midió sería un dato inventado.
        { clave: "conexion", titulo: "Conexión · 7 días", ancho: 190, valor: (f) => (f.conexion ? f.conexion.disponibilidad : -1), celda: (f) => (f.deviceId && f.conexion ? (
            <button type="button" title="Ver el historial de cortes" onClick={(e) => { e.stopPropagation(); setHistorial(f.deviceId); }} className="group -mx-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted">
                <div className={`tabular-nums font-semibold ${f.conexion.afueraDesde || f.conexion.disponibilidad < 0.99 ? "text-[var(--mal)]" : f.conexion.disponibilidad < 0.999 ? "text-[var(--aviso)]" : ""}`}>{porciento(f.conexion.disponibilidad)}</div>
                <div className="text-[11px] text-muted-foreground tabular-nums group-hover:text-foreground">{f.conexion.cortes === 0 ? "sin cortes" : `${f.conexion.cortes} ${f.conexion.cortes === 1 ? "corte" : "cortes"} · el peor ${duracion(f.conexion.peorSeg)}`}</div>
            </button>
        ) : <Nada />) },
        { clave: "ip", titulo: "Llama desde", ancho: 150, valor: (f) => f.ip || "", celda: (f) => (f.ip ? <span className="tabular-nums">{f.ip}</span> : <Nada />) },
        { clave: "desde", titulo: "Conectado desde", ancho: 150, valor: (f) => f.desde || "", celda: (f) => (f.desde && f.estado !== "sin-conectar" ? <Momento t={f.desde} /> : <Nada />) },
        { clave: "eventos", titulo: "Eventos por el canal", ancho: 170, valor: (f) => f.eventos, celda: (f) => (f.deviceId ? <span className="tabular-nums">{f.eventos}{f.ultimoEvento ? <span className="text-muted-foreground"> · último <Momento t={f.ultimoEvento} /></span> : null}</span> : <Nada />) },
        { clave: "accion", titulo: "", ancho: 130, auxiliar: true, celda: (f) => (f.deviceId ? null : <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); alDarDeAlta(f.idRegistro); }}><Plus size={14} /> Asociar</Button>) },
    ], [alDarDeAlta]);

    /*
     * Los que se presentaron y nadie adoptó (7/12, Mauricio: «abajo, una tabla de aparecidos sin
     * adoptar»). Antes iban mezclados con los adoptados como «Sin dar de alta». Ahora tienen su
     * propia tabla debajo, y cada fila se adopta con un botón que abre el cajón con ese equipo elegido.
     */
    type Aparecido = DatosP2P["desconocidos"][number];
    const aparecidos = useMemo<Aparecido[]>(() => {
        const t = busqueda.trim().toLowerCase();
        return (datos?.desconocidos || []).filter((d) => !t || `${d.id} ${d.ip} ${d.marca || ""} ${d.modelo || ""}`.toLowerCase().includes(t));
    }, [datos, busqueda]);
    const columnasAparecidos = useMemo<ColumnaTabla<Aparecido>[]>(() => [
        { clave: "id", titulo: "Se presentó como", icono: Radio, valor: (d) => d.id, celda: (d) => (
            <span className="inline-flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-2 w-2 shrink-0"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--aviso)] opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--aviso)]" /></span>
                <span className="font-mono text-[12.5px] font-semibold truncate">{d.id}</span>
            </span>
        ) },
        { clave: "que", titulo: "Qué es", ancho: 260, valor: (d) => `${d.marca || ""} ${d.modelo || ""}`, celda: (d) => (
            <div className="min-w-0"><div className="truncate font-medium">{d.marca || "Dahua"}{d.modelo ? ` · ${d.modelo}` : ""}</div>{(d.tipo || d.nombre) && <div className="truncate text-[11px] text-muted-foreground">{d.tipo === "camara" ? "Cámara" : d.tipo === "grabador" ? "Grabador" : ""}{d.nombre ? `${d.tipo ? " · " : ""}${d.nombre}` : ""}</div>}</div>
        ) },
        { clave: "ip", titulo: "Llama desde", ancho: 150, valor: (d) => d.ip, celda: (d) => (d.ip ? <span className="tabular-nums">{d.ip}</span> : <Nada />) },
        { clave: "visto", titulo: "Último llamado", ancho: 170, valor: (d) => d.visto, celda: (d) => <Momento t={d.visto} /> },
        { clave: "estado", titulo: "Estado", ancho: 150, valor: () => "", celda: () => <Chip tono="aviso">Sin adoptar</Chip> },
        { clave: "accion", titulo: "", ancho: 140, auxiliar: true, celda: (d) => <Button size="sm" onClick={(e) => { e.stopPropagation(); alDarDeAlta(d.id); }}><Plus size={14} /> Adoptar</Button> },
    ], [alDarDeAlta]);

    return (
        <div className="space-y-3">
            {/* 7/12, Mauricio: la franja con «Puerto e IDs» y un segundo «Asociar» quedaba rara. Queda sólo
                el estado del servicio; asociar es el «Agregar» de la página, y el puerto vive en Ajustes → Drivers. */}
            <div className="flex items-center gap-2 px-0.5 text-[12.5px] text-muted-foreground">
                <Radio size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">Grabadores y cámaras que llaman al centro: sin abrir puertos en el sitio.</span>
                {/* Las escuchas, una por protocolo (7/12): un punto de estado, la marca y su puerto. Sin chip. */}
                {(datos?.escuchas || []).map((e) => (
                    <span key={e.marca} title={`${e.marca} · ${e.protocolo}${e.estado === "escuchando" ? "" : e.estado === "apagado" ? " · apagado" : e.estado === "error" ? " · no abrió el puerto" : " · el servicio no corre"}`} className="inline-flex shrink-0 items-center gap-1.5 text-[12px]">
                        <span className="relative flex h-1.5 w-1.5">
                            {e.estado === "escuchando" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--bien)] opacity-60 [animation-duration:2.2s]" />}
                            <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${e.estado === "escuchando" ? "bg-[var(--bien)]" : e.estado === "apagado" ? "bg-muted-foreground/50" : "bg-[var(--mal)]"}`} />
                        </span>
                        <span className="font-semibold text-foreground">{e.marca}</span>
                        <span className="font-mono tabular-nums text-muted-foreground">{e.puerto ?? "—"}</span>
                    </span>
                ))}
            </div>
            <Tabla<Fila> id="equipos-p2p" seleccionCeldas={false} cargando={!datos} filas={filas} clave={(f) => f.clave} columnas={columnas}
                alClickFila={(f) => { if (f.deviceId) alAbrir(f.deviceId); }}
                vacio={{ titulo: busqueda.trim() ? "Ningún equipo adoptado con esa búsqueda" : "Todavía no hay equipos adoptados", ayuda: busqueda.trim() ? undefined : "Con «Agregar» se carga uno y OmniAccess te dice qué poner en el equipo. Los que se presenten solos aparecen abajo, para adoptarlos." }}
                pie={<span className="tabular-nums">{filas.length} {filas.length === 1 ? "equipo adoptado" : "equipos adoptados"}</span>} />

            <section className="pt-4">
                <div className="mb-2.5 flex items-end justify-between gap-3">
                    <div>
                        <h3 className="flex items-center gap-2 text-[13.5px] font-semibold">
                            <RadioTower size={15} className="text-muted-foreground" /> Aparecidos sin adoptar
                            {aparecidos.length > 0 && <Chip tono="aviso" className="tabular-nums">{aparecidos.length}</Chip>}
                        </h3>
                        <p className="mt-0.5 text-[12px] text-muted-foreground">Llamaron al centro con un ID que ningún equipo tiene. Adoptalo para que entren sus eventos y su video.</p>
                    </div>
                </div>
                {datos && !aparecidos.length ? (
                    <div className="flex items-center gap-3.5 rounded-[12px] border border-dashed border-border px-4 py-5">
                        <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted">
                            <span className="absolute inset-0 animate-ping rounded-full bg-muted opacity-70 [animation-duration:2.4s]" />
                            <RadioTower size={16} className="relative text-muted-foreground" />
                        </span>
                        <div className="min-w-0 text-[12.5px] leading-snug">
                            <div className="font-semibold">{busqueda.trim() ? "Ningún aparecido con esa búsqueda" : "Escuchando. No hay equipos esperando."}</div>
                            <div className="text-muted-foreground">Cuando un grabador o una cámara tenga cargado <span className="font-medium text-foreground">{datos.host || "este servidor"}</span> y el puerto de su marca, aparece acá solo, con su ID, para adoptarlo.</div>
                        </div>
                    </div>
                ) : (
                    <Tabla<Aparecido> id="p2p-aparecidos" seleccionCeldas={false} cargando={!datos} filas={aparecidos} clave={(d) => d.id} columnas={columnasAparecidos}
                        alClickFila={(d) => alDarDeAlta(d.id)}
                        pie={<span className="tabular-nums">{aparecidos.length} sin adoptar</span>} />
                )}
            </section>
            {historial && <HistorialConexion deviceId={historial} alCerrar={() => setHistorial(null)} />}
            {asociar !== null && datos && <AsociarP2P idPresentado={asociar || null} datos={datos} host={datos.host || ""} alCerrar={() => { setAsociar(null); alCambiar(); }} alCambiar={alCambiar} />}
        </div>
    );
}
