/** El ritmo de llegada de un MP4 en vivo, y cuánto de viejo tenía su primer cuadro (lib/mp4-ritmo; 4/12). */
import test from "node:test";
import assert from "node:assert/strict";
import { lectorDeRitmoMp4, adelantoDeArranque } from "@/lib/mp4-ritmo";

const caja = (n: string, ...partes: Uint8Array[]) => { const tam = 8 + partes.reduce((s, p) => s + p.length, 0); const b = new Uint8Array(tam); new DataView(b.buffer).setUint32(0, tam); for (let i = 0; i < 4; i++) b[4 + i] = n.charCodeAt(i); let o = 8; for (const p of partes) { b.set(p, o); o += p.length; } return b; };
const u32 = (...v: number[]) => { const b = new Uint8Array(v.length * 4); v.forEach((x, i) => new DataView(b.buffer).setUint32(i * 4, x)); return b; };
const ESCALA = 90000;
const moov = () => caja("moov", caja("mvhd", u32(0, 0, 0, 1000, 0)), caja("trak", caja("tkhd", u32(0, 0)), caja("mdia", caja("mdhd", u32(0, 0, 0, ESCALA, 0)))));
const frag = (seg: number, bytes = 40, v1 = true) => [caja("moof", caja("mfhd", u32(0, 1)), caja("traf", caja("tfhd", u32(0, 1)), caja("tfdt", v1 ? u32(0x01000000, 0, Math.round(seg * ESCALA)) : u32(0, Math.round(seg * ESCALA))))), caja("mdat", new Uint8Array(bytes))];
const junta = (...p: Uint8Array[]) => { const b = new Uint8Array(p.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of p) { b.set(x, o); o += x.length; } return b; };

test("mp4: una muestra por fragmento, con la hora del video en segundos", () => {
    const l = lectorDeRitmoMp4();
    const m = l.llego(junta(caja("ftyp", u32(0)), moov(), ...frag(0), ...frag(0.04), ...frag(0.08, 40, false)), 1000);
    assert.deepEqual(m.map((x) => +x.v.toFixed(3)), [0, 0.04, 0.08]);
    assert.ok(m.every((x) => x.a === 1000));
});
test("mp4: da igual cómo venga cortado, y el video (mdat) se salta sin guardarlo", () => {
    const todo = junta(caja("ftyp", u32(0)), moov(), ...frag(1, 5000), ...frag(1.5, 3000), ...frag(2, 10));
    for (const paso of [1, 7, 64, 1000, 4096]) {
        const l = lectorDeRitmoMp4(); const m: number[] = [];
        for (let i = 0; i < todo.length; i += paso) m.push(...l.llego(todo.subarray(i, i + paso), i).map((x) => x.v));
        assert.deepEqual(m, [1, 1.5, 2], `de a ${paso} bytes`);
    }
});
test("mp4: sin la escala del moov, o con una caja imposible, no inventa muestras", () => {
    assert.deepEqual(lectorDeRitmoMp4().llego(junta(...frag(1)), 0), []);
    assert.deepEqual(lectorDeRitmoMp4().llego(junta(moov(), u32(1), u32(0x6d6f6f66), ...frag(1)), 0), []);
});
test("arranque: un canal que llega al ritmo real no tiene adelanto, aunque la red atrase algunas llegadas", () => {
    const m = Array.from({ length: 50 }, (_, i) => ({ v: i * 0.04, a: 5000 + i * 40 + (i % 7 === 3 ? 120 : 0) }));
    assert.equal(adelantoDeArranque(m), 0);
});
test("arranque: si de entrada llegan 2,5 s de video juntos, el primer cuadro tenía 2,5 s de viejo", () => {
    // 62 cuadros (2,48 s) en los primeros 60 ms, y después al ritmo real.
    const saque = Array.from({ length: 63 }, (_, i) => ({ v: i * 0.04, a: 1000 + i }));
    const despues = Array.from({ length: 50 }, (_, i) => ({ v: 2.52 + i * 0.04, a: 1100 + i * 40 }));
    const d = adelantoDeArranque([...saque, ...despues])!;
    assert.ok(d > 2380 && d <= 2480, `dio ${d}`);
});
test("arranque: con menos de dos muestras no se sabe", () => {
    assert.equal(adelantoDeArranque([]), null);
    assert.equal(adelantoDeArranque([{ v: 0, a: 0 }]), null);
});
