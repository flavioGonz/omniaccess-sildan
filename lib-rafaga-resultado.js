/**
 * Qué fue cada ráfaga del seguimiento, en una palabra (1/12).
 *
 * Por qué existe. La tasa de las cámaras interiores era «lecturas sobre ráfagas abiertas», y una
 * ráfaga se abre cuando la cámara avisa, haya o no una matrícula para leer. Medido el 30/11 en el
 * lab, de 128 ráfagas por aviso: 40 no tenían ninguna chapa a la vista (una persona, una bicicleta,
 * un auto de costado), 26 sólo releyeron un auto que ya estaba estacionado, 35 dieron una lectura
 * nueva y en 27 había algo parecido a una chapa que no se llegó a leer. Las cuatro iban al mismo
 * divisor: de esas 128 daba 27 % (y 11 % sumando las cámaras que disparan por escena). Contando
 * sólo las que tenían una chapa nueva para leer son 35 de 62: 56 %.
 *
 * Acá cada ráfaga termina en UNA de cuatro clases, y la tasa pasa a ser
 * útiles / (útiles + fallidas): de las veces que hubo una chapa nueva para leer, cuántas se leyó.
 * Las vacías y las relecturas no se esconden: se guardan y se muestran al lado.
 *
 * Lo que esto NO sabe: en una ráfaga «vacía» el lector no encontró ninguna chapa en ningún cuadro.
 * Casi siempre es que no había (lo que disparó no era un auto); pero una chapa tan chica o tan
 * oscura que el detector ni la propone cae acá también. Por eso el número de vacías se muestra:
 * una cámara con muchas hay que mirarla, no darla por buena.
 *
 * Sin base ni red: lo usa el worker del seguimiento y lo cubren las pruebas.
 */
"use strict";

/** Las cuatro clases. Los nombres son los de las columnas de TrackingCamaraMuestra. */
const VACIA = "vacias", RELEIDA = "releidas", UTIL = "utiles", FALLIDA = "fallidas";

/**
 * Qué fue una lectura que el seguimiento le mandó a la aplicación, según lo que ésta contestó
 * (POST /api/tracking/sighting):
 *  · "nueva"     — un vehículo que no se venía viendo: una pasada, o el primer avistamiento de uno
 *                  que queda fuera de la zona.
 *  · "relectura" — el mismo vehículo otra vez: repetido dentro de la ventana, quieto en el mismo
 *                  lugar del cuadro, o el ocupante de un lugar de la franja.
 *  · "fuera"     — una lectura buena que la aplicación no guarda porque cayó fuera de la zona y
 *                  las estadías están apagadas. No es un fallo del lector: es una decisión de la
 *                  configuración, y para la ráfaga vale lo mismo que una relectura.
 *  · "ruido"     — la aplicación la descartó: el texto no parece matrícula o el recuadro no puede
 *                  ser una chapa. No es una lectura.
 *  · "error"     — la aplicación no contestó bien. No dice nada del lector: esa ráfaga no se cuenta.
 */
function claseDeLectura(resp) {
    if (!resp || !(resp.status >= 200 && resp.status < 300)) return "error";
    if (resp.ignorado === "repetido") return "relectura";
    if (resp.ignorado) return "ruido";
    if (resp.repetido || resp.quieto) return "relectura";
    if (resp.estado === "IGNORADA") return "fuera";
    return resp.estado ? "nueva" : "ruido";
}

/**
 * La clase de la ráfaga entera.
 *  · detecciones — cuántas chapas propuso el lector entre todos los cuadros (0 = ninguna a la vista).
 *  · nuevas      — lecturas aceptadas de vehículos nuevos.
 *  · relecturas  — lecturas aceptadas de vehículos que ya se venían viendo, los rebotes y las
 *                  que quedaron fuera de la zona.
 *  · cerca       — candidatas que casi llegan a la confianza: había una chapa y no se pudo leer.
 *
 * Una relectura sólo excusa a la ráfaga si no quedó nada «cerca»: si junto al auto estacionado
 * había otra chapa que casi se lee, lo que disparó fue ese otro auto y se perdió.
 */
function resultadoDeRafaga({ detecciones = 0, nuevas = 0, relecturas = 0, cerca = 0 } = {}) {
    if (!detecciones) return VACIA;
    if (nuevas > 0) return UTIL;
    if (relecturas > 0 && !cerca) return RELEIDA;
    return FALLIDA;
}

module.exports = { claseDeLectura, resultadoDeRafaga, VACIA, RELEIDA, UTIL, FALLIDA };
