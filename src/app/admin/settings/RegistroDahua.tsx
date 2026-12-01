"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Chip, Cargando, ErrorEstado } from "@/components/ui/estados";
import { Momento } from "@/components/ui/celdas";
import { cn } from "@/lib/utils";

/**
 * Registro automático de Dahua, dentro del cajón del driver (SST, 1/12, Mauricio: «debe figurar
 * todo esto, incluso poder cambiar ese puerto»). El grabador llama al centro y por esa conexión
 * llegan sus eventos: en el sitio no hay puerto que abrir. Acá se prende, se elige el puerto, se
 * le da un ID a cada grabador y se ve si está conectado. Lo atiende dahua-registro.js.
 */
type Grabador = { id: string; nombre: string; idRegistro: string; sugerido: string; conectado: boolean; ip: string | null; desde: string | null; eventos: number; ultimoEvento: string | null; suscrito: boolean; rechazo: boolean };
type Datos = {
    ajuste: { activo: boolean; puerto: number; equipos: Record<string, string>; video: boolean }; host: string;
    servicio: { corre: boolean; escuchando: boolean; puerto: number | null; error: string | null; subidas: number };
    grabadores: Grabador[]; desconocidos: { id: string; ip: string; visto: string }[];
    seguridad?: { rechazadas: number; bloqueadas: { ip: string; hasta: string }[] };
};

export function RegistroDahua() {
    const [datos, setDatos] = useState<Datos | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [f, setF] = useState<{ activo: boolean; puerto: string; equipos: Record<string, string>; video: boolean } | null>(null);
    const [guardando, setGuardando] = useState(false);
    const [aviso, setAviso] = useState<{ texto: string; mal?: boolean } | null>(null);

    const traer = useCallback((conForm = false) => fetch("/api/dahua/registro", { cache: "no-store" })
        .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`); return j as Datos; })
        .then((j) => { setDatos(j); setError(null); if (conForm) setF({ activo: j.ajuste.activo, video: !!j.ajuste.video, puerto: String(j.ajuste.puerto), equipos: Object.fromEntries(j.grabadores.map((g) => [g.id, g.idRegistro])) }); })
        .catch((e) => setError(e?.message || "No se pudo leer el registro automático.")), []);
    useEffect(() => { void traer(true); const iv = setInterval(() => { void traer(); }, 10_000); return () => clearInterval(iv); }, [traer]);

    if (!datos || !f) return error ? <ErrorEstado mensaje={error} alReintentar={() => void traer(true)} /> : <Cargando texto="Leyendo el registro automático…" />;

    const cambiado = f.activo !== datos.ajuste.activo || f.video !== !!datos.ajuste.video || f.puerto !== String(datos.ajuste.puerto) || datos.grabadores.some((g) => (f.equipos[g.id] || "") !== g.idRegistro);
    const guardar = async () => {
        setGuardando(true); setAviso(null);
        try {
            const r = await fetch("/api/dahua/registro", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ activo: f.activo, video: f.video, puerto: Number(f.puerto), equipos: f.equipos }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            const cambioPuerto = f.puerto !== String(datos.ajuste.puerto);
            setAviso({ texto: cambioPuerto ? `Guardado. El centro ya escucha en el ${f.puerto}: falta redirigir ese puerto en el router y cargarlo en cada grabador.` : "Guardado." });
            await traer(true);
        } catch (e: any) { setAviso({ texto: e?.message || "No se pudo guardar.", mal: true }); }
        finally { setGuardando(false); }
    };
    const s = datos.servicio;
    const estado = !s.corre ? { tono: "mal" as const, texto: "El servicio no corre" }
        : !datos.ajuste.activo ? { tono: "neutro" as const, texto: "Apagado" }
            : s.error ? { tono: "mal" as const, texto: "No pudo abrir el puerto" }
                : s.escuchando ? { tono: "bien" as const, texto: `Escuchando en el ${s.puerto}` } : { tono: "aviso" as const, texto: "Arrancando…" };
    const copiar = (t: string) => { navigator.clipboard?.writeText(t).catch(() => { }); };

    return (
        <div className="space-y-4">
            <p className="text-[12.5px] text-muted-foreground leading-snug">
                El grabador llama al centro y por esa conexión llegan sus eventos y se le lee y escribe la configuración. En el sitio no hay que abrir puertos ni armar una VPN.
                Con «Video por P2P», el vivo y la grabación viajan por ahí también.
            </p>

            <div className="flex items-center gap-3">
                <Switch checked={f.activo} onCheckedChange={(v) => setF({ ...f, activo: v })} aria-label="Recibir registros de grabadores Dahua" />
                <span className="text-[13px] font-semibold">Recibir registros</span>
                <Chip tono={estado.tono} className="ml-auto">{estado.texto}</Chip>
                <button type="button" onClick={() => void traer()} title="Actualizar" className="w-7 h-7 rounded-md grid place-items-center text-muted-foreground hover:text-foreground hover:bg-muted"><RefreshCw size={13} /></button>
            </div>
            <div className="flex items-start gap-3">
                <Switch checked={f.video} disabled={!f.activo} onCheckedChange={(v) => setF({ ...f, video: v })} aria-label="Video por P2P" className="mt-0.5" />
                <div className="min-w-0">
                    <span className="block text-[13px] font-semibold">Video por P2P</span>
                    <span className="block text-[12px] text-muted-foreground leading-snug">El vivo y la grabación de los grabadores conectados van por el canal que ellos abren, sin llegar al sitio. Apagado, el video va como siempre y P2P queda para eventos. Un grabador que sólo existe por P2P lo usa igual.</span>
                </div>
            </div>
            {s.error && <p role="alert" className="chip-mal rounded-md px-2.5 py-1.5 text-[12px]">{s.error}</p>}
            {!s.corre && <p role="alert" className="chip-mal rounded-md px-2.5 py-1.5 text-[12px]">El servicio «dahua-registro» no contesta en el servidor. Los eventos siguen llegando por la escucha de siempre.</p>}

            <label className="block">
                <span className="block text-[12px] font-semibold mb-1">Puerto del centro</span>
                <div className="flex items-center gap-2">
                    <Input value={f.puerto} inputMode="numeric" maxLength={5} className="w-[110px] tabular-nums" onChange={(e) => setF({ ...f, puerto: e.target.value.replace(/\D/g, "") })} />
                    <span className="text-[12px] text-muted-foreground leading-snug">TCP. Tiene que estar redirigido en el router del centro hacia este servidor. Si lo cambiás, hay que cambiarlo también en cada grabador.</span>
                </div>
            </label>

            <div>
                <div className="text-[12px] font-semibold mb-1.5">Grabadores</div>
                {!datos.grabadores.length ? <p className="text-[12.5px] text-muted-foreground">No hay grabadores Dahua cargados en Dispositivos.</p> : (
                    <ul className="rounded-[10px] border border-border divide-y divide-border">
                        {datos.grabadores.map((g) => (
                            <li key={g.id} className="px-3 py-2.5 space-y-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className="truncate text-[13px] font-semibold">{g.nombre}</span>
                                    <span className="ml-auto shrink-0">
                                        {g.rechazo ? <Chip tono="mal">Rechazó la clave</Chip>
                                            : g.conectado ? <Chip tono="bien">Conectado</Chip>
                                                : g.idRegistro ? <Chip tono="aviso">Sin conectar</Chip> : <Chip tono="neutro">Sin ID</Chip>}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Input value={f.equipos[g.id] || ""} placeholder={g.sugerido} maxLength={32} aria-label={`ID de registro de ${g.nombre}`} className="font-mono text-[12.5px]"
                                        onChange={(e) => setF({ ...f, equipos: { ...f.equipos, [g.id]: e.target.value.trim() } })} />
                                    {!f.equipos[g.id] && <Button variant="outline" size="sm" onClick={() => setF({ ...f, equipos: { ...f.equipos, [g.id]: g.sugerido } })}>Generar</Button>}
                                    {f.equipos[g.id] && <Button variant="ghost" size="sm" aria-label="Copiar el ID" onClick={() => copiar(f.equipos[g.id])}><Copy size={13} /></Button>}
                                </div>
                                {g.conectado && (
                                    <p className="text-[11.5px] text-muted-foreground tabular-nums">
                                        Desde {g.ip} · canal abierto <Momento t={g.desde!} /> · {g.suscrito ? `${g.eventos} ${g.eventos === 1 ? "evento" : "eventos"} por este canal` : "sin suscripción a eventos"}
                                        {g.ultimoEvento ? <> · último <Momento t={g.ultimoEvento} /></> : null}
                                    </p>
                                )}
                                {g.rechazo && <p className="text-[11.5px] tono-mal">El grabador rechazó el usuario o la clave de su ficha. No se reintenta hasta que se corrijan en Dispositivos, para no bloquear al usuario.</p>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {datos.desconocidos.length > 0 && (
                <div>
                    <div className="text-[12px] font-semibold mb-1.5">Se presentaron y no son de ningún grabador</div>
                    <ul className="rounded-[10px] border border-border divide-y divide-border">
                        {datos.desconocidos.map((d) => (
                            <li key={d.id} className="px-3 py-2 flex items-center gap-2 text-[12.5px]"><span className="font-mono font-semibold">{d.id}</span><span className="text-muted-foreground tabular-nums">desde {d.ip}</span><span className="ml-auto text-muted-foreground"><Momento t={d.visto} /></span></li>
                        ))}
                    </ul>
                    <p className="mt-1 text-[11.5px] text-muted-foreground">Si es un grabador tuyo, cargalo en Dispositivos y poné ese ID arriba.</p>
                </div>
            )}

            {!!datos.seguridad && (datos.seguridad.bloqueadas.length > 0 || datos.seguridad.rechazadas > 0) && (
                <p className="text-[11.5px] text-muted-foreground tabular-nums">
                    Seguridad del puerto: {datos.seguridad.bloqueadas.length ? `${datos.seguridad.bloqueadas.length} ${datos.seguridad.bloqueadas.length === 1 ? "IP bloqueada" : "IP bloqueadas"} ahora (${datos.seguridad.bloqueadas.slice(0, 3).map((b) => b.ip).join(", ")}${datos.seguridad.bloqueadas.length > 3 ? "…" : ""})` : "ninguna IP bloqueada ahora"} · {datos.seguridad.rechazadas} conexiones rechazadas desde que arrancó.
                </p>
            )}

            <div className="rounded-[10px] bg-muted/40 px-3 py-2.5 text-[12.5px] leading-relaxed">
                <div className="font-semibold mb-1">Qué cargar en el grabador</div>
                Red → Registro automático (Auto Register): activarlo, servidor <button type="button" onClick={() => copiar(datos.host)} className="font-mono font-semibold text-[var(--accion)]">{datos.host || "el dominio del centro"}</button>, puerto <span className="font-mono font-semibold tabular-nums">{datos.ajuste.puerto}</span> e ID del dispositivo, el de arriba. El usuario y la clave son los de la ficha del grabador.
            </div>

            <div className="flex items-center gap-2">
                {aviso && <span role="status" className={cn("min-w-0 flex-1 rounded-md px-2.5 py-1.5 text-[12px]", aviso.mal ? "chip-mal" : "bg-muted/60")}>{aviso.texto}</span>}
                <Button className="ml-auto" disabled={!cambiado || guardando || !f.puerto} onClick={() => void guardar()}>{guardando && <Loader2 size={14} />} Guardar</Button>
            </div>
        </div>
    );
}
