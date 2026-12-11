---
name: sst-despliegue
description: Cómo llegar al servidor de OmniAccess SST (omniaccess.sst.uy, CT106 en pve02), desplegar la rama sst, saber qué proceso reiniciar según el archivo tocado y verificar que quedó bien. Usar SIEMPRE que haya que tocar el servidor de SST, compilar, reiniciar un proceso de pm2, mirar logs o medir algo ahí. La skill omniaccess-despliegue describe Los Olivos (CT200), que es otro servidor con otras reglas.
---

# Desplegar en SST sin cortar la recepción de eventos

SST es un centro de eventos de intrusión: **lo que no puede frenarse es recibir eventos**. Todo lo
que sigue está ordenado alrededor de eso.

## Dónde está

- Nodo Proxmox **pve02** (`172.16.1.101`, 6 hilos, 32 GB, compartido con Omada, UniFi, UISP, el proxy y OpenWA).
- La aplicación vive en el **CT 106** (`172.16.1.120`), en `/opt/OmniAccess`, rama **`sst`**.
  4 núcleos, 12 GB, sin placa de video. OpenWA está en el CT 107.
- El CT no expone SSH: se entra por el nodo con `pct exec` (helper `scripts/h.py` de esta skill).
- La clave de root del nodo **no está en el repo ni en la memoria**: la da el usuario o está en la
  conversación. Va por la variable `PXP` y, si se guardó en un archivo, se vacía al terminar.

```bash
export PXP=…            # la clave; nunca en un archivo versionado
cat > b.sh <<'E'
cd /opt/OmniAccess && git log --oneline -1 && pm2 list
E
PXT=60 python3 h.py < b.sh
```

La salida trae ruido de `perl: warning: Setting locale failed`: se filtra, no es un error.
Cada llamada al shell del escritorio muere a los 180 s: lo largo se lanza al fondo y se consulta después.

## Procesos (pm2) y qué reiniciar

| Se tocó | Se hace | Qué se corta |
|---|---|---|
| `src/**` | `rm -f /tmp/build.log; (setsid nohup sh scripts/compilar-sin-corte.sh > /dev/null 2>&1 < /dev/null & disown)` y esperar `BUILD_OK` en `/tmp/build.log` | nada (cambia el build al final y vuelve solo si falla: `ROLLBACK`) |
| `server.js`, `dahua-events.js`, `lib-intrusion-capture.js`, `lib-armado.js` | `pm2 restart omniaccess-webhooks` | la recepción por webhooks, un par de segundos |
| `vigia.js` | `pm2 restart omniaccess-vigia` | nada |
| `dispatch-worker.js` | `pm2 restart dispatch-worker` | los avisos en cola esperan |
| `vision-worker.js`, `vision-analisis.js` | `pm2 restart vision-worker` | la doble verificación, segundos |
| `hik-registro.js` | `pm2 restart hik-registro` | el ISUP de los Hikvision hasta que se vuelven a registrar |
| `scripts/hik-isup/prueba.c` | recompilar (abajo) y `pm2 restart hik-registro` | ídem |
| `dahua-registro.js` | `pm2 delete dahua-registro; pm2 start ecosystem.config.json --only dahua-registro; pm2 save` | **el P2P de todos los Dahua**, segundos (alguno con IP cambiante tarda más) |
| `services/omni-vision/**` | `sh services/omni-vision/run.sh` al fondo, con log | la doble verificación mientras dura |

`tracking-worker` está detenido a propósito. `PUSH_FALLO` al final del build sólo dice que el
servidor no pudo subir a git (suele estar un commit atrás del remoto): el build quedó bien.

Recompilar el ISUP:

```bash
cd /opt/hik-isup && cp /opt/OmniAccess/scripts/hik-isup/prueba.c prueba.c \
 && gcc -O1 -g -o prueba.nuevo prueba.c -Llibs -lHCISUPCMS -lHCISUPAlarm -lHCISUPStream -lhpr -lpthread -Wl,-rpath,'$ORIGIN/libs' \
 && mv prueba.nuevo prueba
```

## Reglas que salieron de algo que pasó

- **Nunca compilar en primer plano.** La compilación tarda 6–8 minutos y carga el servidor
  (11/12: carga 13–16 con 4 núcleos y procesos en swap). Los despliegues se **agrupan**: un solo
  build por tanda de cambios, y no a la vez que otra cosa pesada.
- **Construir la imagen de omni-vision es lo más caro que hay** (11/12: 40 minutos, carga 16). La
  exportación de modelos queda en caché de Docker: no tocar los pasos anteriores a ella sin necesidad.
  Al contenedor de build en marcha se le puede bajar el tope con `docker update --cpu-quota`.
- **Nunca `systemctl restart docker`.** Si el contenedor no arranca, se recrea (`run.sh` lo hace).
- **Sin placa, omni-vision sólo trabaja por evento.** `vision-worker` lo detecta y apaga solo el
  registro, las reglas sobre video y lo demás continuo. No forzarlo.
- **No cambiar el puerto del registro como prueba** ni tocar la configuración de un grabador o una
  cámara de un cliente sin el sí del usuario.
- Los puertos que tienen que estar publicados hacia afuera: 7000 (registro Dahua) y 7660–7663 (ISUP:
  registro, alarmas, video, grabación).

## Verificar después de desplegar (siempre, y decir lo que dio)

```bash
cd /opt/OmniAccess
pm2 jlist | python3 -c "import sys,json; [print(p['name'], p['pm2_env']['status'], p['pm2_env']['restart_time']) for p in json.load(sys.stdin)]"
curl -s -o /dev/null -w 'login %{http_code} %{time_total}s\n' http://127.0.0.1:10001/login
curl -s http://127.0.0.1:8557/estado | head -c 400     # registro Dahua: equipos conectados y suscritos
curl -s http://127.0.0.1:8558/estado | head -c 400     # registro ISUP: las cuatro escuchas arriba
curl -s http://127.0.0.1:8010/salud  | head -c 200     # omni-vision
docker ps --format '{{.Names}} {{.Status}}'
uptime; free -m | sed -n 2,3p
```

Y lo que de verdad importa: que **sigan entrando eventos** (contar las filas de `Detection` de los
últimos diez minutos). No se puede iniciar sesión en el panel desde una sesión de Claude: lo que no
se vio en pantalla se dice que no se vio.

## Subir a git

Los commits se hacen en el clon de la sesión y se suben con `git -c push.negotiate=true push origin sst`.
En el servidor: `git pull -q --ff-only origin sst`. Nunca se edita a mano en `/opt/OmniAccess`.
