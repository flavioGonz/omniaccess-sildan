import { SoloConFuncion } from "@/components/funciones/SoloConFuncion";

/* Pantalla de la característica Timelapse (12/12): apagada en Ajustes › Características, no existe. */
export default function Layout({ children }: { children: React.ReactNode }) {
    return <SoloConFuncion id="FUNC_TIMELAPSE">{children}</SoloConFuncion>;
}
