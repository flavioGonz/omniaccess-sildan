/**
 * Cuándo dudar del canal principal de un grabador que se registra solo (P2P de Dahua).
 *
 * 29/12: cada sitio cambia de IP pública cada 12 horas (el proveedor renueva la sesión) y la conexión vieja queda
 * muerta sin avisar. El equipo volvía a llamar enseguida desde la IP nueva, pero como el canal viejo seguía «abierto»
 * de este lado, esa llamada se tomaba por una conexión más para el video y el equipo quedaba afuera hasta que el
 * silencio llegaba a 70 s: 249 de los 264 cortes de doce días fueron así. Ahora, si el mismo equipo se presenta
 * desde otra IP, o con el canal callado más de un latido y medio, se le pregunta al canal viejo si sigue ahí.
 */
function hayQueProbar({ ipNueva, ipCanal, calladoMs, latidoMs }) {
    if (!ipCanal) return false;
    return ipNueva !== ipCanal || calladoMs > latidoMs * 1.5;
}

/** Tras la pregunta: sigue vivo si contestó algo después de hecha, o si mientras tanto ya dejó de ser el canal. */
function sigueVivo({ ultimoMs, preguntaMs, esElCanal }) { return !esElCanal || ultimoMs >= preguntaMs; }

module.exports = { hayQueProbar, sigueVivo };
