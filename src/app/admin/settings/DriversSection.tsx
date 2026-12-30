"use client";

// Sección "Drivers & Protocolos" de Ajustes — ahora armada desde el catálogo REAL
// (lib/drivers/catalogo.ts), no de una lista hardcodeada. Muestra TODOS los drivers con su
// estado honesto (anda / a medias / sin driver) y qué sabe hacer cada uno. Al tocar uno se
// abre un cajón (drawer) premium con el detalle: capacidades, para qué tipos de equipo
// sirve, y la nota honesta. Tooltips con Pista, iconografía por capacidad.
//
// Diseño (claude/DESIGN.md): un solo azul de acción; los tonos sólo dicen estado; jerarquía
// por superficie + línea, sin sombras en tarjetas; el cajón es la única superficie que flota.

import { useState, useEffect, useCallback, useRef } from "react";
import {
    BadgeCheck, AlertTriangle, CircleSlash, Car, ScanFace, Nfc, ScrollText,
    DoorOpen, Users as UsersIcon, Video, UserCog, Wifi, Cpu, Check, X, Blocks,
    Upload, Trash2, ImageIcon, Siren, Radar, Webhook, MapPin, TerminalSquare, FileText, Download, BookOpen, Megaphone } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Pista } from "@/components/ui/pista";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { sileo as toast } from "sileo";
import { ProtocoloAnimado, DIALOGOS_DAHUA } from "./ProtocoloAnimado";
import { RegistroDahua } from "./RegistroDahua";
import { getDriverLogos, saveDriverLogo, deleteDriverLogo } from "@/app/actions/devices";
import { SOPORTE, QUE_ES, NECESITA, evaluar, type Soporte, type Capacidad, type Alcance, cambiosDe, versionDe } from "@/lib/drivers/catalogo";
import { cn } from "@/lib/utils";

// Logos por defecto; el usuario puede subir el suyo por driver (se guarda en Settings).
const LOGOS_DEFAULT: Record<string, string> = {
    HIKVISION: "/logos/hikvision.png",
    AKUVOX: "/logos/akuvox.png",
};

const CAP_ICONO: Record<Capacidad, React.ComponentType<{ size?: number; className?: string }>> = {
    lpr: Car, rostro: ScanFace, rfid: Nfc, bitacora: ScrollText, "relé": DoorOpen,
    conteo: UsersIcon, video: Video, usuarios: UserCog, sesiones: Wifi,
    alarmas: Siren, analiticas: Radar, posicion: MapPin, comandos: TerminalSquare, altavoz: Megaphone,
};
const CAP_CORTO: Record<Capacidad, string> = {
    lpr: "Matrículas", rostro: "Rostros", rfid: "Tarjetas", bitacora: "Bitácora", "relé": "Abrir puerta",
    conteo: "Aforo", video: "Video", usuarios: "Usuarios", sesiones: "Sesiones",
    alarmas: "Alarmas", analiticas: "Analíticas", posicion: "Posición", comandos: "Comandos", altavoz: "Altavoz",
};
const TODAS_CAP = Object.keys(QUE_ES) as Capacidad[];

const ESTADO: Record<Soporte["estado"], { rotulo: string; icono: any; chip: string; punto: string }> = {
    andando: { rotulo: "Anda", icono: BadgeCheck, chip: "chip-bien", punto: "var(--bien,#16a34a)" },
    parcial: { rotulo: "A medias", icono: AlertTriangle, chip: "chip-aviso", punto: "var(--aviso,#d97706)" },
    "sin hacer": { rotulo: "Sin driver", icono: CircleSlash, chip: "chip-mal", punto: "var(--mal,#dc2626)" },
};

const TIPO_ROTULO: Record<string, string> = {
    LPR_CAMERA: "Cámara LPR", LPR_INTERIOR: "LPR interior", NVR: "Grabador (NVR)",
    FACE_TERMINAL: "Terminal de rostro", ACCESS_CONTROL: "Control de acceso",
    DOOR_INTERCOM: "Portero IP", QUEUE_COUNTER: "Contador de fila",
};

export default function DriversSection() {
    const [abierta, setAbierta] = useState<Soporte | null>(null);
    const [logos, setLogos] = useState<Record<string, string>>({});
    const cargarLogos = useCallback(async () => { try { setLogos(await getDriverLogos()); } catch { /* queda el default */ } }, []);
    useEffect(() => { cargarLogos(); }, [cargarLogos]);
    const logoDe = (marca: string) => logos[marca] || LOGOS_DEFAULT[marca] || null;
    const andando = SOPORTE.filter(s => s.estado === "andando").length;

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h2 className="text-[28px] font-bold tracking-[-0.02em] leading-[1.12] text-foreground">Drivers & protocolos</h2>
                    <p className="text-[13px] text-muted-foreground mt-0.5">Qué sabe hacer OmniAccess con cada marca. Lo que figura es lo que se probó contra equipos reales — no lo que el driver promete.</p>
                </div>
                <span className="text-[12.5px] text-muted-foreground tabular-nums">
                    <span className="font-bold text-foreground">{andando}</span> de {SOPORTE.length} andando
                </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {SOPORTE.map((s) => {
                    const e = ESTADO[s.estado];
                    const logo = logoDe(s.marca);
                    return (
                        <button key={s.marca} type="button" onClick={() => setAbierta(s)}
                            className="text-left rounded-[10px] border border-border bg-card hover:bg-muted/40 transition-colors p-4 flex flex-col gap-3">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className={cn("w-10 h-10 rounded-[8px] flex items-center justify-center shrink-0 overflow-hidden border border-border",
                                        logo ? "bg-white p-1" : "bg-muted")}>
                                        {logo
                                            // eslint-disable-next-line @next/next/no-img-element
                                            ? <img src={logo} alt={s.rotulo} className="w-full h-full object-contain" />
                                            : <Cpu size={18} className="text-muted-foreground" />}
                                    </div>
                                    <div className="min-w-0">
                                        <div className="text-[14px] font-semibold text-foreground truncate">{s.rotulo}</div>
                                        <div className="text-[11px] text-muted-foreground truncate">{s.hace.length ? `${s.hace.length} ${s.hace.length === 1 ? "capacidad" : "capacidades"}` : "sin capacidades"}</div>
                                    </div>
                                </div>
                                <Pista titulo={s.rotulo} texto={s.nota} lado="arriba" ancho={280}>
                                    <span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded border cursor-help flex items-center gap-1 shrink-0", e.chip)}>
                                        <e.icono size={11} /> {e.rotulo}
                                    </span>
                                </Pista>
                            </div>
                            <div className="flex flex-wrap gap-1">
                                {s.hace.length === 0
                                    ? <span className="text-[11px] text-muted-foreground">Todavía no se le puede mandar nada</span>
                                    : s.hace.map((c) => {
                                        const I = CAP_ICONO[c];
                                        return (
                                            <span key={c} className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground bg-muted rounded-[6px] px-1.5 py-0.5">
                                                <I size={11} className="text-[color:var(--accion)]" /> {CAP_CORTO[c]}
                                            </span>
                                        );
                                    })}
                            </div>
                        </button>
                    );
                })}
            </div>

            <DriverDrawer soporte={abierta} onClose={() => setAbierta(null)} logo={abierta ? logoDe(abierta.marca) : null} onLogoChange={cargarLogos} />
        </div>
    );
}

function DriverDrawer({ soporte, onClose, logo, onLogoChange }: { soporte: Soporte | null; onClose: () => void; logo: string | null; onLogoChange: () => void }) {
    const tiposQueSirve = soporte
        ? Object.keys(NECESITA).map(t => ({ tipo: t, ...evaluar(soporte.marca, t) }))
        : [];

    return (
        <Cajon open={!!soporte} onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
            <CajonContenido ancho="intermedio" titulo={soporte ? `Driver ${soporte.rotulo}` : "Driver"}>
                {soporte && (
                    <div className="space-y-5">
                        {/* Arriba de todo y centrado, el logo: de quién es este driver (1/12, Mauricio). */}
                        <div className="flex flex-col items-center gap-2.5 pt-1 text-center">
                            <div className={cn("grid h-[84px] w-[84px] place-items-center overflow-hidden rounded-[18px] border border-border", logo ? "bg-white p-2.5" : "bg-muted")}>
                                {logo
                                    /* eslint-disable-next-line @next/next/no-img-element */
                                    ? <img src={logo} alt={soporte.rotulo} className="h-full w-full object-contain" />
                                    : <span className="text-[26px] font-bold text-muted-foreground">{soporte.rotulo.slice(0, 2)}</span>}
                            </div>
                            <div>
                                <p className="text-[19px] font-bold leading-tight tracking-tight">{soporte.rotulo}</p>
                                <p className={cn("mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", soporte.estado === "andando" ? "chip-bien" : soporte.estado === "parcial" ? "chip-aviso" : "chip-quieto")}>
                                    {soporte.estado === "andando" ? "Andando" : soporte.estado === "parcial" ? "A medias" : "Sin driver"}
                                </p>
                            </div>
                        </div>

                        {/* Cómo se habla con el equipo, y quién inicia. Con dos vías (Dahua), se elige cuál mirar. */}
                        {soporte.marca === "DAHUA" ? <ViasDahua soporte={soporte} /> : <ProtocoloAnimado soporte={soporte} />}

                        {soporte.porVia && (
                            <CajonSeccion titulo="Qué se puede hacer, por cada vía" icono={Blocks}>
                                <div className="overflow-hidden rounded-[8px] border border-border">
                                    <div className="grid grid-cols-[1fr_78px_78px] items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                                        <span>Capacidad</span><span className="text-center">Directa</span><span className="text-center">P2P</span>
                                    </div>
                                    {soporte.porVia.map((f) => (
                                        <div key={f.que} className="grid grid-cols-[1fr_78px_78px] items-start gap-2 border-b border-border px-3 py-2 last:border-b-0">
                                            <div className="min-w-0"><p className="text-[12.5px] font-semibold leading-snug text-foreground">{f.que}</p>{f.nota && <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{f.nota}</p>}</div>
                                            <ChipAlcance a={f.directa} /><ChipAlcance a={f.p2p} />
                                        </div>
                                    ))}
                                </div>
                            </CajonSeccion>
                        )}

                        <CajonSeccion titulo="Documento del driver" icono={FileText}>
                            <DocumentoDriver soporte={soporte} />
                        </CajonSeccion>

                        <CajonSeccion titulo="En qué está" icono={AlertTriangle}>
                            <p className="text-[13px] text-foreground leading-[1.55]">{soporte.nota}</p>
                        </CajonSeccion>

                        {/* 18/11, Nico: «el driver debe indicar el endpoint hook que expone para cada
                            fabricante». Es el dato que hay que CARGAR EN EL EQUIPO para que sus eventos
                            lleguen solos, así que va arriba de todo lo demás y se puede copiar. */}
                        <CajonSeccion titulo="Por dónde avisa el equipo" icono={Webhook}>
                            {soporte.hook ? (
                                <div className="space-y-1.5">
                                    <button type="button" onClick={() => { navigator.clipboard?.writeText(soporte.hook!.ruta).catch(() => { }); }}
                                        className="w-full text-left rounded-[6px] border border-border bg-muted/50 px-2.5 py-2 font-mono text-[12.5px] hover:bg-accent transition-colors">
                                        {soporte.hook.ruta}
                                    </button>
                                    <p className="text-[12.5px] text-muted-foreground leading-snug">{soporte.hook.como}</p>
                                </div>
                            ) : (
                                <p className="text-[12.5px] text-muted-foreground leading-snug">
                                    Esta marca no avisa sola: o no hay integración de eventos, o es OmniAccess el que le pregunta
                                    {soporte.marca === "DAHUA" ? "(a Dahua se le deja una conexión abierta y manda por ahí). Con el registro automático de abajo es al revés: el grabador llama al centro." : "No hay nada que cargarle al equipo."}
                                </p>
                            )}
                        </CajonSeccion>

                        {soporte.marca === "DAHUA" && (
                            <CajonSeccion titulo="Registro automático · sin abrir puertos" icono={Radar}>
                                <RegistroDahua />
                            </CajonSeccion>
                        )}

                        {!soporte.porVia && <CajonSeccion titulo="Qué sabe hacer" icono={Blocks}>
                            <ul className="space-y-1.5">
                                {TODAS_CAP.map((c) => {
                                    const hace = soporte.hace.includes(c);
                                    const I = CAP_ICONO[c];
                                    return (
                                        <li key={c} className={cn("flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 border",
                                            hace ? "border-border bg-card" : "border-transparent opacity-45")}>
                                            <I size={14} className={hace ? "text-[color:var(--accion)]" : "text-muted-foreground"} />
                                            <span className="text-[13px] text-foreground flex-1">{QUE_ES[c]}</span>
                                            {hace
                                                ? <Check size={15} style={{ color: "var(--bien-texto,#15803d)" }} />
                                                : <X size={14} className="text-muted-foreground" />}
                                        </li>
                                    );
                                })}
                            </ul>
                        </CajonSeccion>}

                        <CajonSeccion titulo="Para qué tipo de equipo sirve" icono={Blocks}>
                            <ul className="space-y-1.5">
                                {tiposQueSirve.map(({ tipo, sirve, faltan }) => (
                                    <li key={tipo} className="flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 border border-border bg-card">
                                        <span className="text-[13px] text-foreground flex-1">{TIPO_ROTULO[tipo] || tipo}</span>
                                        {sirve
                                            ? <span className="text-[11px] font-semibold inline-flex items-center gap-1" style={{ color: "var(--bien-texto,#15803d)" }}><Check size={13} /> sirve</span>
                                            : <Pista titulo="Qué le falta" texto={`No hace: ${faltan.map(f => CAP_CORTO[f]).join(", ")}`} lado="izquierda" ancho={220}>
                                                <span className="text-[11px] font-semibold inline-flex items-center gap-1 cursor-help" style={{ color: "var(--aviso-texto,#b45309)" }}><AlertTriangle size={12} /> le falta</span>
                                            </Pista>}
                                    </li>
                                ))}
                            </ul>
                        </CajonSeccion>

                        <CajonSeccion titulo="Logo del fabricante" icono={ImageIcon}>
                            <LogoUploader soporte={soporte} logo={logo} onChange={onLogoChange} />
                        </CajonSeccion>
                    </div>
                )}
            </CajonContenido>
        </Cajon>
    );
}

/**
 * El documento del driver, para leerlo ahí mismo o bajarlo. Se lee en una ventana con el visor de
 * PDF del navegador: no hay visor propio que mantener, y trae buscar, zoom e imprimir.
 */
function DocumentoDriver({ soporte }: { soporte: Soporte }) {
    const [leyendo, setLeyendo] = useState(false);
    const doc = soporte.documento;
    if (!doc) return <p className="text-[12.5px] text-muted-foreground leading-snug">Este driver todavía no tiene documento.</p>;
    const nombre = `OmniAccess-Driver-${soporte.rotulo.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`;
    return (
        <>
            <div className="flex items-center gap-3 rounded-[8px] border border-border bg-card px-3 py-2.5">
                <div className="w-9 h-11 rounded-[5px] border border-border bg-muted flex items-center justify-center shrink-0">
                    <FileText size={17} className="text-[color:var(--accion)]" />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-foreground truncate">{doc.titulo}</p>
                    <p className="text-[11.5px] text-muted-foreground tabular-nums">{versionDe(soporte.marca) ? `Versión ${versionDe(soporte.marca)} · ` : ""}PDF · {doc.paginas} páginas · al {doc.fecha}</p>
                </div>
                <button type="button" onClick={() => setLeyendo(true)}
                    className="h-8 px-3 rounded-[6px] bg-[color:var(--accion)] text-[color:var(--accion-texto)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 hover:bg-[color:var(--accion-sobre)] transition-colors">
                    <BookOpen size={14} /> Leer
                </button>
                <a href={doc.archivo} download={nombre}
                    className="h-8 px-3 rounded-[6px] border border-border text-[12.5px] font-semibold text-foreground inline-flex items-center gap-1.5 hover:bg-accent transition-colors">
                    <Download size={14} /> Descargar
                </a>
            </div>
            <Dialog open={leyendo} onOpenChange={setLeyendo}>
                <DialogContent className="max-w-[min(1100px,96vw)] sm:max-w-[min(1100px,96vw)] w-[96vw] h-[92vh] p-0 gap-0 flex flex-col overflow-hidden">
                    <DialogHeader className="px-4 py-3 border-b border-border shrink-0">
                        <DialogTitle className="text-[14px]">{doc.titulo}</DialogTitle>
                    </DialogHeader>
                    {leyendo && <iframe src={`${doc.archivo}#view=FitH`} title={doc.titulo} className="flex-1 w-full bg-muted" />}
                </DialogContent>
            </Dialog>
            <CambiosDriver marca={soporte.marca} />
        </>
    );
}

/** El registro de cambios del driver: la última versión a la vista y las anteriores al desplegar. */
function CambiosDriver({ marca }: { marca: string }) {
    const [todo, setTodo] = useState(false);
    const lista = cambiosDe(marca);
    if (!lista.length) return null;
    return (
        <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
                <p className="text-[12px] font-semibold text-foreground">Registro de cambios</p>
                {lista.length > 1 && <button type="button" onClick={() => setTodo((v) => !v)} className="text-[11.5px] font-medium text-[color:var(--accion)] hover:underline">{todo ? "Sólo la última" : `Ver las ${lista.length} versiones`}</button>}
            </div>
            <ol className="rounded-[8px] border border-border divide-y divide-border">
                {(todo ? lista : lista.slice(0, 1)).map((c) => (
                    <li key={c.version} className="px-3 py-2.5 animate-in fade-in slide-in-from-top-1 duration-200">
                        <p className="text-[12px] tabular-nums"><span className="font-semibold text-foreground">Versión {c.version}</span><span className="text-muted-foreground"> · {c.fecha}</span></p>
                        <ul className="mt-1 space-y-1 text-[12px] leading-snug text-muted-foreground">{c.que.map((q) => <li key={q} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />{q}</li>)}</ul>
                    </li>
                ))}
            </ol>
        </div>
    );
}

/** Lo que se puede por una vía: sí, a medias, no, o todavía sin probar. Con texto, no sólo color. */
function ChipAlcance({ a }: { a: Alcance }) {
    const m = { si: ["chip-bien", "Sí"], parcial: ["chip-aviso", "Parcial"], no: ["chip-mal", "No"], "sin probar": ["chip-quieto", "Sin probar"] }[a];
    return <span className={cn("mt-0.5 inline-flex h-[22px] items-center justify-center whitespace-nowrap rounded-full px-2 text-[11px] font-semibold", m[0])}>{m[1]}</span>;
}

/** Las dos vías de un grabador Dahua: se elige cuál mirar, y cada una dice quién inicia la conexión. */
function ViasDahua({ soporte }: { soporte: Soporte }) {
    const [via, setVia] = useState<"p2p" | "directa">("p2p");
    return (
        <div>
            <div className="mx-auto mb-2 flex w-fit items-center rounded-full bg-muted/60 p-0.5" role="group" aria-label="Vía">
                {([["p2p", "Registro P2P"], ["directa", "Escucha directa"]] as const).map(([k, t]) => (
                    <button key={k} type="button" onClick={() => setVia(k)} aria-pressed={via === k}
                        className={cn("h-8 rounded-full px-3.5 text-[12.5px] font-semibold transition-colors", via === k ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground")}>{t}</button>
                ))}
            </div>
            <ProtocoloAnimado key={via} soporte={soporte} dialogo={DIALOGOS_DAHUA[via]} />
            <p className="mt-1 text-center text-[12px] leading-snug text-muted-foreground">
                {via === "p2p" ? "Inicia el grabador: llama al centro y por esa llamada viajan los eventos, el video y la configuración. En el sitio no hay puertos abiertos."
                    : "Inicia OmniAccess: va al grabador y deja una conexión abierta por donde llegan los eventos. Necesita llegar al sitio (puerto abierto o VPN)."}
            </p>
        </div>
    );
}

function LogoUploader({ soporte, logo, onChange }: { soporte: Soporte; logo: string | null; onChange: () => void }) {
    const [subiendo, setSubiendo] = useState(false);
    const [borrando, setBorrando] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const elegir = async (f: File) => {
        setSubiendo(true);
        const fd = new FormData();
        fd.append("file", f);
        const r = await saveDriverLogo(soporte.marca, fd);
        setSubiendo(false);
        if (r.success) { toast.success({ title: "Logo actualizado" }); onChange(); }
        else toast.error({ title: "No se pudo subir", description: r.error });
        if (inputRef.current) inputRef.current.value = "";
    };
    const borrar = async () => {
        setBorrando(true);
        await deleteDriverLogo(soporte.marca);
        setBorrando(false);
        toast.success({ title: "Logo quitado" });
        onChange();
    };

    return (
        <div className="flex items-center gap-4">
            <div className={cn("w-16 h-16 rounded-[10px] flex items-center justify-center shrink-0 overflow-hidden border border-border", logo ? "bg-white p-1.5" : "bg-muted")}>
                {logo
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={logo} alt={soporte.rotulo} className="w-full h-full object-contain" />
                    : <Cpu size={22} className="text-muted-foreground" />}
            </div>
            <div className="min-w-0">
                <p className="text-[12.5px] text-muted-foreground leading-[1.5]">PNG, JPG o WebP. Se muestra en la grilla de drivers y en la ficha del equipo.</p>
                <div className="mt-2 flex items-center gap-2">
                    <button onClick={() => inputRef.current?.click()} disabled={subiendo}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] text-[12px] font-semibold text-[var(--accion-texto,#fff)] bg-[color:var(--accion)] hover:opacity-90 transition-opacity disabled:opacity-50">
                        {subiendo ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                        {logo ? "Cambiar logo" : "Subir logo"}
                    </button>
                    {logo && (
                        <button onClick={borrar} disabled={borrando}
                            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] text-[12px] font-semibold text-muted-foreground border border-border hover:bg-muted transition-colors disabled:opacity-50">
                            {borrando ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                        </button>
                    )}
                </div>
                <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                    onChange={(ev) => ev.target.files?.[0] && elegir(ev.target.files[0])} />
            </div>
        </div>
    );
}
