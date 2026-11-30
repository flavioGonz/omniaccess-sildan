/**
 * La decisión de acceso de una matrícula, para la aplicación (openspec motor-unico-decision-lpr).
 *
 * La regla vive en `lib-decision-lpr.js`, en la raíz, porque también la usan `server.js` (la
 * lectora ANPR) y `vision-relectura.js`, que son CommonJS. Acá se la trae con `require` —como a
 * las otras librerías compartidas con los procesos— y se le ponen los tipos. NO es una copia:
 * las cuatro copias de la regla que había son justo lo que este cambio vino a sacar.
 *
 * Lo que es sólo de pantalla —`fraseDelPorque`, que convierte el porqué guardado en el evento en
 * lo que lee una persona— está en `porque-lpr.ts` y se reexporta desde acá.
 */

import type { BarreraLpr, CaminoLpr, DecisionLpr, DeQuienLpr, EventoLpr, LecturaLpr, PorqueLpr, ReglaLpr } from "@/lib/porque-lpr";

/** La lectura como la manda cada camino, antes de limpiarla (confianza de 0 a 100). */
export type LecturaCruda = { lector?: "camara" | "omnivision"; confianza?: number | null; lecturas?: number | null; cuadros?: number | null; dudas?: unknown; molde?: unknown };

export type { BarreraLpr, CaminoLpr, DecisionLpr, DeQuienLpr, EventoLpr, PorqueLpr, ReglaLpr, FrasePorque } from "@/lib/porque-lpr";
/** La frase de la ficha vive en porque-lpr.ts, que no trae la regla: la ficha corre en el navegador. */
export { fraseDelPorque, REGLA_DICE } from "@/lib/porque-lpr";

/** La credencial del padrón tal como la trae la regla: con la persona y su lote. */
export type CredencialLpr = { id: string; userId: string; user: { id: string; name: string; role?: string; vip?: boolean; unit?: { id?: string; name: string; lot?: string | null } | null } | null };
export type VigilanciaLpr = { label: string; category: string; color: string | null; motivo: string | null; origen: string; source: string; notify: boolean };
export type ProveedorLpr = { quien: string; lote: string | null; lotes: string[]; cuando: string; enHorario: boolean; unitId: string; detalle?: string };
export type InvitadoLpr = { guestId: string; invitationId: string; nombre: string | null; anfitrion: string | null; lote: string | null; chapa: string };
export type HechosLpr = {
    chapa: string; leida: boolean; camara: "blanca" | "negra" | null; modo: "WHITELIST" | "BLACKLIST";
    negra: { negra: boolean; motivo: string | null; origen: string | null; watch: VigilanciaLpr | null };
    credencial: CredencialLpr | null; proveedor: ProveedorLpr | null; invitado: InvitadoLpr | null; invitadoParecido: InvitadoLpr | null; fallas: string[];
};
export type ResultadoLpr = { decision: DecisionLpr; regla: ReglaLpr; evento: EventoLpr; de: DeQuienLpr | null; parecida: PorqueLpr["parecida"] };
export type EvaluacionLpr = ResultadoLpr & {
    porque: PorqueLpr; hechos: HechosLpr; nueva: ResultadoLpr; vieja: ResultadoLpr; unica: boolean;
    textos: { negra: string | null; proveedor: string | null; invitado: string | null };
    credencial: CredencialLpr | null; negra: HechosLpr["negra"];
    proveedor: ProveedorLpr | null;
};
export type ReevaluacionLpr = EvaluacionLpr & {
    previo: { id: string; timestamp: Date; decision: string; porque: unknown; details: string | null; plateDetected: string | null; credentialId: string | null };
    noSeguir: boolean;
    datos: { plateDetected: string; plateNumber: string; accessType: "PLATE"; userId: string | null; credentialId: string | null; decision: DecisionLpr; porque: PorqueLpr };
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const L = require("../../lib-decision-lpr.js") as {
    evaluar(prisma: unknown, o: { chapa: string; instante: Date; camino: CaminoLpr; camara?: "blanca" | "negra" | null; sinLeer?: boolean; antes?: unknown; decisionAnterior?: string | null; lectura?: LecturaCruda | null }): Promise<EvaluacionLpr>;
    anotarRepeticion(prisma: unknown, eventoId: string, capa: "pasada" | "rebote" | "quieto" | "doble", hasta?: Date | number | string): Promise<boolean>;
    lecturaDe(l: LecturaCruda | null | undefined): LecturaLpr | null;
    reevaluar(prisma: unknown, o: { eventoId: string; chapa: string; camino: CaminoLpr; lectura?: LecturaCruda | null }): Promise<ReevaluacionLpr | null>;
    corregirPorRelectura(prisma: unknown, o: { eventoId: string; omni: string; confianza?: number | null }): Promise<{ aplicar: boolean; motivo: string; r?: ReevaluacionLpr; camara?: string }>;
    decidir(h: Partial<HechosLpr>): ResultadoLpr;
    comoAntes(h: Partial<HechosLpr>, camino: CaminoLpr): ResultadoLpr;
    hechosDe(prisma: unknown, chapa: string, instante: Date, o?: { camara?: "blanca" | "negra" | null; sinLeer?: boolean }): Promise<HechosLpr>;
    barreraDeServidor(decision: string, texto: string | null): BarreraLpr;
    unicaPrendida(prisma: unknown): Promise<boolean>;
    olvidarAjuste(): void;
    AJUSTE: string;
};

export const { evaluar, reevaluar, corregirPorRelectura, anotarRepeticion, lecturaDe, decidir, comoAntes, hechosDe, barreraDeServidor, unicaPrendida, olvidarAjuste } = L;
/** La clave del ajuste que prende la regla única. Apagado: se decide como antes y se anota la diferencia. */
export const AJUSTE_DECISION_UNICA = L.AJUSTE;
