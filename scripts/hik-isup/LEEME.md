# Prueba del registro ISUP (EHome) de Hikvision

Para saber si un equipo Hikvision puede llamar al centro (como el registro automático de Dahua)
antes de construir el servicio. `prueba.c` escucha en un puerto y escribe un renglón JSON por cada
equipo que se presenta, autentica y entra; al entrar le pide su ficha por el túnel ISAPI.

**Librerías.** Son las del SDK de ISUP de Hikvision, tomadas del paquete público de NuGet
`QuickNV.HikvisionISUPSDK.Native` 1.0.3 (carpeta `runtimes/linux-x64/native`). Ese paquete no tiene
una licencia clara: son binarios propietarios de Hikvision que publica un tercero. Sirve para
laboratorio; para producción hay que conseguir el SDK por la vía oficial (portal de socios o
distribuidor). **No se versionan en este repositorio.**

```sh
# en /opt/hik-isup, como usuario sin privilegios
curl -sSL -o n.nupkg https://api.nuget.org/v3-flatcontainer/quicknv.hikvisionisupsdk.native/1.0.3/quicknv.hikvisionisupsdk.native.1.0.3.nupkg
unzip -qo n.nupkg 'runtimes/linux-x64/native/*' && mv runtimes/linux-x64/native libs
gcc -O1 -o prueba prueba.c -Llibs -lHCISUPCMS -lHCISUPAlarm -lhpr -lpthread -Wl,-rpath,'$ORIGIN/libs'
HIK_ISUP_PUERTO=7660 HIK_ISUP_CLAVE=<clave ISUP> HIK_ISUP_LIBS=$PWD/libs ./prueba
```

En el equipo: Red → Avanzado → Acceso a plataforma → ISUP, versión 5.0, servidor y puerto del
centro, un ID de equipo y la misma clave.

## Lo que se aprendió el 7/12 (por qué el registro se caía cada 2 s)

- ISUP 5.0 viaja sobre MQTT. El equipo abre una conexión corta (autentica, clave de sesión, redirección) y después la conexión
  de registro, por la que el centro le habla por ISAPI.
- Apenas entra, **el SDK escribe en el equipo el destino de las alarmas** (`PUT /ISAPI/Event/notification/httpHosts/1`, protocolo
  EHome) con la dirección que se le devuelve en los datos del centro (`struTCPAlarmSever`).
- El equipo abre entonces **otra conexión MQTT a esa dirección para mandar eventos**. Si es el mismo puerto del registro, el módulo
  de registro la toma por un registro nuevo (`ENUM_DEV_DAS_REREGISTER`), corta la sesión buena y no contesta: el equipo se cae y
  vuelve a empezar, sin fin.
- Arreglo: las alarmas por **su propio puerto** (`HIK_ISUP_ALARMAS=7661 HIK_ISUP_ALARMAS_APARTE=1 HIK_ISUP_TIPO_ALARMA=2`), que
  hay que publicar en el router igual que el del registro (TCP). Con eso el registro quedó firme.
- Los datos del centro hay que devolverlos también en el aviso 7 (re-registro), no sólo en el 0.
- Para mirar: `HIK_ISUP_LOG=<carpeta>` deja el registro propio del SDK, que es muy detallado. `HIK_ISUP_VER` y `HIK_ISUP_DEPURAR`
  son sólo de laboratorio (el segundo anota la clave de sesión: no dejarlo puesto).

## Grabación por ISUP (8/12)

- Escucha aparte de la del vivo: `NET_ESTREAM_StartListenPlayBack` en su propio puerto (7663 público). Sin ese puerto
  el equipo acepta el pedido y no llega nada.
- Pedido: `NET_ECMS_StartPlayBack` (por tiempo) + `NET_ECMS_StartPushPlayBack`. Las horas van en la hora LOCAL del
  equipo: marcadas como UTC el equipo acepta y no manda nada. Tampoco manda nada si a esa hora no hay grabación.
- Llega MPEG-PS, mucho más rápido que el tiempo real (30 s en menos de 1 s). El equipo no siempre avisa el final
  (tipo 3): 2 s sin datos se toma como final. El corte no es exacto: arranca en el cuadro completo anterior y puede
  terminar antes.
- La hora de cada cuadro completo viene en el mapa del flujo (00 00 01 BC), descriptor `40 0E 'HK'`: año (8 bits,
  desde 2000) y, apretados, mes(4) día(5) hora(5) minuto(6) segundo(6) milésimas(10). Con eso se saca el cuadro de
  un instante. Es la hora del GRABADOR; la sobreimpresa en la imagen es la de la cámara y puede diferir (acá, 1,5 s).
- El programa cierra el enlace y la conexión de cada video que nadie mira (antes se quedaba sin archivos abiertos).
