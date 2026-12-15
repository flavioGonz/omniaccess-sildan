"use client";
/**
 * La caja estanca dibujada, con su puerta (15/12).
 *
 * Nico: «el drawer de caja metálica o plástica debe también ser similar, arriba la ilustración;
 * permite abrir su puerta, y colocar dispositivos dentro». Así que la caja es el objeto, como el
 * poste: cerrada se ve por fuera (metálica con bisagras y cerradura; plástica gris con sus cuatro
 * tornillos), y abierta muestra el fondo con el riel DIN y cada equipo cargado dibujado en él:
 * switch con sus bocas, media converter con su conector de fibra, fuente con sus bornes.
 *
 *  · Tocar la puerta (o el botón de abajo) la abre o la cierra. Tocar un equipo lo elige; el hueco
 *    libre del riel es un «+» que agrega uno.
 *  · El equipo dibujado no es una foto del modelo: es una forma por TIPO, para reconocer de un vistazo
 *    qué hay. El modelo y la marca están en la lista.
 *  · La animación (la puerta, las luces) sólo con prefers-reduced-motion: no-preference.
 */
import type { TipoEquipo } from "@/lib/infraestructura";

export type EquipoDibujo = { id: string; tipo: string; puertos: number | null; cantidad: number; etiqueta: string };

const W = 320, H = 236;
const CAJA = { x: 60, y: 16, w: 230, h: 200 };
const DENTRO = { x: CAJA.x + 14, w: CAJA.w - 28 };
const CX = CAJA.x + CAJA.w / 2;
const RIELES = [CAJA.y + 46, CAJA.y + 124];
const ALTO_EQ = 52;
const MAX_DIBUJADOS = 10;

const ESTILO = `
.ic-puerta { transform-box: fill-box; transform-origin: 0% 50% }
@keyframes ic-latido { 0%,100% { opacity: 1 } 50% { opacity: .3 } }
@media (prefers-reduced-motion: no-preference) {
  .ic-puerta { transition: transform .5s cubic-bezier(.3,.7,.2,1), opacity .5s }
  .ic-led { animation: ic-latido 1.4s ease-in-out infinite }
  .ic-eq { transition: opacity .35s .15s }
}
.ic-eq:focus-visible .ic-borde, .ic-hueco:focus-visible rect { stroke: var(--accion); stroke-width: 2.5 }
`;

const anchoDe = (e: EquipoDibujo) => {
    const t = e.tipo as TipoEquipo;
    if (t === "switch") return Math.min(DENTRO.w, Math.max(64, 20 + Math.min(e.puertos || 8, 16) * 9));
    if (t === "media_converter") return 34;
    if (t === "fuente") return 46;
    return 40;
};

/** Reparte los equipos (contando la cantidad) en los dos rieles, de izquierda a derecha. */
function acomodar(equipos: EquipoDibujo[]) {
    const lista: (EquipoDibujo & { k: string })[] = [];
    for (const e of equipos) for (let i = 0; i < Math.max(1, e.cantidad); i++) lista.push({ ...e, k: `${e.id}_${i}` });
    const out: { e: EquipoDibujo & { k: string }; x: number; y: number; w: number }[] = [];
    let riel = 0, x = DENTRO.x, sobran = 0;
    for (const e of lista) {
        const w = anchoDe(e);
        if (x + w > DENTRO.x + DENTRO.w) { riel++; x = DENTRO.x; }
        if (riel >= RIELES.length || out.length >= MAX_DIBUJADOS) { sobran++; continue; }
        out.push({ e, x, y: RIELES[riel] - ALTO_EQ / 2, w });
        x += w + 6;
    }
    const libre = riel < RIELES.length ? { x, y: RIELES[riel] - ALTO_EQ / 2, w: DENTRO.x + DENTRO.w - x } : null;
    return { piezas: out, sobran, libre: libre && libre.w >= 30 ? libre : null };
}

function Equipo({ tipo, puertos, x, y, w }: { tipo: string; puertos: number | null; x: number; y: number; w: number }) {
    const h = ALTO_EQ;
    if (tipo === "switch") {
        const n = Math.min(puertos || 8, 16), paso = (w - 16) / n;
        return (<g>
            <rect className="ic-borde" x={x} y={y} width={w} height={h} rx={3} fill="#2b3440" stroke="#161c24" />
            <rect x={x + 4} y={y + 5} width={w - 8} height={8} rx={1.5} fill="#3a4552" />
            <text x={x + 7} y={y + 11.5} fontSize={6} fontWeight={700} fill="#c9d3de" letterSpacing={0.4}>SWITCH</text>
            {Array.from({ length: n }, (_, i) => (
                <g key={i}>
                    <rect x={x + 8 + i * paso} y={y + 22} width={Math.max(4, paso - 2)} height={9} rx={1} fill="#0e1318" stroke="#5c6b7a" strokeWidth={0.5} />
                    <circle className={i % 3 === 0 ? "ic-led" : undefined} cx={x + 8 + i * paso + Math.max(4, paso - 2) / 2} cy={y + 37} r={1.4}
                        fill={i % 4 === 3 ? "#3a4552" : "var(--bien)"} style={{ animationDelay: `${(i * 170) % 1400}ms` }} />
                </g>
            ))}
            <circle cx={x + w - 8} cy={y + 9} r={1.8} fill="var(--bien)" />
        </g>);
    }
    if (tipo === "media_converter") {
        return (<g>
            <rect className="ic-borde" x={x} y={y + 4} width={w} height={h - 8} rx={3} fill="#e8ecf1" stroke="#8b96a3" />
            <rect x={x + 7} y={y + 10} width={w - 14} height={9} rx={1.5} fill="#2d6cdf" />
            <rect x={x + 9} y={y + 12} width={w - 18} height={5} rx={1} fill="#1b3f86" />
            <rect x={x + 8} y={y + 26} width={w - 16} height={9} rx={1} fill="#0e1318" />
            <circle className="ic-led" cx={x + w / 2} cy={y + 41} r={1.5} fill="var(--bien)" />
        </g>);
    }
    if (tipo === "fuente") {
        return (<g>
            <rect className="ic-borde" x={x} y={y} width={w} height={h} rx={3} fill="#cfd5dc" stroke="#7c8692" />
            {Array.from({ length: 4 }, (_, i) => <circle key={i} cx={x + 8 + i * ((w - 16) / 3)} cy={y + 9} r={2.6} fill="#5d6773" stroke="#3e464f" strokeWidth={0.6} />)}
            <rect x={x + 6} y={y + 18} width={w - 12} height={16} rx={2} fill="#f5f7f9" stroke="#aab3bd" strokeWidth={0.6} />
            <text x={x + w / 2} y={y + 29} textAnchor="middle" fontSize={7.5} fontWeight={800} fill="#2b3440">12V</text>
            <circle cx={x + w / 2} cy={y + 42} r={1.8} fill="var(--bien)" />
        </g>);
    }
    return (<g>
        <rect className="ic-borde" x={x} y={y + 6} width={w} height={h - 12} rx={3} fill="#dfe4ea" stroke="#8b96a3" />
        <rect x={x + 6} y={y + 14} width={w - 12} height={6} rx={1} fill="#aab3bd" />
        <text x={x + w / 2} y={y + 34} textAnchor="middle" fontSize={7} fontWeight={700} fill="#4a5560">···</text>
    </g>);
}

export function IlustracionCaja({ material, nombre, equipos, abierta, elegido, alAlternar, alElegir, alAgregar }: {
    material: string; nombre: string; equipos: EquipoDibujo[]; abierta: boolean; elegido: string | null;
    alAlternar: () => void; alElegir: (id: string) => void; alAgregar?: () => void;
}) {
    const metal = material !== "plastica";
    const { piezas, sobran, libre } = acomodar(equipos);
    const total = equipos.reduce((s, e) => s + Math.max(1, e.cantidad), 0);
    const tecla = (f: () => void) => (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); f(); } };

    return (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" role="group" className="text-foreground"
            aria-label={`Caja ${nombre} ${metal ? "metálica" : "plástica"}, ${abierta ? "abierta" : "cerrada"}, con ${total} ${total === 1 ? "equipo" : "equipos"}`}>
            <style>{ESTILO}</style>
            <defs>
                <linearGradient id="ic-metal" x1="0" x2="1" y1="0" y2="1">
                    <stop offset="0" stopColor="#dfe4ea" /><stop offset=".5" stopColor="#b7c0ca" /><stop offset="1" stopColor="#8e98a4" />
                </linearGradient>
                <linearGradient id="ic-plastico" x1="0" x2="1" y1="0" y2="1">
                    <stop offset="0" stopColor="#eef0f2" /><stop offset="1" stopColor="#c9cdd2" />
                </linearGradient>
                <linearGradient id="ic-fondo" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stopColor="#c3cad2" /><stop offset="1" stopColor="#a7b0ba" />
                </linearGradient>
            </defs>

            {/* Sombra en la pared */}
            <ellipse cx={CX} cy={H - 6} rx={110} ry={4} fill="currentColor" opacity={0.07} />

            {/* El cuerpo y el fondo, lo que se ve con la puerta abierta */}
            <rect x={CAJA.x - 4} y={CAJA.y - 4} width={CAJA.w + 8} height={CAJA.h + 8} rx={metal ? 4 : 12} fill={metal ? "#7d8792" : "#aeb4bb"} />
            <rect x={CAJA.x} y={CAJA.y} width={CAJA.w} height={CAJA.h} rx={metal ? 2 : 9} fill="url(#ic-fondo)" />
            {RIELES.map((y) => (
                <g key={y}>
                    <rect x={DENTRO.x - 4} y={y - 4} width={DENTRO.w + 8} height={8} rx={1} fill="#9aa4ae" stroke="#7d8792" strokeWidth={0.6} />
                    {Array.from({ length: 12 }, (_, i) => <rect key={i} x={DENTRO.x + 4 + i * (DENTRO.w / 12)} y={y - 1.5} width={7} height={3} rx={1.5} fill="#7d8792" />)}
                </g>
            ))}

            <g style={{ opacity: abierta ? 1 : 0 }} className="ic-eq" aria-hidden={!abierta}>
                {piezas.map(({ e, x, y, w }) => (
                    <g key={e.k} role="button" tabIndex={abierta ? 0 : -1} aria-label={e.etiqueta} aria-pressed={elegido === e.id} style={{ cursor: "pointer" }}
                        onClick={() => alElegir(e.id)} onKeyDown={tecla(() => alElegir(e.id))}>
                        <Equipo tipo={e.tipo} puertos={e.puertos} x={x} y={y} w={w} />
                        {elegido === e.id && <rect x={x - 3} y={y - 3} width={w + 6} height={ALTO_EQ + 6} rx={5} fill="none" stroke="var(--accion)" strokeWidth={2} />}
                    </g>
                ))}
                {libre && alAgregar && (
                    <g className="ic-hueco" role="button" tabIndex={abierta ? 0 : -1} aria-label="Agregar un equipo en el riel" style={{ cursor: "pointer" }}
                        onClick={alAgregar} onKeyDown={tecla(alAgregar)}>
                        <rect x={libre.x} y={libre.y + 6} width={Math.min(libre.w, 60)} height={ALTO_EQ - 12} rx={4} fill="rgba(255,255,255,.35)" stroke="#6b7682" strokeDasharray="4 3" />
                        <text x={libre.x + Math.min(libre.w, 60) / 2} y={libre.y + ALTO_EQ / 2 + 5} textAnchor="middle" fontSize={16} fontWeight={600} fill="#4a5560">+</text>
                    </g>
                )}
                {sobran > 0 && <text x={CAJA.x + CAJA.w - 14} y={CAJA.y + CAJA.h - 10} textAnchor="end" fontSize={9} fontWeight={700} fill="#3e464f">+{sobran} más</text>}
                {total === 0 && <text x={CX} y={CAJA.y + CAJA.h - 14} textAnchor="middle" fontSize={9.5} fill="#3e464f">Vacía: tocá el + para agregar</text>}
            </g>

            {/* La puerta: gira sobre la bisagra izquierda */}
            <g className="ic-puerta" role="button" tabIndex={0} aria-label={abierta ? "Cerrar la puerta" : "Abrir la puerta"} aria-expanded={abierta}
                // Abierta, la puerta gira más de 90° hacia afuera: de frente se ve como una franja angosta a la
                // izquierda de la bisagra. Un scaleX negativo lo dibuja así sin 3D (que el SVG no hace igual en
                // todos los navegadores).
                style={{ cursor: "pointer", transform: abierta ? "scaleX(-0.17)" : "none" }}
                onClick={alAlternar} onKeyDown={tecla(alAlternar)}>
                <rect x={CAJA.x} y={CAJA.y} width={CAJA.w} height={CAJA.h} rx={metal ? 2 : 9} fill={metal ? "url(#ic-metal)" : "url(#ic-plastico)"} stroke={metal ? "#6d7680" : "#9ea5ad"} />
                {metal ? (<>
                    {/* Bisagras, burlete y cerradura */}
                    <rect x={CAJA.x - 3} y={CAJA.y + 26} width={6} height={22} rx={2} fill="#6d7680" />
                    <rect x={CAJA.x - 3} y={CAJA.y + CAJA.h - 48} width={6} height={22} rx={2} fill="#6d7680" />
                    <rect x={CAJA.x + 8} y={CAJA.y + 8} width={CAJA.w - 16} height={CAJA.h - 16} rx={2} fill="none" stroke="#8e98a4" strokeWidth={1} />
                    <circle cx={CAJA.x + CAJA.w - 22} cy={CAJA.y + CAJA.h / 2} r={7} fill="#4b535d" />
                    <rect x={CAJA.x + CAJA.w - 23.5} y={CAJA.y + CAJA.h / 2 - 4} width={3} height={8} rx={1} fill="#c9d0d8" />
                    {/* Ventilación */}
                    {Array.from({ length: 5 }, (_, i) => <rect key={i} x={CAJA.x + 30} y={CAJA.y + CAJA.h - 40 + i * 5} width={46} height={2} rx={1} fill="#7d8792" />)}
                </>) : (<>
                    {[[14, 14], [CAJA.w - 14, 14], [14, CAJA.h - 14], [CAJA.w - 14, CAJA.h - 14]].map(([dx, dy]) => (
                        <g key={`${dx}-${dy}`}>
                            <circle cx={CAJA.x + dx} cy={CAJA.y + dy} r={5} fill="#d6dadf" stroke="#9ea5ad" />
                            <line x1={CAJA.x + dx - 3} y1={CAJA.y + dy} x2={CAJA.x + dx + 3} y2={CAJA.y + dy} stroke="#7d8792" strokeWidth={1.2} />
                        </g>
                    ))}
                    <rect x={CAJA.x + 24} y={CAJA.y + 24} width={CAJA.w - 48} height={CAJA.h - 48} rx={6} fill="none" stroke="#c3c8ce" />
                </>)}
                {/* Chapa con el nombre: del lado de afuera, no se ve con la puerta abierta */}
                <g style={{ opacity: abierta ? 0 : 1 }}>
                <rect x={CX - 34} y={CAJA.y + 36} width={68} height={22} rx={3} fill="#f8fafc" stroke="#9ea5ad" strokeWidth={0.8} />
                <text x={CX} y={CAJA.y + 51} textAnchor="middle" fontSize={11} fontWeight={800} fill="#1f2730" style={{ fontVariantNumeric: "tabular-nums" }}>{nombre}</text>
                <text x={CX} y={CAJA.y + CAJA.h / 2 + 22} textAnchor="middle" fontSize={9.5} fontWeight={600} fill="#3e464f">
                    {total ? `${total} ${total === 1 ? "equipo" : "equipos"} adentro` : "Sin equipos"} · tocá para abrir
                </text>
                </g>
            </g>
        </svg>
    );
}
