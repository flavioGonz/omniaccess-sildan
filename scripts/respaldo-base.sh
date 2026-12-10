#!/usr/bin/env bash
# Respaldo diario de la base de OmniAccess (10/12/2026).
#
# La revisión del 10/12 encontró que la base no tenía NINGÚN respaldo programado: el último volcado
# era de dieciséis días antes, hecho a mano. Esto hace uno por día, lo comprueba y borra los viejos.
#
#   scripts/respaldo-base.sh            hace el respaldo de hoy
#   scripts/respaldo-base.sh --probar   además lo restaura en una base de descarte y cuenta
#
# Qué guarda: la base entera en el formato propio de PostgreSQL (-Fc: comprimido, se restaura con
# pg_restore, entero o tabla por tabla) y los roles (pg_dumpall --globals-only, sin claves).
# Qué NO guarda: los archivos (capturas, clips, galería: /datos y el almacén). Van aparte.
#
# Dónde: RESPALDO_DIR, por defecto /datos/respaldos/base — otro disco que el de la base. Eso cubre
# que se rompa la base o el disco del sistema; NO cubre que se pierda el equipo entero: para eso
# hay que copiar esa carpeta afuera (RESPALDO_COPIAR_A, un destino de rsync, si está definido).
#
# Sale con 0 sólo si el respaldo quedó escrito Y se pudo leer. Lo corre el cron de root.
set -euo pipefail

DIR="${RESPALDO_DIR:-/datos/respaldos/base}"
DIAS="${RESPALDO_DIAS:-14}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
# El nombre de la base sale de DATABASE_URL (sin imprimirla): lo que va después de la última barra.
URL="$(grep -E '^\s*DATABASE_URL\s*=' "$RAIZ/.env" | head -1 | cut -d= -f2- | tr -d "\"'")"
BASE="$(printf '%s' "$URL" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#')"
[ -n "$BASE" ] || { echo "respaldo: no se pudo saber el nombre de la base"; exit 1; }

mkdir -p "$DIR"; chmod 700 "$DIR"
HOY="$(date +%Y%m%d-%H%M)"
ARCHIVO="$DIR/$BASE-$HOY.dump"
como_postgres() { if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi; }

# Se escribe con otro nombre y se renombra al final: un respaldo cortado no queda con cara de bueno.
como_postgres pg_dump -Fc "$BASE" > "$ARCHIVO.parcial"
como_postgres pg_dumpall --globals-only --no-role-passwords > "$DIR/roles-$HOY.sql" 2>/dev/null || true
# Que se pueda leer: pg_restore lista el contenido sin restaurar nada.
TABLAS="$(pg_restore -l "$ARCHIVO.parcial" | grep -c ' TABLE DATA ' || true)"
[ "$TABLAS" -gt 50 ] || { echo "respaldo: el archivo no se puede leer o trae $TABLAS tablas"; rm -f "$ARCHIVO.parcial"; exit 1; }
mv "$ARCHIVO.parcial" "$ARCHIVO"; chmod 600 "$ARCHIVO" "$DIR/roles-$HOY.sql" 2>/dev/null || true
echo "respaldo: $(basename "$ARCHIVO") · $(du -h "$ARCHIVO" | cut -f1) · $TABLAS tablas"

if [ "${1:-}" = "--probar" ]; then
    PRUEBA="respaldo_prueba_$$"
    como_postgres createdb "$PRUEBA"
    trap 'como_postgres dropdb --if-exists "$PRUEBA" >/dev/null 2>&1 || true' EXIT
    # El archivo es de root (600): se le pasa a pg_restore por la entrada, no por el nombre.
    como_postgres pg_restore --no-owner -d "$PRUEBA" < "$ARCHIVO" 2> "$DIR/.prueba-errores" || true
    ERRORES="$(grep -c 'error' "$DIR/.prueba-errores" || true)"
    for T in AccessEvent Device User Unit Setting; do
        A="$(como_postgres psql -Atc "select count(*) from \"$T\"" "$BASE")"; B="$(como_postgres psql -Atc "select count(*) from \"$T\"" "$PRUEBA" 2>/dev/null || echo '?')"
        echo "prueba: $T · en la base $A · en el respaldo restaurado $B"
    done
    echo "prueba: tablas restauradas $(como_postgres psql -Atc "select count(*) from pg_tables where schemaname='public'" "$PRUEBA") · errores de pg_restore: $ERRORES"
    rm -f "$DIR/.prueba-errores"
fi

# Lo viejo se borra sólo si el de hoy salió bien (si no, se habría salido antes).
find "$DIR" -maxdepth 1 \( -name "$BASE-*.dump" -o -name 'roles-*.sql' \) -mtime +"$DIAS" -delete
find "$DIR" -maxdepth 1 -name '*.parcial' -mmin +120 -delete
echo "respaldo: quedan $(find "$DIR" -maxdepth 1 -name "$BASE-*.dump" | wc -l) (se guardan $DIAS días) · libre en el disco: $(df -h "$DIR" | awk 'NR==2{print $4}')"

if [ -n "${RESPALDO_COPIAR_A:-}" ]; then
    rsync -a --delete "$DIR/" "$RESPALDO_COPIAR_A/" && echo "respaldo: copiado afuera" || { echo "respaldo: NO se pudo copiar afuera"; exit 1; }
fi
