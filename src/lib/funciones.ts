import type { ModuleId } from "@/lib/module-definitions";

/**
 * Las funciones que se prenden y se apagan DENTRO de un módulo.
 *
 * Un módulo es una instalación entera: LPR, rostro, filas. Una función es algo que ese
 * módulo puede hacer o no hacer sin dejar de ser él mismo. Las estadías son el primer
 * caso: un barrio que quiere saber qué autos quedaron estacionados y otro al que sólo le
 * importa quién entró y quién salió usan el mismo módulo LPR, y hasta ahora el primero era
 * el único posible porque estaba escrito en el código.
 *
 * Y no es un detalle de gusto. El seguimiento de estadías hace trabajo real: mantiene una
 * fila abierta por vehículo quieto, la releé, la vigila y la cierra. En una instalación
 * que no lo va a mirar nunca, eso es trabajo que no le sirve a nadie.
 *
 * Se guardan en Setting igual que los módulos, con la misma forma, para que el día que
 * haya una segunda función no haya que inventar un segundo mecanismo.
 */

export type FuncionId = "LPR_ESTADIAS" | "LPR_OCUPACION" | "LPR_MARCAS" | "LPR_PLAZAS" | "LPR_BUSQUEDA" | "LPR_MIN_INTERIOR"
    | "FUNC_INTRUSION" | "FUNC_ALARMAS_RECEPCION" | "FUNC_ALARMAS_GESTION" | "EQUIPOS_USUARIOS" | "PADRON_CENSO"
    | "FUNC_FACE" | "FACE_DOBLE_VERIFICACION" | "FUNC_GPS" | "GPS_DIRECCIONES" | "GPS_POR_CALLE" | "FUNC_MAPA" | "FUNC_TIMELAPSE";

export interface Funcion {
    id: FuncionId;
    /**
     * «modulo»: cuelga de un modo (Matrículas…) y sin él no existe.
     * «instalacion»: no depende del modo — Intrusión y las alarmas valen igual en Matrículas, Rostro
     * y Filas (23/10, Nico: «no deben estar atadas a un modo de funcionamiento»).
     */
    alcance: "modulo" | "instalacion";
    /** De qué módulo cuelga (sólo las de alcance «modulo»): apagado el módulo, la función no existe. */
    modulo?: ModuleId;
    nombre: string;
    que: string;
    /** Lo que deja de pasar al apagarla. Se dice antes de apagar, no después. */
    siSeApaga: string;
    porDefecto: boolean;
    /**
     * De qué OTRA función depende, si depende de alguna.
     *
     * Hacía falta en cuanto apareció la segunda. El motor de ocupación no es una función
     * hermana de las estadías: es una MANERA de medirlas. Con las estadías apagadas no hay
     * nada que medir, así que prenderlo solo no significaría nada — y una pantalla que
     * ofrece prender algo que no va a hacer nada es exactamente la clase de control que
     * miente.
     *
     * Se declara acá y no se deduce en la pantalla para que el código que la lee (las
     * rutas del seguimiento) y el que la dibuja usen la misma verdad.
     */
    requiere?: FuncionId;
}

export const FUNCIONES: Funcion[] = [
    {
        id: "LPR_ESTADIAS",
        alcance: "modulo",
        modulo: "MODULE_LPR",
        nombre: "Estadías y estacionamiento",
        que: "Sigue a los vehículos que quedan quietos frente a una cámara interior: cuánto llevan ahí, dónde están en el plano, y avisa cuando estacionan y cuando se retiran.",
        siSeApaga: "Las cámaras interiores siguen leyendo matrículas y el recorrido se sigue dibujando, pero ningún vehículo queda marcado como estacionado y el plano deja de mostrar autos parados.",
        porDefecto: true,
    },
    {
        id: "LPR_OCUPACION",
        alcance: "modulo",
        modulo: "MODULE_LPR",
        requiere: "LPR_ESTADIAS",
        nombre: "Motor de ocupación por franja (sin OmniVision)",
        que: "El criterio viejo de la franja: compara cada lugar contra su aspecto vacío aprendido. Desde el 18/10 el estacionamiento es una analítica de OmniVision (Visión → Estacionamiento) que ve los vehículos y no necesita aprender la calle vacía; este motor sólo corre en las cámaras con franja que OmniVision no mira, o con esa analítica apagada.",
        siSeApaga: "Las cámaras con franja vuelven al criterio por matrícula: la permanencia se calcula releyendo la chapa, que es lo que hacen las cámaras sin franja. Se dejan de abrir y cerrar ocupaciones por lugar, y el plano deja de decir qué lugar ocupa cada vehículo.",
        porDefecto: true,
    },
    {
        id: "LPR_MARCAS",
        alcance: "modulo",
        modulo: "MODULE_LPR",
        nombre: "Marca del vehículo según la cámara",
        que: "Muestra la marca (en texto) que reconoce la cámara en cada lectura: en el monitor LPR, en la ficha del evento y en el visor. La marca del padrón se muestra siempre.",
        siSeApaga: "Se dejan de mostrar las marcas que adivina la cámara, que fallan seguido y pueden confundir una búsqueda. Se siguen guardando con la lectura: prenderla otra vez las muestra también en lo ya leído.",
        porDefecto: false,
    },
    {
        id: "LPR_PLAZAS",
        alcance: "modulo",
        modulo: "MODULE_LPR",
        nombre: "Plazas de parking (cocheras)",
        que: "Las cocheras del barrio: la pantalla Plazas de Parking, la cochera asignada a cada residente, el botón de plaza en el Monitor LPR y en la consola de la guardia, y la cochera en la ficha del evento.",
        siSeApaga: "Desaparecen del menú y de las pantallas todo lo de plazas y cocheras (20/10: San Nicolás no las usa). Las cocheras ya cargadas no se borran: prenderla otra vez las muestra como estaban. Los lotes del mapa siguen vinculados.",
        porDefecto: true,
    },
    {
        id: "LPR_BUSQUEDA",
        alcance: "modulo",
        modulo: "MODULE_LPR",
        nombre: "Matrículas «Lista Amarilla»",
        que: "Una lista aparte de la lista negra, para vehículos en seguimiento: la matrícula pasa, pero al leerla se avisa con el motivo y con cuánto se la vio en la semana (ámbar en el monitor y en los avisos). Cada ficha lleva su bitácora y una fecha de revisión a 30 días. Tiene su pestaña en Usuarios y su entrada en el menú.",
        siSeApaga: "Queda sólo la lista negra (alerta máxima): desaparecen la pestaña y la entrada del menú «Lista Amarilla», se deja de ofrecer al cargar y no salta ningún aviso de seguimiento. Las fichas cargadas, sus bitácoras y sus fechas de revisión no se borran: vuelven como estaban al prenderla.",
        porDefecto: true,
    },
    {
        id: "LPR_MIN_INTERIOR",
        alcance: "modulo",
        modulo: "MODULE_LPR",
        nombre: "Consulta de Matrículas Requeridas (Min. del Interior)",
        que: "El botón «Min. Interior» del Monitor LPR: consulta la matrícula en el sitio público de Matrículas Requeridas, con el código de seguridad que escribe el guardia. Cada respuesta se guarda y, durante 24 h, el botón la muestra sin volver a consultar.",
        siSeApaga: "Desaparece el botón del Monitor LPR y la consulta deja de responder. Las consultas guardadas no se borran. Estuvo apagada del 26/10 al 2/11, mientras el sitio del Ministerio redirigía a la portada de gub.uy; volvió a estar en línea y se prende otra vez por defecto.",
        porDefecto: true,
    },

    // ── Funciones de la instalación (openspec/changes/alarmas-como-funciones) ──
    {
        id: "FUNC_INTRUSION",
        alcance: "instalacion",
        nombre: "Intrusión",
        que: "Las analíticas de línea y zona de las cámaras: el Monitor Intrusión, la alerta que se abre en cualquier pantalla del panel, la vista de pared Intrusión y los avisos de intrusión por las reglas de notificación. En cualquier modo.",
        siSeApaga: "Desaparecen el Monitor Intrusión del menú, la alerta global de intrusión, la vista de pared Intrusión y los avisos de cruces e intrusiones. Lo que mandan las cámaras se sigue guardando: al prenderla otra vez se ve también lo que pasó mientras estuvo apagada. Las alarmas de las centrales no dependen de esto.",
        porDefecto: true,
    },
    {
        id: "FUNC_ALARMAS_RECEPCION",
        alcance: "instalacion",
        nombre: "Recepción de alarmas",
        que: "El receptor de centrales de alarma (SIA DC-09, Contact ID y la salida IPC10 de receptores): escucha sus puertos, registra cada mensaje, controla la supervisión de cada central y avisa por las reglas. Las centrales se dan de alta en Dispositivos y su registro está en Gestión de alarmas › Centrales.",
        siSeApaga: "El receptor deja de aceptar conexiones (en menos de 30 s) y cada central va a registrar falla de comunicación. No se pueden dar de alta centrales y se oculta la pestaña Centrales. Las centrales y su registro no se borran. También deja sin efecto la Gestión de alarmas de central.",
        porDefecto: false,
    },
    {
        id: "FUNC_ALARMAS_GESTION",
        alcance: "instalacion",
        requiere: "FUNC_ALARMAS_RECEPCION",
        nombre: "Gestión de alarmas de central",
        que: "Cada alarma de una central se vuelve un evento para tratar: la cola por prioridad, tomar y tratar con cierre y texto, el procedimiento de actuación con sus pasos, la video verificación (vivo y grabación del momento), el escalado, la ventana que se abre en cualquier pantalla y la vista de pared Alarmas.",
        siSeApaga: "Los mensajes se siguen recibiendo, registrando y avisando por las reglas, pero no se crea ninguna alarma para tratar: no hay cola, no se abre ninguna ventana, no se escala y la vista de pared Alarmas se apaga.",
        porDefecto: false,
    },
    {
        id: "EQUIPOS_USUARIOS",
        alcance: "instalacion",
        nombre: "Usuarios de los equipos",
        que: "Lee las cuentas locales de cada equipo compatible (hoy, Hikvision) y quién está conectado y desde dónde. Avisa cuando aparece una cuenta que no creó OmniAccess o una sesión desde una IP desconocida. Las cuentas se ven en la ficha de cada equipo y por área en Dispositivos.",
        siSeApaga: "Se deja de leer a los equipos y desaparecen el bloque de usuarios y el panel de cuentas de las áreas. Lo ya leído no se borra: al prenderla otra vez se ve como estaba y se actualiza en la próxima vuelta.",
        porDefecto: false,
    },
    {
        id: "PADRON_CENSO",
        alcance: "instalacion",
        nombre: "Auto-registro del padrón",
        que: "Abre /registro: una página pública, pensada para un QR, donde cada lote carga su apellido, su teléfono, sus matrículas y quién le entra seguido. Lo que llega cae en Gestión → Censo y no toca el padrón hasta que alguien lo aprueba.",
        siSeApaga: "La página deja de existir (404) y no se puede cargar nada nuevo. Lo que ya llegó queda en la bandeja y se puede seguir aprobando o rechazando.",
        // Apagada de fábrica: prende una URL pública que escribe en la base. Eso se enciende
        // cuando el barrio lo pidió, no porque vino en la instalación.
        porDefecto: false,
    },
    {
        id: "FUNC_FACE",
        alcance: "instalacion",
        nombre: "Face",
        que: "Todo lo de rostros: el Monitor Face, la vista en vivo de entrada y salida, los Dispositivos Face, la sección Face de OmniVision, la columna Rostro del padrón y el reconocimiento de caras en las cámaras faciales elegidas.",
        siSeApaga: "Desaparece del menú y de las pantallas todo lo de rostros, y las cámaras dejan de buscar caras. Los porteros siguen abriendo como siempre (eso lo deciden ellos), y no se borra nada: rostros, capturas e identidades vuelven a verse al prenderla.",
        // Prendida de fábrica: es como estaba todo antes de que fuera una característica (25/11, Nico:
        // «Face debe ser un feature activable en Ajustes › Características; al desactivarlo, lo
        // relacionado a Face debe desaparecer»).
        porDefecto: true,
    },
    {
        id: "FACE_DOBLE_VERIFICACION",
        alcance: "instalacion",
        requiere: "FUNC_FACE",
        nombre: "Doble verificación de rostros",
        que: "Pone una al lado de la otra las dos opiniones sobre la misma pasada por un portero o un control de acceso: a quién reconoció el EQUIPO y a quién reconocimos NOSOTROS con OmniVision, y si coinciden. Se mira en OmniVision › Rostros › Doble verificación.",
        siSeApaga: "La comparación se sigue pudiendo mirar, pero no se usa para nada más: no marca pasadas ni avisa cuando los dos no coinciden.",
        porDefecto: false,
    },
    {
        id: "FUNC_MAPA",
        alcance: "instalacion",
        nombre: "Mapa",
        que: "El mapa de la instalación: la entrada «Mapa» del menú, con las cámaras, los eventos y los vehículos ubicados sobre el plano o el mapa de la zona.",
        siSeApaga: "Desaparece «Mapa» del menú y su pantalla dice que está apagada. Lo que ya está ubicado (cámaras, zonas, lotes) no se borra: al prenderla otra vez vuelve como estaba.",
        // Prendida de fábrica: es como estaba antes de ser una característica (8/12, SST: «debe ser un feature activable»).
        porDefecto: true,
    },
    {
        id: "FUNC_TIMELAPSE",
        alcance: "instalacion",
        nombre: "Timelapse",
        que: "OmniAccess saca una foto de las cámaras que se elijan cada tanto (cualquier marca: por dirección, por P2P o por ISUP) y las guarda para armar un video de una obra, un día o una temporada. La entrada «Timelapse» del menú Video.",
        siSeApaga: "Desaparece «Timelapse» del menú y se dejan de sacar fotos. Los timelapses y las fotos ya guardadas no se borran: al prenderla otra vez siguen desde ahí.",
        // Apagada de fábrica (12/12, Mauricio: «nuevo módulo activable»): sacar fotos ocupa disco y CPU, se prende a propósito.
        porDefecto: false,
    },
    {
        id: "FUNC_GPS",
        alcance: "instalacion",
        nombre: "Rastreo GPS",
        que: "Los rastreadores de vehículos: el módulo Rastreo GPS del menú (vehículos, comandos, recorridos, geocercas, reportes), los vehículos en el mapa y la pestaña GPS de Dispositivos.",
        siSeApaga: "Desaparece del menú, del mapa y de Dispositivos todo lo de los rastreadores, y sus pantallas dicen que está apagado. El receptor sigue escuchando y guardando lo que manden los equipos: al prenderla otra vez está todo, sin huecos.",
        // Prendida de fábrica: es como estaba antes de ser una característica (25/11, Nico: «el módulo
        // de rastreo GPS también debe ser similar, activable, como built-in feature»). El menú igual
        // lo muestra sólo si hay rastreadores.
        porDefecto: true,
    },
    {
        id: "GPS_DIRECCIONES",
        alcance: "instalacion",
        requiere: "FUNC_GPS",
        nombre: "Direcciones de los lugares",
        que: "Dice dónde está cada rastreador con palabras —«Cavour 3230, Parque Batlle, Montevideo»— en vez de coordenadas: en el mapa, en el recorrido y en los reportes. Lo averigua un servicio que corre en este mismo equipo (omni-geo, con el mapa de OpenStreetMap); por dónde anda cada vehículo no se le manda a nadie. Al prenderla se instala sola: la primera vez baja el mapa y tarda unos quince minutos.",
        siSeApaga: "Los lugares vuelven a verse con el nombre de la geocerca o con coordenadas, y el servicio se detiene y libera su memoria. Ni el mapa ni las direcciones ya averiguadas se borran: al prenderla otra vez anda en segundos.",
        // Apagada de fábrica: ocupa cerca de 1 GB de memoria y 4 GB de disco, y sólo le sirve a quien tiene rastreadores.
        porDefecto: false,
    },
    {
        id: "GPS_POR_CALLE",
        alcance: "instalacion",
        requiere: "FUNC_GPS",
        nombre: "Recorridos por la calle",
        que: "Dibuja el trayecto de cada rastreador siguiendo la calle, en vez de unir sus posiciones con líneas rectas que cortan por las manzanas: en el mapa en vivo, en el recorrido y en el informe con mapa. Lo calcula un servicio que corre en este mismo equipo (omni-rutas, con el mapa de OpenStreetMap); por dónde anda cada vehículo no se le manda a nadie. Al prenderla se instala sola: la primera vez baja el mapa y tarda unos minutos.",
        siSeApaga: "Los trayectos vuelven a dibujarse en línea recta entre posición y posición, y el servicio se detiene y libera su memoria. No se pierde nada: las posiciones guardadas son siempre las que mandó el equipo.",
        // Apagada de fábrica: ocupa unos 200 MB de memoria y 200 MB de disco, y sólo le sirve a quien tiene rastreadores.
        porDefecto: false,
    },
];

/** Las funciones que no dependen del modo. */
export const FUNCIONES_INSTALACION = () => FUNCIONES.filter((f) => f.alcance === "instalacion");

/** ¿Está esta función habilitada por aquella de la que cuelga? */
export const dependenciaCumplida = (f: Funcion, estado: Record<string, boolean>) =>
    !f.requiere || (estado[f.requiere] ?? funcionPorId(f.requiere)?.porDefecto ?? true);

export const funcionPorId = (id: string) => FUNCIONES.find((f) => f.id === id);

/**
 * El estado EFECTIVO de una función dado lo guardado: prendida y con toda la cadena de la que
 * depende prendida. Sin dato guardado vale su defecto. Lo usan el navegador y las pruebas; el
 * servidor hace lo mismo en `funcionActiva`.
 */
export function estadoEfectivo(id: FuncionId, guardado: Partial<Record<string, boolean>>): boolean {
    const f = funcionPorId(id);
    if (!f) return false;
    const v = guardado[id] ?? f.porDefecto;
    return v && (!f.requiere || estadoEfectivo(f.requiere, guardado));
}

/**
 * ¿Este aviso es de una analítica de cámara (cruce, zona, entrada a región…) y no de una central de
 * alarma? Los de central (`CENTRAL`, `CENTRAL_ESCALADO`) viajan con el módulo INTRUSION por historia,
 * pero dependen de la Recepción y la Gestión de alarmas, no de la función Intrusión.
 */
export const esAvisoDeCamara = (e: { modulo?: string | null; evento?: string | null }) =>
    e.modulo === "INTRUSION" && !String(e.evento || "").startsWith("CENTRAL");
