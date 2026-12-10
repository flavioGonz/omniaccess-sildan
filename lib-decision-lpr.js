/**
 * La decisión de acceso de una matrícula, en un solo lugar (openspec motor-unico-decision-lpr, 30/11).
 *
 * Por qué existe. La regla estaba escrita cuatro veces —la lectora ANPR (server.js), la cámara leída
 * por el servidor (src/lib/paso-por-acceso.ts), la corrección a mano (setEventPlate) y la validación
 * de OmniVision (vision-relectura.js)— y las cuatro decían cosas distintas: el proveedor de un lote
 * en su horario quedaba PERMITIDO por ANPR y DENEGADO por RTSP; el invitado con invitación vigente,
 * DENEGADO en todos lados; y al corregir una matrícula a mano el proveedor volvía a ser un
 * desconocido. Además el evento no guardaba POR QUÉ se decidió: lo decía una frase suelta en
 * `details`, distinta en cada camino.
 *
 * Acá hay tres cosas:
 *
 *   `hechosDe`  junta lo que se sabe de la matrícula (lista negra, lo que dijo la cámara, el modo
 *               del sitio, el padrón, el proveedor de lote, el invitado). Es lo único que habla con
 *               la base.
 *   `decidir`   la regla. Pura: recibe los hechos y devuelve la decisión, la regla que decidió y el
 *               evento para las reglas de aviso. La primera condición que se cumple decide:
 *                 1 lista negra                          → DENEGADO
 *                 2 la cámara la tiene en su lista negra → DENEGADO
 *                 3 sitio en modo «lista negra» y es del padrón → DENEGADO
 *                 4 la cámara la tiene en su lista blanca → PERMITIDO
 *                 5 padrón                               → PERMITIDO
 *                 6 proveedor de lote habilitado: en horario PERMITIDO, fuera DENEGADO
 *                 7 invitado vigente, con la matrícula EXACTA → PERMITIDO
 *                 8 nada de lo anterior                  → DENEGADO
 *   `comoAntes` lo que decidía cada camino antes de este cambio, con los mismos hechos. Existe
 *               para la etapa de SOMBRA: mientras el ajuste DECISION_LPR_UNICA esté apagado se
 *               escribe la decisión de antes y se anota cuál sería la nueva cuando difiere. Se
 *               mide, y recién después se prende. Cuando esté prendida en todos los sitios,
 *               `comoAntes` se borra.
 *
 * `evaluar` es lo que llaman los cuatro caminos: junta, decide y arma el porqué que se guarda en
 * `AccessEvent.porque`. Ninguno de los cuatro vuelve a escribir la regla (tests/decision-lpr lo
 * vigila).
 *
 * CommonJS y sin dependencias propias: lo usan server.js y vision-relectura.js (que reciben el
 * prisma de quien los llama) y la aplicación, que lo trae con require (src/lib/decision-lpr.ts).
 */
const { estaEnListaNegra, detalleListaNegra } = require("./lib-lista-negra");
const { proveedorPorChapa } = require("./lib-proveedores");

const AJUSTE = "DECISION_LPR_UNICA";
/** Cuánto se recuerda el ajuste: se lee en el camino de la barrera, no en cada lectura. */
const AJUSTE_TTL_MS = 30_000;
/** Lo que escribe una lectora cuando no leyó la chapa. */
const SIN_LECTURA = new Set(["", "UNKNOWN", "NOLEIDA", "NOPLATE", "SP"]);

const limpia = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const sinLectura = (p) => SIN_LECTURA.has(limpia(p));

/* ── El invitado: exacto permite, parecido sólo se anota ─────────────────────────────────────
 * La entrada de un invitado se registra con hasta dos letras de diferencia (server.js,
 * matchInvitedPlate), para no perderla si el lector se equivoca. Eso sirve para REGISTRAR; para
 * PERMITIR —que puede abrir una barrera— hace falta la matrícula exacta: «SBA1234» y «SBA1284»
 * son dos autos distintos. */
function distanciaHasta(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let fila = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const sig = [i];
        let menor = i;
        for (let j = 1; j <= b.length; j++) {
            sig[j] = Math.min(fila[j] + 1, sig[j - 1] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (sig[j] < menor) menor = sig[j];
        }
        if (menor > max) return max + 1;
        fila = sig;
    }
    return fila[b.length];
}
/** La misma tolerancia con la que hoy se registra la entrada: dos letras si la chapa tiene seis o más, una si no. */
const parecidas = (a, b) => { const x = limpia(a), y = limpia(b); return !!x && !!y && x !== y && distanciaHasta(x, y, x.length >= 6 ? 2 : 1) <= (x.length >= 6 ? 2 : 1); };

/** El invitado vigente en ese instante con esa matrícula: `{ exacto, parecido }`, cada uno o null. */
async function invitadoDe(prisma, chapa, instante) {
    const cuando = instante || new Date();
    const filas = await prisma.guestPlate.findMany({
        where: { guest: { status: { not: "DENIED" }, invitation: { status: "ACTIVE", validFrom: { lte: cuando }, validTo: { gte: cuando } } } },
        include: { guest: { include: { invitation: true } } },
    });
    const forma = (r) => ({ guestId: r.guest.id, invitationId: r.guest.invitation.id, nombre: r.guest.name || null, anfitrion: r.guest.invitation.hostName || null, lote: r.guest.invitation.hostLabel || null, chapa: limpia(r.plate) });
    const exacta = filas.find((r) => limpia(r.plate) === chapa);
    if (exacta) return { exacto: forma(exacta), parecido: null };
    const cerca = filas.find((r) => parecidas(r.plate, chapa));
    return { exacto: null, parecido: cerca ? forma(cerca) : null };
}

/**
 * Lo que se sabe de una matrícula en un instante.
 *
 * `camara`: lo que dijo la lectora de su propia lista — "blanca", "negra" o null (no dijo nada, o
 * la lectura no vino de una lectora). Cada consulta va por separado y ninguna tira: si una falla,
 * ese hecho queda en blanco y se anota en `fallas`, porque el auto está esperando en la barrera y
 * un evento sin decisión es peor que uno decidido con lo que se pudo saber.
 */
async function hechosDe(prisma, chapaCruda, instante, { camara = null, sinLeer = false } = {}) {
    const chapa = limpia(chapaCruda);
    const h = { chapa, leida: !sinLeer && !sinLectura(chapa), camara: camara === "blanca" || camara === "negra" ? camara : null, modo: "WHITELIST", negra: { negra: false, motivo: null, origen: null, watch: null }, credencial: null, proveedor: null, invitado: null, invitadoParecido: null, fallas: [] };
    if (!h.leida) return h;
    const probar = async (que, f) => { try { return await f(); } catch (e) { h.fallas.push(`${que}: ${(e && e.message) || e}`); return undefined; } };
    const [negra, modo, credencial] = await Promise.all([
        probar("lista negra", () => estaEnListaNegra(prisma, chapa)),
        probar("modo", () => prisma.setting.findUnique({ where: { key: "MODE_LPR" } })),
        probar("padrón", () => prisma.credential.findFirst({ where: { type: "PLATE", value: chapa }, include: { user: { include: { unit: true } } } })),
    ]);
    if (negra) h.negra = negra;
    h.modo = (modo && modo.value) === "BLACKLIST" ? "BLACKLIST" : "WHITELIST";
    h.credencial = credencial || null;
    // El proveedor y el invitado sólo importan si la chapa no es de nadie del padrón, y en modo
    // lista blanca: en modo «lista negra» el sitio no permite a nadie por estar anotado.
    if (!h.credencial && h.modo === "WHITELIST") {
        const [pv, inv] = await Promise.all([
            probar("proveedor", () => proveedorPorChapa(prisma, chapa, instante)),
            probar("invitado", () => invitadoDe(prisma, chapa, instante)),
        ]);
        h.proveedor = pv || null;
        h.invitado = (inv && inv.exacto) || null;
        h.invitadoParecido = (inv && inv.parecido) || null;
    }
    return h;
}

/** De quién es la matrícula, en la forma que se guarda: sin ids de más y sin teléfonos ni correos. */
function deQuien(h) {
    const u = h.credencial && h.credencial.user;
    if (u) return { tipo: "padron", nombre: u.name || null, lote: (u.unit && u.unit.name) || null, anfitrion: null };
    if (h.proveedor) return { tipo: "proveedor", nombre: h.proveedor.quien || null, lote: h.proveedor.lote || null, anfitrion: null, cuando: h.proveedor.cuando || null };
    if (h.invitado) return { tipo: "invitado", nombre: h.invitado.nombre, lote: h.invitado.lote, anfitrion: h.invitado.anfitrion };
    return null;
}

const EVENTO = (decision, regla) => (decision === "GRANT" ? "ALLOW" : regla === "desconocida" || regla === "sin-lectura" ? "UNKNOWN" : "DENY");
const sale = (decision, regla, h) => ({
    decision, regla, evento: EVENTO(decision, regla), de: deQuien(h),
    parecida: regla === "desconocida" && h.invitadoParecido ? { a: h.invitadoParecido.chapa, de: { tipo: "invitado", nombre: h.invitadoParecido.nombre, lote: h.invitadoParecido.lote, anfitrion: h.invitadoParecido.anfitrion } } : null,
});

/** La regla. Pura: los mismos hechos dan siempre la misma decisión. */
function decidir(h) {
    if (!h.leida) return sale("DENY", "sin-lectura", h);
    if (h.negra && h.negra.negra) return sale("DENY", "lista-negra", h);
    if (h.camara === "negra") return sale("DENY", "camara-negra", h);
    if (h.modo === "BLACKLIST" && h.credencial) return sale("DENY", "modo-lista-negra", h);
    if (h.camara === "blanca") return sale("GRANT", "camara-blanca", h);
    if (h.credencial) return sale("GRANT", "padron", h);
    if (h.proveedor) return h.proveedor.enHorario ? sale("GRANT", "proveedor", h) : sale("DENY", "proveedor-fuera-de-horario", h);
    if (h.invitado) return sale("GRANT", "invitado", h);
    return sale("DENY", "desconocida", h);
}

/**
 * Lo que decidía cada camino ANTES (sombra). Son las cuatro reglas viejas, copiadas tal cual de
 * donde estaban, para poder comparar evento por evento antes de cambiar nada.
 *
 *   ANPR       lo que dijo la cámara manda; si no dijo nada, el padrón permite (modo lista blanca)
 *              o deniega (modo lista negra); la lista negra deniega por encima de todo; y el
 *              proveedor en horario permite si la chapa no es del padrón, no está en lista negra y
 *              la cámara no la rechazó.
 *   RTSP y a mano   lista negra deniega; padrón permite (o deniega en modo lista negra); el resto,
 *              denegado. Ni la cámara, ni proveedores, ni invitados.
 *   RELECTURA  sólo valida a alguien del padrón, en modo lista blanca y fuera de la lista negra.
 *
 * El evento para las reglas de aviso también es el de antes, con su error incluido: el camino ANPR
 * comparaba la decisión con "GRANTED" y "ALLOW", que nunca toma, así que informaba DENY para toda
 * lectura con chapa. Se conserva en sombra porque cambiarlo cambia qué avisos salen.
 */
function comoAntes(h, camino) {
    const de = deQuien({ ...h, invitado: null });
    if (camino === "ANPR") {
        if (!h.leida) return { decision: h.camara === "blanca" ? "GRANT" : "DENY", regla: "sin-lectura", evento: "UNKNOWN", de: null, parecida: null };
        let decision = h.camara === "blanca" ? "GRANT" : h.camara === "negra" ? "DENY" : null;
        let regla = h.camara === "blanca" ? "camara-blanca" : h.camara === "negra" ? "camara-negra" : null;
        if (h.credencial) {
            if (h.modo === "BLACKLIST") { decision = "DENY"; regla = "modo-lista-negra"; }
            else if (!decision) { decision = "GRANT"; regla = "padron"; }
        } else if (!decision) { decision = "DENY"; regla = "desconocida"; }
        if (h.negra && h.negra.negra) { decision = "DENY"; regla = "lista-negra"; }
        else if (h.proveedor && !h.credencial && h.camara !== "negra") {
            if (h.proveedor.enHorario) { decision = "GRANT"; regla = "proveedor"; }
            else if (regla === "desconocida") regla = "proveedor-fuera-de-horario";
        }
        return { decision, regla, evento: "DENY", de, parecida: null };
    }
    if (!h.leida) return { decision: "DENY", regla: "sin-lectura", evento: "UNKNOWN", de: null, parecida: null };
    const negra = !!(h.negra && h.negra.negra);
    const decision = negra ? "DENY" : h.credencial ? (h.modo === "BLACKLIST" ? "DENY" : "GRANT") : "DENY";
    const regla = negra ? "lista-negra" : h.credencial ? (h.modo === "BLACKLIST" ? "modo-lista-negra" : "padron") : "desconocida";
    return { decision, regla, evento: h.credencial ? (decision === "GRANT" ? "ALLOW" : "DENY") : "UNKNOWN", de: h.credencial ? de : null, parecida: null };
}

/**
 * Qué pasó con la barrera en una lectora ANPR, que abre sola con su lista: lo que la cámara dijo,
 * y nada más. Nunca se afirma que abrió por una decisión del servidor, porque el servidor no la
 * acciona.
 */
function barreraDeLectora(decision, camara) {
    if (camara === "blanca") return { que: "abrio-la-camara", detalle: null };
    if (decision === "GRANT") return { que: "la-camara-no-la-tiene", detalle: null };
    return { que: "no-corresponde", detalle: null };
}

/**
 * Qué pasó con la barrera en una cámara leída por el servidor: lo que contestó `abrirPorLectura`
 * (src/lib/barrera-omnivision.ts), pasado de frase a dato. Esa función contesta null cuando no
 * correspondía intentarlo: o no se permitió, o la cámara no tiene elegido «Abre la barrera».
 */
function barreraDeServidor(decision, texto) {
    if (decision !== "GRANT") return { que: "no-corresponde", detalle: null };
    if (!texto) return { que: "esta-camara-no-abre", detalle: null };
    const t = String(texto);
    if (/^abierta/i.test(t)) return { que: "abrio-el-servidor", detalle: null };
    if (/ya se hab[ií]a abierto/i.test(t)) return { que: "ya-estaba-abierta", detalle: null };
    if (/este servidor no abre barreras/i.test(t)) return { que: "servidor-sin-llave", detalle: null };
    return { que: "no-se-pudo-abrir", detalle: t.slice(0, 200) };
}

/**
 * La barrera en una reevaluación (corrección a mano, relectura): corregir la matrícula no acciona
 * nada —el vehículo ya pasó o se fue—, así que lo único cierto es lo que había pasado en el
 * momento. Si entonces se abrió, se conserva; si no, se dice que esto no la acciona.
 */
const ABRIO = new Set(["abrio-la-camara", "abrio-el-servidor", "ya-estaba-abierta"]);
function barreraDeReevaluacion(antes) {
    const b = antes && antes.barrera;
    return b && ABRIO.has(b.que) ? { que: b.que, detalle: b.detalle || null } : { que: "no-se-acciona", detalle: null };
}

let _ajuste = { valor: false, hasta: 0 };
/** ¿Está prendida la regla única? Con un rato de memoria: se pregunta en cada lectura. */
async function unicaPrendida(prisma) {
    if (Date.now() < _ajuste.hasta) return _ajuste.valor;
    let valor = false;
    try { const f = await prisma.setting.findUnique({ where: { key: AJUSTE } }); valor = !!f && String(f.value).trim().toLowerCase() === "true"; } catch { valor = _ajuste.valor; }
    _ajuste = { valor, hasta: Date.now() + AJUSTE_TTL_MS };
    return valor;
}
/** Para las pruebas y para cuando se cambia el ajuste desde el panel: que la próxima lectura lo vuelva a leer. */
const olvidarAjuste = () => { _ajuste = { valor: false, hasta: 0 }; };

/**
 * El porqué que se guarda en el evento. Es un dato, no una frase: la frase se arma al mostrar
 * (src/lib/decision-lpr.ts), y así se puede mejorar el texto sin tocar lo guardado.
 *
 * `evento`: qué se les informó a las reglas de aviso (ALLOW, DENY o UNKNOWN). `nueva` sólo aparece
 * en sombra y sólo cuando la regla única haría algo distinto —otra decisión, o la misma decisión
 * pero otro aviso (`cambia`)—: es lo que se cuenta para saber qué cambia al prenderla. `antes`, en una reevaluación (corrección a mano o
 * relectura): cuál era la decisión que tenía el evento.
 */
function porqueDe(r, { camino, camara, barrera = null, nueva = null, antes = null, unica = false, fallas = [], lectura = null }) {
    const p = { v: 1, regla: r.regla, camino, de: r.de || null, camara: camara || null, barrera, parecida: r.parecida || null, evento: r.evento, unica: !!unica };
    if (lectura) p.lectura = lectura;
    if (nueva) p.nueva = nueva;
    if (antes) p.antes = antes;
    if (fallas && fallas.length) p.fallas = fallas.slice(0, 4).map((x) => String(x).slice(0, 160));
    return p;
}

/* ── Con qué se leyó ─────────────────────────────────────────────────────────────────────────
 * El porqué decía por qué se decidió, pero no qué tan buena era la lectura sobre la que se decidió
 * (30/11, Nico: «sumar al porqué la confianza de la lectura, la letra corregida y el antirrebote
 * que actuó»). Una matrícula al 62 % no vale lo mismo que una al 97 %, y esos datos estaban sólo
 * en el texto de `details`, o directamente no se guardaban. */
const entero = (x, min, max) => { const n = Math.round(Number(x)); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
const letra = (c) => (/^[A-Z0-9]$/.test(String(c || "")) ? String(c) : null);

/**
 * La lectura, en la forma que se guarda. Se limpia acá porque llega de tres lados (el aviso de la
 * cámara, el proceso del lector, la relectura) y lo que no cierra se descarta en vez de guardarse.
 *
 *   lector     quién leyó: "camara" (el ANPR del equipo) u "omnivision" (el lector del servidor)
 *   confianza  de 0 a 100
 *   lecturas   en cuántos cuadros de la ráfaga se leyó exactamente esta matrícula; `cuadros`, de cuántos
 *   dudas      los caracteres en los que los cuadros no coincidieron: cuál ganó el voto y contra cuáles
 *   molde      los caracteres que se corrigieron por la forma de la matrícula (una O donde va un número es un 0)
 */
function lecturaDe(l) {
    if (!l || typeof l !== "object") return null;
    const o = { lector: l.lector === "omnivision" ? "omnivision" : "camara" };
    // Siempre de 0 a 100: quien llama convierte (los lectores dan 0 a 1; la cámara, un porcentaje).
    // Un 0 no es «la leyó con 0 %»: es la cámara que no mandó confianza (o que no leyó). No se guarda.
    const conf = l.confianza == null ? null : entero(l.confianza, 0, 100);
    if (conf) o.confianza = conf;
    const lecturas = entero(l.lecturas, 1, 9999), cuadros = entero(l.cuadros, 1, 9999);
    if (lecturas != null) o.lecturas = lecturas;
    if (cuadros != null) o.cuadros = cuadros;
    const dudas = (Array.isArray(l.dudas) ? l.dudas : []).map((d) => ({ i: entero(d && d.i, 0, 9), gano: letra(d && d.gano), contra: String((d && d.contra) || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) }))
        .filter((d) => d.i != null && d.gano && d.contra).slice(0, 4);
    if (dudas.length) o.dudas = dudas;
    const molde = (Array.isArray(l.molde) ? l.molde : []).map((d) => ({ i: entero(d && d.i, 0, 9), de: letra(d && d.de), a: letra(d && d.a) })).filter((d) => d.i != null && d.de && d.a && d.de !== d.a).slice(0, 3);
    if (molde.length) o.molde = molde;
    return o.confianza == null && o.lecturas == null && !o.dudas && !o.molde ? null : o;
}

/** Las capas de antirrebote: qué lecturas repetidas NO abrieron un evento nuevo, y por qué. */
const CAPAS = new Set(["pasada", "rebote", "quieto", "doble", "parecida", "parecida-sombra"]);
const SQL_REPETICION = `UPDATE "AccessEvent"
   SET porque = porque || jsonb_build_object('antirrebote', coalesce(porque->'antirrebote', '{}'::jsonb)
                || jsonb_build_object($2::text, coalesce((porque->'antirrebote'->>$2)::int, 0) + 1, 'hasta', $3::text))
 WHERE id = $1 AND porque IS NOT NULL`;
/**
 * Una lectura repetida que el antirrebote absorbió: se le anota al evento que ya estaba, en vez de
 * perderse. Hay tres capas y hasta ahora no quedaba cuál había actuado ni cuántas veces:
 *
 *   pasada  la misma matrícula en la misma cámara a los pocos segundos: la cámara manda el aviso dos veces
 *   rebote  la misma matrícula recibida casi al mismo tiempo, venga de la cámara que venga
 *   quieto  el vehículo quedó parado frente a la cámara y lo sigue leyendo: es el mismo, no una pasada nueva
 *   doble   la cámara avisó dos veces del mismo vehículo, una sin matrícula y otra leída (lib-aviso-doble.js)
 *
 * Una sola consulta y sin leer antes. No tira: es un dato de la ficha, no puede frenar una lectura.
 * Sólo toca eventos que ya tienen porqué (los anteriores a esto no se «inventan» uno a medias).
 */
async function anotarRepeticion(prisma, eventoId, capa, hasta) {
    if (!eventoId || !CAPAS.has(capa)) return false;
    try { return (await prisma.$executeRawUnsafe(SQL_REPETICION, String(eventoId), capa, new Date(hasta || Date.now()).toISOString())) > 0; }
    catch (e) { console.error("[decision-lpr] no se pudo anotar la repetición:", (e && e.message) || e); return false; }
}

/**
 * Lo que llaman los cuatro caminos. Devuelve la decisión que se ESCRIBE (la de antes en sombra, la
 * de la regla única con el ajuste prendido), el evento para las reglas de aviso, el porqué, y lo
 * que cada camino necesita para armar su evento sin volver a mirar nada: la credencial, la lista
 * negra, el proveedor que corresponde mostrar y los textos que van al principio de `details`.
 *
 * `antes`: en una reevaluación, el porqué que el evento ya tenía. De ahí se conserva lo que dijo
 * la cámara: si la cámara abrió, abrió, aunque después se corrija la matrícula.
 */
async function evaluar(prisma, { chapa, instante, camino, camara = null, sinLeer = false, antes = null, decisionAnterior = null, lectura = null }) {
    const camaraQueVale = camara || (antes && (antes.camara === "blanca" || antes.camara === "negra") ? antes.camara : null);
    const [hechos, unica] = await Promise.all([hechosDe(prisma, chapa, instante, { camara: camaraQueVale, sinLeer }), unicaPrendida(prisma)]);
    const nueva = decidir(hechos);
    // En sombra la corrección a mano y la relectura siguen sin mirar lo que dijo la cámara, como antes.
    const vieja = comoAntes(camino === "ANPR" ? hechos : { ...hechos, camara: null }, camino);
    const r = unica ? nueva : vieja;
    // Qué cambiaría al prender la regla: la decisión (o su motivo), o sólo lo que se les informa a
    // las reglas de aviso. Se anota en sombra para poder contarlo antes de prender nada.
    const cambia = unica ? null : (nueva.decision !== vieja.decision || nueva.regla !== vieja.regla) ? "decision" : nueva.evento !== vieja.evento ? "aviso" : null;
    const porque = porqueDe(r, {
        // Sin matrícula no hay «con qué se leyó»: la cámara manda igual su confianza, y no dice nada.
        camino, camara: hechos.camara, unica, fallas: hechos.fallas, lectura: hechos.leida ? lecturaDe(lectura) : null,
        // RTSP: la anota quien llama, después de intentar abrir (barreraDeServidor).
        barrera: camino === "ANPR" ? barreraDeLectora(r.decision, hechos.camara) : camino === "RTSP" ? null : barreraDeReevaluacion(antes),
        nueva: cambia === "decision" ? { cambia, decision: nueva.decision, regla: nueva.regla, evento: nueva.evento, de: nueva.de } : cambia === "aviso" ? { cambia, decision: nueva.decision, regla: nueva.regla, evento: nueva.evento } : null,
        antes: decisionAnterior ? { decision: decisionAnterior, regla: (antes && antes.regla) || null } : null,
    });
    // El proveedor que se muestra con el evento (la tarjeta del monitor, el texto de `details`). En
    // sombra, exactamente cuando se mostraba: sólo la lectora lo miraba, y sólo si la chapa no era
    // del padrón, ni estaba en lista negra, ni la cámara la había rechazado.
    const verProveedor = unica
        ? !!(r.de && r.de.tipo === "proveedor")
        : camino === "ANPR" && !!hechos.proveedor && !hechos.credencial && !hechos.negra.negra && hechos.camara !== "negra";
    const pv = verProveedor ? hechos.proveedor : null;
    const inv = unica && r.regla === "invitado" ? hechos.invitado : null;
    const textos = {
        negra: hechos.negra.negra ? detalleListaNegra(hechos.negra.motivo) : null,
        proveedor: pv ? String(pv.detalle || "").trim() : null,
        invitado: inv ? `Invitado de ${inv.anfitrion || "un residente"}${inv.lote ? ` (${inv.lote})` : ""}: ${inv.nombre || "sin nombre"}.` : null,
    };
    return {
        decision: r.decision, regla: r.regla, evento: r.evento, de: r.de, porque, hechos, nueva, vieja, unica, textos,
        credencial: hechos.credencial, negra: hechos.negra,
        proveedor: pv ? { quien: pv.quien, lote: pv.lote, lotes: pv.lotes, cuando: pv.cuando, enHorario: pv.enHorario, unitId: pv.unitId } : null,
    };
}

/**
 * Reevaluar un evento que ya existe con otra matrícula: la corrección a mano y la lectura que
 * aporta OmniVision. Se decide con el INSTANTE DEL EVENTO —el jardinero estaba en su horario
 * cuando pasó, no cuando el guardia corrigió la chapa a la tarde— y conservando lo que la cámara
 * había dicho. Devuelve lo que hay que escribir en el evento; quien llama escribe (cada uno con
 * su condición: la relectura sólo si el evento sigue sin leer).
 *
 * `noSeguir`: para la relectura, que prueba varias lecturas candidatas. Si ésta es de alguien a
 * quien no se valida (lista negra, modo lista negra), no se prueba con las alternativas. En
 * sombra, como antes: sólo cuando la chapa era del padrón.
 */
async function reevaluar(prisma, { eventoId, chapa, camino, lectura = null }) {
    const ev = await prisma.accessEvent.findUnique({ where: { id: eventoId }, select: { id: true, timestamp: true, decision: true, porque: true, details: true, plateDetected: true, credentialId: true } });
    if (!ev) return null;
    const limpiaChapa = limpia(chapa);
    const porqueAntes = ev.porque && typeof ev.porque === "object" ? ev.porque : null;
    const r = await evaluar(prisma, { chapa: limpiaChapa, instante: ev.timestamp, camino, antes: porqueAntes, decisionAnterior: ev.decision, lectura });
    /* Corregir no pierde lo que se leyó (30/11, Nico: «se corrigen, sí, pero indicando que fue
       corregida, sin perder lo que leyó»). Hasta acá corregir una matrícula PISABA la lectura: el
       evento quedaba con la nueva y de la original no quedaba ni rastro. Ahora el porqué guarda qué
       había leído la cámara, a qué se corrigió y quién lo hizo. Si se corrige dos veces, la que se
       conserva es la primera: lo que leyó la cámara. Completar una NO_LEIDA no es una corrección
       (no había lectura que perder), y volver a la lectura original la deja sin marca. */
    /* Reevaluar arma un porqué nuevo: lo que ya se sabía de la lectura de la cámara y de las
       repeticiones que absorbió el evento es del MOMENTO del paso, y se conserva. */
    /* `lectura`: con qué leyó quien reevalúa. Sólo vale cuando la cámara no había leído nada
       (OmniVision completa una sin lectura): si la cámara leyó, lo que se conserva es lo suyo, y la
       confianza de quien corrige va en la corrección. */
    if (porqueAntes && porqueAntes.lectura) r.porque.lectura = porqueAntes.lectura;
    if (porqueAntes && porqueAntes.antirrebote) r.porque.antirrebote = porqueAntes.antirrebote;
    // Dónde estaba la matrícula en el cuadro y qué carril la tomó (lib-geometria-anpr): también es del paso.
    if (porqueAntes && porqueAntes.geometria) r.porque.geometria = porqueAntes.geometria;
    const original = (porqueAntes && porqueAntes.corregida && limpia(porqueAntes.corregida.leida)) || (sinLectura(ev.plateDetected) ? null : limpia(ev.plateDetected));
    if (original && original !== limpiaChapa) r.porque.corregida = { leida: original, a: limpiaChapa, por: camino === "MANUAL" ? "mano" : "omnivision" };
    const rechazada = r.regla === "lista-negra" || r.regla === "modo-lista-negra";
    return {
        ...r, previo: ev,
        noSeguir: rechazada && (r.unica || !!r.credencial),
        datos: {
            plateDetected: limpiaChapa, plateNumber: limpiaChapa, accessType: "PLATE",
            userId: r.credencial ? r.credencial.userId : null, credentialId: r.credencial ? r.credencial.id : null,
            decision: r.decision, porque: r.porque,
        },
    };
}

/** Las reglas que permiten por saber de QUIÉN es la matrícula (y no porque la cámara la tenga en su lista). */
const POR_IDENTIDAD = new Set(["padron", "proveedor", "invitado"]);

/**
 * La cámara leyó una matrícula que no es de nadie, y OmniVision, mirando la MISMA foto por su
 * cuenta, leyó otra parecida que sí es de alguien: es una mala lectura de la cámara, y se corrige
 * sola (30/11, Nico: «¿esto puede ser automáticamente reconocido? Que la moderación manual sea
 * mínima»).
 *
 * Por qué con OmniVision de juez y no por parecido solo. Medido en el lab sobre 30 días: que una
 * desconocida se parezca a una matrícula del padrón pasa por casualidad casi tanto como por error
 * (con un padrón de mentira —las mismas chapas con los dígitos corridos— salen 37 a 45 parecidas
 * «firmes», contra 44 con el de verdad). El parecido solo no prueba nada. En cambio, que un segundo
 * lector lea EXACTAMENTE la matrícula de un residente pasó 50 veces con el padrón de verdad y 0 o 1
 * con los de mentira: eso sí es evidencia, y no necesita que nadie mire.
 *
 * Las cuatro condiciones, todas necesarias:
 *   · el evento sigue con lo que leyó la cámara, denegado y sin dueño (no se pisa a un residente,
 *     ni lo que un guardia cargó a mano, ni un evento que la cámara permitió con su lista);
 *   · OmniVision leyó otra cosa que la cámara (si leyó lo mismo, la cámara leyó bien);
 *   · las dos se parecen (hasta dos letras): si no, OmniVision leyó OTRO vehículo de la foto;
 *   · la de OmniVision se permite por identidad —padrón, proveedor en horario, invitado exacto—.
 * No abre nada: esto corre después, sobre el registro; el vehículo ya pasó o se fue.
 */
async function corregirPorRelectura(prisma, { eventoId, omni, confianza = null }) {
    const leida = limpia(omni);
    if (sinLectura(leida)) return { aplicar: false, motivo: "omnivision-sin-lectura" };
    const ev = await prisma.accessEvent.findUnique({ where: { id: eventoId }, select: { plateDetected: true, decision: true, credentialId: true } });
    if (!ev) return { aplicar: false, motivo: "sin-evento" };
    const camara = limpia(ev.plateDetected);
    if (sinLectura(camara)) return { aplicar: false, motivo: "la-camara-no-leyo" };
    if (ev.decision === "GRANT" || ev.credentialId) return { aplicar: false, motivo: "el-evento-ya-es-de-alguien" };
    if (camara === leida) return { aplicar: false, motivo: "coinciden" };
    if (!parecidas(camara, leida)) return { aplicar: false, motivo: "no-se-parecen" };
    const r = await reevaluar(prisma, { eventoId, chapa: leida, camino: "RELECTURA" });
    if (!r) return { aplicar: false, motivo: "sin-evento" };
    if (r.decision !== "GRANT" || !POR_IDENTIDAD.has(r.regla)) return { aplicar: false, motivo: r.regla === "lista-negra" ? "lista-negra" : "no-es-de-nadie", r };
    // Con qué confianza leyó OmniVision la matrícula a la que se corrige: va con la corrección.
    const conf = lecturaDe({ confianza });
    if (r.porque.corregida && conf && conf.confianza != null) r.porque.corregida.confianza = conf.confianza;
    return { aplicar: true, motivo: r.regla, r, camara: ev.plateDetected };
}

module.exports = { evaluar, reevaluar, corregirPorRelectura, anotarRepeticion, lecturaDe, decidir, comoAntes, hechosDe, invitadoDe, porqueDe, barreraDeLectora, barreraDeServidor, unicaPrendida, olvidarAjuste, parecidas, sinLectura, AJUSTE };
