"use client";

import { DoorOpen, FlaskConical, History, PencilLine, Repeat, Route, ScanText, Scale, TriangleAlert, Waypoints } from "lucide-react";
import { Seccion } from "@/components/visor/FichaVisor";
import { Pista } from "@/components/ui/pista";
import { cn } from "@/lib/utils";
import { fraseDelPorque } from "@/lib/porque-lpr";

/**
 * Por qué se decidió lo que se decidió, en la ficha del evento (30/11, motor único de decisión).
 *
 * La ficha decía «permitido» o «no abrió» y nada más: el porqué estaba en una frase suelta de
 * `details`, distinta según por dónde había llegado la lectura, o directamente no estaba. La
 * guardia veía a un jardinero denegado y no sabía si era por el horario, porque nadie lo había
 * habilitado o porque esa cámara no miraba proveedores.
 *
 * Cada renglón contesta una pregunta distinta, y por eso van separados:
 *   · por qué — la regla que decidió y de quién es la matrícula;
 *   · cómo llegó — la lectora, OmniVision, a mano;
 *   · con qué se leyó — la confianza, en cuántos cuadros, qué carácter se resolvió por voto o por
 *     la forma de la matrícula (30/11): una lectura al 62 % no vale lo mismo que una al 97 %;
 *   · qué absorbió — las lecturas repetidas del mismo vehículo que el antirrebote no dejó abrir un
 *     evento nuevo, y cuál de sus capas actuó;
 *   · dónde — en una lectora con carriles, zonas o líneas dibujados en el calibrador, cuál tomó la
 *     lectura (30/11, en prueba: se anota y no cambia nada del evento);
 *   · la barrera — que NO es lo mismo que la decisión: un invitado puede quedar permitido en una
 *     lectora que abre con su propia lista y no lo tiene. Se dice con todas las letras.
 *
 * El color es estado: verde lo permitido, rojo lo rechazado a propósito (lista negra), ámbar lo
 * que se reconoce pero no entra (proveedor fuera de horario). Una matrícula desconocida va sin
 * color, como en el resto del visor: en un barrio pasan todo el día, y pintarlas de rojo enseña a
 * ignorar el rojo.
 *
 * Un evento anterior a que se guardara el porqué lo dice, y no inventa uno.
 */

const TONO: Record<string, string> = {
    "lista-negra": "visor-mal", "camara-negra": "visor-mal", "modo-lista-negra": "visor-mal",
    "proveedor-fuera-de-horario": "visor-aviso",
    "camara-blanca": "visor-bien", padron: "visor-bien", proveedor: "visor-bien", invitado: "visor-bien",
    desconocida: "text-white/55", "sin-lectura": "text-white/55",
};

function Renglon({ icono: I, children, tono }: { icono: React.ComponentType<{ size?: number; className?: string }>; children: React.ReactNode; tono?: string }) {
    return (
        <p className="flex items-start gap-2 text-[12.5px] leading-snug text-white/85">
            <I size={13} className={cn("mt-[2px] shrink-0", tono || "text-white/50")} />
            <span className="min-w-0">{children}</span>
        </p>
    );
}

export function PorqueDecision({ decision, porque }: { decision: string | null | undefined; porque: unknown }) {
    const f = fraseDelPorque(porque);
    const regla = f.hay ? String((porque as { regla?: string }).regla) : "";
    const dice = decision === "GRANT" ? "Permitido" : decision === "DENY" ? "Denegado" : null;
    return (
        <Seccion titulo="Decisión" icono={Scale}
            extra={f.hay && dice ? <span className={cn("text-[11px] font-semibold", TONO[regla] || "text-white/55")}>{dice} · {f.regla}</span> : dice ? <span className="text-[11px] font-semibold text-white/55">{dice}</span> : null}>
            {!f.hay ? (
                <p className="py-0.5 text-[12px] italic leading-snug text-white/50">{f.frase}</p>
            ) : (
                <div className="space-y-1.5 py-0.5">
                    <p className="text-[13.5px] font-semibold leading-snug text-white/95">{f.frase}</p>
                    {f.correccion && (
                        <div className="rounded-[6px] bg-white/[0.06] px-2.5 py-1.5">
                            <Renglon icono={PencilLine} tono="text-[var(--accion-en-oscuro)]">{f.correccion}</Renglon>
                        </div>
                    )}
                    {f.camino && <Renglon icono={Route}>{f.camino}</Renglon>}
                    {f.lectura && <Renglon icono={ScanText}>{f.lectura}</Renglon>}
                    {f.antirrebote && <Renglon icono={Repeat}>{f.antirrebote}</Renglon>}
                    {f.geometria && <Renglon icono={Waypoints}>{f.geometria}</Renglon>}
                    {f.barrera && <Renglon icono={DoorOpen}>{f.barrera}</Renglon>}
                    {f.avisos.map((a, i) => (
                        <div key={i} className="rounded-[6px] bg-white/[0.06] px-2.5 py-1.5">
                            <Renglon icono={TriangleAlert} tono="visor-aviso">{a}</Renglon>
                        </div>
                    ))}
                    {f.antes && <Renglon icono={History}>{f.antes}</Renglon>}
                    {f.sombra && (
                        <div className="rounded-[6px] bg-white/[0.06] px-2.5 py-1.5">
                            <Renglon icono={FlaskConical} tono="text-[var(--accion-en-oscuro)]">
                                {f.sombra}{" "}
                                <Pista titulo="La regla única, en prueba" ancho={280}
                                    texto="Todas las cámaras van a decidir con la misma regla. Hasta que se prenda (Ajustes › Sistema LPR), este evento queda con la decisión de siempre y se anota qué cambiaría, para medirlo antes.">
                                    <span className="cursor-help whitespace-nowrap text-[11px] font-semibold text-white/55 underline decoration-dotted underline-offset-2">En prueba</span>
                                </Pista>
                            </Renglon>
                        </div>
                    )}
                </div>
            )}
        </Seccion>
    );
}
