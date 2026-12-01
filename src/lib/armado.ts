import { prisma } from "@/lib/prisma";
// La lógica vive en un archivo que también carga el proceso de eventos (server.js): una sola versión.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const base = require("../../lib-armado.js");

export type Franja = [string, string];
export type ConfigArmado = { activo: boolean; desarmado: Record<string, Franja[]>; manual: { estado: "armado" | "desarmado"; hasta: number | null; desde: number; por: string | null } | null };
export type EstadoArmado = { armado: boolean; motivo: string; hasta: number | null; manual: boolean; horario: boolean };

export const leerArmado = (): Promise<ConfigArmado> => base.leer(prisma, true);
export const estadoArmado = async (): Promise<EstadoArmado> => base.estadoDe(await base.leer(prisma, true));
export const guardarArmado = (cfg: ConfigArmado): Promise<ConfigArmado> => base.guardar(prisma, cfg);
export const armarAMano = (quiere: "armado" | "desarmado", por: string | null): Promise<{ cfg: ConfigArmado; estado: EstadoArmado }> => base.aMano(prisma, quiere, por);
export const estadoDe = (cfg: ConfigArmado, ms?: number): EstadoArmado => base.estadoDe(cfg, ms);
