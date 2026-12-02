/** Los flujos de video de una cámara (lib/flujo-video, 2/12): leer, validar y escribir el XML de ISAPI. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarCambios, bitratesPara, consejos, diferencia, leerFlujo, leerOpciones, loQueNoQuedo, resumenFlujo, type Flujo } from "@/lib/flujo-video";

// La forma de lo que devuelve una Hikvision en /ISAPI/Streaming/channels/101 (los valores son de ejemplo).
const CANAL = `<?xml version="1.0" encoding="UTF-8"?>
<StreamingChannel version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">
<id>101</id><channelName>Camera 01</channelName><enabled>true</enabled>
<Transport><maxPacketSize>1000</maxPacketSize><ControlProtocolList><ControlProtocol><streamingTransport>RTSP</streamingTransport></ControlProtocol></ControlProtocolList>
<Security><enabled>true</enabled><certificateType>digest</certificateType></Security></Transport>
<Video>
<enabled>true</enabled><videoInputChannelID>1</videoInputChannelID>
<videoCodecType>H.265</videoCodecType><videoScanType>progressive</videoScanType>
<videoResolutionWidth>2688</videoResolutionWidth><videoResolutionHeight>1520</videoResolutionHeight>
<videoQualityControlType>VBR</videoQualityControlType><constantBitRate>4096</constantBitRate><fixedQuality>60</fixedQuality>
<vbrUpperCap>6144</vbrUpperCap><vbrLowerCap>32</vbrLowerCap>
<maxFrameRate>2500</maxFrameRate><keyFrameInterval>4000</keyFrameInterval><snapShotImageType>JPEG</snapShotImageType>
<H265Profile>Main</H265Profile><GovLength>100</GovLength>
<SVC><enabled>false</enabled></SVC><PacketType>PS</PacketType><PacketType>RTP</PacketType><smoothing>50</smoothing>
<SmartCodec><enabled>true</enabled></SmartCodec>
</Video>
<Audio><enabled>false</enabled><audioInputChannelID>1</audioInputChannelID><audioCompressionType>G.711ulaw</audioCompressionType></Audio>
</StreamingChannel>`;
const OPCIONES = `<StreamingChannel version="2.0"><id>101</id>
<Video>
<enabled opt="true">true</enabled>
<videoCodecType opt="H.264,H.265">H.265</videoCodecType>
<videoResolutionWidth opt="2688,1920,1280">2688</videoResolutionWidth><videoResolutionHeight opt="1520,1080,720">1520</videoResolutionHeight>
<videoQualityControlType opt="CBR,VBR">VBR</videoQualityControlType>
<constantBitRate min="32" max="8192">4096</constantBitRate><vbrUpperCap min="32" max="8192">6144</vbrUpperCap>
<maxFrameRate opt="2500,2000,1500,1200,1000,600,400,200,100,50">2500</maxFrameRate>
<GovLength min="1" max="400">100</GovLength>
</Video></StreamingChannel>`;

test("lee lo que la cámara tiene puesto, sin confundir los «enabled» de otros bloques", () => {
    const f = leerFlujo(CANAL)!;
    assert.deepEqual(f, { codec: "H.265", ancho: 2688, alto: 1520, fps: 25, modo: "VBR", kbps: 6144, gop: 100, smart: true });
    assert.equal(resumenFlujo(f), "H.265+ · 2688×1520 · 25 c/s · variable hasta 6144 kbps");
    assert.equal(leerFlujo("<ResponseStatus><statusCode>4</statusCode></ResponseStatus>"), null);
});
test("en bitrate constante el número es el fijo, no el tope del variable", () => {
    assert.equal(leerFlujo(CANAL.replace(">VBR<", ">CBR<"))!.kbps, 4096);
});
test("lee lo que la cámara acepta: los anchos y altos van de a pares por posición", () => {
    const o = leerOpciones(OPCIONES);
    assert.deepEqual(o.codecs, ["H.264", "H.265"]);
    assert.deepEqual(o.resoluciones, [{ ancho: 2688, alto: 1520 }, { ancho: 1920, alto: 1080 }, { ancho: 1280, alto: 720 }]);
    assert.deepEqual(o.fps.slice(0, 3), [25, 20, 15]); assert.ok(o.fps.includes(0.5));
    assert.deepEqual(o.kbps, { min: 32, max: 8192 }); assert.deepEqual(o.gop, { min: 1, max: 400 });
    // Una cámara que no informa sus opciones: nada contra qué validar, y no se inventa.
    assert.deepEqual(leerOpciones(""), { codecs: [], resoluciones: [], fps: [], modos: [], kbps: null, gop: null });
});
test("escribir toca sólo lo pedido y el resto del XML vuelve como vino", () => {
    const { xml, errores } = aplicarCambios(CANAL, { ancho: 1920, alto: 1080, fps: 15, gop: 30 }, leerOpciones(OPCIONES));
    assert.deepEqual(errores, []);
    assert.deepEqual(leerFlujo(xml), { codec: "H.265", ancho: 1920, alto: 1080, fps: 15, modo: "VBR", kbps: 6144, gop: 30, smart: true });
    // Lo que no se pidió no cambió: se comparan los dos XML sacando los cuatro campos tocados.
    const sin = (x: string) => x.replace(/<(videoResolutionWidth|videoResolutionHeight|maxFrameRate|GovLength)>[^<]*</g, "<$1><");
    assert.equal(sin(xml), sin(CANAL));
    assert.match(xml, /<maxFrameRate>1500</);
    assert.match(xml, /<Security><enabled>true<\/enabled>/, "el «enabled» de Security no se toca");
});
test("cambiar el códec: si el XML trae sólo el perfil del anterior, se saca; si trae los dos, no se tocan", () => {
    const { xml, errores } = aplicarCambios(CANAL, { codec: "H.264" }, leerOpciones(OPCIONES));
    assert.deepEqual(errores, []);
    assert.match(xml, /<videoCodecType>H\.264</); assert.doesNotMatch(xml, /H265Profile|H264Profile/);
    // Como vienen las cámaras del lab: los dos perfiles, cada códec con el suyo.
    const dos = CANAL.replace("<H265Profile>Main</H265Profile>", "<H264Profile>High</H264Profile><H265Profile>Main</H265Profile>");
    const r = aplicarCambios(dos, { codec: "H.264" }, leerOpciones(OPCIONES)).xml;
    assert.match(r, /<H264Profile>High<\/H264Profile><H265Profile>Main<\/H265Profile>/);
});
test("el códec inteligente se puede cambiar si el flujo lo trae, aunque las opciones no lo nombren", () => {
    assert.deepEqual(aplicarCambios(CANAL, { smart: false }, leerOpciones(OPCIONES)).errores, []);
    const sin = CANAL.replace("<SmartCodec><enabled>true</enabled></SmartCodec>", "");
    assert.equal(leerFlujo(sin)!.smart, null);
    assert.equal(aplicarCambios(sin, { smart: true }, leerOpciones(OPCIONES)).errores.length, 1);
});
test("el códec inteligente se apaga en SU bloque, no en el primer «enabled» que aparezca", () => {
    const { xml } = aplicarCambios(CANAL, { smart: false }, leerOpciones(OPCIONES));
    assert.match(xml, /<SmartCodec><enabled>false<\/enabled><\/SmartCodec>/);
    assert.match(xml, /<Video>\s*<enabled>true<\/enabled>/, "el video sigue prendido");
    assert.match(xml, /<SVC><enabled>false<\/enabled><\/SVC>/);
});
test("el bitrate va al campo del modo que queda", () => {
    const op = leerOpciones(OPCIONES);
    // Variable: el número es el tope.
    assert.match(aplicarCambios(CANAL, { kbps: 2048 }, op).xml, /<vbrUpperCap>2048<\/vbrUpperCap>/);
    assert.match(aplicarCambios(CANAL, { kbps: 2048 }, op).xml, /<constantBitRate>4096</, "el fijo queda como estaba");
    // De variable a constante con el mismo número que ya tenía el tope: va al fijo.
    const c = aplicarCambios(CANAL, { modo: "CBR", kbps: 6144 }, op).xml;
    assert.match(c, /<videoQualityControlType>CBR</); assert.match(c, /<constantBitRate>6144</);
    assert.equal(leerFlujo(c)!.kbps, 6144);
});
test("lo que la cámara no ofrece no se le manda, y se dice cuál fue", () => {
    const op = leerOpciones(OPCIONES);
    const malos = aplicarCambios(CANAL, { codec: "MJPEG", ancho: 3840, alto: 2160, fps: 30, kbps: 20000, gop: 900 }, op);
    assert.equal(malos.errores.length, 5); assert.equal(malos.xml, CANAL, "con un error no se cambia nada");
    assert.match(malos.errores.join(" "), /MJPEG/); assert.match(malos.errores.join(" "), /3840×2160/); assert.match(malos.errores.join(" "), /entre 32 y 8192/);
    // Un par de ancho y alto que no es de la lista (los dos valores existen, pero no juntos).
    assert.equal(aplicarCambios(CANAL, { ancho: 1920, alto: 720 }, op).errores.length, 1);
    // Sin lista de opciones no hay contra qué validar: pasa (la cámara decide).
    assert.deepEqual(aplicarCambios(CANAL, { fps: 30 }, null).errores, []);
});
test("pedir lo que ya está no cambia el XML", () => {
    assert.equal(aplicarCambios(CANAL, { codec: "H.265", ancho: 2688, alto: 1520, fps: 25, modo: "VBR", kbps: 6144, gop: 100, smart: true }, leerOpciones(OPCIONES)).xml, CANAL);
});
test("después de escribir se compara con lo que quedó", () => {
    const leido: Flujo = { codec: "H.264", ancho: 1920, alto: 1080, fps: 25, modo: "VBR", kbps: 4096, gop: 50, smart: false };
    assert.deepEqual(loQueNoQuedo({ codec: "H.264", ancho: 1920, alto: 1080 }, leido), []);
    assert.deepEqual(loQueNoQuedo({ ancho: 2688, alto: 1520, kbps: 8192 }, leido), ["la resolución", "el bitrate"]);
    assert.equal(loQueNoQuedo({ fps: 15 }, null).length, 1);
});
test("la diferencia manda la resolución de a dos", () => {
    const a = leerFlujo(CANAL)!;
    assert.deepEqual(diferencia(a, { ...a, alto: 1080, ancho: 1920 }), { ancho: 1920, alto: 1080 });
    assert.deepEqual(diferencia(a, { ...a, ancho: 2560 }), { ancho: 2560, alto: 1520 });
    assert.deepEqual(diferencia(a, a), {});
    // Cambiar el modo lleva el bitrate que se ve, aunque el número no haya cambiado.
    assert.deepEqual(diferencia(a, { ...a, modo: "CBR" }), { modo: "CBR", kbps: 6144 });
});
test("los bitrates para elegir respetan el rango de la cámara y no pierden el actual", () => {
    assert.deepEqual(bitratesPara(leerOpciones(OPCIONES), 5000), [128, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 5000, 6144, 8192]);
});
test("consejos: sólo lo que OmniAccess sufre, con el número", () => {
    const p = leerFlujo(CANAL)!;
    const s: Flujo = { codec: "H.265", ancho: 1920, alto: 1080, fps: 25, modo: "VBR", kbps: 1024, gop: 200, smart: false };
    const c = consejos({ principal: p, secundario: s }, { leeMatriculas: true });
    assert.deepEqual(c.map((x) => x.titulo), ["El secundario no está en H.264", "El secundario es grande", "El principal usa el códec inteligente (H.265+)", "Cuadro clave cada 8 s en el secundario"]);
    // Un par bien puesto no dice nada.
    assert.deepEqual(consejos({ principal: { ...p, smart: false, gop: 50 }, secundario: { ...s, codec: "H.264", ancho: 640, alto: 360, gop: 50 } }, { leeMatriculas: true }), []);
    // El principal chico sólo importa si la cámara lee matrículas.
    const chico = { ...p, ancho: 1280, alto: 720, smart: false, gop: 50 };
    assert.equal(consejos({ principal: chico }, { leeMatriculas: false }).length, 0);
    assert.equal(consejos({ principal: chico }, { leeMatriculas: true })[0].titulo, "El principal es chico para leer matrículas");
});
