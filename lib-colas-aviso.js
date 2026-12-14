"use strict";
/**
 * «Entró un evento»: se le avisa al vigía para que reparta ya, sin esperar su vuelta de cada 10 s
 * (colas de operadores, 14/12; Mauricio: «¿usás BullMQ para mejorar el encolamiento?»).
 *
 * BullMQ se usa para lo que es bueno: despertar a UN solo consumidor, aunque el aviso salga de varios
 * procesos, y no perder el aviso si el vigía se está reiniciando. Lo que NO vive en BullMQ es quién tiene
 * cada evento: eso está en la base (AlarmaAtendida, ClienteTomado), donde se puede consultar, auditar y
 * sobrevive a que Redis se vacíe.
 *
 * Si Redis no está, no pasa nada: el evento ya quedó guardado y la vuelta de cada 10 s lo reparte igual.
 */
const NOMBRE = "colas";
let cola = null, ultimo = 0;

function llegoEvento() {
    // A lo sumo un aviso por segundo: en una ráfaga de 20 eventos alcanza con una vuelta.
    const ahora = Date.now();
    if (ahora - ultimo < 1000) return;
    ultimo = ahora;
    try {
        if (!cola) {
            const { Queue } = require("bullmq"); const IORedis = require("ioredis");
            const conexion = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379", { maxRetriesPerRequest: 1, connectTimeout: 2000, enableOfflineQueue: false, retryStrategy: (n) => Math.min(30_000, n * 2000) });
            conexion.on("error", () => { /* sin Redis reparte la vuelta de cada 10 s */ });
            cola = new Queue(NOMBRE, { connection: conexion });
            cola.on("error", () => { });
        }
        cola.add("evento", { t: ahora }, { removeOnComplete: true, removeOnFail: true, attempts: 1 }).catch(() => { });
    } catch { /* ver arriba */ }
}

module.exports = { NOMBRE, llegoEvento };
