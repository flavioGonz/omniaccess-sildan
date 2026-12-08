import { SoloConFuncion } from "@/components/funciones/SoloConFuncion";

/* Pantalla de la característica Mapa (8/12, SST): apagada en Ajustes › Características, no existe. */
export default function Layout({ children }: { children: React.ReactNode }) {
    return <SoloConFuncion id="FUNC_MAPA">{children}</SoloConFuncion>;
}
