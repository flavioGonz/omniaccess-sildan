"use client";
/**
 * Pasar una cámara suelta del mapa (BARRIO_MAP.cameras) a un poste (14/12). Se ofrecen los puntos
 * más cercanos, porque la cámara ya está ubicada cerca de donde está montada, y se pide su número
 * físico. Crea la cámara instalada con el mismo equipo y el mismo rumbo.
 *
 * La entrada suelta del JSON NO se borra (regla del proyecto: no eliminar cámaras existentes): el
 * mapa deja de dibujarla porque ahora la dibuja el poste. Desenlazar el equipo la vuelve a mostrar.
 */
import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { metrosEntre } from "@/lib/infraestructura";
import type { PuntoInfra } from "@/lib/infraestructura-servidor";
import type { OpsInfra } from "./useInfraestructura";
import { cn } from "@/lib/utils";

export type CamaraSuelta = { deviceId: string; nombre: string; lat: number; lng: number; rumbo: number | null };

export function AsociarAPunto({ camara, puntos, ops, alListo, alCerrar }: {
    camara: CamaraSuelta | null; puntos: PuntoInfra[]; ops: OpsInfra;
    alListo: (puntoId: string) => void; alCerrar: () => void;
}) {
    const [puntoId, setPuntoId] = useState<string | null>(null);
    const [numero, setNumero] = useState("");
    const [guardando, setGuardando] = useState(false);
    const cerca = useMemo(() => !camara ? [] : puntos
        .map((p) => ({ p, m: metrosEntre([camara.lat, camara.lng], [p.lat, p.lng]) }))
        .sort((a, b) => a.m - b.m).slice(0, 8), [camara, puntos]);
    const elegido = puntoId ?? cerca[0]?.p.id ?? null;

    const asociar = async () => {
        if (!camara || !elegido || !Number(numero)) return;
        setGuardando(true);
        const r = await ops.crearCamara({ puntoId: elegido, numero: Number(numero), deviceId: camara.deviceId, rumbo: camara.rumbo });
        setGuardando(false);
        if (r.ok) { setNumero(""); setPuntoId(null); alListo(elegido); }
    };

    return (
        <Dialog open={!!camara} onOpenChange={(v) => { if (!v) { setPuntoId(null); setNumero(""); alCerrar(); } }}>
            <DialogContent className="sm:max-w-md">
                <DialogTitle>Asociar a un punto</DialogTitle>
                <DialogDescription>{camara?.nombre}: elegí el poste donde está montada y escribí su número físico. Conserva su rumbo.</DialogDescription>
                <div role="radiogroup" aria-label="Punto" className="space-y-1 max-h-[260px] overflow-y-auto">
                    {cerca.map(({ p, m }) => (
                        <button key={p.id} role="radio" aria-checked={elegido === p.id} onClick={() => setPuntoId(p.id)}
                            className={cn("w-full flex items-center gap-2 rounded-md border px-3 py-2 text-left text-[13px]", elegido === p.id ? "border-[var(--accion)] bg-[var(--accion)]/5" : "border-border hover:bg-accent")}>
                            <span className="font-bold tabular-nums">#{p.n}</span>
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.nota || ""}</span>
                            <span className="tabular-nums text-muted-foreground">{m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`}</span>
                        </button>
                    ))}
                    {cerca.length === 0 && <p className="text-[12px] text-muted-foreground">No hay puntos cargados todavía.</p>}
                </div>
                <div className="flex items-center gap-2">
                    <Input value={numero} inputMode="numeric" placeholder="N° físico" autoFocus
                        onChange={(e) => setNumero(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") void asociar(); }}
                        className="w-28 tabular-nums" />
                    <Button className="ml-auto" disabled={!elegido || !Number(numero) || guardando} onClick={asociar}>Asociar</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
