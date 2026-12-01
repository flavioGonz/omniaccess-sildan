"use client";

import { useEffect, useState } from "react";
import { Copy, Check, HardDrive, PlugZap, Radio, Building2 } from "lucide-react";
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
    const [quien, setQuien] = useState<string>(NUEVO);
    const [f, setF] = useState({ nombre: "", usuario: "admin", clave: "" });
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
            const cuerpo = quien === NUEVO ? { idRegistro: idPresentado || undefined, nombre: f.nombre, usuario: f.usuario, clave: f.clave, ...deCliente } : { idRegistro: idPresentado || undefined, deviceId: quien, ...deCliente };
            const r = await fetch("/api/dahua/registro/alta", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            setHecho({ deviceId: j.deviceId, idRegistro: j.idRegistro }); setAvisoCliente(j.avisoCliente || null); alCambiar();
        } catch (e: any) { setError(e?.message || "No se pudo asociar el grabador."); }
        finally { setGuardando(false); }
    };

    // Guardado: se mira el canal hasta que el grabador llame (reintenta solo cada pocos segundos).
    useEffect(() => { if (!hecho) return; const iv = setInterval(alCambiar, 3000); return () => clearInterval(iv); }, [hecho]); // eslint-disable-line react-hooks/exhaustive-deps
    const suyo = hecho ? datos.grabadores.find((g) => g.id === hecho.deviceId) : null;
    const estado = !hecho ? null : suyo?.rechazo ? "rechazo" : suyo?.conectado ? "conectado" : "esperando";

    const Dato = ({ rotulo, valor }: { rotulo: string; valor: string }) => (
        <button type="button" onClick={() => copiar(valor)} className="flex w-full items-center gap-3 rounded-[10px] bg-muted/40 px-3 py-2 text-left hover:bg-muted/70">
            <span className="w-[110px] shrink-0 text-[11.5px] text-muted-foreground">{rotulo}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-semibold">{valor}</span>
            {copiado === valor ? <Check size={14} className="tono-bien shrink-0" /> : <Copy size={13} className="shrink-0 text-muted-foreground" />}
        </button>
    );
    const puedeGuardar = (quien !== NUEVO || (!!f.nombre.trim() && !!f.usuario.trim() && !!f.clave)) && (cliente !== NUEVO || !!clienteNombre.trim());

    return (
        <Cajon open onOpenChange={(o) => { if (!o && !guardando) alCerrar(); }}>
            <CajonContenido ancho="medio" titulo="Asociar un grabador por P2P" descripcion="El grabador llama al centro: en el sitio no hay que abrir puertos."
                pie={<div className="flex w-full items-center gap-2">
                    {error && <span role="alert" className="chip-mal inline-flex min-w-0 items-center rounded-md px-2.5 py-1.5 text-[12px]">{error}</span>}
                    <Button variant="outline" className="ml-auto" disabled={guardando} onClick={alCerrar}>{hecho ? "Cerrar" : "Cancelar"}</Button>
                    {!hecho && <Button disabled={guardando || !puedeGuardar} onClick={() => void guardar()}>{guardando && <Loader2 size={14} />} Asociar</Button>}
                </div>}>
                {!hecho ? (<>
                    {idPresentado && (
                        <CajonSeccion titulo="Se presentó con este ID" icono={Radio}>
                            <Dato rotulo="ID de registro" valor={idPresentado} />
                        </CajonSeccion>
                    )}
                    <CajonSeccion titulo="Qué grabador es" icono={HardDrive}>
                        {libres.length > 0 && (
                            <CajonCampo etiqueta="Grabador">
                                <Select value={quien} onValueChange={setQuien}>
                                    <SelectTrigger aria-label="Grabador"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={NUEVO}>Uno nuevo</SelectItem>
                                        {libres.map((g) => <SelectItem key={g.id} value={g.id}>{g.nombre} (ya cargado)</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </CajonCampo>
                        )}
                        {quien === NUEVO ? (<>
                            <CajonCampo etiqueta="Nombre" ayuda="Como se va a ver en OmniAccess."><Input value={f.nombre} maxLength={80} autoFocus onChange={(e) => setF({ ...f, nombre: e.target.value })} /></CajonCampo>
                            <CajonCampo etiqueta="Usuario del grabador"><Input value={f.usuario} maxLength={64} autoComplete="off" onChange={(e) => setF({ ...f, usuario: e.target.value })} /></CajonCampo>
                            <CajonCampo etiqueta="Clave del grabador" ayuda="Con ese usuario se entra por el canal. Si es incorrecta no se reintenta, para no bloquearlo."><Input type="password" value={f.clave} maxLength={128} autoComplete="new-password" onChange={(e) => setF({ ...f, clave: e.target.value })} /></CajonCampo>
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
                    {!idPresentado && <p className="text-[12.5px] text-muted-foreground leading-snug">Al asociar, OmniAccess le genera un ID y te muestra qué cargar en el grabador.</p>}
                </>) : (<>
                    <CajonSeccion titulo="Cargá esto en el grabador" icono={PlugZap} ayuda="Red → Registro automático (Auto Register). Tocá un dato para copiarlo.">
                        <div className="flex flex-col gap-1.5">
                            <Dato rotulo="Servidor" valor={host} />
                            <Dato rotulo="Puerto" valor={String(datos.ajuste.puerto)} />
                            <Dato rotulo="ID del dispositivo" valor={hecho.idRegistro} />
                        </div>
                    </CajonSeccion>
                    {avisoCliente && <p role="alert" className="chip-aviso rounded-md px-2.5 py-1.5 text-[12px]">El grabador quedó asociado, pero el cliente no: {avisoCliente}</p>}
                    <div role="status" className={cn("flex items-center gap-3 rounded-[10px] px-3 py-3", estado === "conectado" ? "chip-bien" : estado === "rechazo" ? "chip-mal" : "bg-muted/40")}>
                        {estado === "conectado" ? <Check size={18} className="shrink-0" /> : estado === "rechazo" ? <PlugZap size={18} className="shrink-0" /> : <IsotipoAnimado size={26} titulo="Esperando al grabador" />}
                        <div className="text-[13px] leading-snug">
                            {estado === "conectado" ? <><b>Conectado.</b> El grabador llamó desde {suyo?.ip} y ya se reciben sus eventos.</>
                                : estado === "rechazo" ? <><b>El grabador rechazó el usuario o la clave.</b> Corregilos en su ficha (Dispositivos → NVR) y vuelve a intentar solo.</>
                                    : <><b>Esperando que el grabador llame…</b><span className="block text-[12px] text-muted-foreground">{idPresentado ? "Reintenta solo cada pocos segundos." : "Aparece acá en cuanto tenga cargados los tres datos."}</span></>}
                        </div>
                    </div>
                </>)}
            </CajonContenido>
        </Cajon>
    );
}
