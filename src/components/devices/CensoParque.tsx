"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyRound, Hash, Shapes, ClipboardCheck, RefreshCw, ArrowRight, TriangleAlert, PenLine, Check, Info, KeySquare, Download, FileText, Sheet } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { cn } from "@/lib/utils";
import { sileo as toast } from "sileo";
import { TEXTO_CLAVE, analiticasTxt, pideAtencion, resumenDeClaves, tieneAnalitica, type EstadoClave, type Leido } from "@/lib/censo-equipo";
import { MODOS_INTRUSION, type ModoIntrusion } from "@/lib/modo-camara";
import { NUMERO_MAX_EQUIPO } from "@/lib/numero-equipo";

/**
 * El censo del parque (3/12). Nico: «debemos aprontar, catalogar etc. todo el parque que tenemos
 * actualmente heredado de otro proveedor. Tenemos que asegurarnos las claves de todo, ya que
 * OmniAccess será nuestro inventario de dispositivos».
 *
 * Un cajón para dejar el parque en orden antes de entregarlo, con tres trabajos que salen de la
 * misma pregunta a cada equipo (lib/censo-equipo):
 *  · Las claves — qué equipos aceptan la clave guardada y cuáles hay que corregir.
 *  · El número — el de inventario contra el «N.º de dispositivo» que el equipo tiene cargado, y
 *    escribirlo en los que no coinciden.
 *  · Catalogar — las cámaras con alguna analítica prendida, de las que son sólo video.
 *
 * «Revisar» sólo lee, y le hace a cada equipo un único intento con clave. Lo que escribe en los
 * equipos (el número) y lo que cambia cómo se catalogan piden una confirmación aparte, dicen antes
 * cuántos equipos tocan, y quedan en Auditoría. Todo pide «Editar dispositivos»: a quien sólo mira,
 * Dispositivos no le muestra el botón que abre esto.
 */
type Fila = {
    id: string; numero: number | null; nombre: string; tipo: string; grupo: string; marca: string; modelo: string | null; ip: string;
    modo: string | null; tieneClave: boolean; estado: EstadoClave | null; vistoEl: string | null; leido: Leido | null;
    propuesta: { modo: ModoIntrusion; por: string; revisar?: boolean } | null; numeroEscribible: boolean;
};

const CHIP: Record<string, string> = { bien: "chip-bien", mal: "chip-mal", aviso: "chip-aviso", quieto: "chip-quieto" };
const haceCuanto = (iso: string | null) => {
    if (!iso) return "";
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 1 ? "recién" : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
};
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function CensoParque({ abierto, alCerrar, alCambiar }: { abierto: boolean; alCerrar: () => void; alCambiar: () => void }) {
    const [filas, setFilas] = useState<Fila[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [porTanda, setPorTanda] = useState(8);
    const [porTandaClaves, setPorTandaClaves] = useState(3);
    const [clavesParque, setClavesParque] = useState(0);
    const [clavesExtra, setClavesExtra] = useState("");
    const [verExtra, setVerExtra] = useState(false);
    const [avance, setAvance] = useState<{ hechos: number; total: number; que: "revisar" | "numero" | "claves" } | null>(null);
    const [probando, setProbando] = useState<string | null>(null);
    const [confirma, setConfirma] = useState<null | "numero" | "catalogar" | "claves">(null);
    const [guardando, setGuardando] = useState(false);
    const [bajando, setBajando] = useState(false);
    const [fallos, setFallos] = useState<{ nombre: string; error: string }[]>([]);
    const cortar = useRef(false);

    const traer = useCallback(async () => {
        setError(null);
        try {
            const r = await fetch("/api/devices/censo", { cache: "no-store" });
            const j = await r.json().catch(() => null);
            if (!r.ok || !j?.ok) { setError(j?.error || `El servidor contestó ${r.status}.`); return; }
            setFilas(j.equipos); setPorTanda(j.porTanda || 8); setPorTandaClaves(j.porTandaClaves || 3); setClavesParque(j.clavesParque || 0);
        } catch { setError("Sin conexión con el servidor."); }
    }, []);
    useEffect(() => { if (!abierto) return; const t = setTimeout(traer, 0); return () => clearTimeout(t); }, [abierto, traer]);

    const mezclar = (nuevas: Fila[]) => setFilas((f) => (f ? f.map((x) => nuevas.find((n) => n.id === x.id) || x) : f));
    const ocupado = !!avance || guardando || !!probando || bajando;
    const clavesCargadas = clavesExtra.split("\n").map((x) => x.replace(/\s+$/, "")).filter(Boolean);

    /** Les pregunta a todos, de a tandas, mostrando el avance. Se puede cortar: lo ya revisado queda. */
    const revisarTodo = async () => {
        if (!filas) return;
        cortar.current = false; setFallos([]);
        const ids = filas.map((f) => f.id);
        setAvance({ hechos: 0, total: ids.length, que: "revisar" });
        try {
            for (let i = 0; i < ids.length && !cortar.current; i += porTanda) {
                const r = await fetch("/api/devices/censo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids.slice(i, i + porTanda) }) });
                const j = await r.json().catch(() => null);
                if (!r.ok || !j?.ok) { toast.error({ title: "El censo se cortó", description: j?.error || `El servidor contestó ${r.status}.` }); break; }
                mezclar(j.equipos);
                setAvance({ hechos: Math.min(i + porTanda, ids.length), total: ids.length, que: "revisar" });
            }
        } catch { toast.error({ title: "El censo se cortó", description: "Sin conexión con el servidor." }); }
        finally { setAvance(null); alCambiar(); }
    };

    /** Uno solo, aunque haya rechazado hace poco: para cuando se le acaba de corregir la clave. */
    const probarUno = async (f: Fila) => {
        setProbando(f.id);
        try {
            const r = await fetch("/api/devices/censo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [f.id], forzar: true }) });
            const j = await r.json().catch(() => null);
            if (!r.ok || !j?.ok) { toast.error({ title: "No se pudo probar", description: j?.error || `El servidor contestó ${r.status}.` }); return; }
            mezclar(j.equipos);
            const e = j.equipos[0]?.estado as EstadoClave | undefined;
            if (e === "ok") toast.success({ title: f.nombre, description: "Acepta la clave." }); else if (e) toast.error({ title: f.nombre, description: TEXTO_CLAVE[e].rotulo });
        } catch { toast.error({ title: "No se pudo probar", description: "Sin conexión con el servidor." }); }
        finally { setProbando(null); }
    };

    /**
     * Prueba, en los equipos que rechazan la clave, las que ya usa el parque (más las cargadas acá).
     * De a tandas chicas: cada equipo recibe varios intentos y el servidor para antes de bloquearlo.
     */
    const probarClaves = async () => {
        setConfirma(null); cortar.current = false; setFallos([]);
        const ids = rechazan.map((f) => f.id);
        setAvance({ hechos: 0, total: ids.length, que: "claves" });
        let recuperadas = 0;
        try {
            for (let i = 0; i < ids.length && !cortar.current; i += porTandaClaves) {
                const r = await fetch("/api/devices/censo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion: "probar-claves", ids: ids.slice(i, i + porTandaClaves), claves: clavesCargadas }) });
                const j = await r.json().catch(() => null);
                if (!r.ok || !j?.ok) { toast.error({ title: "Se cortó", description: j?.error || `El servidor contestó ${r.status}.` }); break; }
                mezclar(j.equipos); recuperadas += j.recuperadas || 0;
                setAvance({ hechos: Math.min(i + porTandaClaves, ids.length), total: ids.length, que: "claves" });
            }
            if (recuperadas) toast.success({ title: `Se recuperó la clave de ${plural(recuperadas, "equipo", "equipos")}`, description: "Quedó guardada en su ficha." });
            else if (!cortar.current) toast.info({ title: "Ninguna clave entró", description: "En los que rechazan no sirvió ninguna de las claves probadas." });
        } catch { toast.error({ title: "Se cortó", description: "Sin conexión con el servidor." }); }
        finally { setAvance(null); alCambiar(); }
    };

    /** Baja el reporte del censo (PDF o Excel): sólo el estado de clave, el número y las analíticas. Sin claves. */
    const bajarCenso = async (formato: "pdf" | "xlsx") => {
        setBajando(true);
        try {
            const r = await fetch("/api/devices/exportar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ formato, salud: false, secciones: ["censo"] }) });
            if (!r.ok) { const j = await r.json().catch(() => null); toast.error({ title: "No se pudo exportar", description: j?.error || `El servidor contestó ${r.status}` }); return; }
            const blob = await r.blob();
            const nombre = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "")?.[1] || `censo.${formato}`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a"); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            toast.success({ title: "Listo", description: nombre });
        } catch { toast.error({ title: "No se pudo exportar", description: "Sin conexión con el servidor." }); }
        finally { setBajando(false); }
    };

    const cuenta = useMemo(() => resumenDeClaves((filas || []).map((f) => f.estado)), [filas]);
    const paraAtender = useMemo(() => (filas || []).filter((f) => pideAtencion(f.estado)), [filas]);
    const rechazan = useMemo(() => (filas || []).filter((f) => f.estado === "rechaza" || f.estado === "bloqueado"), [filas]);
    const revisados = (filas || []).length - cuenta["sin-revisar"];

    const columnasAtender: ColumnaTabla<Fila>[] = [
        { clave: "numero", titulo: "N.º", alinear: "der", ancho: 64, ordenable: true, valor: (f) => f.numero, celda: (f) => <span className="tabular-nums text-muted-foreground">{f.numero ?? "—"}</span> },
        { clave: "equipo", titulo: "Equipo", ordenable: true, valor: (f) => f.nombre, celda: (f) => <span><span className="font-semibold">{f.nombre}</span><span className="block text-[11px] text-muted-foreground tabular-nums">{f.ip}{f.modelo ? ` · ${f.modelo}` : ""}</span></span> },
        { clave: "resultado", titulo: "Resultado", ordenable: true, valor: (f) => (f.estado ? TEXTO_CLAVE[f.estado].rotulo : ""),
            celda: (f) => <span><span className={cn("inline-flex h-6 items-center rounded-[6px] border px-2 text-[11.5px] font-semibold whitespace-nowrap", CHIP[TEXTO_CLAVE[f.estado!].tono])}>{TEXTO_CLAVE[f.estado!].rotulo}</span><span className="block mt-1 text-[11px] text-muted-foreground">{haceCuanto(f.vistoEl)}</span></span> },
        { clave: "que", titulo: "Qué pasó", ayuda: "Lo que dijo el equipo al rechazar, si dijo algo; si no, qué significa el resultado.", valor: (f) => f.leido?.detalle || (f.estado ? TEXTO_CLAVE[f.estado].que : ""),
            celda: (f) => <span className="text-muted-foreground whitespace-normal">{f.leido?.detalle || TEXTO_CLAVE[f.estado!].que}</span> },
        { clave: "probar", titulo: "", auxiliar: true, ancho: 150, celda: (f) => f.estado === "sin-clave" ? null : (
            <Button variant="outline" size="sm" className="gap-1.5 whitespace-nowrap" disabled={ocupado} onClick={() => probarUno(f)}
                title="Vuelve a preguntarle ahora, aunque haya rechazado hace poco. Usalo después de corregirle la clave: cada prueba fallida es un intento más en el equipo.">
                {probando === f.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Probar de nuevo
            </Button>
        ) },
    ];

    // El número: los que aceptaron la clave y dijeron qué número tienen cargado.
    const conNumeroLeido = (filas || []).filter((f) => f.estado === "ok" && f.leido);
    const numeroIgual = conNumeroLeido.filter((f) => f.leido!.numeroEquipo != null && f.leido!.numeroEquipo === f.numero);
    const numeroAEscribir = conNumeroLeido.filter((f) => f.numeroEscribible && f.leido!.numeroEquipo !== f.numero);
    const noEntran = (filas || []).filter((f) => f.numero != null && f.numero > NUMERO_MAX_EQUIPO && f.marca === "HIKVISION");

    const escribirNumeros = async () => {
        setConfirma(null); cortar.current = false; setFallos([]);
        const ids = numeroAEscribir.map((f) => f.id), malos: { nombre: string; error: string }[] = [];
        setAvance({ hechos: 0, total: ids.length, que: "numero" });
        try {
            for (let i = 0; i < ids.length && !cortar.current; i += porTanda) {
                const r = await fetch("/api/devices/censo", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion: "numero", ids: ids.slice(i, i + porTanda) }) });
                const j = await r.json().catch(() => null);
                if (!r.ok || !j?.ok) { toast.error({ title: "Se cortó", description: j?.error || `El servidor contestó ${r.status}.` }); break; }
                mezclar(j.equipos);
                for (const x of j.resultados as { id: string; ok: boolean; error?: string }[]) if (!x.ok) malos.push({ nombre: filas?.find((f) => f.id === x.id)?.nombre || x.id, error: x.error || "No se pudo." });
                setAvance({ hechos: Math.min(i + porTanda, ids.length), total: ids.length, que: "numero" });
            }
            setFallos(malos);
            if (malos.length) toast.error({ title: `${plural(malos.length, "equipo no tomó", "equipos no tomaron")} el número`, description: "El detalle quedó abajo." });
            else toast.success({ title: "Números escritos", description: plural(ids.length, "equipo", "equipos") });
        } catch { toast.error({ title: "Se cortó", description: "Sin conexión con el servidor." }); }
        finally { setAvance(null); }
    };

    // Catalogar: las cámaras a las que se les pudieron leer las reglas.
    const camaras = (filas || []).filter((f) => f.tipo === "CAMERA");
    const conAnalitica = camaras.filter((f) => tieneAnalitica(f.leido?.analiticas) === true);
    const sinAnalitica = camaras.filter((f) => tieneAnalitica(f.leido?.analiticas) === false);
    const cambios = camaras.filter((f) => f.propuesta && !f.propuesta.revisar);
    const paraMirar = camaras.filter((f) => f.propuesta?.revisar);
    const aVideo = cambios.filter((f) => f.propuesta!.modo === "video").length;

    const catalogar = async () => {
        setConfirma(null); setGuardando(true);
        try {
            const r = await fetch("/api/devices/censo", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion: "catalogar", cambios: cambios.map((f) => ({ id: f.id, modo: f.propuesta!.modo })) }) });
            const j = await r.json().catch(() => null);
            if (!r.ok || !j?.ok) { toast.error({ title: "No se pudo catalogar", description: j?.error || `El servidor contestó ${r.status}.` }); return; }
            setFilas(j.equipos);
            toast.success({ title: "Catalogadas", description: plural(j.hechos, "cámara cambió de grupo", "cámaras cambiaron de grupo") });
            alCambiar();
        } catch { toast.error({ title: "No se pudo catalogar", description: "Sin conexión con el servidor." }); }
        finally { setGuardando(false); }
    };

    return (
        <Cajon open={abierto} onOpenChange={(v) => { if (!v && !ocupado) alCerrar(); }}>
            <CajonContenido ancho="ancho" titulo="Censo del parque" sinCerrar={ocupado}
                descripcion="Para dejar el parque en orden: qué equipos aceptan la clave guardada, qué número tiene cada uno y cuáles cámaras tienen analíticas. Revisar sólo pregunta; lo que cambia algo se confirma aparte."
                pie={
                    <div className="flex items-center gap-3 w-full">
                        <span className="flex-1 text-[11.5px] text-muted-foreground">
                            {avance ? `${avance.que === "revisar" ? "Preguntando" : avance.que === "numero" ? "Escribiendo" : "Probando claves"}: ${avance.hechos} de ${avance.total}…` : filas ? `${revisados} de ${filas.length} equipos revisados alguna vez.` : ""}
                        </span>
                        {avance && <Button variant="outline" onClick={() => { cortar.current = true; }}>Cortar acá</Button>}
                        <Button variant="outline" onClick={alCerrar} disabled={ocupado}>Cerrar</Button>
                        <Button onClick={revisarTodo} disabled={ocupado || !filas?.length} className="gap-1.5 bg-[var(--accion)] text-white">
                            {avance?.que === "revisar" ? <Loader2 size={15} className="animate-spin" /> : <ClipboardCheck size={15} />} Revisar todo el parque
                        </Button>
                    </div>
                }>
                {error && (
                    <div className="mx-6 mt-5 flex items-center gap-3 rounded-[10px] border border-border p-3.5 text-[12.5px]">
                        <TriangleAlert size={16} className="tono-mal shrink-0" /><span className="flex-1">{error}</span>
                        <Button variant="outline" size="sm" onClick={traer}>Reintentar</Button>
                    </div>
                )}
                {!filas && !error && <div className="grid place-items-center py-24 text-muted-foreground"><Loader2 size={22} className="animate-spin" /></div>}
                {filas && !filas.length && <p className="px-6 py-16 text-center text-[13px] text-muted-foreground">No hay equipos dados de alta.</p>}

                {filas && filas.length > 0 && (<>
                    {avance && (
                        <div className="mx-6 mt-5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={avance.total} aria-valuenow={avance.hechos}>
                            <div className="h-full bg-[var(--accion)] transition-[width] duration-300" style={{ width: `${(avance.hechos / Math.max(1, avance.total)) * 100}%` }} />
                        </div>
                    )}

                    {/* ── Las claves ── */}
                    <CajonSeccion titulo="Las claves" icono={KeyRound}
                        ayuda="A cada equipo se le pide su ficha con el usuario y la clave guardados: un solo intento. Al que no tiene clave cargada no se le prueba nada, y al que la rechazó hace menos de media hora no se le vuelve a preguntar, para no bloquearle el usuario.">
                        <div className="flex flex-wrap gap-2">
                            {(["ok", "rechaza", "bloqueado", "sin-respuesta", "sin-clave", "error", "no-aplica"] as EstadoClave[]).filter((e) => cuenta[e]).map((e) => (
                                <span key={e} className={cn("inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-semibold", CHIP[TEXTO_CLAVE[e].tono])} title={TEXTO_CLAVE[e].que}>
                                    <span className="tabular-nums">{cuenta[e]}</span> {TEXTO_CLAVE[e].rotulo.toLowerCase()}
                                </span>
                            ))}
                            {cuenta["sin-revisar"] > 0 && <span className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border px-2.5 text-[12px] font-semibold text-muted-foreground"><span className="tabular-nums">{cuenta["sin-revisar"]}</span> sin revisar</span>}
                        </div>
                        {!revisados ? (
                            <p className="text-[12.5px] text-muted-foreground">Todavía no se revisó ningún equipo. Empezá con «Revisar todo el parque», abajo.</p>
                        ) : !paraAtender.length ? (
                            <p className="flex items-center gap-2 text-[12.5px]"><Check size={15} className="tono-bien" /> Todos los equipos revisados aceptan su clave.</p>
                        ) : (
                            <Tabla filas={paraAtender} clave={(f) => f.id} columnas={columnasAtender} id="censo-claves" nombreArchivo="censo-claves" alto="420px" />
                        )}

                        {/* ── Probar otras claves en los que rechazan ── */}
                        {rechazan.length > 0 && (
                            <div className="rounded-[10px] border border-border p-3.5 space-y-3">
                                <div className="flex items-start gap-2.5">
                                    <KeySquare size={16} className="mt-0.5 shrink-0 text-[var(--accion)]" />
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[12.5px] font-semibold">Probar otras claves en los que rechazan</p>
                                        <p className="text-[12px] text-muted-foreground mt-0.5">
                                            Prueba, en {plural(rechazan.length, "el equipo que rechaza", "los equipos que rechazan")} su clave, las <b>{clavesParque}</b> que ya usa el parque{clavesCargadas.length ? <> y las <b>{clavesCargadas.length}</b> que cargaste</> : null}. De a una, mirando el contador del equipo: para antes de arriesgar un bloqueo. Si una entra, queda guardada en la ficha.
                                        </p>
                                    </div>
                                </div>

                                <button type="button" onClick={() => setVerExtra((v) => !v)} className="text-[11.5px] font-semibold text-[var(--accion)]">
                                    {verExtra ? "Ocultar" : "Agregar claves para probar"}
                                </button>
                                {verExtra && (
                                    <label className="block">
                                        <span className="block text-[11.5px] text-muted-foreground mb-1.5">Una clave por línea. No se guardan ni se muestran: sólo se usan para esta prueba.</span>
                                        <textarea value={clavesExtra} onChange={(e) => setClavesExtra(e.target.value)} rows={3} autoComplete="off" spellCheck={false}
                                            placeholder={"clave-1\nclave-2"}
                                            className="w-full rounded-[6px] border border-border bg-background px-3 py-2 text-[13px] font-mono outline-none focus:border-[var(--accion)]" />
                                    </label>
                                )}

                                {clavesParque + clavesCargadas.length === 0 ? (
                                    <p className="text-[11.5px] tono-aviso">Todavía no hay ninguna clave para probar: ningún equipo del parque tiene una clave confirmada. Cargá alguna arriba.</p>
                                ) : confirma === "claves" ? (
                                    <div className="flex flex-wrap items-center gap-3">
                                        <span className="flex-1 min-w-[260px] text-[12.5px]">Se van a probar claves en <b>{plural(rechazan.length, "equipo", "equipos")}</b>, parando antes de bloquear a cada uno. Puede tardar.</span>
                                        <Button variant="outline" size="sm" onClick={() => setConfirma(null)}>No</Button>
                                        <Button size="sm" onClick={probarClaves} className="bg-[var(--accion)] text-white">Sí, probar</Button>
                                    </div>
                                ) : (
                                    <Button variant="outline" size="sm" className="gap-1.5" disabled={ocupado} onClick={() => setConfirma("claves")}>
                                        {avance?.que === "claves" ? <Loader2 size={13} className="animate-spin" /> : <KeySquare size={13} />} Probar claves en {plural(rechazan.length, "equipo", "equipos")}
                                    </Button>
                                )}
                            </div>
                        )}
                    </CajonSeccion>

                    {/* ── El número ── */}
                    <CajonSeccion titulo="Número de dispositivo" icono={Hash}
                        ayuda={`Cada equipo tiene un número de inventario fijo: es el «N.º» de las listas y del exportado. Las Hikvision guardan además un «N.º de dispositivo» en su configuración (de 1 a ${NUMERO_MAX_EQUIPO}): acá se escribe el de inventario, para que sea el mismo en los dos lados.`}>
                        {!conNumeroLeido.length ? (
                            <p className="text-[12.5px] text-muted-foreground">Sale del censo: todavía ningún equipo dijo qué número tiene cargado.</p>
                        ) : (<>
                            <p className="text-[12.5px]"><b className="tabular-nums">{numeroIgual.length}</b> ya {numeroIgual.length === 1 ? "tiene" : "tienen"} cargado su número de inventario · <b className="tabular-nums">{numeroAEscribir.length}</b> {numeroAEscribir.length === 1 ? "tiene" : "tienen"} otro{noEntran.length ? <> · <b className="tabular-nums">{noEntran.length}</b> con un número que no entra en el equipo (más de {NUMERO_MAX_EQUIPO})</> : null}.</p>
                            {numeroAEscribir.length > 0 && (
                                <div className="rounded-[10px] border border-border p-3.5 space-y-3">
                                    <p className="text-[12px] text-muted-foreground">Por ejemplo: {numeroAEscribir.slice(0, 4).map((f) => `${f.nombre} tiene el ${f.leido!.numeroEquipo ?? "—"} y le toca el ${f.numero}`).join("; ")}{numeroAEscribir.length > 4 ? "…" : "."}</p>
                                    {confirma === "numero" ? (
                                        <div className="flex flex-wrap items-center gap-3">
                                            <span className="flex-1 min-w-[260px] text-[12.5px]"><PenLine size={14} className="inline -mt-0.5 mr-1.5 tono-aviso" />Se va a <b>escribir en {plural(numeroAEscribir.length, "equipo", "equipos")}</b>: cambia su «N.º de dispositivo» y nada más. Queda en Auditoría.</span>
                                            <Button variant="outline" size="sm" onClick={() => setConfirma(null)}>No</Button>
                                            <Button size="sm" onClick={escribirNumeros} className="bg-[var(--accion)] text-white">Sí, escribir</Button>
                                        </div>
                                    ) : (
                                        <Button variant="outline" size="sm" className="gap-1.5" disabled={ocupado} onClick={() => setConfirma("numero")}>
                                            {avance?.que === "numero" ? <Loader2 size={13} className="animate-spin" /> : <PenLine size={13} />} Escribir el número en {plural(numeroAEscribir.length, "equipo", "equipos")}
                                        </Button>
                                    )}
                                </div>
                            )}
                            {fallos.length > 0 && (
                                <ul className="rounded-[10px] border border-border p-3.5 space-y-1.5 text-[12px]">
                                    {fallos.map((x, i) => <li key={i}><b>{x.nombre}:</b> <span className="text-muted-foreground">{x.error}</span></li>)}
                                </ul>
                            )}
                        </>)}
                    </CajonSeccion>

                    {/* ── Catalogar ── */}
                    <CajonSeccion titulo="Catalogar las cámaras" icono={Shapes}
                        ayuda="A cada cámara se le lee si tiene prendido el cruce de línea, la intrusión en zona o la entrada y salida de zona. Las que no tienen ninguna pasan al grupo «Sólo video»; las que tienen alguna quedan en «Intrusión». Catalogar sólo las separa en las listas y en el exportado: no cambia nada en la cámara ni prende OmniVision.">
                        {!conAnalitica.length && !sinAnalitica.length ? (
                            <p className="text-[12.5px] text-muted-foreground">Sale del censo: todavía no se le leyeron las reglas a ninguna cámara.</p>
                        ) : (<>
                            <p className="text-[12.5px]">De {plural(camaras.length, "cámara", "cámaras")}: <b className="tabular-nums">{conAnalitica.length}</b> con alguna analítica prendida · <b className="tabular-nums">{sinAnalitica.length}</b> sin ninguna · <b className="tabular-nums">{camaras.length - conAnalitica.length - sinAnalitica.length}</b> sin leer.</p>
                            {cambios.length > 0 ? (
                                <div className="rounded-[10px] border border-border">
                                    <ul className="max-h-64 overflow-y-auto divide-y divide-border/60 text-[12.5px]">
                                        {cambios.map((f) => (
                                            <li key={f.id} className="flex items-center gap-3 px-3.5 py-2">
                                                <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">{f.numero ?? "—"}</span>
                                                <span className="min-w-0 flex-1 truncate font-semibold">{f.nombre}</span>
                                                <span className="shrink-0 text-muted-foreground">{f.modo ? MODOS_INTRUSION[f.modo as ModoIntrusion]?.corto || f.modo : "sin catalogar"}</span>
                                                <ArrowRight size={13} className="shrink-0 text-muted-foreground" />
                                                <span className="w-24 shrink-0 font-semibold">{f.propuesta!.modo === "video" ? "Sólo video" : "Intrusión"}</span>
                                                <span className="hidden w-64 shrink-0 truncate text-[11.5px] text-muted-foreground lg:block" title={f.propuesta!.por}>{f.propuesta!.por}</span>
                                            </li>
                                        ))}
                                    </ul>
                                    <div className="flex flex-wrap items-center gap-3 border-t border-border p-3.5">
                                        {confirma === "catalogar" ? (<>
                                            <span className="flex-1 min-w-[260px] text-[12.5px]">{plural(cambios.length, "cámara cambia", "cámaras cambian")} de grupo{aVideo ? ` (${aVideo} a «Sólo video»)` : ""}. Se puede deshacer cámara por cámara desde su ficha.</span>
                                            <Button variant="outline" size="sm" onClick={() => setConfirma(null)}>No</Button>
                                            <Button size="sm" onClick={catalogar} className="bg-[var(--accion)] text-white">Sí, catalogar</Button>
                                        </>) : (
                                            <Button variant="outline" size="sm" className="gap-1.5" disabled={ocupado} onClick={() => setConfirma("catalogar")}>
                                                {guardando ? <Loader2 size={13} className="animate-spin" /> : <Shapes size={13} />} Catalogar {plural(cambios.length, "cámara", "cámaras")}
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <p className="flex items-center gap-2 text-[12.5px]"><Check size={15} className="tono-bien" /> Las cámaras leídas ya están en el grupo que les corresponde.</p>
                            )}
                            {paraMirar.length > 0 && (
                                <div className="rounded-[10px] border border-border p-3.5 text-[12.5px] space-y-1.5">
                                    <p className="flex items-center gap-2 font-semibold"><Info size={14} className="tono-aviso" /> Para mirar a mano: figuran como «Sólo video» y tienen una analítica prendida</p>
                                    {paraMirar.map((f) => <p key={f.id} className="text-muted-foreground"><b className="text-foreground">{f.nombre}</b>: {analiticasTxt(f.leido?.analiticas)}.</p>)}
                                </div>
                            )}
                        </>)}
                    </CajonSeccion>

                    {/* ── Exportar el censo ── */}
                    <CajonSeccion titulo="Exportar el censo" icono={Download}
                        ayuda="Un reporte con el estado de clave, el número y las analíticas de cada equipo, para leer y repartir. No lleva ninguna clave. Está también en «Exportar equipos», como una parte más.">
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" className="gap-1.5" disabled={ocupado} onClick={() => bajarCenso("pdf")}>
                                {bajando ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} className="text-red-500" />} Informe PDF
                            </Button>
                            <Button variant="outline" size="sm" className="gap-1.5" disabled={ocupado} onClick={() => bajarCenso("xlsx")}>
                                {bajando ? <Loader2 size={13} className="animate-spin" /> : <Sheet size={13} className="text-emerald-600" />} Planilla Excel
                            </Button>
                        </div>
                    </CajonSeccion>
                </>)}
            </CajonContenido>
        </Cajon>
    );
}
