/** La calidad de un flujo leída de su SDP (lib/calidad-video, 8/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { calidadDeSdp, nombreDeResolucion } from "@/lib/calidad-video";

// SDP de una Hikvision del lab (8/12), tal cual lo guarda go2rtc, sin direcciones.
const HIK_265 = `v=0
o=- 1796727364128273 1796727364128273 IN IP4 0.0.0.0
s=Media Presentation
e=NONE
b=AS:5050
t=0 0
m=video 0 RTP/AVP 96
c=IN IP4 0.0.0.0
b=AS:5000
a=recvonly
a=x-dimensions:2688,1520
a=rtpmap:96 H265/90000
a=fmtp:96 sprop-vps=QAEMAf//AWAAAAMAgAAAAwAAAwCWrAk=; sprop-sps=QgEBAWAAAAMAgAAAAwAAAwCWoAFQIAXx/ja7tTd3JdYC3AQEBBAAAD6AAAdTByHe5RABb2AAZ1cAC3sAAzq4gA==; sprop-pps=RAHBcrCcHA5iQA==
a=appversion:1.0
`;

// Los SPS de abajo los generó ffmpeg (x264/x265) con el tamaño y los cuadros que dice cada caso.
const sdp264 = (juego: string, extra = "") => `v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1; sprop-parameter-sets=${juego}; profile-level-id=640028\r\n${extra}`;

test("Hikvision H.265: perfil, nivel, resolución y bitrate declarado salen del SDP", () => {
    const c = calidadDeSdp(HIK_265);
    assert.deepEqual(c, { codec: "H265", perfil: "Main", nivel: "5.0", ancho: 2688, alto: 1520, fps: null, kbpsDeclarado: 5000, audio: null });
});

test("H.265 sin x-dimensions (Dahua): la resolución se lee del SPS", () => {
    const c = calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H265/90000\na=fmtp:96 sprop-sps=QgEBAWAAAAMAkAAAAwAAAwB4oAPAgBDlllZpJMrwFoCAAAADAIAAAAyE; sprop-pps=RAHBcrRiQA==\n");
    assert.equal(`${c.ancho}x${c.alto}`, "1920x1080");
    assert.equal(c.perfil, "Main"); assert.equal(c.nivel, "4.0");
    const chico = calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H265/90000\na=fmtp:96 sprop-sps=QgEBAWAAAAMAkAAAAwAAAwA/oAUCAWlllZpJMrwFoCAAAAMAIAAAAwFB\n");
    assert.equal(`${chico.ancho}x${chico.alto}`, "640x360");
});

test("H.264: tamaño (con el recorte de 1088 a 1080), perfil, nivel y cuadros por segundo del SPS", () => {
    const casos: [string, string, string, string, number][] = [
        ["Z2QAKKzZQHgCJ+XARAAAAwAEAAADAMg8YMZY,aO+Pyw==", "1920x1080", "High", "4.0", 25],
        ["Z01AH+ygKALdgIgAAAMACAAAAwDweMGMsA==,aO+PyA==", "1280x720", "Main", "3.1", 15],
        ["Z0LAFtoCwEmwEQAAAwABAAADABgPFi6g,aM4PyA==", "704x576", "Baseline", "2.2", 12],
        ["Z2QAMqzZQCgAtbARAAADAAEAAAMAKA8YMZY=,aO+Pyw==", "2560x1440", "High", "5.0", 20],
    ];
    for (const [juego, tam, perfil, nivel, fps] of casos) {
        const c = calidadDeSdp(sdp264(juego));
        assert.equal(`${c.ancho}x${c.alto}`, tam, juego);
        assert.equal(c.perfil, perfil); assert.equal(c.nivel, nivel); assert.equal(c.fps, fps); assert.equal(c.codec, "H264");
    }
});

test("lo que declara la cámara gana cuando el SPS no lo trae: a=framerate, y perfil por profile-level-id", () => {
    const c = calidadDeSdp("m=video 0 RTP/AVP 96\nb=AS:1024\na=framerate:12.500000\na=rtpmap:96 H264/90000\na=fmtp:96 packetization-mode=1;profile-level-id=4D401F\n");
    assert.deepEqual(c, { codec: "H264", perfil: "Main", nivel: "3.1", ancho: null, alto: null, fps: 12.5, kbpsDeclarado: 1024, audio: null });
});

test("audio: por nombre, por número fijo, y sólo el primero", () => {
    assert.equal(calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H264/90000\nm=audio 0 RTP/AVP 104\na=rtpmap:104 MPEG4-GENERIC/16000/1\n").audio, "AAC 16 kHz");
    assert.equal(calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H264/90000\nm=audio 0 RTP/AVP 8\na=rtpmap:8 PCMA/8000\n").audio, "G.711 A");
    assert.equal(calidadDeSdp("m=audio 0 RTP/AVP 0\nm=video 0 RTP/AVP 96\na=rtpmap:96 H265/90000\n").audio, "G.711 µ");
    assert.equal(calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H264/90000\n").audio, null);
});

test("nunca tira: sin SDP, con basura o con un SPS cortado", () => {
    const vacia = { codec: null, perfil: null, nivel: null, ancho: null, alto: null, fps: null, kbpsDeclarado: null, audio: null };
    assert.deepEqual(calidadDeSdp(null), vacia);
    assert.deepEqual(calidadDeSdp("cualquier cosa"), vacia);
    const cortado = calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H264/90000\na=fmtp:96 sprop-parameter-sets=Z2QA,aO+Pyw==\n");
    assert.equal(cortado.codec, "H264"); assert.equal(cortado.ancho, null);
    assert.equal(calidadDeSdp("m=video 0 RTP/AVP 96\na=rtpmap:96 H265/90000\na=fmtp:96 sprop-sps=%%%\n").ancho, null);
});

test("nombreDeResolucion: cómo se le dice a cada tamaño", () => {
    assert.equal(nombreDeResolucion(2688, 1520), "4 MP");
    assert.equal(nombreDeResolucion(1920, 1080), "1080p");
    assert.equal(nombreDeResolucion(3840, 2160), "4K");
    assert.equal(nombreDeResolucion(1280, 720), "720p");
    assert.equal(nombreDeResolucion(704, 576), "576p");
    assert.equal(nombreDeResolucion(2560, 1440), "4 MP");
    assert.equal(nombreDeResolucion(352, 288), "288p");
    assert.equal(nombreDeResolucion(640, 360), "360p");
    assert.equal(nombreDeResolucion(null, 1080), null);
});
