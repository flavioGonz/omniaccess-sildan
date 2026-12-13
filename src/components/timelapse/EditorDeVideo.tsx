"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Crop, Film, Flag, GripVertical, Plus, ImagePlus, Music, Pause, Play, RotateCcw, SkipBack, SkipForward, Trash2, Undo2, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Girando, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { ZONA_SITIO, fechaDelSitio } from "@/lib/timelapse";

/**
 * El EDITOR de un video de timelapse (13/12/2026, Mauricio: «necesita mucho trabajo para que sea premium…
 * debo poder editar también, debe ser de alta calidad», y el mismo día: «video multicámara… línea de tiempo
 * por canal… audio acoplado editable… drag and drop… subir PNG y WebP transparentes como logos… al dar play,
 * ver el intro y el fin animado»). Acá se decide el video ANTES de armarlo:
 *  · qué cámaras (una, varias en mosaico sincronizado, o una después de la otra) y en qué orden (se arrastran);
 *  · qué días y qué franja del día, cuánto dura, el formato y el encuadre;
 *  · qué fotos no van: una línea de tiempo con un renglón por cámara, alineados por instante;
 *  · el audio (con su volumen y desde dónde arranca) y los logos de la apertura y el cierre. Un archivo soltado
 *    sobre el editor se sube solo.
 * La vista previa pasa las fotos reales al ritmo elegido, con la apertura, el cierre y el audio. Es una vista
 * previa: el video de verdad —con fundido entre fotos y a la resolución de la cámara— lo arma el servidor.
 */
export type OpcionesEditor = {
    titulo: string; duracionSeg: number; horaDesde: string | null; horaHasta: string | null;
    barra: boolean; apertura: boolean; marca: boolean; formato: "original" | "16:9" | "9:16" | "1:1"; calidad: "original" | "1080";
    recorte: { x: number; y: number; w: number; h: number } | null;
    camaras: string[]; disposicion: "recorrido" | "alternado" | "mosaico"; cambioSeg: number;
    audio: { id: string; volumen: number; desdeSeg: number } | null; logoApertura: string | null; logoCierre: string | null;
    datosPos: "abajo" | "arriba"; contador: boolean; hitosFuera: string[]; comparacion: boolean;
};
export type Hito = { id: string; fecha: string; nombre: string };
export type Proyecto = { inicio: string | null; hitos: Hito[] };
type Foto = { id: string; instante: string; excluida: boolean; ancho: number | null; alto: number | null };
type Rect = { x: number; y: number; w: number; h: number };
type Recurso = { id: string; tipo: "AUDIO" | "LOGO"; nombre: string; bytes: number };
/** Un cuadro de la vista previa: el instante y la foto de cada cámara que se ve en él (en un recorrido, una sola). */
type Cuadro = { ms: number; fotos: (Foto | null)[]; cam: number };

export const OPCIONES_DE_FABRICA: OpcionesEditor = { titulo: "", duracionSeg: 20, horaDesde: null, horaHasta: null, barra: true, apertura: true, marca: true, formato: "original", calidad: "original", recorte: null,
    camaras: [], disposicion: "recorrido", cambioSeg: 4, audio: null, logoApertura: null, logoCierre: null,
    datosPos: "abajo", contador: true, hitosFuera: [], comparacion: false };
const FORMATOS: { id: OpcionesEditor["formato"]; rotulo: string; razon: number | null; ayuda: string }[] = [
    { id: "original", rotulo: "Original", razon: null, ayuda: "Como la cámara" },
    { id: "16:9", rotulo: "16:9", razon: 16 / 9, ayuda: "Pantalla y YouTube" },
    { id: "9:16", rotulo: "9:16", razon: 9 / 16, ayuda: "Vertical, para redes" },
    { id: "1:1", rotulo: "1:1", razon: 1, ayuda: "Cuadrado" },
];
const APERTURA_MS = 3200, CIERRE_MS = 2400, COMPARA_MS = 4200, HITO_SEG = 3.2, CAMARAS_MAX = 9, COLUMNAS_MAX = 400;
/** El día del sitio (UTC−3) como número corrido, igual que en lib-timelapse-video. */
const diaNum = (ms: number) => Math.floor((ms - 3 * 3_600_000) / 86_400_000);
const diaDeFecha = (f: string) => Math.floor(Date.parse(`${f}T00:00:00Z`) / 86_400_000);
const contador = (ms: number, inicioDia: number | null) => { if (inicioDia == null) return ""; const d = diaNum(ms) - inicioDia + 1; return d >= 1 ? `Semana ${Math.ceil(d / 7)}  ·  Día ${d}` : ""; };
const APRETADOS = ["352x288", "704x576", "720x576", "352x240", "704x480", "720x480"];
const LOGO_DE_LA_CASA = "/logo-omniaccess-white.png";
const json = { "content-type": "application/json" };
const HORA = new Intl.DateTimeFormat("en-GB", { timeZone: ZONA_SITIO, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
const horaDe = (v: string | number) => HORA.format(new Date(v));
const diaYHora = (v: number) => new Date(v).toLocaleString("es-UY", { timeZone: ZONA_SITIO, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
const diaCorto = (v: number) => new Date(v).toLocaleDateString("es-UY", { timeZone: ZONA_SITIO, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }).replace(",", "").replace(/\./g, "");
const diaLargo = (v: number) => new Date(v).toLocaleDateString("es-UY", { timeZone: ZONA_SITIO, day: "numeric", month: "long", year: "numeric" });
const sumarDias = (dia: string, n: number) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const acotar = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const peso = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const archivoDe = (id: string) => `/api/timelapse/recursos/archivo?id=${encodeURIComponent(id)}`;
const fotoDe = (id: string, w: number) => `/api/timelapse/foto?id=${id}&w=${w}`;

/** El rectángulo más grande con esa razón (ancho/alto en píxeles) centrado dentro de otro, todo normalizado a la imagen. */
function encajar(dentro: Rect, razon: number | null, razonImagen: number): Rect {
    if (!razon) return dentro;
    const r = razon / razonImagen;   // la razón en unidades normalizadas
    let w = dentro.w, h = dentro.w / r;
    if (h > dentro.h) { h = dentro.h; w = dentro.h * r; }
    return { x: dentro.x + (dentro.w - w) / 2, y: dentro.y + (dentro.h - h) / 2, w, h };
}

function Grupo({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: React.ReactNode }) {
    return (
        <section className="space-y-2 border-b border-border px-5 py-4 last:border-b-0">
            <div>
                <h3 className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-muted-foreground">{titulo}</h3>
                {ayuda && <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{ayuda}</p>}
            </div>
            {children}
        </section>
    );
}
function Renglon({ rotulo, ayuda, children }: { rotulo: string; ayuda?: string; children: React.ReactNode }) {
    return (
        <label className="flex cursor-pointer items-center gap-3 py-1">
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold leading-tight">{rotulo}</span>{ayuda && <span className="block text-[11.5px] leading-snug text-muted-foreground">{ayuda}</span>}</span>
            {children}
        </label>
    );
}
const campo = "h-9 rounded-[8px] border border-border bg-background px-2.5 text-[13px] tabular-nums outline-none transition-colors focus-visible:border-[var(--accion)] disabled:opacity-50";
const opcion = (on: boolean) => cn("rounded-[9px] border px-3 py-2 text-left transition-colors", on ? "border-[var(--accion)] bg-[var(--accion)]/[0.06]" : "border-border hover:bg-muted/50");

/** Elegir un logo: el de la casa (o «el mismo»), los subidos, y subir otro. */
function ElegirLogo({ valor, alElegir, logos, primero, alSubir, alBorrar }: { valor: string | null; alElegir: (id: string | null) => void; logos: Recurso[]; primero: { rotulo: string; src: string | null }; alSubir?: () => void; alBorrar?: (r: Recurso) => void }) {
    const celda = (on: boolean) => cn("group relative grid h-14 w-[86px] shrink-0 place-items-center overflow-hidden rounded-[9px] border bg-[#0b0b0f] p-1.5 transition-colors", on ? "border-[var(--accion)] ring-1 ring-[var(--accion)]" : "border-border hover:border-foreground/30");
    return (
        <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
            <button type="button" aria-pressed={valor === null} title={primero.rotulo} onClick={() => alElegir(null)} className={celda(valor === null)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {primero.src ? <img src={primero.src} alt={primero.rotulo} className="max-h-full max-w-full object-contain" /> : <span className="text-center text-[10.5px] font-semibold leading-tight text-white/70">{primero.rotulo}</span>}
            </button>
            {logos.map((l) => (
                <div key={l.id} className={celda(valor === l.id)}>
                    <button type="button" aria-pressed={valor === l.id} title={l.nombre} onClick={() => alElegir(l.id)} className="absolute inset-0 grid place-items-center p-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={archivoDe(l.id)} alt={l.nombre} className="max-h-full max-w-full object-contain" />
                    </button>
                    {alBorrar && <button type="button" onClick={() => alBorrar(l)} title="Borrar este logo" aria-label={`Borrar el logo ${l.nombre}`} className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/80 text-white opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"><X size={11} /></button>}
                </div>
            ))}
            {alSubir && <button type="button" onClick={alSubir} title="Subir un logo PNG o WebP con transparencia" className="grid h-14 w-[86px] shrink-0 place-items-center rounded-[9px] border border-dashed border-border text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"><ImagePlus size={16} /></button>}
        </div>
    );
}

export function EditorDeVideo({ timelapse, camaras, camaraInicial, diaInicial, opcionesIniciales, proyectoInicial, alCambiarProyecto, puedeEditar, alCerrar }: {
    proyectoInicial?: Proyecto; alCambiarProyecto?: (p: Proyecto) => void;
    timelapse: { id: string; nombre: string }; camaras: { id: string; nombre: string }[]; camaraInicial: string; diaInicial: string;
    opcionesIniciales?: Partial<OpcionesEditor> & { desde?: string; hasta?: string }; puedeEditar: boolean; alCerrar: (pedido: boolean) => void;
}) {
    const [elegidas, setElegidas] = useState<string[]>(() => { const v = (opcionesIniciales?.camaras || []).filter((c) => camaras.some((x) => x.id === c)); return v.length > 1 ? v : [camaraInicial]; });
    const [desde, setDesde] = useState(opcionesIniciales?.desde || diaInicial);
    const [hasta, setHasta] = useState(opcionesIniciales?.hasta || diaInicial);
    const [op, setOp] = useState<OpcionesEditor>({ ...OPCIONES_DE_FABRICA, ...opcionesIniciales });
    const cambiar = useCallback((c: Partial<OpcionesEditor>) => setOp((p) => ({ ...p, ...c })), []);
    const nombreDe = useCallback((id: string) => camaras.find((c) => c.id === id)?.nombre || "Cámara", [camaras]);

    // ── Las fotos, por cámara. Se guardan por cámara y rango: sumar una cámara no vuelve a pedir las otras. ──
    const [fotosDe, setFotosDe] = useState<Record<string, Foto[]>>({});
    const [meta, setMeta] = useState<{ primera: string | null; ultima: string | null; recortado: boolean }>({ primera: null, ultima: null, recortado: false });
    const [falla, setFalla] = useState<string | null>(null);
    const clave = useCallback((cam: string) => `${cam}|${desde}|${hasta}`, [desde, hasta]);
    useEffect(() => {
        let vivo = true;
        for (const cam of elegidas) {
            const k = clave(cam); if (fotosDe[k]) continue;
            fetch(`/api/timelapse/fotos?timelapse=${encodeURIComponent(timelapse.id)}&camara=${encodeURIComponent(cam)}&desde=${desde}&hasta=${hasta}`, { cache: "no-store" })
                .then(async (r) => {
                    const j = await r.json().catch(() => null); if (!vivo) return;
                    if (r.ok && j?.ok) {
                        setFalla(null); setFotosDe((p) => ({ ...p, [k]: j.fotos }));
                        setMeta((m) => ({ primera: !m.primera || (j.primera && j.primera < m.primera) ? j.primera : m.primera, ultima: !m.ultima || (j.ultima && j.ultima > m.ultima) ? j.ultima : m.ultima, recortado: m.recortado || !!j.recortado }));
                    } else setFalla(j?.error || `El servidor respondió ${r.status}`);
                }).catch(() => { if (vivo) setFalla("sin respuesta del servidor"); });
        }
        return () => { vivo = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `fotosDe` es la caché que este mismo efecto llena
    }, [timelapse.id, elegidas, desde, hasta, clave]);
    const cargando = elegidas.some((c) => !fotosDe[clave(c)]);

    const enFranja = useCallback((f: Foto) => { if (!op.horaDesde || !op.horaHasta) return true; const t = horaDe(f.instante); return t >= op.horaDesde && t <= op.horaHasta; }, [op.horaDesde, op.horaHasta]);
    const multi = elegidas.length > 1, mosaico = multi && op.disposicion === "mosaico";
    const porCamara = useMemo(() => elegidas.map((id) => { const todas = fotosDe[clave(id)] || []; return { id, todas, activas: todas.filter((f) => !f.excluida && enFranja(f)) }; }), [elegidas, fotosDe, clave, enFranja]);

    // Los cuadros de la vista previa, con la misma regla que el servidor (lib-timelapse-video).
    const alternado = multi && op.disposicion === "alternado";
    const cuadros: Cuadro[] = useMemo(() => {
        if (!mosaico && !alternado) return porCamara.flatMap((c, k) => c.activas.map((f) => ({ ms: Date.parse(f.instante), fotos: [f], cam: k })));
        const instantes = [...new Set(porCamara.flatMap((c) => c.activas.map((f) => Date.parse(f.instante))))].sort((a, b) => a - b);
        const idx = porCamara.map(() => 0), ultima: (Foto | null)[] = porCamara.map((c) => c.activas[0] || null);
        const juntos = instantes.map((ms) => ({ ms, cam: 0, fotos: porCamara.map((c, k) => { while (idx[k] < c.activas.length && Date.parse(c.activas[idx[k]].instante) <= ms) ultima[k] = c.activas[idx[k]++]; return ultima[k]; }) }));
        if (!alternado) return juntos;
        // Alternado: el tiempo corre una sola vez y la cámara cambia cada tantos segundos de video (igual que el servidor).
        const r = acotar(Math.round((juntos.length / Math.max(1, op.duracionSeg)) * 100) / 100, 1, 30), bloque = Math.max(1, Math.round(r * op.cambioSeg));
        return juntos.map((c, k) => { const cam = Math.floor(k / bloque) % porCamara.length; return { ms: c.ms, cam, fotos: [c.fotos[cam]] }; }).filter((c) => c.fotos[0]);
    }, [porCamara, mosaico, alternado, op.duracionSeg, op.cambioSeg]);
    const n = cuadros.length;
    const [i, setI] = useState(0);
    const pos = Math.min(i, Math.max(0, n - 1)), actual = cuadros[pos] || null;
    const ritmo = acotar(Math.round((n / Math.max(1, op.duracionSeg)) * 100) / 100, 1, 30);
    // El antes y después compara la primera foto con la última: sólo si son de la misma cámara (una sola, o un mosaico).
    const conComparacion = op.comparacion && n > 1 && (!multi || mosaico);
    const totalSeg = (n > 1 ? n / ritmo : 0) + (op.apertura ? (APERTURA_MS + CIERRE_MS) / 1000 - 1.2 : 0) + (conComparacion ? COMPARA_MS / 1000 - 0.6 : 0);

    // ── El proyecto: su inicio (el «Día 1») y sus hitos. Se guardan en el timelapse: valen para todos sus videos. ──
    const [proyecto, setProyecto] = useState<Proyecto>(proyectoInicial || { inicio: null, hitos: [] });
    const [nuevoHito, setNuevoHito] = useState<{ fecha: string; nombre: string }>({ fecha: diaInicial, nombre: "" });
    const guardarProyecto = async (p: Proyecto) => {
        const antes = proyecto; setProyecto(p);
        try {
            const j = await fetch(`/api/timelapse/${encodeURIComponent(timelapse.id)}`, { method: "PUT", headers: json, body: JSON.stringify(p) }).then((r) => r.json());
            if (!j?.ok) throw new Error(j?.error || "No se pudo guardar");
            const q = { inicio: j.inicio, hitos: j.hitos as Hito[] }; setProyecto(q); alCambiarProyecto?.(q);
        } catch (e) { setProyecto(antes); toast.error(`${(e as Error).message || "No se pudo guardar"}: queda como estaba`); }
    };
    const inicioDia = proyecto.inicio ? diaDeFecha(proyecto.inicio) : n ? diaNum(cuadros[0].ms) : null;
    // En qué cuadro aparece cada hito: el primero de su día (o del primer día con fotos después), como en el servidor.
    const hitosDelVideo = useMemo(() => {
        if (!cuadros.length) return [] as (Hito & { i: number })[];
        const a = diaNum(cuadros[0].ms), b = diaNum(cuadros[cuadros.length - 1].ms);
        return proyecto.hitos.filter((h) => !op.hitosFuera.includes(h.id)).map((h) => { const d = diaDeFecha(h.fecha); return d < a || d > b ? null : { ...h, i: cuadros.findIndex((c) => diaNum(c.ms) >= d) }; }).filter((h): h is Hito & { i: number } => !!h && h.i >= 0);
    }, [cuadros, proyecto.hitos, op.hitosFuera]);

    // ── La reproducción: apertura → fotos → cierre, con el audio encima ──
    const [fase, setFase] = useState<"quieto" | "apertura" | "fotos" | "compara" | "cierre">("quieto");
    const andando = fase !== "quieto";
    const sonido = useRef<HTMLAudioElement>(null);
    const parar = useCallback(() => { setFase("quieto"); sonido.current?.pause(); }, []);
    const arrancar = useCallback(() => {
        if (n < 2) return;
        const desdeElPrincipio = pos === 0 || pos >= n - 1;
        if (desdeElPrincipio) setI(0);
        setFase(desdeElPrincipio && op.apertura ? "apertura" : "fotos");
        const a = sonido.current;
        if (a && op.audio) { try { a.currentTime = op.audio.desdeSeg + (desdeElPrincipio ? 0 : (APERTURA_MS / 1000) * (op.apertura ? 1 : 0) + pos / ritmo); a.volume = op.audio.volumen; void a.play().catch(() => { }); } catch { /* el navegador no dejó: la vista previa sigue muda */ } }
    }, [n, pos, op.apertura, op.audio, ritmo]);
    useEffect(() => {
        if (fase === "apertura") { const t = setTimeout(() => setFase("fotos"), APERTURA_MS); return () => clearTimeout(t); }
        if (fase === "cierre") { const t = setTimeout(parar, CIERRE_MS); return () => clearTimeout(t); }
        if (fase === "compara") { const t = setTimeout(() => (op.apertura ? setFase("cierre") : parar()), COMPARA_MS); return () => clearTimeout(t); }
        if (fase !== "fotos") return;
        // Hasta 12 por segundo: más no agrega y el navegador no llega a bajarlas.
        const iv = setInterval(() => setI((p) => { if (p + 1 < n) return p + 1; if (conComparacion) { setFase("compara"); return p; } if (op.apertura) { setFase("cierre"); return p; } return 0; }), 1000 / Math.min(ritmo, 12));
        return () => clearInterval(iv);
    }, [fase, n, ritmo, op.apertura, conComparacion, parar]);
    useEffect(() => { if (sonido.current && op.audio) sonido.current.volume = op.audio.volumen; }, [op.audio]);
    // Las próximas ya bajando, para que al pasar no se vea el hueco.
    useEffect(() => { for (let k = 1; k <= 3; k++) for (const f of cuadros[pos + k]?.fotos || []) if (f) { const im = new window.Image(); im.src = fotoDe(f.id, mosaico ? 640 : 1280); } }, [pos, cuadros, mosaico]);
    useEffect(() => {
        const t = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(false); if (e.key === " " && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLButtonElement)) { e.preventDefault(); if (andando) parar(); else arrancar(); } };
        window.addEventListener("keydown", t); return () => window.removeEventListener("keydown", t);
    }, [alCerrar, andando, parar, arrancar]);

    // ── La forma de la imagen ──
    const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
    const primeraFoto = actual?.fotos.find(Boolean) || null;
    const dims = primeraFoto?.ancho && primeraFoto?.alto ? { w: primeraFoto.ancho, h: primeraFoto.alto } : natural;
    // Un subflujo CIF/D1 guarda la imagen panorámica apretada (lib-timelapse-video › tamanoReal): se muestra 16:9, como va a salir.
    const apretada = !!dims && APRETADOS.includes(`${dims.w}x${dims.h}`);
    const cols = Math.ceil(Math.sqrt(elegidas.length)), filas = Math.ceil(elegidas.length / cols);
    const razonImagen = mosaico ? (cols * 16) / (filas * 9) : dims ? (apretada ? 16 / 9 : dims.w / dims.h) : 16 / 9;
    const formato = FORMATOS.find((f) => f.id === op.formato) || FORMATOS[0];
    const recorte = mosaico ? null : op.recorte;
    const visible = encajar(recorte || { x: 0, y: 0, w: 1, h: 1 }, formato.razon, razonImagen);
    const hayCorte = !!recorte || !!formato.razon;
    const arriba = op.datosPos === "arriba";
    const hitoAhora = fase === "apertura" || fase === "cierre" || fase === "compara" ? null : hitosDelVideo.find((h) => pos >= h.i && pos < h.i + Math.max(1, Math.ceil(HITO_SEG * ritmo))) || null;
    const salida = (() => {
        const base = mosaico ? { w: cols * Math.min(1920, Math.floor(3840 / cols)), h: filas * Math.round((Math.min(1920, Math.floor(3840 / cols)) * 9) / 16) } : dims ? { w: dims.w, h: apretada ? (dims.w * 9) / 16 : dims.h } : null;
        if (!base) return null;
        let w = base.w * visible.w, h = base.h * visible.h;
        const f = Math.min(1, (op.calidad === "1080" ? (w >= h ? 1920 : 1080) : 3840) / w, (op.calidad === "1080" ? (w >= h ? 1080 : 1920) : 2160) / h);
        w = Math.round((w * f) / 2) * 2; h = Math.round((h * f) / 2) * 2;
        return { w, h };
    })();

    // El marco de la vista previa: lo más grande que entra en el lugar con la proporción de la imagen más la barra.
    const lugar = useRef<HTMLDivElement>(null);
    const [sitio, setSitio] = useState<{ w: number; h: number } | null>(null);
    useEffect(() => {
        const el = lugar.current; if (!el) return;
        const medir = () => setSitio({ w: el.clientWidth - 40, h: el.clientHeight - 40 });
        medir(); const ro = new ResizeObserver(medir); ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const razonMarco = razonImagen;
    const marco = sitio && sitio.w > 0 && sitio.h > 0 ? (sitio.w / sitio.h > razonMarco ? { width: Math.floor(sitio.h * razonMarco), height: sitio.h } : { width: sitio.w, height: Math.floor(sitio.w / razonMarco) }) : null;

    // Dibujar el encuadre arrastrando sobre la foto.
    const [encuadrando, setEncuadrando] = useState(false);
    const caja = useRef<HTMLDivElement>(null);
    const arrastre = useRef<{ x: number; y: number } | null>(null);
    const puntoDe = (e: React.PointerEvent) => { const r = caja.current!.getBoundingClientRect(); return { x: acotar((e.clientX - r.left) / r.width, 0, 1), y: acotar((e.clientY - r.top) / r.height, 0, 1) }; };
    const alBajar = (e: React.PointerEvent) => { if (!encuadrando) return; e.preventDefault(); (e.target as HTMLElement).setPointerCapture(e.pointerId); arrastre.current = puntoDe(e); };
    const alMover = (e: React.PointerEvent) => {
        const a = arrastre.current; if (!a) return;
        const p = puntoDe(e);
        const r = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) };
        if (r.w > 0.02 && r.h > 0.02) cambiar({ recorte: r });
    };
    const alSoltar = () => {
        if (!arrastre.current) return; arrastre.current = null;
        setOp((p) => (p.recorte && (p.recorte.w < 0.1 || p.recorte.h < 0.1) ? { ...p, recorte: null } : p));
        setEncuadrando(false);
    };

    // ── Fotos que no van ──
    const excluir = async (cam: string, f: Foto, excluida: boolean) => {
        const k = clave(cam), poner = (v: boolean) => setFotosDe((p) => ({ ...p, [k]: (p[k] || []).map((x) => (x.id === f.id ? { ...x, excluida: v } : x)) }));
        poner(excluida);
        try {
            const j = await fetch("/api/timelapse/foto", { method: "POST", headers: json, body: JSON.stringify({ id: f.id, excluida }) }).then((r) => r.json());
            if (!j?.ok) throw new Error(j?.error || "No se pudo guardar");
        } catch (e) { poner(!excluida); toast.error(`${(e as Error).message || "No se pudo guardar"}: la foto queda como estaba`); }
    };

    // ── Audios y logos: los subidos, subir (con el botón o soltando el archivo encima) y borrar ──
    const [recursos, setRecursos] = useState<Recurso[]>([]);
    const [subiendo, setSubiendo] = useState(0);
    const [soltando, setSoltando] = useState(false);
    const [borrarRecurso, setBorrarRecurso] = useState<Recurso | null>(null);
    const elegirArchivo = useRef<HTMLInputElement>(null);
    const paraQue = useRef<"apertura" | "cierre" | "audio">("apertura");
    useEffect(() => { fetch("/api/timelapse/recursos", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j?.ok) setRecursos(j.recursos); }).catch(() => { }); }, []);
    const subir = useCallback(async (archivos: File[], destino?: "apertura" | "cierre" | "audio") => {
        for (const a of archivos) {
            setSubiendo((v) => v + 1);
            try {
                const f = new FormData(); f.append("archivo", a);
                const r = await fetch("/api/timelapse/recursos", { method: "POST", body: f }); const j = await r.json().catch(() => null);
                if (!r.ok || !j?.ok) throw new Error(j?.error || `El servidor respondió ${r.status}`);
                const rec: Recurso = j.recurso;
                setRecursos((p) => [rec, ...p]);
                // Lo recién subido queda puesto: es para lo que se lo subió.
                if (rec.tipo === "AUDIO") setOp((p) => ({ ...p, audio: { id: rec.id, volumen: p.audio?.volumen ?? 0.8, desdeSeg: 0 } }));
                else setOp((p) => (destino === "cierre" ? { ...p, logoCierre: rec.id } : { ...p, logoApertura: rec.id }));
                toast.success(rec.tipo === "AUDIO" ? `Audio «${rec.nombre}» subido y puesto en el video` : `Logo «${rec.nombre}» subido y puesto en ${destino === "cierre" ? "el cierre" : "la apertura"}`);
            } catch (e) { toast.error(`${a.name}: ${(e as Error).message || "no se pudo subir"}`); }
            setSubiendo((v) => v - 1);
        }
    }, []);
    const quitarRecurso = async (r: Recurso) => {
        try {
            const j = await fetch(`/api/timelapse/recursos?id=${encodeURIComponent(r.id)}`, { method: "DELETE" }).then((x) => x.json());
            if (!j?.ok) throw new Error(j?.error || "No se pudo borrar");
            setRecursos((p) => p.filter((x) => x.id !== r.id));
            setOp((p) => ({ ...p, audio: p.audio?.id === r.id ? null : p.audio, logoApertura: p.logoApertura === r.id ? null : p.logoApertura, logoCierre: p.logoCierre === r.id ? null : p.logoCierre }));
            toast.success(`«${r.nombre}» borrado`);
        } catch (e) { toast.error((e as Error).message || "No se pudo borrar"); }
        setBorrarRecurso(null);
    };
    const logos = recursos.filter((r) => r.tipo === "LOGO"), audios = recursos.filter((r) => r.tipo === "AUDIO");
    const logoApertura = op.logoApertura && logos.some((l) => l.id === op.logoApertura) ? archivoDe(op.logoApertura) : LOGO_DE_LA_CASA;
    const logoCierre = op.logoCierre && logos.some((l) => l.id === op.logoCierre) ? archivoDe(op.logoCierre) : logoApertura;
    const audioElegido = op.audio && audios.find((a) => a.id === op.audio!.id) ? op.audio : null;

    // ── Las cámaras: elegir y ordenar arrastrando ──
    const alternarCamara = (id: string) => { parar(); setI(0); setNatural(null); setElegidas((p) => (p.includes(id) ? (p.length > 1 ? p.filter((x) => x !== id) : p) : p.length >= CAMARAS_MAX ? p : [...p, id])); };
    const arrastrada = useRef<string | null>(null);
    const soltarSobre = (id: string) => { const a = arrastrada.current; arrastrada.current = null; if (!a || a === id) return; setElegidas((p) => { const sin = p.filter((x) => x !== a), k = sin.indexOf(id); return k < 0 ? p : [...sin.slice(0, k), a, ...sin.slice(k)]; }); };

    // ── La línea de tiempo: una columna por instante, un renglón por cámara ──
    const columnas = useMemo(() => {
        const todos = [...new Set(porCamara.flatMap((c) => c.todas.map((f) => Date.parse(f.instante))))].sort((a, b) => a - b);
        const paso = Math.max(1, Math.ceil(todos.length / COLUMNAS_MAX));
        return { ms: paso === 1 ? todos : todos.filter((_, k) => k % paso === 0), total: todos.length, paso };
    }, [porCamara]);
    const fotoEn = useMemo(() => porCamara.map((c) => new Map(c.todas.map((f) => [Date.parse(f.instante), f]))), [porCamara]);
    const irA = (cam: number, f: Foto) => { parar(); const ms = Date.parse(f.instante); const k = mosaico || alternado ? cuadros.findIndex((c) => c.ms >= ms) : cuadros.findIndex((c) => c.cam === cam && c.fotos[0]?.id === f.id); if (k >= 0) setI(k); };

    const [pidiendo, setPidiendo] = useState(false);
    const pedir = async () => {
        setPidiendo(true); parar();
        try {
            const j = await fetch("/api/timelapse/video", { method: "POST", headers: json, body: JSON.stringify({ timelapse: timelapse.id, camara: elegidas[0], desde, hasta, opciones: { ...op, camaras: multi ? elegidas : [], audio: audioElegido } }) }).then((r) => r.json());
            if (j?.ok) { toast.success(j.antes > 0 ? `Pedido: hay ${j.antes} antes en la cola` : `Pedido: se arma con ${j.fotos} fotos`); alCerrar(true); return; }
            toast.error(j?.error || "No se pudo pedir el video");
        } catch { toast.error("No se pudo pedir el video: sin respuesta del servidor"); }
        setPidiendo(false);
    };

    const primerDia = meta.primera ? fechaDelSitio(Date.parse(meta.primera)) : undefined, ultimoDia = meta.ultima ? fechaDelSitio(Date.parse(meta.ultima)) : undefined;
    const fuera = porCamara.reduce((a, c) => a + c.todas.filter((f) => f.excluida).length, 0);
    const queEs = mosaico ? `${elegidas.length} cámaras` : nombreDe(elegidas[actual?.cam || 0]);
    const tituloFinal = op.titulo || timelapse.nombre;
    const diasDelVideo = n ? (diaLargo(cuadros[0].ms) === diaLargo(cuadros[n - 1].ms) ? diaLargo(cuadros[0].ms) : `${diaLargo(cuadros[0].ms)} — ${diaLargo(cuadros[n - 1].ms)}`) : "";

    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 z-[2900] flex flex-col bg-background" role="dialog" aria-label="Editor de video del timelapse"
            onDragEnter={(e) => { if (puedeEditar && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setSoltando(true); } }}
            onDragOver={(e) => { if (puedeEditar && e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
            onDrop={(e) => { if (!puedeEditar || !e.dataTransfer.files.length) return; e.preventDefault(); setSoltando(false); void subir([...e.dataTransfer.files]); }}>
            <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-muted"><Film size={16} /></span>
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-bold leading-tight">Editor de video</h2>
                    <p className="truncate text-[12px] text-muted-foreground">{timelapse.nombre} · {multi ? `${elegidas.length} cámaras, ${mosaico ? "en mosaico" : alternado ? "alternadas" : "una después de la otra"}` : nombreDe(elegidas[0])}</p>
                </div>
                {subiendo > 0 && <span className="inline-flex items-center gap-2 text-[12px] text-muted-foreground"><Girando size={14} /> Subiendo…</span>}
                <Button variant="ghost" size="sm" onClick={() => alCerrar(false)}><X /> Cerrar</Button>
            </header>
            <input ref={elegirArchivo} type="file" hidden accept=".png,.webp,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac" onChange={(e) => { const l = [...(e.target.files || [])]; e.target.value = ""; if (l.length) void subir(l, paraQue.current); }} />
            {audioElegido && <audio ref={sonido} src={archivoDe(audioElegido.id)} preload="auto" loop />}

            <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_390px]">
                {/* ── La vista previa y la línea de tiempo ── */}
                <div className="flex min-h-0 flex-col bg-muted/30">
                    <div ref={lugar} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden p-5">
                        {falla ? <p className="text-[13px] text-muted-foreground">No se pudieron traer las fotos: {falla}.</p>
                            : cargando && !actual ? <div className="relative grid h-full w-full place-items-center overflow-hidden rounded-[14px] bg-muted/50 esqueleto-brillo"><IsotipoAnimado size={40} titulo="Trayendo las fotos" /></div>
                            : !actual ? <p className="max-w-[420px] text-center text-[13px] text-muted-foreground">En esos días y con esa franja no queda ninguna foto para el video.</p> : (
                                <div className="relative flex flex-col overflow-hidden rounded-[12px] bg-[#0b0b0f] shadow-[0_18px_60px_-20px_rgba(0,0,0,.45)] ring-1 ring-black/10" style={marco || { width: "100%", height: "100%" }}>
                                    <div ref={caja} onPointerDown={alBajar} onPointerMove={alMover} onPointerUp={alSoltar} onPointerCancel={alSoltar}
                                        className={cn("relative min-h-0 flex-1 touch-none select-none overflow-hidden", encuadrando && "cursor-crosshair")}>
                                        {mosaico ? (
                                            <div className="absolute inset-0 flex flex-wrap content-start justify-center">
                                                {actual.fotos.map((f, k) => (
                                                    <div key={elegidas[k]} className="relative overflow-hidden" style={{ width: `${100 / cols}%`, height: `${100 / filas}%` }}>
                                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                                        {f ? <img src={fotoDe(f.id, 640)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-fill" /> : <span className="absolute inset-0 grid place-items-center text-[11px] text-white/40">Sin foto todavía</span>}
                                                        <span className="absolute bottom-[4%] left-[3%] max-w-[90%] truncate rounded-[5px] bg-[#0b0b0f]/70 px-1.5 py-0.5 font-bold text-white" style={{ fontSize: "clamp(8px, 0.9vw, 12px)" }}>{nombreDe(elegidas[k])}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img src={fotoDe(actual.fotos[0]!.id, 1280)} alt="" draggable={false} onLoad={(e) => { const im = e.currentTarget; if (!natural) setNatural({ w: im.naturalWidth, h: im.naturalHeight }); }} className="absolute inset-0 h-full w-full object-fill" />
                                        )}
                                        {/* Lo que queda adentro del video: lo de afuera se oscurece. */}
                                        {hayCorte && <motion.div initial={false} animate={{ left: `${visible.x * 100}%`, top: `${visible.y * 100}%`, width: `${visible.w * 100}%`, height: `${visible.h * 100}%` }} transition={{ duration: arrastre.current ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
                                            className="pointer-events-none absolute rounded-[3px] shadow-[0_0_0_9999px_rgba(0,0,0,.6)] ring-1 ring-white/80" />}
                                        {encuadrando && <span className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[8px] bg-black/70 px-2.5 py-1 text-[12px] font-semibold text-white">Arrastrá sobre la imagen la zona que querés ver</span>}
                                    </div>
                                    {/* Los datos SOBRE la imagen, como van a salir: un velo en ese borde, el título y la cámara a la
                                        izquierda, la hora, la fecha y «Semana · Día» a la derecha, el hito cuando toca, y el logo en la otra punta. */}
                                    {(op.barra || hitoAhora) && <span className={cn("pointer-events-none absolute inset-x-0 h-[30%]", arriba ? "top-0 bg-gradient-to-b" : "bottom-0 bg-gradient-to-t", "from-black/65 via-black/30 to-transparent")} />}
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    {op.marca && <img src={LOGO_DE_LA_CASA} alt="" className={cn("pointer-events-none absolute left-[3%] h-[8.5%] w-auto opacity-90", arriba ? "bottom-[3%]" : "top-[3%]")} />}
                                    <div className={cn("pointer-events-none absolute inset-x-[4.5%] flex gap-4 text-white [text-shadow:0_1px_10px_rgba(0,0,0,.75)]", arriba ? "top-[4.5%] items-start" : "bottom-[4.5%] items-end")}>
                                        <div className={cn("flex min-w-0 flex-1 flex-col", arriba && "flex-col-reverse")}>
                                            <AnimatePresence>
                                                {hitoAhora && (
                                                    <motion.div key={hitoAhora.id} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} className={arriba ? "mt-[0.9em]" : "mb-[0.9em]"} style={{ fontSize: "clamp(11px, 1.9vw, 27px)" }}>
                                                        <p className="font-bold uppercase tracking-[0.28em] opacity-85" style={{ fontSize: "0.52em" }}>Hito</p>
                                                        <p className="truncate font-bold leading-tight">{hitoAhora.nombre}</p>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                            {op.barra && (<>
                                                <p className="truncate font-bold leading-tight" style={{ fontSize: "clamp(12px, 2.05vw, 29px)" }}>{tituloFinal}</p>
                                                <p className="truncate opacity-85" style={{ fontSize: "clamp(9px, 1.35vw, 19px)" }}>{queEs}</p>
                                            </>)}
                                        </div>
                                        {op.barra && (
                                            <div className="shrink-0 text-right tabular-nums">
                                                <p className="font-bold leading-none" style={{ fontSize: "clamp(15px, 3vw, 43px)" }}>{horaDe(actual.ms)}</p>
                                                <p className="mt-[0.35em] opacity-85" style={{ fontSize: "clamp(9px, 1.3vw, 18px)" }}>{[diaCorto(actual.ms), op.contador ? contador(actual.ms, inicioDia) : ""].filter(Boolean).join("     ")}</p>
                                            </div>
                                        )}
                                    </div>
                                    {/* La apertura y el cierre, como van a salir (el servidor los arma igual, con la misma letra y los mismos tiempos). */}
                                    <AnimatePresence>
                                        {fase === "apertura" && (
                                            <motion.div key="apertura" initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }} className="absolute inset-0 z-10 bg-[#0b0b0f] text-white">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <motion.img src={logoApertura} alt="" initial={{ opacity: 0, y: "8%" }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.15, ease: [0.22, 1, 0.36, 1] }} className="absolute left-1/2 top-[36%] max-h-[19%] max-w-[34%] -translate-x-1/2 -translate-y-1/2 object-contain" />
                                                <motion.p initial={{ opacity: 0, letterSpacing: "0.35em" }} animate={{ opacity: 1, letterSpacing: "0.04em" }} transition={{ duration: 1.4, delay: 0.55, ease: [0.22, 1, 0.36, 1] }} className="absolute inset-x-0 top-[60%] -translate-y-1/2 truncate px-6 text-center font-bold" style={{ fontSize: "clamp(16px, 3.4vw, 46px)" }}>{tituloFinal}</motion.p>
                                                <motion.span initial={{ scaleX: 0, opacity: 0 }} animate={{ scaleX: 1, opacity: 0.7 }} transition={{ duration: 0.7, delay: 0.9, ease: "easeOut" }} className="absolute left-1/2 top-[67%] h-px w-[18%] -translate-x-1/2 bg-white" />
                                                <motion.p initial={{ opacity: 0 }} animate={{ opacity: 0.7 }} transition={{ duration: 0.5, delay: 1.15 }} className="absolute inset-x-0 top-[72%] truncate px-6 text-center" style={{ fontSize: "clamp(10px, 1.5vw, 20px)" }}>{[op.titulo ? queEs : "", diasDelVideo].filter(Boolean).join("   ·   ")}</motion.p>
                                            </motion.div>
                                        )}
                                        {fase === "compara" && (
                                            <motion.div key="compara" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} className="absolute inset-0 z-10 overflow-hidden bg-[#0b0b0f] text-white">
                                                {mosaico ? <span className="absolute inset-0 grid place-items-center px-8 text-center text-[13px] text-white/70">Acá va el antes y después del mosaico: el primer cuadro, un barrido y el último.</span> : (<>
                                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                                    <img src={fotoDe(cuadros[n - 1].fotos[0]!.id, 1280)} alt="" className="absolute inset-0 h-full w-full object-fill" />
                                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                                    <motion.img src={fotoDe(cuadros[0].fotos[0]!.id, 1280)} alt="" initial={{ clipPath: "inset(0 0% 0 0)" }} animate={{ clipPath: "inset(0 100% 0 0)" }} transition={{ duration: 1.6, delay: 1.1, ease: "linear" }} className="absolute inset-0 h-full w-full object-fill" />
                                                </>)}
                                                <span className="pointer-events-none absolute inset-x-0 top-0 h-[26%] bg-gradient-to-b from-black/60 to-transparent" />
                                                {([["ANTES", cuadros[0].ms, 0, 1.9], ["DESPUÉS", cuadros[n - 1].ms, 1.9, 4.2]] as const).map(([rotulo, ms, t0, t1]) => (
                                                    <motion.div key={rotulo} initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ duration: t1 - t0, delay: t0, times: [0, 0.15, 0.85, 1] }} className="absolute left-[4.5%] top-[4.5%] [text-shadow:0_1px_10px_rgba(0,0,0,.75)]">
                                                        <p className="font-bold tracking-[0.2em]" style={{ fontSize: "clamp(12px, 2vw, 28px)" }}>{rotulo}</p>
                                                        <p className="opacity-85" style={{ fontSize: "clamp(9px, 1.3vw, 18px)" }}>{[diaLargo(ms), op.contador ? contador(ms, inicioDia) : ""].filter(Boolean).join("     ")}</p>
                                                    </motion.div>
                                                ))}
                                            </motion.div>
                                        )}
                                        {fase === "cierre" && (
                                            <motion.div key="cierre" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }} className="absolute inset-0 z-10 grid place-items-center bg-[#0b0b0f]">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <motion.img src={logoCierre} alt="" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.7, delay: 0.5 }} className="max-h-[14%] max-w-[24%] object-contain" />
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </div>
                            )}
                    </div>

                    {/* Los controles de la vista previa */}
                    <div className="flex shrink-0 items-center gap-3 border-t border-border bg-background px-5 py-2.5">
                        <Button size="sm" variant="ghost" aria-label="Al principio" disabled={n < 2} onClick={() => { parar(); setI(0); }}><SkipBack /></Button>
                        <Button size="sm" disabled={n < 2} onClick={() => (andando ? parar() : arrancar())} aria-label={andando ? "Pausar" : "Reproducir"}>{andando ? <Pause /> : <Play />}</Button>
                        <Button size="sm" variant="ghost" aria-label="Al final" disabled={n < 2} onClick={() => { parar(); setI(Math.max(0, n - 1)); }}><SkipForward /></Button>
                        <input type="range" min={0} max={Math.max(0, n - 1)} value={pos} onChange={(e) => { parar(); setI(Number(e.target.value)); }} disabled={n < 2} aria-label="Posición en el video" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--accion)]" />
                        <span className="w-[190px] shrink-0 truncate text-right text-[12px] tabular-nums text-muted-foreground">{fase === "apertura" ? "Apertura" : fase === "cierre" ? "Cierre" : fase === "compara" ? "Antes y después" : actual ? `${pos + 1} de ${n} · ${horaDe(actual.ms)}${multi && !mosaico ? ` · ${nombreDe(elegidas[actual.cam])}` : ""}` : "—"}</span>
                    </div>

                    {/* La línea de tiempo: un renglón por cámara, alineados por instante. Las que no van quedan apagadas, y se pueden devolver. */}
                    <div className="shrink-0 border-t border-border bg-background">
                        <div className="flex flex-wrap items-center gap-x-2 px-5 pt-2 text-[11.5px] text-muted-foreground">
                            <span className="font-semibold text-foreground">{n.toLocaleString("es-UY")} {mosaico ? "instantes" : "fotos"} en el video</span>
                            {fuera > 0 && <span>· {fuera} sacadas a mano</span>}
                            {columnas.paso > 1 && <span>· la línea muestra 1 de cada {columnas.paso} instantes ({columnas.total.toLocaleString("es-UY")} en total)</span>}
                            {meta.recortado && <span className="text-[var(--aviso-texto)]">· el rango tiene más fotos de las que se muestran</span>}
                            {puedeEditar && <span className="ml-auto">Pasá el mouse por una foto para sacarla del video</span>}
                        </div>
                        <div className="max-h-[212px] overflow-auto px-5 pb-3 pt-2 [scrollbar-width:thin]">
                            <div className="w-max space-y-1.5">
                                {/* Los hitos, sobre la columna del día en que caen. */}
                                {hitosDelVideo.length > 0 && (
                                    <div className="flex items-center gap-1.5">
                                        <span className="sticky left-0 z-[2] flex h-5 w-[124px] shrink-0 items-center bg-background text-[10.5px] font-bold uppercase tracking-[0.13em] text-muted-foreground">Hitos</span>
                                        {columnas.ms.map((ms, k) => {
                                            const h = hitosDelVideo.find((x) => { const d = diaDeFecha(x.fecha); return diaNum(ms) >= d && (k === 0 || diaNum(columnas.ms[k - 1]) < d); });
                                            return <span key={ms} className="relative h-5 w-[82px] shrink-0">{h && <span title={`${h.nombre} · ${h.fecha}`} className="absolute left-0 top-0 z-[1] flex h-5 max-w-[240px] items-center gap-1 whitespace-nowrap border-l-2 border-[var(--accion)] pl-1.5 text-[11px] font-semibold text-[var(--accion)]"><Flag size={10} className="shrink-0" /><span className="truncate">{h.nombre}</span></span>}</span>;
                                        })}
                                    </div>
                                )}
                                {porCamara.map((c, k) => (
                                    <div key={c.id} className="flex items-center gap-1.5">
                                        <span className="sticky left-0 z-[2] flex h-[46px] w-[124px] shrink-0 items-center rounded-[6px] bg-background pr-2 text-[11.5px] font-semibold leading-tight" title={nombreDe(c.id)}><span className="line-clamp-2">{nombreDe(c.id)}</span></span>
                                        {columnas.ms.map((ms) => {
                                            const f = fotoEn[k].get(ms);
                                            if (!f) return <span key={ms} className="h-[46px] w-[82px] shrink-0 rounded-[6px] border border-dashed border-border/70" title={`${horaDe(ms)}: sin foto de esta cámara`} />;
                                            const va = !f.excluida && enFranja(f), es = !!actual && (mosaico ? actual.fotos[k]?.id === f.id : actual.cam === k && actual.fotos[0]?.id === f.id);
                                            return (
                                                <div key={ms} className="group relative h-[46px] w-[82px] shrink-0">
                                                    <button type="button" disabled={!va} onClick={() => irA(k, f)} className={cn("absolute inset-0 overflow-hidden rounded-[6px] bg-muted outline-none transition-[opacity,box-shadow] duration-200", es ? "ring-2 ring-[var(--accion)]" : "ring-1 ring-border", !va && "opacity-30")}>
                                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                                        <img src={fotoDe(f.id, 160)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                                                        <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[10px] font-semibold tabular-nums text-white">{horaDe(ms)}</span>
                                                    </button>
                                                    {puedeEditar && enFranja(f) && (
                                                        <button type="button" onClick={() => excluir(c.id, f, !f.excluida)} title={f.excluida ? "Devolverla al video" : "Sacarla del video (la foto no se borra)"} aria-label={f.excluida ? "Devolver la foto al video" : "Sacar la foto del video"}
                                                            className={cn("absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/75 text-white transition-opacity duration-150 hover:bg-black", f.excluida ? "opacity-100" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100")}>
                                                            {f.excluida ? <Undo2 size={11} /> : <X size={11} />}
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Lo que se decide ── */}
                <aside className="flex min-h-0 flex-col border-l border-border bg-background">
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {camaras.length > 1 && (
                            <Grupo titulo="Cámaras" ayuda="Con más de una, el video muestra el mismo proceso desde varias perspectivas. El orden se cambia arrastrando.">
                                <ul className="space-y-1">
                                    {[...elegidas, ...camaras.map((c) => c.id).filter((id) => !elegidas.includes(id))].map((id) => {
                                        const on = elegidas.includes(id);
                                        return (
                                            <li key={id} draggable={on && multi} onDragStart={(e) => { arrastrada.current = id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", id); }} onDragOver={(e) => { if (arrastrada.current && on) e.preventDefault(); }} onDrop={(e) => { if (arrastrada.current) { e.preventDefault(); e.stopPropagation(); soltarSobre(id); } }}
                                                className={cn("flex h-9 items-center gap-2 rounded-[8px] border px-2 text-[13px] transition-colors", on ? "border-border bg-muted/40" : "border-transparent")}>
                                                <GripVertical size={14} className={cn("shrink-0 text-muted-foreground", on && multi ? "cursor-grab" : "opacity-0")} />
                                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                                    <input type="checkbox" checked={on} disabled={(on && elegidas.length === 1) || (!on && elegidas.length >= CAMARAS_MAX)} onChange={() => alternarCamara(id)} className="h-4 w-4 shrink-0 accent-[var(--accion)]" />
                                                    <span className={cn("truncate", on ? "font-semibold" : "text-muted-foreground")}>{nombreDe(id)}</span>
                                                </label>
                                                {on && multi && <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{elegidas.indexOf(id) + 1}</span>}
                                            </li>
                                        );
                                    })}
                                </ul>
                                {multi && (
                                    <div className="grid gap-1.5 pt-1" role="radiogroup" aria-label="Cómo se combinan las cámaras">
                                        {([["recorrido", "De a una, enteras", "Primero todo lo de una cámara, después todo lo de la siguiente."], ["alternado", "De a una, alternando", "El tiempo corre una sola vez y la cámara va cambiando."], ["mosaico", "Todas a la vez", "Un mosaico con todas las cámaras sincronizadas."]] as const).map(([id, rotulo, ayuda]) => (
                                            <button key={id} type="button" role="radio" aria-checked={op.disposicion === id} onClick={() => { parar(); setI(0); cambiar({ disposicion: id }); }} className={opcion(op.disposicion === id)}>
                                                <span className="block text-[13px] font-semibold">{rotulo}</span><span className="block text-[11.5px] leading-snug text-muted-foreground">{ayuda}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {alternado && (
                                    <div className="flex items-center gap-3 pt-1">
                                        <span className="shrink-0 text-[12.5px] text-muted-foreground">Cambia de cámara cada</span>
                                        <input type="range" min={1} max={15} value={Math.min(15, op.cambioSeg)} onChange={(e) => { parar(); cambiar({ cambioSeg: Number(e.target.value) }); }} aria-label="Cada cuántos segundos cambia la cámara" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--accion)]" />
                                        <span className="w-10 shrink-0 text-right text-[13px] font-bold tabular-nums">{op.cambioSeg} s</span>
                                    </div>
                                )}
                            </Grupo>
                        )}
                        <Grupo titulo="Qué días">
                            <div className="grid grid-cols-2 gap-2">
                                <label className="space-y-1"><span className="block text-[11.5px] text-muted-foreground">Desde</span><input type="date" value={desde} min={primerDia} max={hasta} onChange={(e) => { if (e.target.value) { parar(); setI(0); setDesde(e.target.value); } }} className={cn(campo, "w-full")} /></label>
                                <label className="space-y-1"><span className="block text-[11.5px] text-muted-foreground">Hasta</span><input type="date" value={hasta} min={desde} max={ultimoDia} onChange={(e) => { if (e.target.value) { parar(); setI(0); setHasta(e.target.value); } }} className={cn(campo, "w-full")} /></label>
                            </div>
                            {ultimoDia && primerDia && (
                                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-semibold text-[var(--accion)]">
                                    <button type="button" className="hover:underline" onClick={() => { setDesde(ultimoDia); setHasta(ultimoDia); }}>El último día</button>
                                    <button type="button" className="hover:underline" onClick={() => { const d = sumarDias(ultimoDia, -6); setDesde(d < primerDia ? primerDia : d); setHasta(ultimoDia); }}>Los últimos 7</button>
                                    <button type="button" className="hover:underline" onClick={() => { setDesde(primerDia); setHasta(ultimoDia); }}>Todo, desde el {new Date(`${primerDia}T12:00:00`).toLocaleDateString("es-UY", { day: "numeric", month: "short" })}</button>
                                </div>
                            )}
                            <Renglon rotulo="Sólo una franja del día" ayuda="Para saltear la noche: entran las fotos entre esas dos horas.">
                                <Switch checked={!!op.horaDesde} onCheckedChange={(v) => cambiar(v ? { horaDesde: "07:00", horaHasta: "19:00" } : { horaDesde: null, horaHasta: null })} />
                            </Renglon>
                            {op.horaDesde && op.horaHasta && (
                                <div className="grid grid-cols-2 gap-2">
                                    <input type="time" value={op.horaDesde} onChange={(e) => e.target.value && e.target.value < op.horaHasta! && cambiar({ horaDesde: e.target.value })} aria-label="Desde qué hora" className={cn(campo, "w-full")} />
                                    <input type="time" value={op.horaHasta} onChange={(e) => e.target.value && e.target.value > op.horaDesde! && cambiar({ horaHasta: e.target.value })} aria-label="Hasta qué hora" className={cn(campo, "w-full")} />
                                </div>
                            )}
                        </Grupo>
                        <Grupo titulo="Cuánto dura">
                            <div className="flex items-center gap-3">
                                <input type="range" min={3} max={180} value={Math.min(180, op.duracionSeg)} onChange={(e) => cambiar({ duracionSeg: Number(e.target.value) })} aria-label="Duración del video en segundos" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--accion)]" />
                                <span className="w-14 shrink-0 text-right text-[14px] font-bold tabular-nums">{op.duracionSeg} s</span>
                            </div>
                            <p className="text-[11.5px] leading-snug text-muted-foreground tabular-nums">
                                {n < 2 ? "Hacen falta al menos dos fotos." : <>{n.toLocaleString("es-UY")} {mosaico ? "instantes" : "fotos"} a {ritmo.toLocaleString("es-UY")} por segundo, con fundido entre una y otra. El video queda de <b className="text-foreground">{Math.round(totalSeg)} s</b>{op.apertura ? " con la apertura y el cierre" : ""}.{n / op.duracionSeg > 30 ? " Son muchas para esa duración: va a 30 por segundo y dura más." : ""}</>}
                            </p>
                        </Grupo>
                        <Grupo titulo="Título">
                            <Input value={op.titulo} maxLength={70} placeholder={timelapse.nombre} onChange={(e) => cambiar({ titulo: e.target.value })} />
                            <p className="text-[11.5px] text-muted-foreground">Sale en la apertura y en la barra. Vacío, lleva el nombre del timelapse.</p>
                        </Grupo>
                        <Grupo titulo="Qué lleva">
                            <Renglon rotulo="Datos sobre la imagen" ayuda="El título y la cámara de un lado; la hora y la fecha del otro."><Switch checked={op.barra} onCheckedChange={(v) => cambiar({ barra: v })} /></Renglon>
                            {op.barra && (<>
                                <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Dónde van los datos">
                                    {([["abajo", "Abajo"], ["arriba", "Arriba"]] as const).map(([id, rotulo]) => (
                                        <button key={id} type="button" role="radio" aria-checked={op.datosPos === id} onClick={() => cambiar({ datosPos: id })} className={cn(opcion(op.datosPos === id), "py-1.5 text-center text-[12.5px] font-semibold")}>{rotulo}</button>
                                    ))}
                                </div>
                                <p className="text-[11.5px] leading-snug text-muted-foreground">Elegí el borde donde la cámara no escribe su propio texto.</p>
                                <Renglon rotulo="Semana y día" ayuda="«Semana 3 · Día 17», contado desde el inicio del proyecto."><Switch checked={op.contador} onCheckedChange={(v) => cambiar({ contador: v })} /></Renglon>
                            </>)}
                            <Renglon rotulo="Logo" ayuda="El de OmniAccess, chico, en una esquina."><Switch checked={op.marca} onCheckedChange={(v) => cambiar({ marca: v })} /></Renglon>
                            <Renglon rotulo="Antes y después al final" ayuda={multi && !mosaico ? "Con varias cámaras de a una no aplica: la primera foto y la última son de cámaras distintas." : "La primera foto, un barrido y la última, cada una con su fecha."}><Switch checked={conComparacion} disabled={multi && !mosaico} onCheckedChange={(v) => cambiar({ comparacion: v })} /></Renglon>
                            <Renglon rotulo="Apertura y cierre animados" ayuda="Al dar play en la vista previa se ven como van a salir."><Switch checked={op.apertura} onCheckedChange={(v) => cambiar({ apertura: v })} /></Renglon>
                            {op.apertura && (<>
                                <p className="pt-1 text-[11.5px] font-semibold text-muted-foreground">Logo de la apertura</p>
                                <ElegirLogo valor={op.logoApertura} alElegir={(id) => cambiar({ logoApertura: id })} logos={logos} primero={{ rotulo: "OmniAccess", src: LOGO_DE_LA_CASA }} alSubir={puedeEditar ? () => { paraQue.current = "apertura"; elegirArchivo.current?.click(); } : undefined} alBorrar={puedeEditar ? setBorrarRecurso : undefined} />
                                <p className="pt-1 text-[11.5px] font-semibold text-muted-foreground">Logo del cierre</p>
                                <ElegirLogo valor={op.logoCierre} alElegir={(id) => cambiar({ logoCierre: id })} logos={logos} primero={{ rotulo: "El mismo de la apertura", src: null }} alSubir={puedeEditar ? () => { paraQue.current = "cierre"; elegirArchivo.current?.click(); } : undefined} />
                                <p className="text-[11.5px] leading-snug text-muted-foreground">PNG o WebP con fondo transparente. También podés soltar el archivo sobre el editor.</p>
                            </>)}
                        </Grupo>
                        <Grupo titulo="Proyecto e hitos" ayuda="Son del timelapse: valen para todos sus videos. Cada hito sale rotulado cuando el video llega a su día.">
                            <label className="flex items-center gap-2 text-[12.5px]">
                                <span className="min-w-0 flex-1 text-muted-foreground">El proyecto empezó el</span>
                                <input type="date" value={proyecto.inicio || ""} disabled={!puedeEditar} onChange={(e) => guardarProyecto({ ...proyecto, inicio: e.target.value || null })} aria-label="Inicio del proyecto" className={cn(campo, "w-[150px]")} />
                            </label>
                            {!proyecto.inicio && <p className="text-[11.5px] text-muted-foreground">Sin fecha de inicio, el «Día 1» es el de la primera foto del video.</p>}
                            {proyecto.hitos.length > 0 && (
                                <ul className="space-y-1">
                                    {proyecto.hitos.map((h) => {
                                        const enRango = hitosDelVideo.some((x) => x.id === h.id) || op.hitosFuera.includes(h.id) && cuadros.length > 0 && diaDeFecha(h.fecha) >= diaNum(cuadros[0].ms) && diaDeFecha(h.fecha) <= diaNum(cuadros[n - 1].ms);
                                        return (
                                            <li key={h.id} className="flex h-9 items-center gap-2 rounded-[8px] border border-border px-2 text-[12.5px]">
                                                <input type="checkbox" checked={!op.hitosFuera.includes(h.id)} disabled={!enRango} onChange={(e) => cambiar({ hitosFuera: e.target.checked ? op.hitosFuera.filter((x) => x !== h.id) : [...op.hitosFuera, h.id] })} title={enRango ? "Que salga en este video" : "Su fecha no cae dentro de los días de este video"} aria-label={`Mostrar el hito ${h.nombre} en este video`} className="h-4 w-4 shrink-0 accent-[var(--accion)]" />
                                                <span className={cn("min-w-0 flex-1 truncate font-semibold", !enRango && "text-muted-foreground")}>{h.nombre}</span>
                                                <span className="shrink-0 tabular-nums text-muted-foreground">{new Date(`${h.fecha}T12:00:00`).toLocaleDateString("es-UY", { day: "numeric", month: "short" })}</span>
                                                {puedeEditar && <button type="button" onClick={() => guardarProyecto({ ...proyecto, hitos: proyecto.hitos.filter((x) => x.id !== h.id) })} title="Quitar este hito del timelapse" aria-label={`Quitar el hito ${h.nombre}`} className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><X size={12} /></button>}
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                            {puedeEditar && (
                                <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); const nombre = nuevoHito.nombre.trim(); if (!nombre || !nuevoHito.fecha) return; void guardarProyecto({ ...proyecto, hitos: [...proyecto.hitos, { id: `h${Date.now().toString(36)}`, fecha: nuevoHito.fecha, nombre }] }); setNuevoHito((p) => ({ ...p, nombre: "" })); }}>
                                    <input type="date" value={nuevoHito.fecha} onChange={(e) => setNuevoHito((p) => ({ ...p, fecha: e.target.value }))} aria-label="Fecha del hito" className={cn(campo, "w-[132px] shrink-0 px-1.5")} />
                                    <Input value={nuevoHito.nombre} maxLength={60} placeholder="Hormigonado, techo…" onChange={(e) => setNuevoHito((p) => ({ ...p, nombre: e.target.value }))} className="h-9 min-w-0 flex-1" />
                                    <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0" disabled={!nuevoHito.nombre.trim() || !nuevoHito.fecha} aria-label="Agregar el hito"><Plus /></Button>
                                </form>
                            )}
                        </Grupo>
                        <Grupo titulo="Audio" ayuda="Una pista que acompaña al video. Si es más corta que el video, se repite; entra y sale suave.">
                            <div className="flex gap-2">
                                <select value={audioElegido?.id || ""} onChange={(e) => { parar(); cambiar({ audio: e.target.value ? { id: e.target.value, volumen: op.audio?.volumen ?? 0.8, desdeSeg: 0 } : null }); }} aria-label="Audio del video" className={cn(campo, "min-w-0 flex-1")}>
                                    <option value="">Sin audio</option>
                                    {audios.map((a) => <option key={a.id} value={a.id}>{a.nombre} · {peso(a.bytes)}</option>)}
                                </select>
                                {puedeEditar && <Button size="sm" variant="outline" className="h-9" onClick={() => { paraQue.current = "audio"; elegirArchivo.current?.click(); }}><Upload /> Subir</Button>}
                            </div>
                            {audioElegido && (<>
                                <div className="flex items-center gap-3">
                                    <Music size={14} className="shrink-0 text-muted-foreground" />
                                    <input type="range" min={0} max={100} value={Math.round(audioElegido.volumen * 100)} onChange={(e) => cambiar({ audio: { ...audioElegido, volumen: Number(e.target.value) / 100 } })} aria-label="Volumen del audio" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--accion)]" />
                                    <span className="w-12 shrink-0 text-right text-[12.5px] font-semibold tabular-nums">{Math.round(audioElegido.volumen * 100)} %</span>
                                </div>
                                <div className="flex items-center gap-2 text-[12.5px]">
                                    <span className="min-w-0 flex-1 text-muted-foreground">La pista arranca en el segundo</span>
                                    <input type="number" min={0} max={3600} value={audioElegido.desdeSeg} onChange={(e) => cambiar({ audio: { ...audioElegido, desdeSeg: acotar(Math.round(Number(e.target.value) || 0), 0, 3600) } })} aria-label="Desde qué segundo de la pista" className={cn(campo, "w-20 text-right")} />
                                    {puedeEditar && <Button size="sm" variant="ghost" title="Borrar este audio de los subidos" onClick={() => { const r = audios.find((a) => a.id === audioElegido.id); if (r) setBorrarRecurso(r); }}><Trash2 /></Button>}
                                </div>
                                <p className="text-[11.5px] text-muted-foreground">Dale play a la vista previa para escucharlo con las fotos.</p>
                            </>)}
                        </Grupo>
                        <Grupo titulo="Formato y encuadre">
                            <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Formato">
                                {FORMATOS.map((f) => {
                                    const on = op.formato === f.id, r = f.razon ?? razonImagen;
                                    return (
                                        <button key={f.id} type="button" role="radio" aria-checked={on} title={f.ayuda} onClick={() => cambiar({ formato: f.id })}
                                            className={cn("flex h-[62px] flex-col items-center justify-center gap-1.5 rounded-[9px] border text-[11.5px] font-semibold transition-colors", on ? "border-[var(--accion)] bg-[var(--accion)]/[0.06] text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                                            <span className={cn("rounded-[2px] border-[1.5px]", on ? "border-[var(--accion)]" : "border-current")} style={r >= 1 ? { width: 26, height: 26 / r } : { height: 24, width: 24 * r }} />
                                            {f.rotulo}
                                        </button>
                                    );
                                })}
                            </div>
                            {mosaico ? <p className="text-[11.5px] text-muted-foreground">En un mosaico no hay encuadre: se ve cada cámara entera en su casilla.</p> : (
                                <div className="flex items-center gap-2 pt-1">
                                    <Button size="sm" variant={encuadrando ? "default" : "outline"} disabled={!actual} onClick={() => { parar(); setEncuadrando((v) => !v); }}><Crop /> {op.recorte ? "Volver a encuadrar" : "Encuadrar una zona"}</Button>
                                    {op.recorte && <Button size="sm" variant="ghost" onClick={() => cambiar({ recorte: null })}><RotateCcw /> Imagen completa</Button>}
                                </div>
                            )}
                        </Grupo>
                        <Grupo titulo="Calidad">
                            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Calidad">
                                {([["original", "La de la cámara", "Hasta 4K. Tarda más en armarse."], ["1080", "Full HD", "Más liviano y más rápido."]] as const).map(([id, rotulo, ayuda]) => (
                                    <button key={id} type="button" role="radio" aria-checked={op.calidad === id} onClick={() => cambiar({ calidad: id })} className={opcion(op.calidad === id)}>
                                        <span className="block text-[13px] font-semibold">{rotulo}</span><span className="block text-[11.5px] leading-snug text-muted-foreground">{ayuda}</span>
                                    </button>
                                ))}
                            </div>
                            {salida && <p className="text-[11.5px] text-muted-foreground tabular-nums">El video sale de <b className="text-foreground">{salida.w} × {salida.h}</b>{!mosaico && dims && dims.w < 1000 ? ". Estas fotos son del flujo secundario de la cámara: el principal no llegó cuando se sacaron." : "."}</p>}
                        </Grupo>
                    </div>
                    <div className="shrink-0 space-y-2 border-t border-border px-5 py-3.5">
                        {puedeEditar ? (
                            <Button className="w-full" disabled={pidiendo || n < 2 || subiendo > 0} onClick={pedir}>{pidiendo ? <Girando size={15} /> : <Film />} Armar el video</Button>
                        ) : <p className="text-[12px] text-muted-foreground">Para armar videos hace falta el permiso «Editar timelapses».</p>}
                        <p className="text-[11.5px] leading-snug text-muted-foreground">Lo arma el servidor, de a uno y sin apuro para no frenar la recepción de eventos. El avance se ve en la lista de videos.</p>
                    </div>
                </aside>
            </div>

            {/* Soltar un archivo encima: un audio o un logo se suben solos. */}
            <AnimatePresence>
                {soltando && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} onDragLeave={() => setSoltando(false)} className="absolute inset-0 z-20 grid place-items-center bg-background/85 backdrop-blur-sm">
                        <div className="pointer-events-none rounded-[18px] border-2 border-dashed border-[var(--accion)] px-12 py-10 text-center">
                            <Upload size={26} className="mx-auto text-[var(--accion)]" />
                            <p className="mt-3 text-[15px] font-bold">Soltá acá el archivo</p>
                            <p className="mt-1 text-[12.5px] text-muted-foreground">Un audio (mp3, m4a, wav, ogg) queda como pista del video.<br />Un PNG o WebP transparente queda como logo de la apertura.</p>
                        </div>
                    </motion.div>
                )}
                {borrarRecurso && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="absolute inset-0 z-30 grid place-items-center bg-background/70 backdrop-blur-sm" onClick={() => setBorrarRecurso(null)}>
                        <div className="w-[min(420px,90vw)] rounded-[14px] border border-border bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label="Borrar archivo subido">
                            <p className="text-[14px] font-bold">¿Borrar «{borrarRecurso.nombre}»?</p>
                            <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">Se borra para siempre de los {borrarRecurso.tipo === "AUDIO" ? "audios" : "logos"} subidos. Los videos ya armados no cambian.</p>
                            <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" size="sm" onClick={() => setBorrarRecurso(null)}>No</Button><Button variant="outline" size="sm" className="tono-mal" onClick={() => quitarRecurso(borrarRecurso)}>Sí, borrar</Button></div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
