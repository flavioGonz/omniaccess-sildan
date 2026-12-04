/** Por qué no abre un vivo (lib/vivo-motivo) y los flujos que ofrece un grabador (lib/nvr-flujos); 4/12. */
import test from "node:test";
import assert from "node:assert/strict";
import { clasificarFfprobe, streamDeDireccion } from "@/lib/vivo-motivo";
import { flujosDeLista, usaPrincipal, esSubflujoDeCanal } from "@/lib/nvr-flujos";

test("motivo: la clave rechazada se reconoce, y de la salida no sale nada más que la categoría", () => {
    // Lo que escribe ffprobe trae la dirección con su clave: acá entra entera y sale sólo «clave».
    const salida = "[rtsp @ 0x5e23] method DESCRIBE failed: 401 Unauthorized\nrtsp://admin:no-es-una-clave-real@10.0.0.9:554/Streaming/Channels/102: Server returned 401 Unauthorized (authorization failed)";
    assert.equal(clasificarFfprobe(salida, false), "clave");
});
test("motivo: cada falla en su categoría", () => {
    // Tal como lo escribe el ffprobe del lab, con el código pegado al texto («404Not Found»).
    assert.equal(clasificarFfprobe("[rtsp @ 0x641a] method DESCRIBE failed: 404Not Found\nrtsp://u:c@10.0.0.2:554/Streaming/Channels/102: Server returned 404 Not Found", false), "sin-flujo");
    assert.equal(clasificarFfprobe("[rtsp @ 0x641a] method DESCRIBE failed: 401Unauthorized", false), "clave");
    assert.equal(clasificarFfprobe("method DESCRIBE failed: 404 Not Found\nServer returned 404 Not Found", false), "sin-flujo");
    assert.equal(clasificarFfprobe("method SETUP failed: 453 Not Enough Bandwidth", false), "ocupada");
    assert.equal(clasificarFfprobe("Connection refused", false), "sin-conexion");
    assert.equal(clasificarFfprobe("", true), "sin-conexion");   // se cortó por tiempo sin decir nada
    assert.equal(clasificarFfprobe("Invalid data found when processing input", false), "otro");
});
test("motivo: si el video abre, no hay motivo", () => {
    assert.equal(clasificarFfprobe("video\n", false), null);
    // Un aviso del decodificador junto al video no lo vuelve una falla.
    assert.equal(clasificarFfprobe("[hevc @ 0x5a22] vps_reserved_three_2bits is not three\nvideo\n", false), null);
});
test("motivo: el nombre del stream sale de la dirección del vivo, y sólo si es un nombre de los nuestros", () => {
    assert.equal(streamDeDireccion("/go2rtc/api/stream.mp4?src=lpr_perim-36&video=h264"), "lpr_perim-36");
    assert.equal(streamDeDireccion("/go2rtc/api/stream.m3u8?src=lpr_nvrch-cmx7p8-1_hd&mp4"), "lpr_nvrch-cmx7p8-1_hd");
    assert.equal(streamDeDireccion("/go2rtc/api/stream.mp4?src=rtsp%3A%2F%2F10.0.0.1%2Fx"), null);
    assert.equal(streamDeDireccion("/go2rtc/api/stream.mp4"), null);
});

const LISTA = (ids: number[]) => `<StreamingChannelList version="2.0">${ids.map((i) => `<StreamingChannel version="2.0"><id>${i}</id><channelName>Camera</channelName><Video><videoInputChannelID>${Math.floor(i / 100)}</videoInputChannelID></Video></StreamingChannel>`).join("")}</StreamingChannelList>`;
test("flujos: el canal sin subflujo sale del principal; los demás no cambian", () => {
    // Como el NVR .124 del lab: el canal 1 lista 101 y 104; el 2, 201, 202 y 204.
    const f = flujosDeLista(LISTA([101, 104, 201, 202, 204, 301, 302]));
    assert.deepEqual([...f].sort((a, b) => a - b), [101, 104, 201, 202, 204, 301, 302]);
    assert.equal(usaPrincipal(f, 1), true);
    assert.equal(usaPrincipal(f, 2), false);
    assert.equal(usaPrincipal(f, 3), false);
    assert.equal(usaPrincipal(f, 9), false);   // un canal que el grabador no lista: no se inventa nada
});
test("flujos: sin lista, o con una lista que no muestra ningún subflujo, no se toca nada", () => {
    assert.equal(usaPrincipal(null, 1), false);
    assert.equal(usaPrincipal(new Set(), 1), false);
    // Un grabador que sólo lista principales no son dieciséis cámaras sin subflujo.
    assert.equal(usaPrincipal(flujosDeLista(LISTA([101, 201, 301])), 1), false);
    assert.equal(flujosDeLista("<html>no es una lista</html>").size, 0);
});
test("flujos: se reconoce el subflujo que quedó registrado de antes", () => {
    assert.equal(esSubflujoDeCanal("rtsp://u:c@10.0.0.2:554/Streaming/Channels/102", 1), true);
    assert.equal(esSubflujoDeCanal("rtsp://u:c@10.0.0.2:554/Streaming/Channels/101", 1), false);
    assert.equal(esSubflujoDeCanal("rtsp://u:c@10.0.0.2:554/Streaming/Channels/1102", 1), false);
    assert.equal(esSubflujoDeCanal("rtsp://u:c@10.0.0.2:554/Streaming/Channels/1102", 11), true);
    assert.equal(esSubflujoDeCanal(null, 1), false);
});
