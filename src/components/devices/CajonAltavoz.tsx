"use client";

import { useEffect, useState } from "react";
import { Tooltip } from "react-tooltip";
import { Megaphone, Type, MapPin, Network, User, KeyRound, Plug, Save, X, Tag, Volume2, Hash, Check, AlertTriangle } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Cajon, CajonContenido, CajonCerrar } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import { Bloque, Campo, TT_FICHA } from "@/components/devices/CajonDispositivo";
import { AjusteAltavoz } from "@/components/intrusion/Disuasion";
import { createDevice, updateDevice } from "@/app/actions/devices";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";

/*
 * La ficha de un ALTAVOZ de disuasión (2/12, Mauricio: «me abre el modal que teníamos antes… debe ser
 * un drawer de dispositivos, que se adapta en sus campos al tipo»). El alta genérica le preguntaba
 * «modelo hardware» y «fase 2» como a una lectora. De un altavoz importa otra cosa: cómo se llega a
 * él, si contesta, qué mensajes tiene para decir y qué cámaras cubre. Usa las mismas piezas que la
 * ficha de las cámaras, y sirve para darlo de alta y para editarlo.
 *
 * Los mensajes y la cobertura necesitan que el altavoz exista: al dar de alta se guarda primero y la
 * misma ficha sigue abierta, ya con esa parte.
 */
export function CajonAltavoz({ device, open, onOpenChange, onSuccess }: {
    /** El altavoz a editar; null = alta. */
    device: any | null; open: boolean; onOpenChange: (v: boolean) => void; onSuccess: () => void;
}) {
    const vacio = { name: "", ip: "", port: "", location: "", username: "admin", password: "", deviceModel: "" };
    const [f, setF] = useState(vacio);
    const [id, setId] = useState<string | null>(null);
    const [guardando, setGuardando] = useState(false);
    const [conexion, setConexion] = useState<{ bien: boolean; texto: string } | "probando" | null>(null);

    useEffect(() => {
        if (!open) return;
        setConexion(null);
        setId(device?.id || null);
        setF(device ? { name: device.name || "", ip: device.ip || "", port: device.port && device.port !== 554 ? String(device.port) : "", location: device.location || "", username: device.username || "admin", password: "", deviceModel: device.deviceModel || "" } : vacio);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, device?.id]);

    const ipValida = /^\d{1,3}(\.\d{1,3}){3}$/.test(f.ip.trim()) || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(f.ip.trim());
    const nuevo = !id;
    const guardar = async () => {
        if (!f.name.trim()) { toast.error("Falta el nombre"); return; }
        if (!ipValida) { toast.error("La dirección no es válida. Ejemplo: 192.168.1.60"); return; }
        if (nuevo && !f.password) { toast.error("Falta la contraseña del altavoz"); return; }
        setGuardando(true);
        try {
            const fd = new FormData();
            fd.set("name", f.name.trim()); fd.set("ip", f.ip.trim()); fd.set("location", f.location.trim());
            fd.set("brand", "DAHUA"); fd.set("deviceType", "SPEAKER"); fd.set("direction", "ENTRY");
            fd.set("username", f.username.trim()); fd.set("authType", "DIGEST");
            if (f.port.trim()) fd.set("port", f.port.trim());
            // Vacía = no se toca: la clave guardada no viaja al navegador.
            if (f.password) fd.set("password", f.password);
            if (f.deviceModel.trim()) fd.set("deviceModel", f.deviceModel.trim());
            if (nuevo) {
                const r: any = await createDevice(fd);
                if (!r?.id) throw new Error(r?.error || "No se pudo dar de alta");
                setId(r.id); setF((x) => ({ ...x, password: "" }));
                toast.success("Altavoz dado de alta. Ahora cargale un mensaje y decile qué cámaras cubre.");
                onSuccess();
            } else {
                await updateDevice(id!, fd);
                toast.success("Cambios guardados");
                onSuccess(); onOpenChange(false);
            }
        } catch (e: any) { toast.error(e?.message || "No se pudo guardar"); }
        finally { setGuardando(false); }
    };
    const probar = async () => {
        if (!id) return;
        setConexion("probando");
        const j = await fetch("/api/intrusion/disuasion", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accion: "probar", altavoz: id }) }).then((r) => r.json()).catch(() => ({ ok: false, error: "sin conexión con el servidor" }));
        setConexion(j?.ok ? { bien: true, texto: "Contesta en su dirección." } : { bien: false, texto: `No contesta: ${j?.error || "sin motivo"}.` });
    };

    const pie = (
        <div className="flex items-center gap-2 w-full">
            <span className="text-[11.5px] text-muted-foreground mr-auto">{nuevo ? "Primero se guarda; después se cargan los mensajes y las cámaras." : "La contraseña vacía deja la que está guardada."}</span>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={guardando}>{nuevo ? "Cancelar" : "Cerrar"}</Button>
            <Button onClick={guardar} disabled={guardando} className="gap-1.5">{guardando ? <Loader2 size={15} /> : <Save size={15} />} {nuevo ? "Dar de alta" : "Guardar cambios"}</Button>
        </div>
    );
    const chip = "inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur";

    return (
        <Cajon open={open} onOpenChange={(x) => { if (!guardando) onOpenChange(x); }}>
            <CajonContenido ancho="intermedio" tituloOculto sinCabecera titulo={f.name || "Altavoz de disuasión"} descripcion="Altavoz de disuasión · Dahua" pie={pie}>
                <div className="relative overflow-hidden bg-gradient-to-br from-orange-600 via-orange-500 to-amber-500 px-6 pb-5 pt-5">
                    <Megaphone size={150} className="pointer-events-none absolute -right-6 -top-6 text-white/10" />
                    <div className="relative flex items-start gap-3">
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/20 text-white ring-1 ring-white/25"><Megaphone size={22} /></span>
                        <div className="min-w-0 flex-1">
                            <h2 className="truncate text-[19px] font-bold leading-tight text-white">{f.name || (nuevo ? "Nuevo altavoz" : "Altavoz")}</h2>
                            <p className="truncate text-[12px] text-white/80">Altavoz de disuasión · Dahua{f.deviceModel ? ` · ${f.deviceModel}` : ""}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                <span className={chip}><Volume2 size={11} /> Disuasión de intrusión</span>
                                {f.ip && <span className={cn(chip, "font-mono")}><Network size={11} /> {f.ip}{f.port ? `:${f.port}` : ""}</span>}
                                {nuevo && <span className={cn(chip, "!bg-black/25")}>Sin guardar</span>}
                            </div>
                        </div>
                        <CajonCerrar className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-black/25 text-white ring-1 ring-white/20 transition-colors hover:bg-black/45" aria-label="Cerrar"><X size={17} /></CajonCerrar>
                    </div>
                </div>

                <Bloque titulo="El equipo" icono={Tag} ayuda="Cómo se lo va a ver en Dispositivos, en el botón «Disuadir» de un evento y en la bitácora.">
                    <div className="grid grid-cols-2 gap-3">
                        <Campo className="col-span-2" etiqueta="Nombre" icono={Type} value={f.name} onChange={(v) => setF({ ...f, name: v })} placeholder="Ej.: Altavoz portón" autoFocus={nuevo} />
                        <Campo etiqueta="Dónde está" ayuda="Para ubicarlo: el sector o la pared donde se instaló." icono={MapPin} value={f.location} onChange={(v) => setF({ ...f, location: v })} placeholder="Ej.: Portón de entrada" />
                        <Campo etiqueta="Modelo" ayuda="Opcional. Por ejemplo VCS-SH30." icono={Hash} value={f.deviceModel} onChange={(v) => setF({ ...f, deviceModel: v })} placeholder="VCS-SH30" />
                    </div>
                </Bloque>

                <Bloque titulo="Cómo se llega a él" icono={Plug} ayuda="OmniAccess le manda el audio por la red: tiene que poder llegar a esta dirección."
                    accion={!nuevo ? <button type="button" onClick={probar} disabled={conexion === "probando"} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--accion)] hover:underline disabled:opacity-60">{conexion === "probando" && <Loader2 size={12} />} Probar la conexión</button> : undefined}>
                    <div className="grid grid-cols-3 gap-3">
                        <Campo className="col-span-2" etiqueta="Dirección IP" icono={Network} value={f.ip} onChange={(v) => setF({ ...f, ip: v })} placeholder="192.168.1.60" mono />
                        <Campo etiqueta="Puerto" ayuda="El de su página web. Vacío = 80." icono={Hash} value={f.port} onChange={(v) => setF({ ...f, port: v.replace(/\D/g, "").slice(0, 5) })} placeholder="80" mono />
                        <Campo className="col-span-3 sm:col-span-1" etiqueta="Usuario" icono={User} value={f.username} onChange={(v) => setF({ ...f, username: v })} placeholder="admin" />
                        <Campo className="col-span-3 sm:col-span-2" etiqueta="Contraseña" icono={KeyRound} tipo="password" value={f.password} onChange={(v) => setF({ ...f, password: v })} placeholder={nuevo ? "La del altavoz" : "Sin cambios"} />
                    </div>
                    {conexion && conexion !== "probando" && <p className={cn("mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px]", conexion.bien ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "bg-red-500/12 text-red-600 dark:text-red-400")}>{conexion.bien ? <Check size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}{conexion.texto}</p>}
                </Bloque>

                <Bloque titulo="Mensajes y cámaras" icono={Megaphone} ayuda="Los audios que puede hacer sonar y los eventos de qué cámaras lo ofrecen para disuadir.">
                    {id ? <AjusteAltavoz altavozId={id} sinPruebaDeConexion />
                        : <p className="rounded-lg border border-dashed border-border px-3 py-4 text-[12.5px] text-muted-foreground">Dalo de alta y esta parte aparece acá mismo: subir el mensaje, probarlo y marcar qué cámaras cubre.</p>}
                </Bloque>
                <Tooltip id={TT_FICHA} className="!z-[5000] !max-w-[280px] !text-[12px]" />
            </CajonContenido>
        </Cajon>
    );
}
