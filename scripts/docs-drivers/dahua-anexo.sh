#!/bin/sh
# El documento del driver Dahua = el escrito a mano (dahua-base.pdf, 1/12) + el anexo de altavoces
# (dahua-altavoces.html, 3/12). Uso: sh scripts/docs-drivers/dahua-anexo.sh   (necesita google-chrome y pypdf)
set -e
aqui="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$aqui/../.." && pwd)"; t="$(mktemp -d)"
cp "$aqui/dahua-altavoces.html" "$aqui/estilo.css" "$t/"
# estilo.css pide Outfit-Regular/600/800.ttf: se le da la variable del repo con esos nombres (el navegador mira el contenido, no la extensión).
for n in Regular 600 800; do cp "$repo/src/app/fuentes/outfit-latin.woff2" "$t/Outfit-$n.ttf"; done
google-chrome --headless=new --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf="$t/anexo.pdf" "file://$t/dahua-altavoces.html" >/dev/null 2>&1
python3 - "$aqui/dahua-base.pdf" "$t/anexo.pdf" "$repo/public/drivers/docs/dahua.pdf" <<'P'
import sys
from pypdf import PdfReader, PdfWriter
w = PdfWriter()
for f in sys.argv[1:3]:
    for p in PdfReader(f).pages: w.add_page(p)
w.add_metadata({"/Title": "OmniAccess · Driver Dahua, registro P2P y altavoces"})
w.write(sys.argv[3]); print(len(w.pages), "páginas")
P
rm -rf "$t"
