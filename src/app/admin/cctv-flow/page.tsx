"use client";

import dynamic from "next/dynamic";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";

// CCTV Flow (6/12): topología de los flujos de video. Dato de /api/cctv-flow (go2rtc).
const CctvFlow = dynamic(() => import("@/components/CctvFlow"), {
    ssr: false,
    loading: () => (
        <div className="h-full w-full flex items-center justify-center text-muted-foreground">
            <Loader2 className="animate-spin mr-2" size={18} /> Cargando Consumo CCTV…
        </div>
    ),
});

export default function CctvFlowPage() {
    return (
        <div className="h-[calc(100vh-0px)] w-full">
            <CctvFlow />
        </div>
    );
}
