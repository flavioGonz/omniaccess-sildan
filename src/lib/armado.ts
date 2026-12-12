import { prisma } from "@/lib/prisma";
// La lógica vive en un archivo que también carga el proceso de eventos (server.js): una sola versión.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const base = require("../../lib-armado.js");

export type Franja = [string, string];
/** Un día puntual que manda sobre el horario de la semana, el día entero. */
export type FechaArmado = { dia: string; estado: "armado" | "desarmado" };
export type ConfigArmado = { activo: boolean; desarmado: Record<string, Franja[]>; fechas?: FechaArmado[]; manual: { estado: "armado" | "desarmado"; hasta: number | null; desde: number; por: string | null } | null };
export type EstadoArmado = { armado: boolean; motivo: string; hasta: number | null; manual: boolean; horario: boolean; nivel?: "camara" | "cliente" };

/** `cliente`: el id de un cliente cargado. Con horario propio se lee/guarda el suyo; sin él, el general. */
export const leerArmado = (cliente?: string | null): Promise<ConfigArmado> => base.leer(prisma, true, cliente || null);
export const estadoArmado = async (cliente?: string | null): Promise<EstadoArmado> => base.estadoDe(await base.leer(prisma, true, cliente || null));
export const guardarArmado = (cfg: ConfigArmado, cliente?: string | null): Promise<ConfigArmado> => base.guardar(prisma, cfg, cliente || null);
export const armarAMano = (quiere: "armado" | "desarmado", por: string | null, cliente?: string | null): Promise<{ cfg: ConfigArmado; estado: EstadoArmado }> => base.aMano(prisma, quiere, por, cliente || null);
export const estadoDe = (cfg: ConfigArmado, ms?: number): EstadoArmado => base.estadoDe(cfg, ms);
export const armadoEsPropio = (cliente: string): Promise<boolean> => base.esPropio(prisma, cliente);
export const quitarArmadoPropio = (cliente: string): Promise<void> => base.quitarPropio(prisma, cliente);

// Por cámara (12/12): apagada, o con horario y calendario propios. Ver lib-armado.js → estadoDeEquipo.
export const leerArmadoDeCamara = (deviceId: string): Promise<ConfigArmado | null> => base.leerCamara(prisma, deviceId, true);
export const guardarArmadoDeCamara = (deviceId: string, cfg: ConfigArmado): Promise<ConfigArmado> => base.guardarCamara(prisma, deviceId, cfg);
export const quitarArmadoDeCamara = (deviceId: string): Promise<void> => base.quitarCamara(prisma, deviceId);
export const camarasConArmadoPropio = (): Promise<Record<string, ConfigArmado>> => base.camarasPropias(prisma);
export const estadoDeEquipo = (cliente: string | null, deviceId: string): Promise<EstadoArmado> => base.estadoDeEquipo(prisma, cliente, deviceId);
