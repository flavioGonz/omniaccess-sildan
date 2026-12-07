"use client";

import { useEffect, useState } from "react";
import { Copy, Check, HardDrive, Cctv, PlugZap, Radio, Building2, RadioTower, KeyRound, User, Sparkles, Circle } from "lucide-react";
import { Girando as Loader2, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Cajon, CajonContenido, CajonSeccion, CajonCampo } from "@/components/ui/cajon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { DatosP2P } from "./VistaP2P";

/**
 * Asociar un grabador por P2P, en un solo cajón (1/12, Mauricio: «debe asignarle el id, y ser
 * simple el proceso»). Dos entradas, el mismo final:
 *  · el grabador YA se presentó (viene con su ID): se dice quién es —uno nuevo o uno ya cargado— y listo;
 *  · todavía no: se carga el grabador, OmniAccess le genera el ID y muestra qué poner en el equipo.
 * Después de guardar, el cajón se queda mirando hasta que el grabador llama y entra.
 */
const NUEVO = "__nuevo", SIN = "__sin";

export function AsociarP2P({ idPresentado, datos, host, alCerrar, alCambiar }: {
    /** El ID con el que el grabador se presentó; sin él, se genera uno al guardar. */
    idPresentado: string | null; datos: DatosP2P; host: string; alCerrar: () => void; alCambiar: () => void;
}) {
    const libres = datos.grabadores.filter((g) => !g.idRegistro);
    /*
     * Los equipos que se presentaron en el puerto y nadie asoció todavía, para elegir de ahí (1/12,
     * Mauricio: «debe mostrar en la lista los dispositivos que se presentaron en el puerto 7000,
     * para desde ahí seleccionarlos»). Antes había que cerrar el cajón y tocar la fila en la tabla.
     * `elegido`: el ID con que se presentó el que se va a asociar, o null para generar uno nuevo.
     */
    const [elegido, setElegido] = useState<string | null>(idPresentado);
    const presentados = datos.desconocidos;
    const hace = (iso: string) => { const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000)); return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`; };
    const [quien, setQuien] = useState<string>(NUEVO);
    const [f, setF] = useState({ nombre: "", usuario: "admin", clave: "" });
    /** Qué es el que llama (7/12): un grabador con sus canales, o una cámara suelta. */
    const [tipo, setTipo] = useState<"grabador" | "camara">("grabador");
    /** La marca (7/12): la del que se presentó; si todavía no se presentó ninguno, la que se elija. Hikvision entra por ISUP. */
    const presentado = presentados.find((d) => d.id === elegido) || null;
    const [marcaNueva, setMarcaNueva] = useState<"dahua" | "hikvision">("dahua");
    const marca: "dahua" | "hikvision" = presentado ? (presentado.marca === "Hikvision" ? "hikvision" : "dahua") : marcaNueva;
    const esHik = marca === "hikvision";
    useEffect(() => { if (presentado?.tipo) setTipo(presentado.tipo); }, [presentado?.id]); // eslint-disable-line react-hooks/exhaustive-deps
    /** El cliente de Intrusión: ninguno, uno que ya existe (su id) o uno nuevo (con nombre). */
    const [cliente, setCliente] = useState<string>(SIN);
    const [clienteNombre, setClienteNombre] = useState("");
    const [avisoCliente, setAvisoCliente] = useState<string | null>(null);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [hecho, setHecho] = useState<{ deviceId: string; idRegistro: string } | null>(null);
    const [copiado, setCopiado] = useState<string | null>(null);
    const copiar = (t: string) => { navigator.clipboard?.writeText(t).then(() => { setCopiado(t); setTimeout(() => setCopiado(null), 1500); }).catch(() => { }); };

    const guardar = async () => {
        setGuardando(true); setError(null);
        try {
            const deCliente = cliente === NUEVO ? { clienteNuevo: clienteNombre.trim() } : cliente !== SIN ? { clienteId: cliente } : {};
            const cuerpo = esHik ? { marca: "hikvision", idRegistro: elegido || undefined, tipo, nombre: f.nombre, ...deCliente } : quien === NUEVO ? { idRegistro: elegido || undefined, tipo, nombre: f.nombre, usuario: f.usuario, clave: f.clave, ...deCliente } : { idRegistro: elegido || undefined, deviceId: quien, ...deCliente };
            const r = await fetch("/api/dahua/registro/alta", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            setHecho({ deviceId: j.deviceId, idRegistro: j.idRegistro }); setAvisoCliente(j.avisoCliente || null); alCambiar();
        } catch (e: any) { setError(e?.message || "No se pudo asociar el equipo."); }
        finally { setGuardando(false); }
    };

    // Con el cajón abierto se sigue mirando el puerto: aparece el que se presenta, y después de guardar, cuando entra.
    useEffect(() => { const iv = setInterval(alCambiar, hecho ? 3000 : 4000); return () => clearInterval(iv); }, [hecho]); // eslint-disable-line react-hooks/exhaustive-deps
    const suyo = hecho ? datos.grabadores.find((g) => g.id === hecho.deviceId) : null;
    const estado = !hecho ? null : suyo?.rechazo ? "rechazo" : suyo?.conectado ? "conectado" : "esperando";

    const Dato = ({ rotulo, valor }: { rotulo: string; valor: string }) => (
        <button type="button" onClick={() => copiar(valor)} className="flex w-full items-center gap-3 rounded-[10px] bg-muted/40 px-3 py-2 text-left hover:bg-muted/70">
            <span className="w-[110px] shrink-0 text-[11.5px] text-muted-foreground">{rotulo}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-semibold">{valor}</span>
            {copiado === valor ? <Check size={14} className="tono-bien shrink-0" /> : <Copy size={13} className="shrink-0 text-muted-foreground" />}
        </button>
    );
    const puedeGuardar = (esHik ? !!f.nombre.trim() : quien !== NUEVO || (!!f.nombre.trim() && !!f.usuario.trim() && !!f.clave)) && (cliente !== NUEVO || !!clienteNombre.trim());

    return (
        <Cajon open onOpenChange={(o) => { if (!o && !guardando) alCerrar(); }}>
            <CajonContenido ancho="medio" titulo="Adoptar un equipo por P2P" descripcion="El grabador o la cámara llama al centro: en el sitio no hay que abrir puertos."
                pie={<div className="flex w-full items-center gap-2">
                    {error && <span role="alert" className="chip-mal inline-flex min-w-0 items-center rounded-md px-2.5 py-1.5 text-[12px]">{error}</span>}
                    <Button variant="outline" className="ml-auto" disabled={guardando} onClick={alCerrar}>{hecho ? "Cerrar" : "Cancelar"}</Button>
                    {!hecho && <Button disabled={guardando || !puedeGuardar} onClick={() => void guardar()}>{guardando && <Loader2 size={14} />} Asociar</Button>}
                </div>}>
                {!hecho ? (<>
                    {/* Cómo es esto, en tres pasos: el equipo llama, se lo reconoce, entra. */}
                    <div className="mx-6 mt-5 flex items-center gap-3 rounded-[12px] border border-border bg-muted/30 px-4 py-3.5">
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-[var(--accion)] text-[var(--accion-texto)]"><RadioTower size={21} /></span>
                        <ol className="flex min-w-0 flex-1 items-center gap-2 text-[12px] font-semibold">
                            {["Se presenta en el puerto", "Lo adoptás acá", "Entra solo"].map((t, n) => (
                                <li key={t} className="flex min-w-0 items-center gap-2">
                                    {n > 0 && <span className="h-px w-4 shrink-0 bg-border" aria-hidden />}
                                    <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-bold tabular-nums", n === 1 ? "bg-[var(--accion)] text-[var(--accion-texto)]" : "bg-muted text-muted-foreground")}>{n + 1}</span>
                                    <span className={cn("truncate", n === 1 ? "text-foreground" : "text-muted-foreground")}>{t}</span>
                                </li>
                            ))}
                        </ol>
                    </div>

                    <CajonSeccion titulo="Se presentaron" icono={Radio} ayuda="Los equipos que llamaron al centro y todavía nadie adoptó. Elegí el que estás adoptando.">
                        <div role="radiogroup" aria-label="Equipo a asociar" className="flex flex-col gap-1.5">
                            {presentados.map((d) => {
                                const sel = elegido === d.id;
                                return (
                                    <button key={d.id} type="button" role="radio" aria-checked={sel} onClick={() => setElegido(d.id)}
                                        className={cn("flex w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors", sel ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_8%,transparent)]" : "border-border hover:bg-muted/50")}>
                                        <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-[8px] bg-muted text-foreground"><HardDrive size={17} /><Circle size={8} className="absolute -right-0.5 -top-0.5 fill-current tono-bien animate-pulse" /></span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate font-mono text-[13px] font-semibold">{d.id}</span>
                                            <span className="block truncate text-[11.5px] text-muted-foreground">{d.marca || "Dahua"}{d.modelo ? ` · ${d.modelo}` : ""}{d.ip ? ` · llama desde ${d.ip}` : ""} · {hace(d.visto)}</span>
                                        </span>
                                        <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border", sel ? "border-[var(--accion)] bg-[var(--accion)] text-[var(--accion-texto)]" : "border-border")}>{sel && <Check size={12} />}</span>
                                    </button>
                                );
                            })}
                            {!presentados.length && (
                                <div role="status" className="flex items-center gap-3 rounded-[10px] border border-dashed border-border px-3 py-3">
                                    <IsotipoAnimado size={26} titulo="Escuchando el puerto" />
                                    <p className="text-[12.5px] leading-snug text-muted-foreground"><b className="text-foreground">Escuchando. Todavía no se presentó ninguno.</b><br />Si el equipo ya tiene cargado el servidor <span className="font-mono text-foreground">{host}</span> y el puerto de su marca (Dahua <span className="font-mono text-foreground">{datos.ajuste.puerto}</span>{datos.isup ? <>, Hikvision <span className="font-mono text-foreground">{datos.isup.puerto}</span></> : null}), aparece acá solo, con el ID que tenga.</p>
                                </div>
                            )}
                            <button type="button" role="radio" aria-checked={elegido === null} onClick={() => setElegido(null)}
                                className={cn("flex w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors", elegido === null ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_8%,transparent)]" : "border-border hover:bg-muted/50")}>
                                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] bg-muted text-foreground"><Sparkles size={16} /></span>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-[13px] font-semibold">Todavía no se presentó</span>
                                    <span className="block text-[11.5px] text-muted-foreground">OmniAccess le genera un ID y te muestra qué cargar en el equipo.</span>
                                </span>
                                <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border", elegido === null ? "border-[var(--accion)] bg-[var(--accion)] text-[var(--accion-texto)]" : "border-border")}>{elegido === null && <Check size={12} />}</span>
                            </button>
                        </div>
                    </CajonSeccion>

                    <CajonSeccion titulo="Qué equipo es" icono={HardDrive}>
                        {!presentado && (
                            <div role="radiogroup" aria-label="Marca" className="grid grid-cols-2 gap-2">
                                {([["dahua", "Dahua", "Registro automático"], ["hikvision", "Hikvision", "ISUP 5.0"]] as const).map(([v, t, d]) => (
                                    <button key={v} type="button" role="radio" aria-checked={marcaNueva === v} onClick={() => setMarcaNueva(v)}
                                        className={cn("flex items-center gap-2.5 rounded-[10px] border px-3 py-2.5 text-left transition-colors", marcaNueva === v ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_8%,transparent)]" : "border-border hover:bg-muted/50")}>
                                        <RadioTower size={17} className={marcaNueva === v ? "text-[var(--accion)]" : "text-muted-foreground"} />
                                        <span className="min-w-0"><span className="block text-[13px] font-semibold">{t}</span><span className="block text-[11.5px] text-muted-foreground">{d}</span></span>
                                    </button>
                                ))}
                            </div>
                        )}
                        {(quien === NUEVO || esHik) && (
                            <div role="radiogroup" aria-label="Tipo de equipo" className="grid grid-cols-2 gap-2">
                                {([["grabador", "Grabador (NVR)", "Con sus canales", HardDrive], ["camara", "Cámara suelta", "Llama ella sola", Cctv]] as const).map(([v, t, d, Icono]) => (
                                    <button key={v} type="button" role="radio" aria-checked={tipo === v} onClick={() => setTipo(v)}
                                        className={cn("flex items-center gap-2.5 rounded-[10px] border px-3 py-2.5 text-left transition-colors", tipo === v ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_8%,transparent)]" : "border-border hover:bg-muted/50")}>
                                        <Icono size={17} className={tipo === v ? "text-[var(--accion)]" : "text-muted-foreground"} />
                                        <span className="min-w-0"><span className="block text-[13px] font-semibold">{t}</span><span className="block text-[11.5px] text-muted-foreground">{d}</span></span>
                                    </button>
                                ))}
                            </div>
                        )}
                        {!esHik && libres.length > 0 && (
                            <CajonCampo etiqueta="Equipo">
                                <Select value={quien} onValueChange={setQuien}>
                                    <SelectTrigger aria-label="Equipo"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={NUEVO}>Uno nuevo</SelectItem>
                                        {libres.map((g) => <SelectItem key={g.id} value={g.id}>{g.nombre} (ya cargado)</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </CajonCampo>
                        )}
                        {esHik ? (<>
                            <CajonCampo etiqueta="Nombre" ayuda="Como se va a ver en OmniAccess."><Input value={f.nombre} maxLength={80} autoFocus placeholder={tipo === "camara" ? "Cámara del portón" : "NVR de la planta"} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></CajonCampo>
                            <p className="text-[11.5px] leading-snug text-muted-foreground">No hace falta el usuario ni la clave del equipo: lo autoriza la clave ISUP del centro, que el equipo tiene cargada.{tipo === "grabador" ? " Sus canales con cámara se crean solos al adoptarlo." : ""}</p>
                        </>) : quien === NUEVO ? (<>
                            <CajonCampo etiqueta="Nombre" ayuda="Como se va a ver en OmniAccess."><Input value={f.nombre} maxLength={80} autoFocus placeholder={tipo === "camara" ? "Cámara del portón" : "NVR del depósito"} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></CajonCampo>
                            <div className="grid grid-cols-2 gap-3">
                                <CajonCampo etiqueta="Usuario del equipo">
                                    <div className="relative"><User size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input className="pl-8" value={f.usuario} maxLength={64} autoComplete="off" onChange={(e) => setF({ ...f, usuario: e.target.value })} /></div>
                                </CajonCampo>
                                <CajonCampo etiqueta="Clave del equipo">
                                    <div className="relative"><KeyRound size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input className="pl-8" type="password" value={f.clave} maxLength={128} autoComplete="new-password" onChange={(e) => setF({ ...f, clave: e.target.value })} /></div>
                                </CajonCampo>
                            </div>
                            <p className="text-[11.5px] leading-snug text-muted-foreground">Con ese usuario se entra por el canal. Si la clave es incorrecta no se reintenta, para no bloquearlo en el equipo.</p>
                        </>) : <p className="text-[12.5px] text-muted-foreground">Se usan el usuario y la clave que ya tiene en su ficha.</p>}
                    </CajonSeccion>
                    <CajonSeccion titulo="De qué cliente es" icono={Building2} ayuda="Para que sus eventos entren a la bandeja con su ficha y sus contactos.">
                        <CajonCampo etiqueta="Cliente de Intrusión">
                            <Select value={cliente} onValueChange={setCliente}>
                                <SelectTrigger aria-label="Cliente"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={SIN}>Lo asigno después</SelectItem>
                                    {(datos.clientes || []).map((c) => <SelectItem key={c.id} value={c.id}>{c.nombre}</SelectItem>)}
                                    <SelectItem value={NUEVO}>Un cliente nuevo…</SelectItem>
                                </SelectContent>
                            </Select>
                        </CajonCampo>
                        {cliente === NUEVO && <CajonCampo etiqueta="Nombre del cliente" ayuda="La dirección, los contactos y las directivas se completan en Intrusión → Clientes."><Input value={clienteNombre} maxLength={80} onChange={(e) => setClienteNombre(e.target.value)} /></CajonCampo>}
                    </CajonSeccion>
                </>) : (<>
                    <CajonSeccion titulo="Cargá esto en el equipo" icono={PlugZap} ayuda={esHik ? "Red → Avanzado → Acceso a plataforma → ISUP. Tocá un dato para copiarlo." : "Red → Registro automático (Auto Register). Tocá un dato para copiarlo."}>
                        <div className="flex flex-col gap-1.5">
                            <Dato rotulo="Servidor" valor={host} />
                            <Dato rotulo="Puerto" valor={String(esHik ? datos.isup?.puerto || 7660 : datos.ajuste.puerto)} />
                            <Dato rotulo="ID del dispositivo" valor={hecho.idRegistro} />
                            {esHik && <Dato rotulo="Versión" valor="ISUP 5.0" />}
                            {esHik && datos.isup?.clave && <Dato rotulo="Clave ISUP" valor={datos.isup.clave} />}
                        </div>
                    </CajonSeccion>
                    {avisoCliente && <p role="alert" className="chip-aviso rounded-md px-2.5 py-1.5 text-[12px]">El grabador quedó asociado, pero el cliente no: {avisoCliente}</p>}
                    <div role="status" className={cn("flex items-center gap-3 rounded-[10px] px-3 py-3", estado === "conectado" ? "chip-bien" : estado === "rechazo" ? "chip-mal" : "bg-muted/40")}>
                        {estado === "conectado" ? <Check size={18} className="shrink-0" /> : estado === "rechazo" ? <PlugZap size={18} className="shrink-0" /> : <IsotipoAnimado size={26} titulo="Esperando al grabador" />}
                        <div className="text-[13px] leading-snug">
                            {estado === "conectado" ? <><b>Conectado.</b> El equipo llamó{suyo?.ip ? ` desde ${suyo.ip}` : ""} y ya se reciben sus eventos.</>
                                : estado === "rechazo" ? <><b>El grabador rechazó el usuario o la clave.</b> Corregilos en su ficha (Dispositivos → NVR) y vuelve a intentar solo.</>
                                    : <><b>Esperando que el grabador llame…</b><span className="block text-[12px] text-muted-foreground">{elegido ? "Reintenta solo cada pocos segundos." : "Aparece acá en cuanto tenga cargados los tres datos."}</span></>}
                        </div>
                    </div>
                </>)}
            </CajonContenido>
        </Cajon>
    );
}
