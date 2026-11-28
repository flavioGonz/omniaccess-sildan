/**
 * De qué estado es una matrícula brasileña, por sus tres primeras letras (28/11).
 *
 * Brasil reparte las letras por estado desde 1990 («AAA a BEZ» Paraná, «IAQ a JDO» Rio Grande do
 * Sul…) y las fue ampliando con tandas nuevas. La chapa Mercosur (ABC1D23, desde 2018) conserva las
 * tres letras: al pasar una chapa vieja sólo cambia el quinto carácter (0→A … 9→J). Así que las
 * letras siguen diciendo dónde se empadronó por primera vez.
 *
 * La tabla es la de Wikipedia en inglés («Vehicle registration plates of Brazil», al 01/2026),
 * renglón por renglón. Sirve para decir «Brasil · Rio Grande do Sul» en vez de «Brasil» a secas: en
 * un barrio uruguayo, casi todo brasileño que entra es gaúcho, y uno de São Paulo llama la atención.
 *
 * No dice dónde vive hoy el auto (pudo mudarse de estado sin cambiar de chapa), y un rango «sin
 * asignar» devuelve null.
 */
const TABLA = `
AAA-BEZ:PR BFA-GKI:SP GKJ-HOK:MG HOL-HQE:MA HQF-HTW:MS HTX-HZA:CE HZB-IAP:SE IAQ-JDO:RS JDP-JKR:DF JKS-JSZ:BA
JTA-JWE:PA JWF-JXY:AM JXZ-KAU:MT KAV-KFC:GO KFD-KME:PE KMF-LVE:RJ LVF-LWQ:PI LWR-MMM:SC MMN-MOW:PB MOX-MTZ:ES
MUA-MVK:AL MVL-MXG:TO MXH-MZM:RN MZN-NAG:AC NAH-NBA:RR NBB-NEH:RO NEI-NFB:AP NFC-NGZ:GO NHA-NHT:MA NHU-NIX:PI
NIY-NJW:MT NJX-NLU:GO NLV-NMO:AL NMP-NNI:MA NNJ-NOH:RN NOI-NPB:AM NPC-NPQ:MT NPR-NQK:PB NQL-NRE:CE NRF-NSD:MS
NSE-NTC:PA NTD-NTW:BA NTX-NUG:MT NUH-NUL:RR NUM-NVF:CE NVG-NVN:SE NVO-NWR:GO NWS-NXQ:MA NXR-NXT:AC NXU-NXW:PE
NXX-NYG:MG NYH-NZZ:BA OAA-OAO:AM OAP-OBS:MT OBT-OCA:PA OCB-OCU:CE OCV-ODT:ES ODU-OEI:PI OEJ-OES:SE OET-OFH:PB
OFI-OFW:PA OFX-OGG:PB OGH-OHA:GO OHB-OHK:AL OHL-OHW:RO OHX-OIQ:CE OIR-OJQ:MA OJR-OKC:RN OKD-OKH:SC OKI-OLG:BA
OLH-OLN:TO OLO-OMH:MG OMI-OOF:GO OOG-OOU:MS OOV-ORC:MG ORD-ORM:AL ORN-OSV:CE OSW-OTZ:PA OUA-OUE:PI OUF-OVD:BA
OVE-OVF:ES OVG-OVG:AC OVH-OVL:ES OVM-OVV:DF OVW-OVY:PI OVZ-OWG:RN OWH-OXK:MG OXL-OXL:RO OXM-OXM:AM OXN-OXN:AL
OXO-OXO:PB OXP-OXP:AC OXQ-OXZ:MA OYA-OYC:TO OYD-OYK:ES OYL-OYZ:PE OZA-OZA:CE OZB-OZB:SE OZC-OZV:BA OZW-PBZ:DF
PCA-PED:PE PEE-PFQ:PE PFR-PGK:PE PGL-PGU:PE PGV-PGZ:PE PHA-PHZ:AM PIA-PIZ:PI PJA-PLZ:BA PMA-POZ:CE PPA-PPZ:ES
PQA-PRZ:GO PSA-PTZ:MA PUA-PZZ:MG QAA-QAZ:MS QBA-QCZ:MT QDA-QEZ:PA QFA-QFZ:PB QGA-QGZ:RN QHA-QJZ:SC QKA-QKM:TO
QKN-QKZ:SE QLA-QLM:AL QLN-QLT:AP QLU-QLZ:AC QMA-QMP:SE QMQ-QQZ:MG QRA-QRA:RO QRB-QRM:ES QRN-QRZ:PI QSA-QSM:PB
QSN-QSZ:SP QTA-QTJ:RO QTK-QTM:SC QTN-QTS:GO QTT-QTT:AL QTU-QTZ:BA QUA-QUZ:MG QVA-QVZ:PA QWA-QWF:TO QWG-QWL:AL
QWM-QWQ:AC QWR-QXZ:MG QYA-QYZ:PE QZA-QZZ:AM RAA-RAJ:SC RAK-RAZ:MT RBA-RBJ:ES RBK-RCN:GO RCO-RDR:BA RDS-REB:SC
REC-REV:DF REW-REZ:MS RFA-RGD:MG RGE-RGM:RN RGN-RGN:RN RGO-RGU:AL RGV-RGZ:AL RHA-RHZ:PR RIA-RIL:CE RIM-RIN:TO
RIO-RIO:RJ RIP-RKV:RJ RKW-RLP:SC RLQ-RLZ:PB RMA-RMC:TO RMD-RNZ:MG ROA-ROZ:MA RPA-RPZ:BA RQA-RQL:RN RQM-RQV:ES
RQW-RRH:SE RRI-RRZ:MT RSA-RSF:TO RSG-RST:PI RSU-RSZ:RO RTA-RVZ:MG RWA-RWJ:MS RWK-RXJ:PA RXK-RYZ:SC RZA-RZD:RR
RZE-RZZ:PE SAA-SAJ:AL SAK-SAM:AP SAN-SAU:CE SAW-SBV:CE SBW-SDO:GO SDP-SFO:PR SFP-SGM:ES SGN-SGZ:DF SHA-SHA:AC
SHB-SJI:MG SJJ-SKT:BA SKU-SLF:PB SLG-SLL:RO SLM-SLV:PI SLW-SML:MS SMM-SNJ:MA SNK-SPB:PE SPC-SQP:MT SQQ-SQU:AC
SQV-SSE:RJ SSF-SSQ:DF SSR-SWZ:SP SXA-SXZ:SC SYA-SYZ:MG SZA-SZZ:PA TAA-TAH:AM TAI-TBZ:PR TCA-TEZ:MG TFA-TGN:GO
TGO-TGQ:AP TGR-THH:BA THI-THM:RO THN-TIN:CE TIO-TMJ:SP TMK-TNG:BA TNH-TNT:AL TNU-TOD:SE TOE-TOS:ES TOT-TPH:PB
TPI-TQE:SC TQO-TRW:RS TRX-TSO:AM TSP-TSZ:RN TTA-TUX:RJ TUY-TUZ:DF TVA-TVD:TO TVK-TVK:DF TVL-TWK:PA TWY-UAH:MG
UAI-UAI:MG UAJ-UAR:RO UAS-UCZ:PR UDA-UGV:SP UHJ-UII:PE UIV-UJL:DF UJM-UKE:MA UKF-UKN:PI UKO-UKQ:AP
`;

export const ESTADOS_BR: Record<string, string> = {
    AC: "Acre", AL: "Alagoas", AM: "Amazonas", AP: "Amapá", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal", ES: "Espírito Santo",
    GO: "Goiás", MA: "Maranhão", MG: "Minas Gerais", MS: "Mato Grosso do Sul", MT: "Mato Grosso", PA: "Pará", PB: "Paraíba",
    PE: "Pernambuco", PI: "Piauí", PR: "Paraná", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RO: "Rondônia", RR: "Roraima",
    RS: "Rio Grande do Sul", SC: "Santa Catarina", SE: "Sergipe", SP: "São Paulo", TO: "Tocantins",
};

const RANGOS = TABLA.trim().split(/\s+/).map((r) => { const [rango, uf] = r.split(":"); const [desde, hasta] = rango.split("-"); return { desde, hasta, uf }; });

/** La sigla del estado («RS») de una chapa brasileña, por sus tres letras; null si ese rango no está asignado. */
export function ufDeBrasil(chapa: string | null | undefined): string | null {
    const p = String(chapa || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const l = p.slice(0, 3);
    if (!/^[A-Z]{3}$/.test(l)) return null;
    // SAV se repartió entre dos estados: las primeras mil (hasta SAV1A00) fueron de São Paulo; el resto, de Ceará.
    if (l === "SAV") return p.length >= 7 && p.slice(3) <= "1A00" ? "SP" : "CE";
    return RANGOS.find((r) => l >= r.desde && l <= r.hasta)?.uf || null;
}

/** El nombre del estado, o null. */
export const estadoDeBrasil = (chapa: string | null | undefined): string | null => { const uf = ufDeBrasil(chapa); return uf ? ESTADOS_BR[uf] : null; };
