# Prueba de carga del servicio P2P

Mide cuántos grabadores y cuántos videos a la vez aguanta `dahua-registro.js`, con grabadores
simulados. **No toca el sitio real**: corre una segunda copia del servicio, en otro puerto, contra
una copia de la base, y los eventos van a un sumidero que sólo los cuenta (no avisa a nadie).

```sh
# 1. copia de la base (se borra al terminar)
createdb -h <servidor> -U <usuario> oa_carga && pg_dump "$BASE" | psql "$BASE_CARGA"
# 2. grabadores de mentira y ajuste del servicio de la copia (puerto 7100)
CARGA_BASE="$BASE_CARGA" node scripts/carga/carga-p2p.js preparar
# 3. sumidero de eventos, servicio de la copia y grabadores
node scripts/carga/carga-p2p.js sumidero &
DATABASE_URL="$BASE_CARGA" DAHUA_REGISTRO_CONTROL=8657 WEBHOOK_PORT=10100 node dahua-registro.js &
CARGA_DAV=/tmp/carga/muestra.dav node scripts/carga/carga-p2p.js grabadores &
# 4. abrir N videos a la vez durante 30 s y mirar el procesador del servicio de la copia
node scripts/carga/carga-p2p.js mirar 50 30
# 5. al terminar: matar los tres procesos y borrar la base de copia
```

La muestra de video sale del grabador real, una sola vez:
`curl -m 12 "http://127.0.0.1:8557/vivo/<grabador>/<canal>/1?dhav=1" > /tmp/carga/muestra.dav`
