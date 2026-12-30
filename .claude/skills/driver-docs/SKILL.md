---
name: driver-docs
description: Mantener al día los documentos PDF de los drivers de OmniAccess (public/drivers/docs) cuando cambia lo que un driver hace o cómo se conecta un equipo. Usar SIEMPRE que se toque un driver, el registro P2P de Dahua, el ISUP de Hikvision, la tarjeta SD de las cámaras, los altavoces o cualquier vía nueva de conexión; y cuando el usuario pida actualizar el documento o el PDF de un driver.
---

# Los documentos de los drivers dicen lo que el código hace hoy

El usuario pidió que cada cambio de un driver quede en su documento. Un PDF que describe lo que el
driver hacía el mes pasado es peor que no tenerlo: se usa para instalar equipos en campo.

## Cuándo hay que actualizar

Sí: una función nueva o que deja de existir, una vía nueva (directa, P2P, ISUP), un puerto, un paso
de configuración en el equipo, un límite conocido («no trae grabación si…»), un modelo probado.
No: arreglos internos que no cambian lo que el instalador ve o hace (una fuga, un reintento, un
tamaño de página).

## De qué está hecho cada PDF

`public/drivers/docs/<marca>.pdf` = una **base** + **anexos** en HTML, unidos por
`scripts/docs-drivers/anexos.sh`:

| Marca | Base | Anexos |
|---|---|---|
| dahua | `dahua-base.pdf` (escrito a mano) | `dahua-altavoces.html`, `dahua-camaras-p2p.html`, `dahua-conexion.html`, registro de cambios (generado) |
| hikvision | `hikvision-base.pdf` (lo genera `gen.js`; se copia acá) | `hikvision-isup.html`, `hikvision-conexion.html`, registro de cambios (generado) |

Las demás marcas salen enteras de `scripts/docs-drivers/gen.js`. Todos los anexos usan `estilo.css`.

## Pasos

1. **Leer el código que cambió**, no la conversación: el documento describe lo que quedó.
2. Editar el anexo que corresponde, o crear uno nuevo `<marca>-<tema>.html` con la misma estructura
   que los que hay y **agregarlo a la línea `unir` de `anexos.sh`**.
3. Correr `sh scripts/docs-drivers/anexos.sh` (necesita `google-chrome` y `pypdf`). Imprime las
   páginas de cada PDF.
4. **Registro de cambios, siempre**: una entrada nueva al principio de `src/lib/drivers/cambios.json` en la marca, con
   versión (se sube el segundo número), fecha y qué cambió o qué se aprendió de la marca. De ahí salen la última
   página del PDF (`cambios.js`, la corre `anexos.sh`) y el «Registro de cambios» del cajón del driver. No se
   escribe a mano en ningún otro lado.
4b. En `src/lib/drivers/catalogo.ts`, en la marca: actualizar `documento.paginas` con ese número,
   `documento.fecha` con la de hoy y, si cambió, `documento.titulo`. Si cambió lo que se puede hacer
   por cada vía, también la tabla `porVia` (la muestra el panel).
5. **Abrir el PDF y mirarlo**: que el anexo nuevo no se corte entre páginas y que el número de
   páginas coincida con el del catálogo (ya pasó: 7 páginas con el catálogo diciendo 6).
6. `npm run typecheck`, commit y push a la rama.

## Lo que no puede aparecer nunca

Los PDF se sirven **sin sesión**. Antes de commitear, buscar en el anexo y sacar:

- nombres de clientes, de sitios o de personas («Farming», «Nicolás»…);
- direcciones IP públicas, dominios, DDNS, números de serie e identificadores de registro reales;
- claves, usuarios, la clave ISUP, tokens.

Los ejemplos usan valores inventados y evidentes (`OMNI-0001`, `192.0.2.10`, `usuario`).
Una pasada rápida: `grep -nEi "sst|farming|dvrdns|password|clave *[:=]" scripts/docs-drivers/*.html`.

## Dónde está lo aprendido

Lo que costó averiguar de cada protocolo vive al lado del código, y el anexo lo resume para el
instalador: `scripts/LEEME-dahua-tarjeta.md` (reproducción desde la SD por P2P) y
`scripts/hik-isup/LEEME.md` (ISUP: puertos, hora local del equipo, fin de la grabación).
