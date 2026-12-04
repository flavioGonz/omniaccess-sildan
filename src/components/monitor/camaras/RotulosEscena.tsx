"use client";
/**
 * Los rótulos de texto sobre la escena, y la herramienta para escribirlos (4/12, Nico: «un tool para
 * escribir textos, dejarlos sobre la escena, agrandar su tamaño o achicarlos, poder redimensionarlo
 * para acostarlo y escribir el nombre de la calle. Premium. Y poder mostrarlo o no con los filtros»).
 *
 * Mirando, son sólo texto sobre el video: no se pueden tocar y se prenden y apagan desde el menú de
 * capas («Rótulos de la escena»). Editando:
 *  · tocar la escena escribe un rótulo nuevo ahí;
 *  · tocar uno lo elige: se arrastra para moverlo, la manija de la esquina lo agranda o lo achica, y
 *    la de arriba lo gira (se pega sola a derecho, a 45° y a acostado);
 *  · doble toque, o Enter, cambia el texto. Suprimir lo borra. Las flechas lo corren de a poco.
 * Cada cambio se guarda solo, para todos los que miren esta cámara (actions/rotulos-escena).
 *
 * Todo va en fracciones del cuadro del video (lib/rotulos-escena): `cuadro` es dónde cae ese cuadro
 * en la pantalla, igual que para los enlaces del seguimiento visual.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Minus, Pencil, Plus, RotateCcw, RotateCw, Trash2, Type } from "lucide-react";
import { cn } from "@/lib/utils";
import { guardarRotulosEscena } from "@/app/actions/rotulos-escena";
import { giroConIman, giroNormal, tamValido, ROTULOS_MAX, TAM_DEFECTO, TEXTO_MAX, type RotuloEscena } from "@/lib/rotulos-escena";

type Rect = { left: number; top: number; width: number; height: number };
/** Lo que se está haciendo con el puntero apretado sobre un rótulo. */
type Gesto =
    | { tipo: "mover"; id: string; dx: number; dy: number }
    | { tipo: "tam"; id: string; d0: number; tam0: number }
    | { tipo: "giro"; id: string };

/** La letra nunca se dibuja más chica que esto, aunque el cuadro sea una ventanita. */
const LETRA_MIN_PX = 9;
/** Cuánto se espera sin cambios antes de guardar: un arrastre son muchos cambios seguidos. */
const GUARDAR_A_LOS_MS = 350;
/** Los botones de la barra: cuánto agrandan o achican, cuánto giran, y cuánto corre una flecha. */
const PASO_TAM = 1.15, PASO_GIRO = 15, PASO_FLECHA = 0.004;

const nuevoId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function RotulosEscena({ idCanal, cuadro, rotulos: guardados, editando, alGuardado, alTerminar }: {
    idCanal: string;
    /** Dónde está el cuadro del video en la pantalla (contain). Sin él no hay dónde dibujar. */
    cuadro: Rect | null;
    rotulos: RotuloEscena[];
    editando: boolean;
    alGuardado?: (rotulos: RotuloEscena[]) => void;
    /** «Listo»: salir de la herramienta. */
    alTerminar?: () => void;
}) {
    // Editando se trabaja sobre una copia; mirando vale lo guardado. (Quien lo monta cambia la `key` al
    // entrar y salir de la edición, así la copia siempre arranca de lo último guardado.)
    const [lista, ponerLista] = useState<RotuloEscena[]>(guardados);
    const [elegido, setElegido] = useState<string | null>(null);
    const [escribiendo, setEscribiendo] = useState<string | null>(null);
    const [borrador, setBorrador] = useState("");
    const [estado, setEstado] = useState<"" | "guardando" | "error">("");
    // La lista también en una referencia, al día en el mismo momento en que se cambia: un arrastre lee y
    // escribe varias veces entre un dibujo y el siguiente, y al soltar se guarda lo último de verdad.
    const listaRef = useRef(guardados);
    const setLista = useCallback((n: RotuloEscena[]) => { listaRef.current = n; ponerLista(n); }, []);
    const gesto = useRef<Gesto | null>(null);
    const cuadroRef = useRef(cuadro), avisarGuardado = useRef(alGuardado), terminar = useRef(alTerminar);
    useEffect(() => { cuadroRef.current = cuadro; avisarGuardado.current = alGuardado; terminar.current = alTerminar; });

    /* Guardar: se espera a que el arrastre termine de moverse, y si la herramienta se cierra con algo
       pendiente, se manda igual (sin esto, el último cambio antes de «Listo» se perdía). */
    const pendiente = useRef<{ t: ReturnType<typeof setTimeout>; n: RotuloEscena[] } | null>(null);
    const mandar = useCallback(async (n: RotuloEscena[]) => {
        setEstado("guardando");
        const r = await guardarRotulosEscena(idCanal, n).catch(() => null);
        if (r?.ok) { setEstado(""); avisarGuardado.current?.(r.rotulos); } else setEstado("error");
    }, [idCanal]);
    const guardar = useCallback((n: RotuloEscena[]) => {
        setLista(n);
        if (pendiente.current) clearTimeout(pendiente.current.t);
        pendiente.current = { n, t: setTimeout(() => { pendiente.current = null; void mandar(n); }, GUARDAR_A_LOS_MS) };
    }, [mandar, setLista]);
    useEffect(() => () => {
        const p = pendiente.current; if (!p) return;
        clearTimeout(p.t); pendiente.current = null;
        void guardarRotulosEscena(idCanal, p.n).then((r) => { if (r?.ok) avisarGuardado.current?.(r.rotulos); }).catch(() => { });
    }, [idCanal]);

    const cambiar = useCallback((id: string, c: Partial<RotuloEscena>, yGuardar = true) => {
        const n = listaRef.current.map((r) => (r.id === id ? { ...r, ...c } : r));
        if (yGuardar) guardar(n); else setLista(n);
    }, [guardar, setLista]);
    const borrar = useCallback((id: string) => { setElegido(null); setEscribiendo(null); guardar(listaRef.current.filter((r) => r.id !== id)); }, [guardar]);

    /** Cerrar la escritura: con texto se guarda; vacío, el rótulo se va (uno nuevo sin texto no existió nunca). */
    const terminarDeEscribir = useCallback((aceptar: boolean) => {
        const id = escribiendo; if (!id) return;
        setEscribiendo(null);
        const actual = listaRef.current.find((r) => r.id === id);
        const texto = (aceptar ? borrador : actual?.texto || "").replace(/\s+/g, " ").trim();
        if (!texto) { borrar(id); return; }
        if (texto !== actual?.texto) cambiar(id, { texto });
    }, [escribiendo, borrador, borrar, cambiar]);
    const escribir = (r: RotuloEscena) => { setElegido(r.id); setBorrador(r.texto); setEscribiendo(r.id); };

    // El puntero apretado sobre un rótulo: se sigue desde la ventana, para que no se suelte al salir de la letra.
    const centroDe = (r: RotuloEscena) => { const q = cuadroRef.current!; return { x: q.left + r.x * q.width, y: q.top + r.y * q.height }; };
    const empezar = (e: React.PointerEvent, r: RotuloEscena, tipo: Gesto["tipo"]) => {
        if (!cuadroRef.current || e.button > 0) return;
        e.preventDefault(); e.stopPropagation();
        setElegido(r.id);
        const c = centroDe(r);
        gesto.current = tipo === "mover" ? { tipo, id: r.id, dx: e.clientX - c.x, dy: e.clientY - c.y }
            : tipo === "tam" ? { tipo, id: r.id, d0: Math.max(8, Math.hypot(e.clientX - c.x, e.clientY - c.y)), tam0: r.tam }
                : { tipo, id: r.id };
        const mover = (ev: PointerEvent) => {
            const g = gesto.current, q = cuadroRef.current; if (!g || !q) return;
            const act = listaRef.current.find((x) => x.id === g.id); if (!act) return;
            const cc = centroDe(act);
            if (g.tipo === "mover") cambiar(g.id, { x: Math.max(0, Math.min(1, (ev.clientX - g.dx - q.left) / q.width)), y: Math.max(0, Math.min(1, (ev.clientY - g.dy - q.top) / q.height)) }, false);
            else if (g.tipo === "tam") cambiar(g.id, { tam: tamValido(g.tam0 * (Math.hypot(ev.clientX - cc.x, ev.clientY - cc.y) / g.d0)) }, false);
            // La manija de giro está arriba del rótulo: con el rótulo derecho, apunta a −90°.
            else cambiar(g.id, { giro: giroConIman((Math.atan2(ev.clientY - cc.y, ev.clientX - cc.x) * 180) / Math.PI + 90) }, false);
        };
        const soltar = () => {
            window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); window.removeEventListener("pointercancel", soltar);
            if (gesto.current) { gesto.current = null; guardar(listaRef.current); }
        };
        window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar); window.addEventListener("pointercancel", soltar);
    };

    // El teclado, mientras se edita y no se está escribiendo. En la fase de captura y sin dejarlo seguir:
    // debajo está el visor, donde Escape cierra la cámara y las flechas pasan a la siguiente.
    useEffect(() => {
        if (!editando) return;
        const tecla = (e: KeyboardEvent) => {
            if (escribiendo) return;                                   // el campo de texto atiende lo suyo
            const r = listaRef.current.find((x) => x.id === elegido);
            const flecha = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
            if (e.key === "Escape") { if (elegido) setElegido(null); else terminar.current?.(); }
            else if (r && (e.key === "Delete" || e.key === "Backspace")) borrar(r.id);
            else if (r && e.key === "Enter") { setBorrador(r.texto); setEscribiendo(r.id); }
            else if (r && flecha) cambiar(r.id, { x: Math.max(0, Math.min(1, r.x + flecha[0] * PASO_FLECHA)), y: Math.max(0, Math.min(1, r.y + flecha[1] * PASO_FLECHA)) });
            else if (flecha) { /* sin nada elegido, las flechas no cambian de cámara a mitad de la edición */ }
            else return;
            e.preventDefault(); e.stopPropagation();
        };
        window.addEventListener("keydown", tecla, true);
        return () => window.removeEventListener("keydown", tecla, true);
    }, [editando, elegido, escribiendo, borrar, cambiar]);

    if (!cuadro) return null;
    const mostrados = editando ? lista : guardados;
    if (!editando && !mostrados.length) return null;
    const sel = editando ? lista.find((r) => r.id === elegido) || null : null;
    const lleno = lista.length >= ROTULOS_MAX;

    /** Tocar la escena: si había algo elegido se suelta; si no, se escribe un rótulo nuevo ahí. */
    const tocarEscena = (e: React.PointerEvent) => {
        if (e.button > 0) return;
        e.stopPropagation();
        if (escribiendo) return;                                       // el campo pierde el foco y se cierra solo
        if (elegido) { setElegido(null); return; }
        if (lleno) return;
        const x = (e.clientX - cuadro.left) / cuadro.width, y = (e.clientY - cuadro.top) / cuadro.height;
        if (x < 0 || x > 1 || y < 0 || y > 1) return;                  // las franjas negras no son la escena
        const r: RotuloEscena = { id: nuevoId(), texto: "", x, y, tam: TAM_DEFECTO, giro: 0 };
        e.preventDefault();
        setLista([...lista, r]); setElegido(r.id); setBorrador(""); setEscribiendo(r.id);
    };
    const frenar = (e: React.SyntheticEvent) => e.stopPropagation();

    return (
        <div className={cn("absolute inset-0", editando ? "pointer-events-auto cursor-text" : "pointer-events-none")} data-rotulos-escena={mostrados.length}
            onPointerDown={editando ? tocarEscena : undefined} onClick={editando ? frenar : undefined} onDoubleClick={editando ? frenar : undefined}>
            {mostrados.map((r) => {
                const letra = Math.max(LETRA_MIN_PX, r.tam * cuadro.height);
                const este = sel?.id === r.id, tipeando = escribiendo === r.id;
                return (
                    <div key={r.id} data-rotulo={r.id}
                        className={cn("rotulo-escena absolute whitespace-nowrap font-bold leading-none text-white select-none", editando && "cursor-move touch-none", editando && !este && "hover:outline hover:outline-1 hover:outline-dashed hover:outline-white/60 hover:outline-offset-[6px]")}
                        style={{ left: cuadro.left + r.x * cuadro.width, top: cuadro.top + r.y * cuadro.height, fontSize: letra, transform: `translate(-50%, -50%) rotate(${r.giro}deg)` }}
                        onPointerDown={editando && !tipeando ? (e) => empezar(e, r, "mover") : editando ? frenar : undefined}
                        onDoubleClick={editando ? (e) => { e.stopPropagation(); escribir(r); } : undefined}>
                        {tipeando ? (
                            <input autoFocus value={borrador} maxLength={TEXTO_MAX} size={Math.max(6, borrador.length + 1)} placeholder="Escribí…" aria-label="Texto del rótulo"
                                onChange={(e) => setBorrador(e.target.value)} onBlur={() => terminarDeEscribir(true)}
                                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); terminarDeEscribir(true); } else if (e.key === "Escape") { e.preventDefault(); terminarDeEscribir(false); } }}
                                className="rotulo-escena bg-transparent text-center font-bold leading-none text-white caret-[var(--accion-en-oscuro)] outline-none placeholder:text-white/45"
                                style={{ fontSize: "inherit", font: "inherit" }} />
                        ) : r.texto}
                        {este && !tipeando && (<>
                            {/* El marco y las dos manijas: giran con el rótulo, y miden lo mismo sea cual sea el tamaño de la letra. */}
                            <span aria-hidden className="pointer-events-none absolute -inset-x-[10px] -inset-y-[7px] rounded-[6px] border border-dashed border-white/85" />
                            <span aria-hidden className="pointer-events-none absolute left-1/2 bottom-full mb-[7px] h-[20px] w-px -translate-x-1/2 bg-white/85" />
                            <button type="button" aria-label="Girar el rótulo" title="Arrastrar para girar"
                                onPointerDown={(e) => empezar(e, r, "giro")}
                                className="absolute left-1/2 bottom-full mb-[20px] grid h-7 w-7 -translate-x-1/2 cursor-grab place-items-center rounded-full touch-none active:cursor-grabbing">
                                <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-white text-black ring-2 ring-[var(--accion-en-oscuro)]"><RotateCw size={11} strokeWidth={2.6} /></span>
                            </button>
                            <button type="button" aria-label="Cambiar el tamaño del rótulo" title="Arrastrar para agrandar o achicar"
                                onPointerDown={(e) => empezar(e, r, "tam")}
                                className="absolute left-full top-full grid h-7 w-7 -translate-x-[4px] -translate-y-[7px] cursor-nwse-resize place-items-center touch-none">
                                <span className="h-[13px] w-[13px] rounded-[3px] bg-white ring-2 ring-[var(--accion-en-oscuro)]" />
                            </button>
                        </>)}
                    </div>
                );
            })}

            {editando && (
                <div role="toolbar" aria-label="Rótulos de la escena" data-barra-rotulos onPointerDown={frenar}
                    className="visor-panel absolute bottom-6 left-1/2 flex h-12 -translate-x-1/2 cursor-default items-center gap-1 rounded-full pl-4 pr-1.5 text-white">
                    <Type size={16} className="shrink-0 text-[var(--accion-en-oscuro)]" />
                    <span className="mx-1.5 max-w-[240px] truncate text-[13px] font-semibold">
                        {sel ? sel.texto || "Rótulo nuevo" : lleno ? `Ya hay ${ROTULOS_MAX} rótulos en esta escena` : lista.length ? "Tocá un rótulo, o la escena para escribir otro" : "Tocá la escena para escribir"}
                    </span>
                    {sel && (<>
                        <span className="mx-1 h-5 w-px bg-white/15" />
                        <BotonBarra titulo="Achicar" onClick={() => cambiar(sel.id, { tam: tamValido(sel.tam / PASO_TAM) })}><Minus size={16} /></BotonBarra>
                        <span className="w-[42px] text-center text-[12px] font-semibold tabular-nums text-white/75" title="Altura de la letra, en porcentaje del alto del cuadro">{(sel.tam * 100).toLocaleString("es-UY", { maximumFractionDigits: 1 })} %</span>
                        <BotonBarra titulo="Agrandar" onClick={() => cambiar(sel.id, { tam: tamValido(sel.tam * PASO_TAM) })}><Plus size={16} /></BotonBarra>
                        <span className="mx-1 h-5 w-px bg-white/15" />
                        <BotonBarra titulo={`Girar ${PASO_GIRO}° a la izquierda`} onClick={() => cambiar(sel.id, { giro: giroNormal(Math.round((sel.giro - PASO_GIRO) / PASO_GIRO) * PASO_GIRO) })}><RotateCcw size={16} /></BotonBarra>
                        <button type="button" title="Dejarlo derecho" onClick={() => cambiar(sel.id, { giro: 0 })} className="h-9 w-[46px] rounded-full text-center text-[12px] font-semibold tabular-nums text-white/75 hover:bg-white/15 hover:text-white">{Math.round(sel.giro)}°</button>
                        <BotonBarra titulo={`Girar ${PASO_GIRO}° a la derecha`} onClick={() => cambiar(sel.id, { giro: giroNormal(Math.round((sel.giro + PASO_GIRO) / PASO_GIRO) * PASO_GIRO) })}><RotateCw size={16} /></BotonBarra>
                        <span className="mx-1 h-5 w-px bg-white/15" />
                        <BotonBarra titulo="Cambiar el texto  ( Enter )" onClick={() => escribir(sel)}><Pencil size={15} /></BotonBarra>
                        <BotonBarra titulo="Borrar el rótulo  ( Supr )" onClick={() => borrar(sel.id)} peligro><Trash2 size={15} /></BotonBarra>
                    </>)}
                    {estado && <span className={cn("ml-1 text-[12px] font-semibold", estado === "error" ? "text-[var(--aviso)]" : "text-white/55")} role="status">{estado === "error" ? "No se pudo guardar" : "Guardando…"}</span>}
                    <span className="mx-1 h-5 w-px bg-white/15" />
                    <button type="button" onClick={() => alTerminar?.()} className="flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-semibold text-black hover:bg-white/90"><Check size={15} strokeWidth={2.6} /> Listo</button>
                </div>
            )}
        </div>
    );
}

function BotonBarra({ children, titulo, onClick, peligro }: { children: React.ReactNode; titulo: string; onClick: () => void; peligro?: boolean }) {
    return <button type="button" title={titulo} aria-label={titulo} onClick={onClick} className={cn("grid h-9 w-9 place-items-center rounded-full text-white/85 hover:text-white", peligro ? "hover:bg-[var(--mal)]" : "hover:bg-white/15")}>{children}</button>;
}
