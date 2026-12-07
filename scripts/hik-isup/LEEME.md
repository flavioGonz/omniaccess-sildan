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
