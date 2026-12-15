"use client";
/**
 * Elegir el equipo del sistema que es una cámara (15/12). Con 74 cámaras, una lista desplegable
 * obligaba a bajar y leer: esto se escribe («costan…») y se elige. Los equipos que ya son otra
 * cámara se muestran, apagados, diciendo cuál: así se entiende por qué no se pueden elegir.
 */
import { useState } from "react";
import { Check, ChevronsUpDown, Video, VideoOff } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

export type Equipo = { id: string; name: string };

export function ComboEquipo({ valor, equipos, ocupados, numeroPropio, alElegir, className }: {
    valor: string | null;
    equipos: Equipo[];
    /** deviceId → número de la cámara que ya lo tiene */
    ocupados: Map<string, number>;
    /** el número de esta cámara: su propio equipo no cuenta como ocupado */
    numeroPropio?: number;
    alElegir: (deviceId: string | null) => void;
    className?: string;
}) {
    const [abierto, setAbierto] = useState(false);
    const actual = equipos.find((e) => e.id === valor);
    return (
        <Popover open={abierto} onOpenChange={setAbierto}>
            <PopoverTrigger asChild>
                <button type="button" aria-expanded={abierto}
                    className={cn("h-8 min-w-0 flex items-center gap-2 rounded-md border border-border bg-background px-2.5 text-left text-[12.5px] hover:bg-accent", className)}>
                    {actual ? <Video size={13} className="shrink-0 text-muted-foreground" /> : <VideoOff size={13} className="shrink-0 tono-aviso" />}
                    <span className={cn("min-w-0 flex-1 truncate", !actual && "text-muted-foreground")}>{actual ? actual.name : "Sin equipo en el sistema"}</span>
                    <ChevronsUpDown size={12} className="shrink-0 text-muted-foreground" />
                </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[300px] p-0">
                <Command>
                    <CommandInput placeholder="Buscar equipo…" />
                    <CommandList className="max-h-[260px]">
                        <CommandEmpty>Ningún equipo con ese nombre.</CommandEmpty>
                        <CommandGroup>
                            <CommandItem value="__sin__ sin equipo" onSelect={() => { alElegir(null); setAbierto(false); }}>
                                <VideoOff size={13} /> <span className="flex-1">Sin equipo en el sistema</span>
                                {!valor && <Check size={13} className="text-[var(--accion)]" />}
                            </CommandItem>
                            {equipos.map((e) => {
                                const otra = ocupados.get(e.id);
                                const ocupado = otra != null && otra !== numeroPropio;
                                return (
                                    <CommandItem key={e.id} value={`${e.name} ${e.id}`} disabled={ocupado}
                                        onSelect={() => { alElegir(e.id); setAbierto(false); }}>
                                        <span className="flex-1 truncate">{e.name}</span>
                                        {ocupado && <span className="text-[11px] text-muted-foreground tabular-nums">cámara {otra}</span>}
                                        {valor === e.id && <Check size={13} className="text-[var(--accion)]" />}
                                    </CommandItem>
                                );
                            })}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
