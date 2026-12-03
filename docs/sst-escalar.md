# OmniAccess SST — cuánto escala y qué falta (3/12/2026)

## Lo medido

| Qué | Resultado |
|---|---|
| Hardware (CT106 en pve02) | 4 núcleos Xeon E5-2603 v3 1,6 GHz, 8 GB, 64 GB de disco, sin placa de video |
| Uso en reposo, un sitio (39 cámaras) | < 1 % de procesador por proceso, 1,4 GB de memoria |
| Servicio P2P, 20 grabadores simulados | 320 videos a la vez a 1,6 Mbps, todos enteros; 1,4 núcleos, 300 MB |
| Clips (8 s, 480p) | 1 s cada uno; 8 a la vez en 6 s (~75 por minuto) |
| Almacén de fotos | ~550 MB por día por sitio (fotos de ~390 KB) |

## Qué se agota primero

1. **Almacén de fotos.** Con el tope de 10 GB, un sitio guarda ~18 días (no 90). Con 10 sitios, ~2 días.
   Para 10 sitios con 90 días hacen falta ~500 GB: agrandar el disco del CT o mover MinIO al ZFS (1,5 TB libres).
2. **Ancho de banda** del video en vivo: 0,25–1,5 Mbps por cámara abierta, de subida del sitio y de bajada del servidor.
3. **El operador**: falsas alarmas × sitios. Se maneja con horario de armado por cliente.

No son techo: el servicio P2P (un proceso aguanta 320 videos) ni los clips.

## Hecho el 3/12

- Prueba de carga repetible: `scripts/carga/` (no toca el sitio real).
- Por cliente (Intrusión → Clientes): horario de armado propio, destinos de WhatsApp propios, días de fotos propios.
- Ajustes → Almacenamiento muestra el almacén de intrusión: cuánto entra por día y cuántos días alcanza el tope.
- Respaldo nocturno de CT106 y CT107 (03:00, guarda 7, almacenamiento `local` de pve02).

## Pendiente (decisión de infraestructura)

- **Copia en el otro nodo.** El respaldo vive en el mismo pve02. Para sobrevivir a la caída de pve02:
  mover los discos de CT106/107 al ZFS `dss-mirror` y replicar a pve01 cada 15 min (como DSS-PRO).
  Requiere apagar cada CT 2–3 minutos. HA automática no: el clúster tiene 2 nodos sin QDevice.
- **Un solo enlace y un solo puerto (7000)** en el sitio del servidor: si se cae, todos los clientes quedan ciegos a la vez.
  Segundo enlace o un servidor de respaldo en otra ubicación.
