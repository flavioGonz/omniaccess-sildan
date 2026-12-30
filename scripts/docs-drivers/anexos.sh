#!/bin/sh
# El documento de un driver = su base + sus anexos (HTML con estilo.css), unidos en public/drivers/docs/<marca>.pdf.
#   dahua:     dahua-base.pdf (escrito a mano, 1/12) + dahua-altavoces.html (3/12) + dahua-camaras-p2p.html (8/12)
#   hikvision: hikvision-base.pdf (el que genera gen.js, copiado acá) + hikvision-isup.html (8/12)
#   Las dos: <marca>-conexion.html (29/12) y, al final, el registro de cambios, que NO se escribe a mano:
#   lo arma cambios.js desde src/lib/drivers/cambios.json (la misma fuente que muestra el cajón del driver).
# Uso: sh scripts/docs-drivers/anexos.sh   (necesita google-chrome y pypdf). Si se vuelve a correr gen.js,
# copiar su hikvision.pdf a hikvision-base.pdf antes de correr esto. Las páginas van al catálogo (campo `documento`).
set -e
aqui="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$aqui/../.." && pwd)"; t="$(mktemp -d)"
cp "$aqui"/*.html "$aqui/estilo.css" "$t/"
# estilo.css pide Outfit-Regular/600/800.ttf: se le da la variable del repo con esos nombres (el navegador mira el contenido, no la extensión).
node "$aqui/cambios.js" "$t"
for n in Regular 600 800; do cp "$repo/src/app/fuentes/outfit-latin.woff2" "$t/Outfit-$n.ttf"; done
unir() { # marca, título, anexos…
    marca="$1"; titulo="$2"; shift 2; lista="$aqui/$marca-base.pdf"
    for a in "$@"; do
        google-chrome --headless=new --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf="$t/$a.pdf" "file://$t/$a.html" >/dev/null 2>&1
        lista="$lista $t/$a.pdf"
    done
    python3 - "$repo/public/drivers/docs/$marca.pdf" "$titulo" $lista <<'P'
import sys
from pypdf import PdfReader, PdfWriter
w = PdfWriter()
for f in sys.argv[3:]:
    for p in PdfReader(f).pages: w.add_page(p)
w.add_metadata({"/Title": sys.argv[2]})
w.write(sys.argv[1]); print(sys.argv[1].split("/")[-1], len(w.pages), "páginas")
P
}
unir dahua "OmniAccess · Driver Dahua, registro P2P, altavoces y cámaras por P2P" dahua-altavoces dahua-camaras-p2p dahua-conexion dahua-termicas dahua-cambios
unir hikvision "OmniAccess · Driver Hikvision y registro P2P por ISUP" hikvision-isup hikvision-conexion hikvision-cambios
rm -rf "$t"
