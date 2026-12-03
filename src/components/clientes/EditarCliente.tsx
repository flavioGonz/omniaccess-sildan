"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
    Building2, Phone, ScrollText, Plus, Trash2, HardDrive, Check, MapPin, Search, Navigation, UserRound, BadgeCheck,
    ArrowUp, ArrowDown, FolderTree, Cctv, Palette, ExternalLink, LocateFixed, X, Siren, Clock, PhoneCall, ShieldAlert, MessageCircle, Archive,
} from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/ui/estados";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { EstadoArmado } from "@/components/intrusion/EstadoArmado";
import { COLORES_CLIENTE, type ClienteGuardado, type ContactoCliente, type Asignables } from "@/lib/bandeja";

const MapaPunto = dynamic(() => import("@/components/mapa/MapaPunto"), { ssr: false, loading: () => <div className="h-[240px] w-full animate-pulse rounded-[10px] bg-muted" /> });

/**
 * El cajón de un cliente del centro de eventos (lib/bandeja): quién es, dónde queda, qué equipos
 * son suyos, a quién llamar y qué hacer. Lo abren la pantalla Clientes y la bandeja, con la misma
 * pieza: lo que se carga en una se ve en la otra.
 *
 * (1/12, Mauricio: «es muy básico; debe ser premium, tener iconografía, mejorar la
 * geolocalización».) Arriba, el cliente como lo va a ver el operador. La ubicación se busca por
 * dirección y se afina moviendo el mapa: es lo que se le pasa a un móvil cuando el evento es real.
 */
export type BorradorCliente = Partial<ClienteGuardado> & { nombre: string };
type Lugar = { nombre: string; entera: string; lat: number; lng: number };
/** Donde abre el mapa cuando el cliente todavía no tiene punto: Montevideo. */
const CENTRO: [number, number] = [-34.8836, -56.1819];
/** Frases que se repiten en las directivas: se agregan con un toque. */
const FRASES = [
    { I: PhoneCall, t: "Llamar a los contactos en orden antes de mandar móvil." },
    { I: Siren, t: "Evento real: mandar móvil y avisar a la policía." },
    { I: Clock, t: "Hay gente en el sitio de lunes a viernes de 8 a 18 h." },
    { I: ShieldAlert, t: "De noche no hay nadie: todo movimiento es sospechoso." },
];
const iniciales = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";

function Campo({ etiqueta, icono: I, ayuda, children, className }: { etiqueta: string; icono?: React.ComponentType<{ size?: number; className?: string }>; ayuda?: string; children: React.ReactNode; className?: string }) {
    return (
        <label className={cn("block", className)}>
            <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-foreground/85">{I && <I size={13} className="text-muted-foreground" />}{etiqueta}</span>
            {children}
            {ayuda && <span className="mt-1 block text-[11.5px] leading-snug text-muted-foreground">{ayuda}</span>}
        </label>
    );
}

export function EditarCliente({ inicial, asignables, nombres, alCerrar, alGuardado }: {
    /** Un cliente que existe (con id) o uno nuevo, ya con lo que se sepa de él. */
    inicial: BorradorCliente;
    asignables: Asignables;
    /** id → nombre de los clientes cargados, para decir de quién es hoy un grabador o un área. */
    nombres: Record<string, string>;
    alCerrar: () => void;
    alGuardado: (c: ClienteGuardado) => void;
}) {
    const [f, setF] = useState(() => ({
        nombre: inicial.nombre || "", color: inicial.color || COLORES_CLIENTE[0], direccion: inicial.direccion || "", telefono: inicial.telefono || "", directivas: inicial.directivas || "",
        contactos: (inicial.contactos || []).map((k) => ({ ...k })), grabadores: [...(inicial.grabadores || [])], areas: [...(inicial.areas || [])],
        geo: inicial.geo ? { ...inicial.geo } : null as { lat: number; lng: number } | null,
        avisos: (inicial.avisos || []).join("\n"),
        retencionDias: inicial.retencionDias ? String(inicial.retencionDias) : "",
    }));
    // Horario de armado: sólo de un cliente ya guardado. null = todavía no se sabe.
    const [horarioPropio, setHorarioPropio] = useState<boolean | null>(null);
    const [puedeHorario, setPuedeHorario] = useState(false);
    useEffect(() => {
        if (!inicial.id) return;
        fetch(`/api/intrusion/armado?cliente=${encodeURIComponent(inicial.id)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j?.ok) { setHorarioPropio(!!j.propio); setPuedeHorario(!!j.puede?.horario); } }).catch(() => { });
    }, [inicial.id]);
    const cambiarHorarioPropio = async (propio: boolean) => {
        if (!inicial.id) return;
        const j = await fetch(`/api/intrusion/armado?cliente=${encodeURIComponent(inicial.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ propio }) }).then((r) => r.json()).catch(() => null);
        if (j?.ok) setHorarioPropio(propio); else setError(j?.error || "No se pudo cambiar el horario de este cliente.");
    };
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const poner = (cambio: Partial<typeof f>) => setF((x) => ({ ...x, ...cambio }));
    const ponerContacto = (n: number, cambio: Partial<ContactoCliente>) => setF((x) => ({ ...x, contactos: x.contactos.map((k, j) => (j === n ? { ...k, ...cambio } : k)) }));
    const moverContacto = (n: number, a: number) => setF((x) => { const l = [...x.contactos]; const m = n + a; if (m < 0 || m >= l.length) return x; [l[n], l[m]] = [l[m], l[n]]; return { ...x, contactos: l }; });
    const alternar = (lista: "grabadores" | "areas", id: string) => setF((x) => ({ ...x, [lista]: x[lista].includes(id) ? x[lista].filter((v) => v !== id) : [...x[lista], id] }));

    // ── La ubicación: se busca por dirección y se afina moviendo el mapa ──
    const [busca, setBusca] = useState("");
    const [lugares, setLugares] = useState<Lugar[] | null>(null);
    const [buscando, setBuscando] = useState(false);
    const [avisoGeo, setAvisoGeo] = useState<string | null>(null);
    /** La dirección que el mapa propone para el punto donde quedó el pin. */
    const [propuesta, setPropuesta] = useState<string | null>(null);
    const [conMapa, setConMapa] = useState(!!inicial.geo);
    const pedido = useRef(0);
    const buscar = async (q: string) => {
        if (q.trim().length < 4) { setAvisoGeo("Escribí la calle y el número, o la calle y la localidad."); return; }
        const n = ++pedido.current; setBuscando(true); setAvisoGeo(null);
        try {
            const r = await fetch(`/api/geo?q=${encodeURIComponent(q.trim())}`, { cache: "no-store" });
            const j = await r.json().catch(() => null);
            if (n !== pedido.current) return;
            if (!r.ok) throw new Error(j?.error || "El buscador no contestó.");
            setLugares(j.lugares || []);
            if (!(j.lugares || []).length) setAvisoGeo("No encontré esa dirección. Probá agregar la localidad, o marcá el punto en el mapa.");
        } catch (e: any) { if (n === pedido.current) { setLugares(null); setAvisoGeo(e?.message || "El buscador no contestó."); } }
        finally { if (n === pedido.current) setBuscando(false); }
    };
    const elegir = (l: Lugar) => { poner({ geo: { lat: l.lat, lng: l.lng }, direccion: f.direccion.trim() ? f.direccion : l.nombre }); setLugares(null); setBusca(""); setConMapa(true); setPropuesta(f.direccion.trim() && f.direccion !== l.nombre ? l.nombre : null); };
    /** El pin se movió a mano: se guarda el punto y se pregunta qué dirección es. */
    const tMover = useRef<ReturnType<typeof setTimeout> | null>(null);
    const alMover = (lat: number, lng: number) => {
        setF((x) => (x.geo && Math.abs(x.geo.lat - lat) < 1e-6 && Math.abs(x.geo.lng - lng) < 1e-6 ? x : { ...x, geo: { lat: +lat.toFixed(6), lng: +lng.toFixed(6) } }));
        if (tMover.current) clearTimeout(tMover.current);
        tMover.current = setTimeout(() => {
            fetch(`/api/geo?lat=${lat}&lng=${lng}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.direccion) setPropuesta(j.direccion); }).catch(() => { });
        }, 900);
    };
    useEffect(() => () => { if (tMover.current) clearTimeout(tMover.current); }, []);
    const miUbicacion = () => {
        if (!navigator.geolocation) { setAvisoGeo("Este navegador no da la ubicación."); return; }
        navigator.geolocation.getCurrentPosition((p) => { poner({ geo: { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) } }); setConMapa(true); }, () => setAvisoGeo("No se pudo leer tu ubicación. Revisá el permiso del navegador."), { enableHighAccuracy: true, timeout: 10000 });
    };
    const punto = useMemo<[number, number] | null>(() => (f.geo ? [f.geo.lat, f.geo.lng] : null), [f.geo]);

    const guardar = async () => {
        if (!f.nombre.trim()) { setError("El cliente necesita un nombre."); return; }
        setGuardando(true); setError(null);
        try {
            const r = await fetch("/api/clientes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, retencionDias: Number(f.retencionDias) || 0, avisos: f.avisos.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean), id: inicial.id }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            alGuardado(j.cliente);
        } catch (e: any) { setError(e?.message || "No se pudo guardar el cliente."); }
        finally { setGuardando(false); }
    };
    const deOtro = (cliente: string | null) => (cliente && cliente !== inicial.id ? nombres[cliente] || "otro cliente" : null);
    const sinEquipos = !asignables.grabadores.length && !asignables.areas.length;
    const camaras = asignables.grabadores.filter((g) => f.grabadores.includes(g.id)).reduce((n, g) => n + g.canales, 0);
    const equiposArea = asignables.areas.filter((a) => f.areas.includes(a.id)).reduce((n, a) => n + a.equipos, 0);

    return (
        <Cajon open onOpenChange={(o) => { if (!o && !guardando) alCerrar(); }}>
            <CajonContenido ancho="medio" titulo={inicial.id ? "Editar cliente" : "Nuevo cliente"} descripcion="Lo que ve el operador al atender un evento de este cliente, y qué equipos son suyos."
                encabezado={
                    /* El cliente como lo va a ver el operador: su color, su nombre y lo que tiene cargado. */
                    <div className="flex items-center gap-4 border-b border-border px-6 py-4">
                        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-[14px] text-[19px] font-bold text-white" style={{ backgroundColor: f.color }} aria-hidden>{iniciales(f.nombre)}</span>
                        <div className="min-w-0 flex-1">
                            <div className="truncate text-[19px] font-bold leading-tight tracking-tight">{f.nombre.trim() || "Sin nombre"}</div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <Chip tono={f.grabadores.length || f.areas.length ? "info" : "aviso"} icono={HardDrive}>{f.grabadores.length || f.areas.length ? `${f.grabadores.length} ${f.grabadores.length === 1 ? "grabador" : "grabadores"} · ${f.areas.length} ${f.areas.length === 1 ? "área" : "áreas"}` : "Sin equipos"}</Chip>
                                <Chip tono={f.contactos.length ? "neutro" : "aviso"} icono={Phone}>{f.contactos.length ? `${f.contactos.length} ${f.contactos.length === 1 ? "contacto" : "contactos"}` : "Sin contactos"}</Chip>
                                <Chip tono={f.geo ? "neutro" : "aviso"} icono={MapPin}>{f.geo ? "Ubicado" : "Sin ubicar"}</Chip>
                            </div>
                        </div>
                    </div>
                }
                pie={<div className="flex w-full items-center gap-2">
                    {error && <span role="alert" className="chip-mal inline-flex h-8 min-w-0 items-center truncate rounded-md px-2.5 text-[12px]">{error}</span>}
                    <Button variant="outline" className="ml-auto" disabled={guardando} onClick={alCerrar}>Cancelar</Button>
                    <Button disabled={guardando} onClick={() => void guardar()}>{guardando ? <Loader2 size={14} /> : <Check size={14} />} {inicial.id ? "Guardar" : "Crear cliente"}</Button>
                </div>}>

                <CajonSeccion titulo="El cliente" icono={Building2}>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Campo etiqueta="Nombre" icono={Building2} ayuda="Como lo va a ver el operador en la bandeja." className="sm:col-span-2"><Input value={f.nombre} maxLength={80} autoFocus={!inicial.id} onChange={(e) => poner({ nombre: e.target.value })} /></Campo>
                        <Campo etiqueta="Teléfono del sitio" icono={Phone}><Input value={f.telefono} maxLength={40} inputMode="tel" placeholder="2xxx xxxx" onChange={(e) => poner({ telefono: e.target.value })} /></Campo>
                        <div>
                            <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-foreground/85"><Palette size={13} className="text-muted-foreground" />Color</span>
                            <div className="flex h-9 flex-wrap items-center gap-2" role="radiogroup" aria-label="Color del cliente">
                                {COLORES_CLIENTE.map((c) => (
                                    <button key={c} type="button" role="radio" aria-checked={f.color === c} aria-label={`Color ${c}`} onClick={() => poner({ color: c })}
                                        className={cn("grid h-7 w-7 place-items-center rounded-full text-white outline-offset-2 transition-transform hover:scale-110", f.color === c && "outline outline-2 outline-foreground/60")} style={{ backgroundColor: c }}>
                                        {f.color === c && <Check size={14} />}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                </CajonSeccion>

                <CajonSeccion titulo="Dónde queda" icono={MapPin} ayuda="Es lo que se le pasa a un móvil cuando el evento es real. Buscá la dirección y afiná el punto moviendo el mapa.">
                    <div className="flex flex-col gap-3">
                        <Campo etiqueta="Dirección" icono={MapPin} ayuda="Como hay que decírsela a alguien que va: calle, número, esquina, referencia.">
                            <div className="flex gap-2">
                                <Input value={f.direccion} maxLength={160} placeholder="Calle y número, localidad" onChange={(e) => poner({ direccion: e.target.value })}
                                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void buscar(f.direccion); } }} />
                                <Button type="button" variant="outline" disabled={buscando || f.direccion.trim().length < 4} onClick={() => void buscar(f.direccion)} title="Buscar esta dirección en el mapa">{buscando ? <Loader2 size={14} /> : <Search size={14} />} Ubicar</Button>
                            </div>
                        </Campo>

                        {lugares && lugares.length > 0 && (
                            <ul className="overflow-hidden rounded-[10px] border border-border" aria-label="Lugares encontrados">
                                {lugares.map((l, n) => (
                                    <li key={n} className="border-b border-border last:border-b-0">
                                        <button type="button" onClick={() => elegir(l)} className="flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-muted/60">
                                            <MapPin size={14} className="mt-0.5 shrink-0 text-[var(--accion)]" />
                                            <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{l.nombre}</span><span className="block truncate text-[11.5px] text-muted-foreground">{l.entera}</span></span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {avisoGeo && <p role="status" className="chip-aviso rounded-md px-2.5 py-1.5 text-[12px]">{avisoGeo}</p>}

                        {conMapa ? (
                            <div className="flex flex-col gap-2">
                                <MapaPunto punto={punto} centro={CENTRO} alElegir={alMover} alto={240} leyenda="Mové el mapa hasta dejar el pin sobre el sitio" />
                                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                                    {f.geo ? <span className="inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 font-mono tabular-nums"><Navigation size={12} className="text-muted-foreground" />{f.geo.lat.toFixed(5)}, {f.geo.lng.toFixed(5)}</span> : <span className="text-muted-foreground">Todavía sin punto.</span>}
                                    {f.geo && <a href={`https://www.google.com/maps?q=${f.geo.lat},${f.geo.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--accion)]"><ExternalLink size={12} /> Ver en Google Maps</a>}
                                    <span className="ml-auto flex items-center gap-1">
                                        <Button type="button" variant="ghost" size="sm" onClick={miUbicacion} title="Poner el pin donde estoy ahora (para cargarlo estando en el sitio)"><LocateFixed size={13} /> Estoy acá</Button>
                                        {f.geo && <Button type="button" variant="ghost" size="sm" onClick={() => { poner({ geo: null }); setPropuesta(null); setConMapa(false); }}><X size={13} /> Quitar punto</Button>}
                                    </span>
                                </div>
                                {propuesta && propuesta !== f.direccion && (
                                    <div className="flex items-center gap-2 rounded-[10px] bg-muted/40 px-3 py-2 text-[12.5px]">
                                        <MapPin size={14} className="shrink-0 text-muted-foreground" />
                                        <span className="min-w-0 flex-1 truncate">El pin está en <b>{propuesta}</b></span>
                                        <Button type="button" variant="outline" size="sm" onClick={() => { poner({ direccion: propuesta }); setPropuesta(null); }}>Usar como dirección</Button>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <button type="button" onClick={() => setConMapa(true)} className="flex items-center gap-3 rounded-[10px] border border-dashed border-border px-3 py-3 text-left hover:bg-muted/40">
                                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-muted/60 text-[var(--accion)]"><MapPin size={17} /></span>
                                <span className="min-w-0"><span className="block text-[13px] font-semibold">Marcar el punto en el mapa</span><span className="block text-[11.5px] text-muted-foreground">Sin dirección exacta también se puede: se abre el mapa y se deja el pin sobre el sitio.</span></span>
                            </button>
                        )}
                    </div>
                </CajonSeccion>

                <CajonSeccion titulo="Sus equipos" icono={Cctv} ayuda="Los eventos de estos grabadores y de estas áreas son de este cliente. Un grabador o un área es de un solo cliente.">
                    {sinEquipos ? <p className="text-[12.5px] text-muted-foreground">Todavía no hay grabadores ni áreas cargados en Dispositivos.</p> : (
                        <div className="flex flex-col gap-4">
                            {asignables.grabadores.length > 0 && (
                                <div>
                                    <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground"><HardDrive size={12} /> Grabadores{camaras > 0 && <span className="ml-auto font-medium tabular-nums">{camaras} cámaras elegidas</span>}</div>
                                    <div className="grid gap-1.5 sm:grid-cols-2">
                                        {asignables.grabadores.map((g) => (
                                            <Tarjeta key={g.id} marcado={f.grabadores.includes(g.id)} alCambiar={() => alternar("grabadores", g.id)} icono={HardDrive} rotulo={g.nombre} sub={`${g.canales} ${g.canales === 1 ? "cámara" : "cámaras"}`} aviso={deOtro(g.cliente)} />
                                        ))}
                                    </div>
                                </div>
                            )}
                            {asignables.areas.length > 0 && (
                                <div>
                                    <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground"><FolderTree size={12} /> Áreas de Dispositivos{equiposArea > 0 && <span className="ml-auto font-medium tabular-nums">{equiposArea} equipos elegidos</span>}</div>
                                    <div className="overflow-hidden rounded-[10px] border border-border">
                                        {asignables.areas.map((a) => (
                                            <Tilde key={a.id} marcado={f.areas.includes(a.id)} alCambiar={() => alternar("areas", a.id)} rotulo={a.nombre} sub={`${a.equipos} ${a.equipos === 1 ? "equipo" : "equipos"}`} aviso={deOtro(a.cliente)} sangria={a.nivel} />
                                        ))}
                                    </div>
                                    <p className="mt-1.5 text-[11.5px] text-muted-foreground">Marcar un área incluye sus sub-áreas.</p>
                                </div>
                            )}
                        </div>
                    )}
                </CajonSeccion>

                <CajonSeccion titulo="A quién llamar" icono={Phone} ayuda="En el orden en que hay que llamarlos. Las flechas cambian el orden.">
                    <div className="flex flex-col gap-2">
                        {f.contactos.map((k, n) => (
                            <div key={n} className="flex items-start gap-3 rounded-[10px] border border-border p-3">
                                <div className="flex shrink-0 flex-col items-center gap-0.5">
                                    <span className="grid h-7 w-7 place-items-center rounded-full bg-muted text-[12px] font-bold tabular-nums">{n + 1}</span>
                                    <button type="button" disabled={n === 0} onClick={() => moverContacto(n, -1)} aria-label={`Subir el contacto ${n + 1}`} className="grid h-5 w-5 place-items-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30"><ArrowUp size={12} /></button>
                                    <button type="button" disabled={n === f.contactos.length - 1} onClick={() => moverContacto(n, 1)} aria-label={`Bajar el contacto ${n + 1}`} className="grid h-5 w-5 place-items-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30"><ArrowDown size={12} /></button>
                                </div>
                                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                                    <ConIcono icono={UserRound}><Input value={k.nombre} placeholder="Nombre" maxLength={80} className="pl-8" aria-label={`Nombre del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { nombre: e.target.value })} /></ConIcono>
                                    <ConIcono icono={Phone}><Input value={k.telefono} placeholder="Teléfono" maxLength={40} inputMode="tel" className="pl-8 tabular-nums" aria-label={`Teléfono del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { telefono: e.target.value })} /></ConIcono>
                                    <ConIcono icono={BadgeCheck} className="sm:col-span-2"><Input value={k.rol} placeholder="Quién es: dueño, encargado, sereno…" maxLength={60} className="pl-8" aria-label={`Rol del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { rol: e.target.value })} /></ConIcono>
                                </div>
                                <Button variant="ghost" size="sm" aria-label={`Quitar el contacto ${n + 1}`} onClick={() => setF((x) => ({ ...x, contactos: x.contactos.filter((_, j) => j !== n) }))}><Trash2 size={14} /></Button>
                            </div>
                        ))}
                        {!f.contactos.length && <p className="rounded-[10px] bg-muted/40 px-3 py-2.5 text-[12.5px] text-muted-foreground">Sin contactos, el operador no tiene a quién llamar cuando el evento es real.</p>}
                        {f.contactos.length < 12 && <Button variant="outline" size="sm" className="self-start" onClick={() => setF((x) => ({ ...x, contactos: [...x.contactos, { nombre: "", telefono: "", rol: "" }] }))}><Plus size={14} /> Agregar contacto</Button>}
                    </div>
                </CajonSeccion>

                <CajonSeccion titulo="Qué hacer ante un evento" icono={ScrollText} ayuda="Las directivas de este cliente: horarios en que hay gente, a quién no molestar, cuándo mandar móvil.">
                    <Textarea value={f.directivas} maxLength={2000} rows={6} placeholder="Lo que el operador tiene que saber antes de decidir." onChange={(e) => poner({ directivas: e.target.value })} />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        {FRASES.filter((x) => !f.directivas.includes(x.t)).map((x) => (
                            <button key={x.t} type="button" onClick={() => poner({ directivas: `${f.directivas.trim()}${f.directivas.trim() ? "\n" : ""}${x.t}`.slice(0, 2000) })}
                                className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[11.5px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"><x.I size={12} /> <Plus size={10} /> {x.t}</button>
                        ))}
                    </div>
                    <p className="mt-1.5 text-right text-[11px] tabular-nums text-muted-foreground">{f.directivas.length} / 2000</p>
                </CajonSeccion>

                <CajonSeccion titulo="Avisos de este cliente" icono={MessageCircle} ayuda="A quién de WhatsApp le llegan los eventos de ESTE cliente, además de los destinatarios generales. Un destino por renglón: un número con código de país (598…) o el identificador de un grupo (…@g.us).">
                    <Textarea value={f.avisos} rows={3} placeholder={"59899123456\n120363000000000000@g.us"} onChange={(e) => poner({ avisos: e.target.value })} />
                    <p className="mt-1.5 text-[11.5px] text-muted-foreground">Vacío: los eventos de este cliente van sólo a los destinatarios generales.</p>
                </CajonSeccion>

                <CajonSeccion titulo="Cuánto se guardan sus fotos" icono={Archive} ayuda="Las fotos de los eventos de este cliente se borran pasados estos días (el evento queda, sin foto). Sirve para guardar MENOS que el general; para guardar más, subí el general en Ajustes → Almacenamiento.">
                    <div className="flex items-center gap-2">
                        <Input type="number" min={0} max={730} value={f.retencionDias} placeholder="General" className="w-28" onChange={(e) => poner({ retencionDias: e.target.value })} />
                        <span className="text-[12.5px] text-muted-foreground">días · vacío = lo que diga el general</span>
                    </div>
                </CajonSeccion>

                <CajonSeccion titulo="Horario de armado" icono={Clock} ayuda="Con horario propio, este cliente se arma y desarma por su cuenta: el horario general y el armado a mano del sitio no lo tocan.">
                    {!inicial.id ? <p className="text-[12.5px] text-muted-foreground">Guardá el cliente para darle un horario propio.</p>
                        : horarioPropio === null ? <p className="text-[12.5px] text-muted-foreground">Leyendo el horario…</p>
                        : (
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <Chip tono={horarioPropio ? "info" : "neutro"} icono={Clock}>{horarioPropio ? "Horario propio" : "Sigue el horario general"}</Chip>
                                    {puedeHorario && <Button type="button" variant="outline" size="sm" onClick={() => cambiarHorarioPropio(!horarioPropio)}>{horarioPropio ? "Volver al general" : "Darle horario propio"}</Button>}
                                </div>
                                {horarioPropio && <EstadoArmado cliente={inicial.id} />}
                            </div>
                        )}
                </CajonSeccion>
            </CajonContenido>
        </Cajon>
    );
}

function ConIcono({ icono: I, children, className }: { icono: React.ComponentType<{ size?: number; className?: string }>; children: React.ReactNode; className?: string }) {
    return <span className={cn("relative block", className)}><I size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />{children}</span>;
}

/** Un grabador, como tarjeta que se marca entera. */
function Tarjeta({ marcado, alCambiar, icono: I, rotulo, sub, aviso }: { marcado: boolean; alCambiar: () => void; icono: React.ComponentType<{ size?: number; className?: string }>; rotulo: string; sub?: string; aviso?: string | null }) {
    return (
        <label className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] border px-3 py-2.5 transition-colors", marcado ? "border-[var(--accion)] bg-[var(--info-suave)]" : "border-border hover:bg-muted/40")}>
            <input type="checkbox" checked={marcado} onChange={alCambiar} className="sr-only" />
            <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-[10px]", marcado ? "bg-[var(--accion)] text-white" : "bg-muted/60 text-muted-foreground")}>{marcado ? <Check size={16} /> : <I size={16} />}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{rotulo}</span><span className="block text-[11.5px] tabular-nums text-muted-foreground">{aviso && !marcado ? <span className="tono-aviso">hoy es de {aviso}</span> : sub}</span></span>
        </label>
    );
}

function Tilde({ marcado, alCambiar, rotulo, sub, aviso, sangria = 0 }: { marcado: boolean; alCambiar: () => void; rotulo: string; sub?: string; aviso?: string | null; sangria?: number }) {
    return (
        <label className={cn("flex cursor-pointer items-center gap-2.5 border-b border-border py-2 pr-3 last:border-b-0 hover:bg-muted/50", marcado && "bg-[var(--info-suave)]")} style={{ paddingLeft: 12 + sangria * 20 }}>
            <input type="checkbox" checked={marcado} onChange={alCambiar} className="h-4 w-4 accent-[var(--accion)]" />
            <FolderTree size={13} className={cn("shrink-0", sangria ? "text-muted-foreground/60" : "text-muted-foreground")} />
            <span className={cn("min-w-0 flex-1 truncate text-[13px]", sangria ? "font-medium" : "font-semibold")}>{rotulo}</span>
            {aviso && !marcado && <span className="shrink-0 text-[11px] tono-aviso">hoy es de {aviso}</span>}
            {sub && <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{sub}</span>}
        </label>
    );
}
