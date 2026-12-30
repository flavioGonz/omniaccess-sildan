# OmniAccess — rama `sst`

Plataforma de control de accesos y centro de eventos. **Esta rama es la instancia del cliente SST**
(`https://omniaccess.sst.uy`): sólo intrusión. El negocio es recibir eventos y procesarlos lo más
rápido posible; todo lo demás va después.

Se responde y se escribe **en español** (código, comentarios, commits, textos de pantalla).

## Reglas que no se negocian

- **Los cambios de SST van sólo a la rama `sst`**, y la rama queda subida al terminar.
- **WhatsApp es OpenWA**, no WAHA.
- **Toda ruta, acción o sección nueva respeta roles y permisos** (`getSession` + `permisosDeSesion`).
- **Nunca se compila en primer plano en el servidor**: siempre `scripts/compilar-sin-corte.sh`, al fondo,
  y se espera `BUILD_OK` en `/tmp/build.log`. `PUSH_FALLO` sólo dice que el servidor no pudo subir a git.
- **No se versionan**: `.env`, `go2rtc.yaml`, `push_subs.json`, las librerías ISUP de Hikvision
  (`scripts/hik-isup/libs/`) ni el NetSDK de Dahua. Un hook bloquea editarlos.
- **Nunca `systemctl restart docker`.** Un contenedor que no arranca se recrea.
- **No se dice que algo quedó arreglado sin medirlo después del despliegue.** Si no se pudo ver en
  pantalla, se dice.
- **Claves y contraseñas no se repiten** en respuestas, commits ni documentos.
- Cambiar la configuración de una cámara o un grabador de un cliente, mandar un WhatsApp o borrar
  algo para siempre: **se pregunta antes**.
- Los PDF de drivers (`public/drivers/docs/`) son públicos: sin nombres de clientes, direcciones ni
  claves. **Se actualizan con cada cambio de un driver** (`scripts/docs-drivers/anexos.sh` + páginas
  y fecha en `src/lib/drivers/catalogo.ts`).
- **Cada cambio o aprendizaje de una marca lleva su entrada versionada** en `src/lib/drivers/cambios.json`:
  de ahí salen el registro de cambios del PDF y el del cajón del driver (skill `driver-docs`).

## Qué hay

- **Web**: Next.js 16 (App Router) + React 19 + Tailwind 4 en `src/`. Prisma sobre PostgreSQL.
- **Procesos sueltos de Node** en la raíz (no pasan por `tsc`; se revisan con `node --check`).
- **ISUP de Hikvision**: `scripts/hik-isup/prueba.c` (C) + `hik-registro.js`.
- **OmniVision**: `services/omni-vision/` (FastAPI + ONNX Runtime, en Docker). En SST corre en CPU:
  sólo trabajo «por evento» (doble verificación), nada de video continuo.
- Cambios grandes: OpenSpec (`openspec/`, comandos `/opsx:*`).

## Qué reiniciar según lo que se tocó (pm2, en `/opt/OmniAccess`)

| Se tocó | Se hace |
|---|---|
| Cualquier cosa en `src/` | compilar con `scripts/compilar-sin-corte.sh` (reinicia `omniaccess-web` solo) |
| `server.js`, `dahua-events.js`, `lib-intrusion-capture.js`, `lib-armado.js` | `pm2 restart omniaccess-webhooks` |
| `vigia.js` | `pm2 restart omniaccess-vigia` |
| `dispatch-worker.js` | `pm2 restart dispatch-worker` |
| `vision-worker.js`, `vision-analisis.js` | `pm2 restart vision-worker` |
| `hik-registro.js` | `pm2 restart hik-registro` (si cambió `prueba.c`, recompilarlo antes) |
| `dahua-registro.js` | `pm2 delete dahua-registro; pm2 start ecosystem.config.json --only dahua-registro; pm2 save` — **corta el P2P de todos los Dahua unos segundos** |
| `services/omni-vision/` | `sh services/omni-vision/run.sh` al fondo (exportar modelos es media hora de CPU) |

Los despliegues se agrupan: cada compilación de la web carga el servidor 6–8 minutos.

## Antes de dar algo por terminado

```bash
npm run typecheck     # tsc --noEmit
npm run lint
npm run test:libs
node --check <archivo.js>   # para los procesos sueltos
```

Los hooks de `.claude/settings.json` ya hacen parte de esto solos: sintaxis al editar, tipos al
terminar el turno, y el bloqueo de los archivos que no se versionan.

## Cómo se escribe acá

- Los comentarios cuentan **por qué**, con la fecha y lo que pasó cuando salió de un incidente.
- Nada de controles que se dibujan y no hacen nada, ni datos inventados que parecen del servidor:
  lo que no se sabe se muestra como «no se sabe».
- **Todo lo que carga se muestra igual**: el isotipo animado (`IsotipoAnimado`, `components/brand/CargaOmni`) al centro,
  sobre un esqueleto con brillo (`esqueleto-brillo`). Nada de píldoras ni chips con un circulito girando, ni cajas de
  fondo sobre la imagen. Las transiciones entre estados y pantallas van animadas y cuidadas.
- Los errores no se tragan en silencio: si algo falla y el usuario lo necesita saber, se le dice.
- Subagentes de revisión (sólo leen): `oa-verdad`, `oa-diseno`, `oa-drivers`.
- Cómo llegar al servidor y desplegar: skill `omniaccess-despliegue`.
