"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Megaphone, Play, Square, Star, Trash2, Upload, Check, AlertTriangle, Volume2, Mic } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";

type Mensaje = { id: string; nombre: string; seg: number; porDefecto: boolean };
type Puede = { disuadir: boolean; configurar: boolean };
const dura = (s: number) => `${Math.round(s)} s`;

/**
 * «Disuadir» en un evento de intrusión (2/12, SST): hace sonar un mensaje por el altavoz que cubre
 * esa cámara. No se dibuja si ninguna la cubre, si no hay mensajes, o si el rol no lo permite: un
 * botón que no puede hacer nada sobra.
 */
/**
 * Hablar por el altavoz (3/12): se mantiene apretado, se habla, y al soltar sale por el parlante.
 * No es una llamada: va de a un mensaje, como un handy. Así pasa por cualquier red y queda anotado.
 */
export function Hablar({ camaraId, altavozId, clave }: { camaraId?: string | null; altavozId?: string | null; clave?: string | null }) {
    const [estado, setEstado] = useState<"quieto" | "grabando" | "enviando">("quieto");
    const [seg, setSeg] = useState(0);
    const rec = useRef<MediaRecorder | null>(null), trozos = useRef<Blob[]>([]), desde = useRef(0), reloj = useRef<ReturnType<typeof setInterval> | null>(null), cancelar = useRef(false);
    const soltar = () => { if (reloj.current) { clearInterval(reloj.current); reloj.current = null; } const r = rec.current; if (r && r.state !== "inactive") r.stop(); };
    useEffect(() => () => { cancelar.current = true; soltar(); }, []);
    const apretar = async () => {
        if (estado !== "quieto") return;
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { toast.error("Este navegador no deja usar el micrófono"); return; }
        let flujo: MediaStream;
        try { flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
        catch { toast.error("No hay permiso para usar el micrófono"); return; }
        cancelar.current = false; trozos.current = [];
        const r = new MediaRecorder(flujo); rec.current = r;
        r.ondataavailable = (e) => { if (e.data.size) trozos.current.push(e.data); };
        r.onstop = async () => {
            flujo.getTracks().forEach((t) => t.stop());
            const dur = (Date.now() - desde.current) / 1000;
            if (cancelar.current) { setEstado("quieto"); return; }
            if (dur < 0.6) { setEstado("quieto"); toast.error("Mantené apretado mientras hablás"); return; }
            setEstado("enviando");
            try {
                const cuerpo = new FormData();
                cuerpo.append("voz", new File(trozos.current, "voz", { type: r.mimeType || "audio/webm" }));
                if (camaraId) cuerpo.append("camara", camaraId); if (altavozId) cuerpo.append("altavoz", altavozId); if (clave) cuerpo.append("clave", clave);
                const j = await fetch("/api/intrusion/disuasion", { method: "POST", body: cuerpo }).then((x) => x.json());
                if (j?.ok) toast.success(`Salió por ${j.sonaron.join(", ")}`); else toast.error(j?.error ? `No salió: ${j.error}` : "No salió por el altavoz");
            } catch { toast.error("Sin conexión con el servidor"); }
            setEstado("quieto");
        };
        desde.current = Date.now(); setSeg(0); setEstado("grabando"); r.start();
        reloj.current = setInterval(() => { const s = (Date.now() - desde.current) / 1000; setSeg(s); if (s >= 30) soltar(); }, 200);
    };
    return (
        <button type="button" disabled={estado === "enviando"} onPointerDown={(e) => { e.preventDefault(); void apretar(); }} onPointerUp={soltar} onPointerLeave={() => { if (estado === "grabando") soltar(); }}
            onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); void apretar(); } }} onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") soltar(); }}
            className={cn("flex w-full select-none touch-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-left disabled:opacity-60", estado === "grabando" ? "bg-red-500/15" : "hover:bg-muted")}>
            <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full", estado === "grabando" ? "bg-red-500 text-white animate-pulse" : "bg-orange-500/15 text-orange-600 dark:text-orange-400")}>{estado === "enviando" ? <Loader2 size={14} className="animate-spin" /> : <Mic size={14} />}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{estado === "grabando" ? `Hablando… ${seg.toFixed(0)} s` : estado === "enviando" ? "Saliendo por el altavoz…" : "Hablar por el altavoz"}</span>
                <span className="block text-[11px] text-muted-foreground">{estado === "grabando" ? "Soltá para que salga" : "Mantené apretado, hablá y soltá (hasta 30 s)"}</span></span>
        </button>
    );
}

/*
 * Qué cámaras tienen altavoz, para toda la pantalla (la pared de cámaras, 3/12): se pregunta una
 * vez y se guarda un minuto; al cambiar la cobertura de un altavoz se vuelve a preguntar.
 */
type MapaAltavoces = { todas: boolean; camaras: Set<string>; puede: boolean };
let mapaGuardado: { t: number; p: Promise<MapaAltavoces> } | null = null;
const traerMapa = (): Promise<MapaAltavoces> => {
    if (mapaGuardado && Date.now() - mapaGuardado.t < 60_000) return mapaGuardado.p;
    const p = fetch("/api/intrusion/disuasion?mapa=1", { cache: "no-store" }).then((r) => r.json())
        .then((j) => ({ todas: !!j?.todas, camaras: new Set<string>(j?.camaras || []), puede: !!j?.puede?.disuadir }))
        .catch(() => ({ todas: false, camaras: new Set<string>(), puede: false }));
    mapaGuardado = { t: Date.now(), p };
    return p;
};
/** ¿Esta cámara tiene un altavoz que la cubre (y quien mira puede disuadir)? */
export function useTieneAltavoz(camaraId: string | null | undefined): boolean {
    const [si, setSi] = useState(false);
    useEffect(() => {
        let vivo = true;
        const leer = () => { if (!camaraId) { setSi(false); return; } void traerMapa().then((m) => { if (vivo) setSi(m.puede && (m.todas || m.camaras.has(camaraId))); }); };
        leer();
        const otra = () => { mapaGuardado = null; leer(); };
        window.addEventListener("oa-disuasion", otra);
        return () => { vivo = false; window.removeEventListener("oa-disuasion", otra); };
    }, [camaraId]);
    return si;
}

export function BotonDisuadir({ camaraId, clave, className, compacto }: { camaraId: string | null | undefined; clave?: string | null; className?: string;
    /** Sólo el ícono, para la baldosa y la barra del vivo en la pared de cámaras. */ compacto?: "baldosa" | "ficha" }) {
    const [d, setD] = useState<{ altavoces: { id: string; nombre: string }[]; mensajes: Mensaje[]; puede: Puede } | null>(null);
    const [sonando, setSonando] = useState<string | null>(null);
    const [abierto, setAbierto] = useState(false);
    useEffect(() => {
        setD(null); if (!camaraId) return;
        let vivo = true;
        fetch(`/api/intrusion/disuasion?camara=${encodeURIComponent(camaraId)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (vivo && j?.ok) setD(j); }).catch(() => { });
        return () => { vivo = false; };
    }, [camaraId]);
    if (!d || !d.puede.disuadir || !d.altavoces.length) return null;

    const sonar = async (m: Mensaje) => {
        setSonando(m.id);
        try {
            const j = await fetch("/api/intrusion/disuasion", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accion: "sonar", camara: camaraId, mensaje: m.id, clave: clave || null }) }).then((r) => r.json());
            if (j?.ok) { toast.success(`Sonó «${m.nombre}» en ${j.sonaron.join(", ")}`); setAbierto(false); }
            else toast.error(j?.error ? `No sonó: ${j.error}` : "No sonó");
            if (j?.ok && j.fallaron?.length) toast.error(`No sonó en ${j.fallaron.map((f: any) => f.altavoz).join(", ")}`);
        } catch { toast.error("Sin conexión con el servidor"); }
        setSonando(null);
    };
    return (
        <Popover open={abierto} onOpenChange={setAbierto}>
            <PopoverTrigger asChild>
                {compacto ? (
                    <button type="button" title={`Disuadir: hablar o hacer sonar un mensaje en ${d.altavoces.map((a) => a.nombre).join(", ")}`} aria-label="Disuadir por el altavoz"
                        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
                        className={cn("rounded-full grid place-items-center transition-colors text-orange-300 hover:text-white hover:bg-orange-500/70", compacto === "baldosa" ? "w-8 h-8" : "w-11 h-11", abierto && "bg-orange-500 text-white", className)}>
                        <Megaphone size={compacto === "baldosa" ? 15 : 18} />
                    </button>
                ) : (
                <button type="button" title={`Hacer sonar un mensaje en ${d.altavoces.map((a) => a.nombre).join(", ")}`}
                    className={cn("inline-flex h-10 items-center gap-2 rounded-md border border-orange-500/40 bg-orange-500/10 px-3.5 text-[13px] font-semibold text-orange-600 hover:bg-orange-500/20 dark:text-orange-400", className)}>
                    <Megaphone size={15} /> Disuadir
                </button>
                )}
            </PopoverTrigger>
            {/* Lo que pasa adentro no llega a la baldosa (que se abriría a pantalla completa). */}
            <PopoverContent align="end" side={compacto ? "bottom" : "top"} className="z-[3000] w-[300px] p-1.5" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <p className="px-2.5 pb-1.5 pt-1 text-[11px] font-bold uppercase tracking-[0.09em] text-muted-foreground">Suena en {d.altavoces.map((a) => a.nombre).join(", ")}</p>
                <Hablar camaraId={camaraId || null} clave={clave || null} />
                {!d.mensajes.length && <p className="px-2.5 py-1.5 text-[11.5px] text-muted-foreground">Todavía no hay mensajes grabados: se suben en la ficha del altavoz.</p>}
                {d.mensajes.map((m) => (
                    <button key={m.id} type="button" disabled={!!sonando} onClick={() => sonar(m)}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-muted disabled:opacity-60">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-orange-500/15 text-orange-600 dark:text-orange-400">{sonando === m.id ? <Loader2 size={14} /> : <Volume2 size={14} />}</span>
                        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{m.nombre}</span><span className="block text-[11px] text-muted-foreground">{sonando === m.id ? "Sonando…" : dura(m.seg)}{m.porDefecto ? " · el de siempre" : ""}</span></span>
                    </button>
                ))}
                <button type="button" onClick={async () => {
                    const j = await fetch("/api/intrusion/disuasion", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accion: "parar", camara: camaraId }) }).then((r) => r.json()).catch(() => null);
                    if (j?.ok) toast.success(`Parado en ${j.parados.join(", ")}`); else toast.error(j?.error || "No se pudo parar");
                }} className="mt-1 flex w-full items-center gap-2.5 rounded-lg border-t border-border px-2.5 py-2 text-left text-[12.5px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted"><Square size={12} /></span> Parar lo que está sonando
                </button>
                <p className="px-2.5 pb-1 pt-1.5 text-[10.5px] leading-snug text-muted-foreground">Queda anotado en la bitácora del evento con tu nombre.</p>
            </PopoverContent>
        </Popover>
    );
}

/**
 * Grabar un mensaje con el micrófono, acá mismo (3/12, Mauricio: «grabar audios para subirlos al
 * parlante»): se graba, se escucha, se le pone nombre y queda en la lista como cualquier otro.
 */
function GrabarMensaje({ alGuardar, ocupado }: { alGuardar: (f: File) => void | Promise<void>; ocupado: boolean }) {
    const [estado, setEstado] = useState<"quieto" | "grabando" | "listo">("quieto");
    const [seg, setSeg] = useState(0);
    const [nombre, setNombre] = useState("");
    const [url, setUrl] = useState<string | null>(null);
    const rec = useRef<MediaRecorder | null>(null), trozos = useRef<Blob[]>([]), toma = useRef<Blob | null>(null), reloj = useRef<ReturnType<typeof setInterval> | null>(null), desde = useRef(0);
    const parar = () => { if (reloj.current) { clearInterval(reloj.current); reloj.current = null; } const r = rec.current; if (r && r.state !== "inactive") r.stop(); };
    useEffect(() => () => { parar(); }, []);
    useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
    const descartar = () => { toma.current = null; setUrl(null); setNombre(""); setEstado("quieto"); };
    const empezar = async () => {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { toast.error("Este navegador no deja usar el micrófono"); return; }
        let flujo: MediaStream;
        try { flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
        catch { toast.error("No hay permiso para usar el micrófono"); return; }
        trozos.current = [];
        const r = new MediaRecorder(flujo); rec.current = r;
        r.ondataavailable = (e) => { if (e.data.size) trozos.current.push(e.data); };
        r.onstop = () => {
            flujo.getTracks().forEach((t) => t.stop());
            if ((Date.now() - desde.current) / 1000 < 1) { setEstado("quieto"); toast.error("La grabación quedó muy corta"); return; }
            toma.current = new Blob(trozos.current, { type: r.mimeType || "audio/webm" });
            setUrl(URL.createObjectURL(toma.current)); setEstado("listo");
        };
        desde.current = Date.now(); setSeg(0); setEstado("grabando"); r.start();
        reloj.current = setInterval(() => { const s = (Date.now() - desde.current) / 1000; setSeg(s); if (s >= 60) parar(); }, 250);
    };
    const guardar = async () => {
        const b = toma.current; if (!b || !nombre.trim()) return;
        const ext = /ogg/.test(b.type) ? "ogg" : /mp4|aac/.test(b.type) ? "m4a" : "webm";
        await alGuardar(new File([b], `${nombre.trim().slice(0, 60)}.${ext}`, { type: b.type }));
        descartar();
    };
    const caja = "mb-3 rounded-lg border border-border p-2.5";
    if (estado === "quieto") return (
        <button type="button" onClick={() => void empezar()} className={cn(caja, "flex w-full items-center gap-2.5 text-left hover:bg-muted")}>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-orange-500/15 text-orange-600 dark:text-orange-400"><Mic size={14} /></span>
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold">Grabar un mensaje</span><span className="block text-[11px] text-muted-foreground">Con el micrófono de esta computadora, hasta un minuto.</span></span>
        </button>
    );
    if (estado === "grabando") return (
        <div className={cn(caja, "flex items-center gap-2.5 bg-red-500/10")}>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-red-500 text-white animate-pulse"><Mic size={14} /></span>
            <span className="flex-1 text-[13px] font-semibold tabular-nums">Grabando… {seg.toFixed(0)} s</span>
            <button type="button" onClick={parar} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-foreground px-3 text-[12px] font-semibold text-background"><Square size={12} /> Terminar</button>
        </div>
    );
    return (
        <div className={cn(caja, "space-y-2")}>
            {url && <audio src={url} controls className="h-9 w-full" />}
            <div className="flex items-center gap-2">
                <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} autoFocus placeholder="Nombre del mensaje (ej.: Aviso de zona vigilada)" aria-label="Nombre del mensaje"
                    onKeyDown={(e) => { if (e.key === "Enter") void guardar(); }} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-[12.5px]" />
                <button type="button" onClick={descartar} className="h-8 rounded-md border border-border px-2.5 text-[12px] font-semibold hover:bg-muted">Descartar</button>
                <button type="button" disabled={!nombre.trim() || ocupado} onClick={() => void guardar()} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accion)] px-3 text-[12px] font-semibold text-white disabled:opacity-50">{ocupado ? <Loader2 size={12} /> : <Check size={12} />} Guardar</button>
            </div>
        </div>
    );
}

/**
 * La parte de disuasión en la ficha de un altavoz: qué cámaras cubre, los mensajes (son de toda la
 * instancia, no de un altavoz) y la prueba. Sin el permiso de configurar queda en sólo lectura.
 */
export function AjusteAltavoz({ altavozId, sinPruebaDeConexion }: { altavozId: string; /** La ficha del altavoz ya tiene su propio «Probar la conexión». */ sinPruebaDeConexion?: boolean }) {
    const [d, setD] = useState<{ mensajes: Mensaje[]; cobertura: { camaras: string[]; todas: boolean }; camaras: { id: string; name: string }[]; puede: Puede; volumen?: number | null; auto?: { activo: boolean; mensaje: string | null; clase: "persona" | "vehiculo" | "todo"; esperaSeg: number } } | null>(null);
    const [vol, setVol] = useState<number | null>(null);
    useEffect(() => { if (d && typeof d.volumen === "number") setVol(d.volumen); }, [d?.volumen]); // eslint-disable-line react-hooks/exhaustive-deps
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [prueba, setPrueba] = useState<{ bien: boolean; texto: string } | null>(null);
    const [busca, setBusca] = useState("");
    const archivo = useRef<HTMLInputElement>(null);
    const audio = useRef<HTMLAudioElement | null>(null);
    const [oyendo, setOyendo] = useState<string | null>(null);

    const traer = useCallback(() => fetch(`/api/intrusion/disuasion?altavoz=${encodeURIComponent(altavozId)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j?.ok) setD(j); }).catch(() => { }), [altavozId]);
    useEffect(() => { void traer(); return () => { audio.current?.pause(); }; }, [traer]);
    const pedir = async (cuerpo: any) => fetch("/api/intrusion/disuasion", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }).then((r) => r.json()).catch(() => ({ ok: false, error: "Sin conexión con el servidor" }));

    if (!d) return <div className="flex items-center gap-2 py-6 text-[12.5px] text-muted-foreground"><Loader2 size={14} /> Leyendo la disuasión…</div>;
    const cfg = d.puede.configurar;
    const guardarAuto = async (cambio: Record<string, unknown>) => {
        if (!d.auto) return;
        const nuevo = { ...d.auto, ...cambio };
        setOcupado("auto");
        const j = await pedir({ accion: "auto", ...nuevo });
        if (j?.ok) { setD({ ...d, auto: nuevo as any }); toast.success(nuevo.activo ? "Disuasión automática prendida" : "Disuasión automática apagada"); if (j.aviso) toast.error(j.aviso); void traer(); }
        else toast.error(j?.error || "No se pudo guardar la regla");
        setOcupado(null);
    };
    const guardarVolumen = async (n: number | null) => {
        if (n == null || n === d.volumen) return;
        setOcupado("volumen");
        const j = await pedir({ accion: "volumen", altavoz: altavozId, volumen: n });
        if (j?.ok) { setD({ ...d, volumen: n }); toast.success(`Volumen del altavoz en ${n}`); } else { toast.error(j?.error || "No se pudo cambiar el volumen"); setVol(typeof d.volumen === "number" ? d.volumen : null); }
        setOcupado(null);
    };
    const cubrir = async (camaras: string[], todas: boolean) => { setD({ ...d, cobertura: { camaras, todas } }); const j = await pedir({ accion: "cobertura", altavoz: altavozId, camaras, todas }); window.dispatchEvent(new Event("oa-disuasion")); if (!j?.ok) { toast.error(j?.error || "No se pudo guardar"); void traer(); } };
    const subir = async (f: File) => {
        setOcupado("subir");
        const fd = new FormData(); fd.append("archivo", f); fd.append("nombre", f.name.replace(/\.[^.]+$/, ""));
        const j = await fetch("/api/intrusion/disuasion", { method: "POST", body: fd }).then((r) => r.json()).catch(() => ({ ok: false, error: "Sin conexión con el servidor" }));
        if (j?.ok) toast.success(`Mensaje «${j.mensaje.nombre}» cargado`); else toast.error(j?.error || "No se pudo cargar");
        setOcupado(null); void traer();
    };
    const escuchar = (m: Mensaje) => {
        audio.current?.pause();
        if (oyendo === m.id) { setOyendo(null); return; }
        const a = new Audio(`/api/intrusion/disuasion/audio?id=${m.id}`); audio.current = a; setOyendo(m.id);
        a.onended = () => setOyendo(null); a.onerror = () => setOyendo(null); void a.play().catch(() => setOyendo(null));
    };
    const sonarAca = async (m: Mensaje) => {
        setOcupado(m.id); setPrueba(null);
        const j = await pedir({ accion: "sonar", altavoz: altavozId, mensaje: m.id });
        setPrueba(j?.ok ? { bien: true, texto: `El altavoz aceptó «${m.nombre}». Confirmá en el sitio que se haya escuchado.` } : { bien: false, texto: `No sonó: ${j?.error || "sin motivo"}.` });
        setOcupado(null);
    };
    const conectar = async () => { setOcupado("probar"); const j = await pedir({ accion: "probar", altavoz: altavozId }); setPrueba(j?.ok ? { bien: true, texto: "El altavoz contesta en su dirección." } : { bien: false, texto: `No contesta: ${j?.error || "sin motivo"}.` }); setOcupado(null); };
    const visibles = d.camaras.filter((c) => !busca.trim() || c.name.toLowerCase().includes(busca.trim().toLowerCase()));
    const titulo = "mb-2 text-[10.5px] font-bold uppercase tracking-[0.1em] text-muted-foreground";

    return (
        <div className="space-y-5">
            {d.puede.disuadir && (
                <section>
                    <h4 className={titulo}>Voceo</h4>
                    <div className="rounded-lg border border-border"><Hablar altavozId={altavozId} />
                        <button type="button" onClick={async () => { const j = await pedir({ accion: "parar", altavoz: altavozId }); if (j?.ok) toast.success("Altavoz parado"); else toast.error(j?.error || "No se pudo parar"); }}
                            className="flex w-full items-center gap-2.5 border-t border-border px-2.5 py-2 text-left text-[12.5px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted"><Square size={12} /></span> Parar lo que está sonando
                        </button>
                    </div>
                </section>
            )}
            {d.auto && (
                <section>
                    <h4 className={titulo}>Disuasión automática</h4>
                    <div className="space-y-2.5 rounded-lg border border-border p-3">
                        <label className="flex items-start gap-2.5">
                            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accion)]" checked={d.auto.activo} disabled={!cfg || ocupado === "auto"} onChange={(e) => void guardarAuto({ activo: e.target.checked })} />
                            <span className="min-w-0"><span className="block text-[13px] font-semibold">Sonar solo cuando llega un evento</span>
                                <span className="block text-[11.5px] leading-snug text-muted-foreground">Sólo con el sitio <b>armado</b> y en las cámaras que cubre un altavoz. Vale para toda la instalación.</span></span>
                        </label>
                        <div className={cn("grid grid-cols-3 gap-2", !d.auto.activo && "opacity-60")}>
                            <label className="text-[10.5px] font-semibold text-muted-foreground">Mensaje
                                <select className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-foreground" disabled={!cfg || ocupado === "auto"} value={d.auto.mensaje || ""} onChange={(e) => void guardarAuto({ mensaje: e.target.value })}>
                                    {!d.mensajes.length && <option value="">Sin mensajes</option>}
                                    {d.mensajes.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                                </select></label>
                            <label className="text-[10.5px] font-semibold text-muted-foreground">Ante
                                <select className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-foreground" disabled={!cfg || ocupado === "auto"} value={d.auto.clase} onChange={(e) => void guardarAuto({ clase: e.target.value as any })}>
                                    <option value="persona">Personas</option><option value="vehiculo">Vehículos</option><option value="todo">Cualquier evento</option>
                                </select></label>
                            <label className="text-[10.5px] font-semibold text-muted-foreground">No repetir antes de
                                <select className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-foreground" disabled={!cfg || ocupado === "auto"} value={d.auto.esperaSeg} onChange={(e) => void guardarAuto({ esperaSeg: Number(e.target.value) })}>
                                    {[[30, "30 segundos"], [60, "1 minuto"], [120, "2 minutos"], [300, "5 minutos"], [600, "10 minutos"], [1800, "30 minutos"]].map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                                </select></label>
                        </div>
                        <p className="text-[11px] leading-snug text-muted-foreground">Cada vez que suena queda anotado en la bitácora del evento como «regla automática». El tiempo sin repetir es por cámara.</p>
                    </div>
                </section>
            )}
            {vol != null && (
                <section>
                    <h4 className={titulo}>Volumen del altavoz</h4>
                    <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
                        <Volume2 size={15} className="shrink-0 text-muted-foreground" />
                        <input type="range" min={0} max={10} step={1} value={vol} disabled={!d.puede.disuadir || ocupado === "volumen"} aria-label="Volumen del altavoz"
                            onChange={(e) => setVol(Number(e.target.value))}
                            onPointerUp={() => void guardarVolumen(vol)} onKeyUp={() => void guardarVolumen(vol)}
                            className="h-1.5 flex-1 cursor-pointer accent-[var(--accion)]" />
                        <span className="w-10 shrink-0 text-right text-[13px] font-bold tabular-nums">{vol} / 10</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">Se cambia en el equipo al soltar. Para disuadir al aire libre suele hacer falta de 7 para arriba.</p>
                </section>
            )}
            <section>
                {cfg && <GrabarMensaje ocupado={ocupado === "subir"} alGuardar={(f) => subir(f)} />}
                <div className="flex items-center justify-between gap-2"><h4 className={titulo}>Mensajes</h4>
                    {cfg && <><input ref={archivo} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void subir(f); }} />
                        <button type="button" disabled={ocupado === "subir"} onClick={() => archivo.current?.click()} className="mb-2 inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-[11.5px] font-semibold hover:bg-muted disabled:opacity-60">{ocupado === "subir" ? <Loader2 size={12} /> : <Upload size={12} />} Subir audio</button></>}
                </div>
                {d.mensajes.length === 0 && <p className="rounded-lg border border-dashed border-border px-3 py-4 text-[12.5px] text-muted-foreground">Todavía no hay mensajes. {cfg ? "Subí un audio corto (mp3, wav, m4a): por ejemplo «Atención: está siendo grabado. Retírese del predio»." : "Los carga quien tiene el permiso «Reglas de intrusión»."}</p>}
                <ul className="space-y-1.5">
                    {d.mensajes.map((m) => (
                        <li key={m.id} className="flex items-center gap-2 rounded-lg border border-border bg-muted/25 px-2.5 py-2">
                            <button type="button" onClick={() => escuchar(m)} title="Escucharlo acá, como va a sonar" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-background hover:bg-muted">{oyendo === m.id ? <Square size={12} /> : <Play size={13} />}</button>
                            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{m.nombre}</span><span className="block text-[11px] text-muted-foreground">{dura(m.seg)}{m.porDefecto ? " · el de siempre" : ""}</span></span>
                            {d.puede.disuadir && <button type="button" disabled={!!ocupado} onClick={() => sonarAca(m)} title="Hacerlo sonar en ESTE altavoz, ahora" className="inline-flex h-7 items-center gap-1.5 rounded-md bg-orange-500/15 px-2.5 text-[11.5px] font-semibold text-orange-600 hover:bg-orange-500/25 disabled:opacity-60 dark:text-orange-400">{ocupado === m.id ? <Loader2 size={12} /> : <Megaphone size={12} />} Probar</button>}
                            {cfg && !m.porDefecto && <button type="button" onClick={async () => { await pedir({ accion: "porDefecto", mensaje: m.id }); void traer(); }} title="Que sea el de siempre" className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Star size={13} /></button>}
                            {cfg && <button type="button" onClick={async () => { await pedir({ accion: "quitar", mensaje: m.id }); void traer(); }} title="Quitar el mensaje (de todos los altavoces)" className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-red-500/15 hover:text-red-500"><Trash2 size={13} /></button>}
                        </li>
                    ))}
                </ul>
                <p className="mt-1.5 text-[11px] text-muted-foreground">Los mensajes son de toda la instancia: los comparten todos los altavoces.</p>
                {prueba && <p className={cn("mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px]", prueba.bien ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "bg-red-500/12 text-red-600 dark:text-red-400")}>{prueba.bien ? <Check size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}{prueba.texto}</p>}
                {!sinPruebaDeConexion && <button type="button" disabled={!!ocupado} onClick={conectar} className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-[11.5px] font-semibold hover:bg-muted disabled:opacity-60">{ocupado === "probar" ? <Loader2 size={12} /> : null} Probar la conexión (sin sonido)</button>}
            </section>

            <section>
                <h4 className={titulo}>Cámaras que cubre</h4>
                <label className={cn("mb-2 flex items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-[13px]", !cfg && "opacity-60")}>
                    <input type="checkbox" disabled={!cfg} checked={d.cobertura.todas} onChange={(e) => cubrir(d.cobertura.camaras, e.target.checked)} className="h-4 w-4 accent-orange-500" />
                    <span><b className="font-semibold">Todas las cámaras</b><span className="block text-[11.5px] text-muted-foreground">Se ofrece en cualquier evento. Para un sitio con un solo altavoz.</span></span>
                </label>
                {!d.cobertura.todas && (<>
                    <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cámara" className="mb-1.5 h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] outline-none focus:border-orange-500/60" />
                    <ul className="max-h-56 overflow-y-auto rounded-lg border border-border">
                        {visibles.map((c) => { const on = d.cobertura.camaras.includes(c.id); return (
                            <li key={c.id}><label className={cn("flex items-center gap-2.5 border-b border-border/60 px-3 py-1.5 text-[12.5px] last:border-b-0", cfg ? "cursor-pointer hover:bg-muted/50" : "opacity-60")}>
                                <input type="checkbox" disabled={!cfg} checked={on} onChange={() => cubrir(on ? d.cobertura.camaras.filter((x) => x !== c.id) : [...d.cobertura.camaras, c.id], false)} className="h-3.5 w-3.5 accent-orange-500" />{c.name}</label></li>); })}
                        {visibles.length === 0 && <li className="px-3 py-3 text-[12px] text-muted-foreground">Ninguna cámara con ese nombre.</li>}
                    </ul>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">{d.cobertura.camaras.length ? `Cubre ${d.cobertura.camaras.length} cámara${d.cobertura.camaras.length === 1 ? "" : "s"}: en sus eventos aparece el botón «Disuadir».` : "Sin cámaras marcadas, este altavoz no se ofrece en ningún evento."}</p>
                </>)}
                {!cfg && <p className="mt-1.5 text-[11px] text-muted-foreground">Cambiar esto pide el permiso «Reglas de intrusión».</p>}
            </section>
        </div>
    );
}
