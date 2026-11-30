// ¿El subflujo y la alta calidad de un canal son el mismo flujo de la cámara? (lib/go2rtc-fuentes)
import test from "node:test";
import assert from "node:assert/strict";
import { conMismaFuente, origenDe } from "@/lib/go2rtc-fuentes";

const rtsp = (camino: string) => ({ producers: [{ url: `rtsp://usuario:secreto@10.0.0.5:554${camino}` }] });

test("una LPR interior tiene el mismo origen en las dos entradas: es un solo flujo", () => {
    const s = { lpr_a: rtsp("/Streaming/Channels/101"), lpr_a_hd: { producers: [{ url: "rtsp://usuario:secreto@10.0.0.5:554/Streaming/Channels/101#video=copy" }, { url: "ffmpeg:lpr_a_hd#video=h264" }] } };
    assert.deepEqual([...conMismaFuente(s)], ["lpr_a"]);
});

test("una cámara con subflujo de verdad no lo es; tampoco la que no tiene alta calidad", () => {
    const s = { lpr_b: rtsp("/Streaming/Channels/102"), lpr_b_hd: rtsp("/Streaming/Channels/101"), lpr_c: rtsp("/Streaming/Channels/101") };
    assert.equal(conMismaFuente(s).size, 0);
    assert.equal(conMismaFuente(null).size, 0);
});

test("el origen es el RTSP de la cámara: las conversiones de go2rtc no cuentan", () => {
    assert.equal(origenDe({ producers: [{ url: "ffmpeg:lpr_a#video=h264" }, { url: "rtsp://10.0.0.5/x/#backchannel=0" }] }), "rtsp://10.0.0.5/x");
    assert.equal(origenDe({ producers: [{ url: "ffmpeg:lpr_a#video=h264" }] }), null);
    assert.equal(origenDe(null), null);
});
