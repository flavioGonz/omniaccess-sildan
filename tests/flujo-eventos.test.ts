// El flujo de eventos de la cámara: ninguna lectura sale sin su foto del vehículo (lib-flujo-eventos.js, 15/12).
import test from "node:test";
import assert from "node:assert/strict";

type Parte = { cab: string; cuerpo: Buffer };
type Img = { nombre: string | null; buf: Buffer };
type Reloj = { ahora: () => number; poner: (f: () => void, ms: number) => unknown; sacar: (t: unknown) => void };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const F = require("../lib-flujo-eventos.js") as {
    crearLector: (sep: Buffer, alParte: (p: Parte) => void) => (t: Buffer) => void;
    crearArmador: (alEvento: (xml: string, imgs: Img[]) => void, reloj?: Reloj) => { parte: (p: Parte) => void; actividad: () => void; soltar: () => void };
    fotosAnunciadas: (xml: string) => number;
    QUIETO_MS: number; QUIETO_CON_FOTOS_MS: number; TOPE_MS: number;
};

const SEP = Buffer.from("--boundary");
const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(n, 7), Buffer.from([0xff, 0xd9])]);
const XML = (fotos: number) => `<EventNotificationAlert><eventType>ANPR</eventType><ANPR><licensePlate>ABC1234</licensePlate>${"<pictureInfo><fileName>x.jpg</fileName></pictureInfo>".repeat(fotos)}</ANPR></EventNotificationAlert>`;
const parteXml = (xml: string, conLargo = true) => Buffer.from(`--boundary\r\nContent-Type: application/xml; charset="UTF-8"\r\n${conLargo ? `Content-Length: ${Buffer.byteLength(xml)}\r\n` : ""}\r\n${xml}\r\n`);
const parteFoto = (nombre: string, b: Buffer, conLargo = true) => Buffer.concat([Buffer.from(`--boundary\r\nContent-Disposition: form-data; name="${nombre}"; filename="${nombre}"\r\nContent-Type: image/jpeg\r\n${conLargo ? `Content-Length: ${b.length}\r\n` : ""}\r\n`), b, Buffer.from("\r\n")]);

/** Un reloj a mano: nada vence hasta que la prueba lo adelanta. */
function relojDePrueba() {
    let t = 0, id = 0; const puestos = new Map<number, { f: () => void; al: number }>();
    return {
        reloj: { ahora: () => t, poner: (f: () => void, ms: number) => { puestos.set(++id, { f, al: t + ms }); return id; }, sacar: (x: unknown) => { puestos.delete(x as number); } } as Reloj,
        pasar(ms: number) { t += ms; for (const [k, p] of [...puestos]) if (p.al <= t) { puestos.delete(k); p.f(); } },
    };
}
function montar() {
    const eventos: { xml: string; fotos: (string | null)[]; bytes: number[] }[] = [];
    const r = relojDePrueba();
    const arm = F.crearArmador((xml, imgs) => eventos.push({ xml, fotos: imgs.map((i) => i.nombre), bytes: imgs.map((i) => i.buf.length) }), r.reloj);
    const leer = F.crearLector(SEP, arm.parte);
    return { eventos, pasar: r.pasar, dato: (b: Buffer) => { leer(b); arm.actividad(); } };
}

test("el caso de LPR Salida: la última foto se toma sin esperar a que la cámara mande otra cosa", () => {
    const m = montar();
    const cuadro = jpeg(300_000);
    m.dato(Buffer.concat([parteXml(XML(2)), parteFoto("licensePlatePicture.jpg", jpeg(4000)), parteFoto("detectionPicture.jpg", cuadro)]));
    // Sin pasar el tiempo y sin separador detrás: el evento ya salió, con las dos.
    assert.equal(m.eventos.length, 1);
    assert.deepEqual(m.eventos[0].fotos, ["licensePlatePicture.jpg", "detectionPicture.jpg"]);
    assert.equal(m.eventos[0].bytes[1], cuadro.length);
});

test("el cuadro que baja despacio: mientras sigan llegando bytes, se espera", () => {
    const m = montar();
    const cuadro = parteFoto("detectionPicture.jpg", jpeg(500_000));
    m.dato(Buffer.concat([parteXml(XML(2)), parteFoto("licensePlatePicture.jpg", jpeg(4000))]));
    // El cuadro llega de a 50 KB cada 400 ms: tres segundos y medio en total, mucho más que los 800 ms de antes.
    for (let i = 0; i < cuadro.length; i += 50_000) { m.pasar(400); assert.equal(m.eventos.length, 0, "se mandó antes de tener el cuadro"); m.dato(cuadro.subarray(i, i + 50_000)); }
    assert.equal(m.eventos.length, 1);
    assert.equal(m.eventos[0].fotos.length, 2);
});

test("una foto que nunca llega no frena la lectura: sale con lo que hay, al quedarse quieto el flujo", () => {
    const m = montar();
    m.dato(Buffer.concat([parteXml(XML(2)), parteFoto("licensePlatePicture.jpg", jpeg(4000))]));
    m.pasar(F.QUIETO_CON_FOTOS_MS - 1);
    assert.equal(m.eventos.length, 0);
    m.pasar(1);
    assert.deepEqual(m.eventos.map((e) => e.fotos.length), [1]);
});

test("ni con bytes goteando para siempre se espera más que el tope", () => {
    const m = montar();
    m.dato(parteXml(XML(2)));
    for (let t = 0; t < F.TOPE_MS + 500 && !m.eventos.length; t += 500) { m.pasar(500); m.dato(Buffer.from("x")); }
    assert.equal(m.eventos.length, 1);
});

test("sin Content-Length (o con uno que miente) se lee como antes: hasta el separador siguiente", () => {
    const m = montar();
    m.dato(Buffer.concat([parteXml(XML(0), false), parteFoto("a.jpg", jpeg(2000), false)]));
    assert.equal(m.eventos.length, 0); // la foto todavía no cerró
    m.dato(parteXml("<EventNotificationAlert><eventType>videoloss</eventType></EventNotificationAlert>", false));
    m.pasar(F.QUIETO_MS); // la foto cerró con el separador siguiente; el evento sale al quedarse quieto
    assert.equal(m.eventos.length, 1);
    assert.deepEqual(m.eventos[0].bytes, [2004]);
    // Un largo más corto que la foto real: no cierra como JPEG, así que no se le cree.
    const n = montar();
    const foto = jpeg(5000);
    const mentira = Buffer.concat([Buffer.from(`--boundary\r\nContent-Type: image/jpeg\r\nContent-Length: 1000\r\n\r\n`), foto, Buffer.from("\r\n")]);
    n.dato(Buffer.concat([parteXml(XML(1)), mentira, parteXml(XML(0))]));
    assert.deepEqual(n.eventos[0].bytes, [foto.length]);
});

test("un evento sin fotos (un cruce de línea) sale cuando llega el siguiente o a los 800 ms", () => {
    const m = montar();
    m.dato(parteXml("<EventNotificationAlert><eventType>linedetection</eventType></EventNotificationAlert>"));
    m.pasar(F.QUIETO_MS - 1); assert.equal(m.eventos.length, 0);
    m.pasar(1); assert.equal(m.eventos.length, 1);
});

test("lo medido en LPR Salida: fotos con identificador por nombre, y un cuadro de 1,5 MB que tarda 8,5 s", () => {
    const m = montar();
    const xml = `<EventNotificationAlert><eventType>ANPR</eventType><ANPR><licensePlate>ABC1234</licensePlate><pictureInfoList>
<pictureInfo><fileName>licensePlatePicture.jpg</fileName><type>licensePlatePicture</type><pId>20261215151952967002K7Dz</pId></pictureInfo>
<pictureInfo><fileName>detectionPicture.jpg</fileName><type>detectionPicture</type><pId>2026121515195296700mPRKQ</pId></pictureInfo>
</pictureInfoList><picNum>2</picNum></ANPR></EventNotificationAlert>`;
    const cuadro = parteFoto("2026121515195296700mPRKQ.jpg", jpeg(1_500_000));
    m.dato(Buffer.concat([parteXml(xml), parteFoto("20261215151952967002K7Dz.jpg", jpeg(3400))]));
    // 1,5 MB a unos 176 KB por segundo, de a medio segundo: ocho segundos y medio.
    for (let i = 0; i < cuadro.length; i += 88_000) { m.pasar(500); assert.equal(m.eventos.length, 0, "salió sin el cuadro del vehículo"); m.dato(cuadro.subarray(i, i + 88_000)); }
    assert.equal(m.eventos.length, 1);
    // El receptor distingue el recorte por el nombre: tiene que llegarle el que dice el XML, no el identificador.
    assert.deepEqual(m.eventos[0].fotos, ["licensePlatePicture.jpg", "detectionPicture.jpg"]);
});

test("las fotos anunciadas se cuentan del XML, con tope", () => {
    assert.deepEqual([F.fotosAnunciadas(XML(0)), F.fotosAnunciadas(XML(2)), F.fotosAnunciadas(XML(9))], [0, 2, 4]);
});

test("el recorte de la chapa se reconoce por el nombre con que lo manda la cámara", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { esRecorteDeChapa } = require("../lib-escena.js") as { esRecorteDeChapa: (n: string | null) => boolean };
    assert.equal(esRecorteDeChapa("licensePlatePicture.jpg"), true);
    assert.equal(esRecorteDeChapa("plateImage"), true);
    assert.equal(esRecorteDeChapa("detectionPicture.jpg"), false);
    assert.equal(esRecorteDeChapa("vehiclePicture.jpg"), false);
    assert.equal(esRecorteDeChapa(null), false);
});
