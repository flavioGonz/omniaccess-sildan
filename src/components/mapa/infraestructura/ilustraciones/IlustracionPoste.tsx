"use client";
/**
 * El poste dibujado (15/12): el objeto que se está editando, no un formulario. Poste redondo o
 * columna de hormigón, cada cámara colgada a su altura con su número físico y una luz de estado,
 * y la caja montada (metálica o plástica) si tiene.
 *
 *  · La luz es ESTADO y usa los tonos de estado: bien = en línea, mal = caída, quieto = sin dato
 *    o sin equipo en el sistema. El color de la administración va en el número, que es identidad.
 *  · La animación (la luz que late, las cámaras que entran) sólo con prefers-reduced-motion:
 *    no-preference. Quieta funciona igual.
 *  · Cada cámara es un botón: se elige tocándola, con mouse, dedo o teclado.
 */
import { COLOR_SIN_ADMINISTRACION, tintaSobre } from "@/lib/administracion-color";

export type CamaraDibujo = { id: string; numero: number; color: string; estado: "bien" | "mal" | "quieto"; elegida: boolean; etiqueta: string };
export type CajaDibujo = { id: string; material: string; nombre: string };

const ALTO = 250, ANCHO = 190, CX = 95;
const ESTILO = `
@keyframes ip-latido { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
@keyframes ip-entra { from { opacity: 0; transform: translateY(-6px) } to { opacity: 1; transform: none } }
@media (prefers-reduced-motion: no-preference) {
  .ip-led-bien { animation: ip-latido 2.6s ease-in-out infinite }
  .ip-led-mal { animation: ip-latido 1.1s ease-in-out infinite }
  .ip-cam { animation: ip-entra .32s cubic-bezier(.25,.1,.25,1) both }
}
.ip-cam:focus-visible .ip-anillo { stroke: var(--accion-foco, var(--accion)); stroke-width: 2.5 }
`;

export function IlustracionPoste({ tipo, camaras, cajas, alElegir }: {
    tipo: string; camaras: CamaraDibujo[]; cajas: CajaDibujo[]; alElegir: (id: string) => void;
}) {
    const columna = tipo === "columna";
    const visibles = camaras.slice(0, 6);
    const resto = camaras.length - visibles.length;
    const ancho = columna ? 18 : 10;
    // Las cámaras arriba, alternando lados; la caja a media altura.
    const yCam = (i: number) => 38 + Math.floor(i / 2) * 40 + (i % 2) * 14;
    const yCaja = 38 + Math.ceil(visibles.length / 2) * 40 + 10;

    return (
        <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} width="100%" height="100%" role="group" aria-label={`${columna ? "Columna" : "Poste"} con ${camaras.length} ${camaras.length === 1 ? "cámara" : "cámaras"}`} className="text-foreground">
            <style>{ESTILO}</style>
            <defs>
                <linearGradient id="ip-metal" x1="0" x2="1">
                    <stop offset="0" stopColor="#5b6472" /><stop offset=".45" stopColor="#c7ced8" /><stop offset="1" stopColor="#4a525e" />
                </linearGradient>
                <linearGradient id="ip-hormigon" x1="0" x2="1">
                    <stop offset="0" stopColor="#8a8f96" /><stop offset=".5" stopColor="#b9bdc3" /><stop offset="1" stopColor="#7d8289" />
                </linearGradient>
                <linearGradient id="ip-caja-metal" x1="0" x2="1">
                    <stop offset="0" stopColor="#7c8592" /><stop offset=".5" stopColor="#d6dbe2" /><stop offset="1" stopColor="#6d7581" />
                </linearGradient>
                <radialGradient id="ip-lente"><stop offset="0" stopColor="#5ec8ff" /><stop offset=".55" stopColor="#0b2236" /><stop offset="1" stopColor="#02080f" /></radialGradient>
            </defs>

            {/* Suelo y base */}
            <ellipse cx={CX} cy={ALTO - 8} rx={46} ry={5} fill="currentColor" opacity={0.08} />
            <rect x={CX - ancho / 2 - 6} y={ALTO - 22} width={ancho + 12} height={14} rx={2} fill="url(#ip-hormigon)" />
            {/* El fuste */}
            <rect x={CX - ancho / 2} y={18} width={ancho} height={ALTO - 38} rx={columna ? 2 : ancho / 2} fill={columna ? "url(#ip-hormigon)" : "url(#ip-metal)"} />
            {columna ? <rect x={CX - ancho / 2 - 3} y={14} width={ancho + 6} height={6} rx={1.5} fill="url(#ip-hormigon)" />
                : <circle cx={CX} cy={18} r={ancho / 2 + 1} fill="url(#ip-metal)" />}

            {visibles.map((c, i) => {
                const izq = i % 2 === 0, y = yCam(i);
                const brazo = izq ? CX - ancho / 2 : CX + ancho / 2;
                const cuerpoX = izq ? CX - ancho / 2 - 44 : CX + ancho / 2 + 12;
                const tinta = tintaSobre(c.color || COLOR_SIN_ADMINISTRACION);
                return (
                    <g key={c.id} className="ip-cam" style={{ animationDelay: `${i * 45}ms`, cursor: "pointer" }} tabIndex={0} role="button"
                        aria-pressed={c.elegida} aria-label={c.etiqueta}
                        onClick={() => alElegir(c.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alElegir(c.id); } }}>
                        {/* Soporte */}
                        <path d={`M ${brazo} ${y + 2} L ${izq ? brazo - 10 : brazo + 10} ${y + 2} L ${izq ? brazo - 10 : brazo + 10} ${y + 6}`} stroke="#6b7380" strokeWidth={3} fill="none" strokeLinecap="round" />
                        {/* Cuerpo tipo bala, con la lente hacia afuera */}
                        <rect className="ip-anillo" x={cuerpoX} y={y - 2} width={32} height={15} rx={5} fill="#e9edf2" stroke={c.elegida ? "var(--accion)" : "#9aa3af"} strokeWidth={c.elegida ? 2.5 : 1} />
                        <rect x={izq ? cuerpoX - 4 : cuerpoX + 30} y={y - 4} width={6} height={19} rx={2} fill="#cfd6de" />
                        <circle cx={izq ? cuerpoX - 1 : cuerpoX + 33} cy={y + 5.5} r={4.2} fill="url(#ip-lente)" />
                        {/* Luz de estado */}
                        <circle className={`ip-led-${c.estado}`} cx={izq ? cuerpoX + 26 : cuerpoX + 6} cy={y + 2.5} r={2.2} fill={`var(--${c.estado})`} />
                        {/* Número físico, del color de la administración */}
                        <g transform={`translate(${izq ? cuerpoX + 4 : cuerpoX + 10}, ${y + 16})`}>
                            <rect x={0} y={0} width={Math.max(18, String(c.numero).length * 7 + 8)} height={13} rx={4} fill={c.color || COLOR_SIN_ADMINISTRACION} stroke={c.elegida ? "var(--accion)" : "none"} strokeWidth={1.5} />
                            <text x={Math.max(18, String(c.numero).length * 7 + 8) / 2} y={9.6} textAnchor="middle" fontSize={9} fontWeight={800} fill={tinta} style={{ fontVariantNumeric: "tabular-nums" }}>{c.numero}</text>
                        </g>
                    </g>
                );
            })}
            {resto > 0 && <text x={CX} y={yCam(visibles.length) + 4} textAnchor="middle" fontSize={10} fontWeight={700} fill="currentColor" opacity={0.6}>+{resto} más</text>}

            {cajas.slice(0, 2).map((k, i) => {
                const metal = k.material !== "plastica";
                const x = CX + ancho / 2 - 2 + i * 30, y = Math.min(yCaja, ALTO - 70);
                return (
                    <g key={k.id} aria-label={`Caja ${k.nombre} ${metal ? "metálica" : "plástica"}`}>
                        <rect x={x - 1} y={y + 6} width={4} height={4} fill="#6b7380" />
                        <rect x={x + 2} y={y} width={26} height={34} rx={metal ? 2 : 4} fill={metal ? "url(#ip-caja-metal)" : "#f6f7f9"} stroke={metal ? "#59616d" : "#b8bfc8"} strokeWidth={1} />
                        <line x1={x + 5} y1={y + 3} x2={x + 5} y2={y + 31} stroke={metal ? "#59616d" : "#c9ced6"} strokeWidth={0.8} />
                        <rect x={x + 22} y={y + 14} width={3} height={7} rx={1} fill={metal ? "#3f4650" : "#9aa3af"} />
                        <text x={x + 15} y={y + 46} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="currentColor" opacity={0.7}>{k.nombre}</text>
                    </g>
                );
            })}

            {camaras.length === 0 && (
                <text x={CX} y={70} textAnchor="middle" fontSize={10.5} fill="currentColor" opacity={0.55}>Sin cámaras</text>
            )}
        </svg>
    );
}
