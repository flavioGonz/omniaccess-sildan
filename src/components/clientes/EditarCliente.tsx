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
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { ArmadoEnFicha } from "@/components/clientes/ArmadoDeCliente";
import { CamarasDeCliente } from "@/components/clientes/CamarasDeCliente";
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
        avisosCorreo: (inicial.avisosCorreo || []).join("\n"),
        avisosTelegram: (inicial.avisosTelegram || []).join("\n"),
        retencionDias: inicial.retencionDias ? String(inicial.retencionDias) : "",
    }));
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
            const r = await fetch("/api/clientes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, retencionDias: Number(f.retencionDias) || 0, avisos: lista(f.avisos), avisosCorreo: lista(f.avisosCorreo), avisosTelegram: lista(f.avisosTelegram), id: inicial.id }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            alGuardado(j.cliente);
        } catch (e: any) { setError(e?.message || "No se pudo guardar el cliente."); }
        finally { setGuardando(false); }
    };
    const lista = (t: string) => t.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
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
                            {/* Lo que tiene cargado, en un renglón de texto: sin etiquetas con borde (11/12, Mauricio). Lo que falta, en ámbar. */}
                            <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[12.5px] text-muted-foreground">
                                <span className={cn("inline-flex items-center gap-1.5", !(f.grabadores.length || f.areas.length) && "tono-aviso")}><HardDrive size={13} />{f.grabadores.length || f.areas.length ? [f.grabadores.length ? `${f.grabadores.length} ${f.grabadores.length === 1 ? "grabador" : "grabadores"}` : null, f.areas.length ? `${f.areas.length} ${f.areas.length === 1 ? "área" : "áreas"}` : null].filter(Boolean).join(" y ") : "Sin equipos"}</span>
                                <span className={cn("inline-flex items-center gap-1.5", !f.contactos.length && "tono-aviso")}><Phone size={13} />{f.contactos.length ? `${f.contactos.length} ${f.contactos.length === 1 ? "contacto" : "contactos"}` : "Sin contactos"}</span>
                                <span className={cn("inline-flex items-center gap-1.5", !f.geo && "tono-aviso")}><MapPin size={13} />{f.geo ? "Ubicado en el mapa" : "Sin ubicar"}</span>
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

                <CajonSeccion titulo="Sus equipos" icono={Cctv} ayuda="Buscá y marcá sus grabadores y sus áreas: los eventos de lo marcado son de este cliente. Un grabador o un área es de un solo cliente; marcar un área incluye sus sub-áreas.">
                    {sinEquipos ? <p className="text-[12.5px] text-muted-foreground">Todavía no hay grabadores ni áreas cargados en Dispositivos.</p> : (
                        <ElegirEquipos asignables={asignables} grabadores={f.grabadores} areas={f.areas} alternar={alternar} deOtro={deOtro} resumen={[camaras > 0 ? `${camaras} ${camaras === 1 ? "cámara" : "cámaras"} por grabador` : "", equiposArea > 0 ? `${equiposArea} ${equiposArea === 1 ? "equipo" : "equipos"} por área` : ""].filter(Boolean).join(" · ")} />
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

                <CajonSeccion titulo="Avisos de este cliente" icono={MessageCircle} ayuda="A quién le llegan los eventos de ESTE cliente, además de los destinatarios generales: por WhatsApp, por correo y por Telegram. Un destino por renglón.">
                    <div className="grid gap-3">
                        {([
                            { k: "avisos", rotulo: "WhatsApp", ayuda: "Un número con código de país (598…) o el identificador de un grupo (…@g.us).", ej: "59899123456\n120363000000000000@g.us" },
                            { k: "avisosCorreo", rotulo: "Correo", ayuda: "Direcciones de correo. Sale por el servidor de correo de Ajustes → Notificaciones.", ej: "seguridad@cliente.com" },
                            { k: "avisosTelegram", rotulo: "Telegram", ayuda: "El número del chat o del grupo (los grupos empiezan con «-»), o un canal «@nombre». El bot tiene que estar en ese chat.", ej: "-1001234567890" },
                        ] as const).map((c) => (
                            <div key={c.k}>
                                <div className="mb-1 flex items-baseline gap-2"><span className="text-[12.5px] font-semibold">{c.rotulo}</span><span className="text-[11.5px] text-muted-foreground">{c.ayuda}</span></div>
                                <Textarea value={f[c.k]} rows={2} placeholder={c.ej} onChange={(e) => poner({ [c.k]: e.target.value } as any)} />
                            </div>
                        ))}
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-muted-foreground">Todo vacío: los eventos de este cliente van sólo a los destinatarios generales. Lo que no tenga forma de destino válido no se guarda.</p>
                </CajonSeccion>

                <CajonSeccion titulo="Cuánto se guardan sus fotos" icono={Archive} ayuda="Las fotos de los eventos de este cliente se borran pasados estos días (el evento queda, sin foto). Sirve para guardar MENOS que el general; para guardar más, subí el general en Ajustes → Almacenamiento.">
                    <div className="flex items-center gap-2">
                        <Input type="number" min={0} max={730} value={f.retencionDias} placeholder="General" className="w-28" onChange={(e) => poner({ retencionDias: e.target.value })} />
                        <span className="text-[12.5px] text-muted-foreground">días · vacío = lo que diga el general</span>
                    </div>
                </CajonSeccion>

                <CajonSeccion titulo="Armado" icono={Clock} ayuda="Si se arma y desarma junto con el sitio o por su cuenta, cómo está ahora y su horario de trabajo.">
                    {!inicial.id ? <p className="text-[12.5px] text-muted-foreground">Guardá el cliente para decidir cómo se arma.</p> : <ArmadoEnFicha cliente={inicial.id} />}
                </CajonSeccion>

                {inicial.id && (
                    <CajonSeccion titulo="Sus cámaras, una por una" icono={Cctv} ayuda="Apagá los avisos de una cámara sin tocar al cliente, o dale su propio horario y sus días especiales. La que no tiene nada propio hace lo que el cliente.">
                        <CamarasDeCliente cliente={inicial.id} />
                    </CajonSeccion>
                )}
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


/**
 * Los equipos de un cliente en UNA sola lista (12/12, Mauricio: «grabadores y áreas debe ser una cosa
 * sola… todo en una búsqueda pro, selección múltiple, más compacto»). Antes eran dos bloques —tarjetas
 * de grabadores y árbol de áreas— y con diez clientes cargados había que recorrer los dos para encontrar
 * algo. Ahora: un buscador, lo elegido arriba de todo, y abajo lo demás, cada renglón con su tipo.
 * Lo que hoy es de otro cliente se puede marcar igual: al guardar pasa a éste, y el renglón lo avisa.
 */
function ElegirEquipos({ asignables, grabadores, areas, alternar, deOtro, resumen }: {
    asignables: Asignables; grabadores: string[]; areas: string[];
    alternar: (lista: "grabadores" | "areas", id: string) => void; deOtro: (cliente: string | null) => string | undefined | null; resumen: string;
}) {
    const [q, setQ] = useState("");
    const [solo, setSolo] = useState<"todo" | "grabadores" | "areas">("todo");
    const filas = useMemo(() => [
        ...asignables.grabadores.map((g) => ({ lista: "grabadores" as const, id: g.id, nombre: g.nombre, sub: `Grabador · ${g.canales} ${g.canales === 1 ? "cámara" : "cámaras"}`, nivel: 0, cliente: g.cliente, marcado: grabadores.includes(g.id) })),
        ...asignables.areas.map((a) => ({ lista: "areas" as const, id: a.id, nombre: a.nombre, sub: `Área · ${a.equipos} ${a.equipos === 1 ? "equipo" : "equipos"}`, nivel: a.nivel, cliente: a.cliente, marcado: areas.includes(a.id) })),
    ], [asignables, grabadores, areas]);
    const t = q.trim().toLowerCase();
    const pasa = (x: (typeof filas)[number]) => (solo === "todo" || x.lista === solo) && (!t || x.nombre.toLowerCase().includes(t));
    // Lo elegido primero y sin sangría; lo demás en su orden (el árbol de áreas se lee por la sangría), que al buscar se aplana.
    const elegidas = filas.filter((x) => x.marcado && pasa(x)), resto = filas.filter((x) => !x.marcado && pasa(x));
    const total = grabadores.length + areas.length;
    const fila = (x: (typeof filas)[number], plano: boolean) => {
        const aviso = deOtro(x.cliente);
        const Icono = x.lista === "grabadores" ? HardDrive : FolderTree;
        return (
            <button key={`${x.lista}:${x.id}`} type="button" role="checkbox" aria-checked={x.marcado} onClick={() => alternar(x.lista, x.id)}
                className={cn("flex h-10 w-full items-center gap-2.5 px-3 text-left transition-colors hover:bg-muted/60", x.marcado && "bg-[color-mix(in_oklab,var(--accion)_7%,transparent)]")}
                style={{ paddingLeft: 12 + (plano ? 0 : x.nivel * 16) }}>
                <span className={cn("grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors", x.marcado ? "border-[var(--accion)] bg-[var(--accion)] text-white" : "border-border bg-background")}>{x.marcado && <Check size={12} strokeWidth={3} />}</span>
                <Icono size={14} className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{x.nombre}</span>
                <span className={cn("shrink-0 truncate text-[11.5px] tabular-nums", aviso ? "text-[var(--aviso-texto)]" : "text-muted-foreground")}>{aviso ? `${x.marcado ? "era" : "hoy es"} de ${aviso}` : x.sub}</span>
            </button>
        );
    };
    return (
        <div className="space-y-2">
            <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar un grabador o un área" aria-label="Buscar equipos"
                        className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-8 text-[13px] outline-none focus:ring-2 focus:ring-[var(--accion)]" />
                    {q && <button type="button" onClick={() => setQ("")} aria-label="Borrar la búsqueda" className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"><X size={13} /></button>}
                </div>
                <div role="radiogroup" aria-label="Qué mostrar" className="inline-flex shrink-0 rounded-lg bg-muted/60 p-0.5">
                    {([["todo", "Todo"], ["grabadores", "Grabadores"], ["areas", "Áreas"]] as const).map(([v, r]) => (
                        <button key={v} type="button" role="radio" aria-checked={solo === v} onClick={() => setSolo(v)}
                            className={cn("rounded-md px-2.5 py-1.5 text-[12px] font-semibold transition-colors", solo === v ? "bg-background text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{r}</button>
                    ))}
                </div>
            </div>
            <div className="max-h-[340px] divide-y divide-border overflow-y-auto overscroll-contain rounded-xl border border-border">
                {elegidas.map((x) => fila(x, true))}
                {resto.map((x) => fila(x, !!t || solo === "grabadores"))}
                {!elegidas.length && !resto.length && <p className="px-3 py-4 text-[12.5px] text-muted-foreground">Nada con ese nombre.</p>}
            </div>
            <p className="text-[11.5px] text-muted-foreground tabular-nums">{total ? `${total} ${total === 1 ? "elegido" : "elegidos"}${resumen ? ` · ${resumen}` : ""}` : "Todavía no elegiste ninguno."}</p>
        </div>
    );
}
