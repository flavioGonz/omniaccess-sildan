/**
 * GET /api/devices/health/tick — llamado por cron cada minuto (exento de auth en middleware).
 * Sondea todos los equipos, persiste una muestra y evalúa/dispara alertas (Telegram).
 */
import { NextResponse } from "next/server";
import { probeAllDevices, persistAndAlert } from "@/lib/device-health";
import { conRegistro } from "@/lib/tareas/ejecucion";

export const dynamic = "force-dynamic";

async function ejecutar() {
    try {
        const results = await probeAllDevices();
        await persistAndAlert(results);
        // ¿Siguen llegando sus eventos? (lib/silencio). Cada 5 minutos: el latido avisa a los veinte
        // minutos de silencio de una lectora en hora de tránsito, y cada 10 lo estiraba a media hora.
        if (new Date().getMinutes() % 5 === 0) { const { evaluarSilencio } = await import("@/lib/silencio"); await evaluarSilencio().catch((e) => console.error("[silencio]", e?.message)); }
        // ¿Sigue estando todo el parque? Una pregunta sin clave a cada equipo cada cinco minutos, para ver las
        // caídas conjuntas también en los que no se miran cada minuto; y una vez por día, lo que sigue abierto (lib/caida-conjunta).
        { const { barrerSiToca, recordarSiToca } = await import("@/lib/barrido-parque"); await barrerSiToca().catch((e) => console.error("[barrido]", e?.message)); await recordarSiToca().catch((e) => console.error("[recordatorio]", e?.message)); }
        // ¿Cada lectora lee como lee siempre? (lib/salud-lectura-servidor). Una vez por hora: cuenta el día y compara contra su base.
        { const { vueltaSiToca } = await import("@/lib/salud-lectura-servidor"); await vueltaSiToca().catch((e) => console.error("[salud-lectura]", e?.message)); }
        // Diagnóstico de imagen (tapada, borrosa, movida): unas pocas cámaras por vuelta, cada una cada ~15 min.
        { const { vueltaDiagnostico } = await import("@/lib/diagnostico-imagen"); await vueltaDiagnostico().catch((e) => console.error("[diagnostico-imagen]", e?.message)); }
        // Centrales de alarma (Alarm Hub): supervisión y fallas abiertas.
        // Con la Recepción apagada no se evalúan: el receptor cerró sus puertos a propósito, y alertar
        // «sin supervisión» por cada central sería ruido (openspec alarmas-como-funciones).
        const { funcionActiva } = await import("@/app/actions/funciones");
        if (await funcionActiva("FUNC_ALARMAS_RECEPCION")) { const { evaluarCentrales } = await import("@/lib/centrales/supervision"); await evaluarCentrales().catch((e) => console.error("[centrales]", e?.message)); }
        // Eventos de central que nadie tomó o nadie trató a tiempo: se escalan (lib/centrales/tratamiento). Sólo con Gestión.
        if (await funcionActiva("FUNC_ALARMAS_GESTION")) { const { evaluarEscalado } = await import("@/lib/centrales/tratamiento"); await evaluarEscalado().catch((e) => console.error("[centrales] escalado", e?.message)); }
        return NextResponse.json({ ok: true, n: results.length, ts: Date.now() });
    } catch (e: any) {
        return NextResponse.json({ ok: false, error: e?.message || "tick error" }, { status: 500 });
    }
}

/** Cada corrida queda registrada y la tarea se puede pausar desde Ajustes → Procesos y tareas. */
export const GET = conRegistro("salud-equipos", ejecutar);
