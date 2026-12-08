# Grabación de la tarjeta de una cámara Dahua por P2P (8/12)

Una cámara Dahua con microSD no tiene la interfaz `mediaFile` de los grabadores (contesta `InterfaceNotFound`),
y `FileManager.downloadFile/downloadPiece` devuelven «internal error». Lo grabado se pide como el vivo.

Cómo se averiguó: con el NetSDK oficial (General_NetSDK_Eng_Linux64_IS_V3.060, de depp.dahuasecurity.com,
en `/opt/dahua-netsdk` del servidor de SST, NO versionado) escuchando en 127.0.0.1:7001 y un pase que anotaba
todo, desviando unos minutos la conexión de una DH-P3D-3F-PV con una regla nft por IP de origen.
El intercambio va en claro.

Lo que hace el SDK (y ahora `porReproduccion` en dahua-registro.js):

1. Pide una conexión de video (el SDK con `AddObject Dahua.Device.Network.RegSubLink.Port Use:3`; nosotros con
   `ControlConnection.Passive`, que también sirve) y la ata con `ControlConnection.AckSubChannel`.
2. Por el canal principal, trama 0xF4:

       Method:GetParameterNames
       ParameterName:Dahua.Device.Network.PlayBack.download
       channel:<canal, desde 1>
       ConnectionID:<id>
       StartTime:2026&12&8&1&46&45      (hora del equipo, sin ceros)
       EndTime:2026&12&8&1&47&25
       DriveNo:0  ClusterNo:0  Hint:0
       Type:2                           (0 común, 1 alarma, 2 movimiento)
       IsTime:1                         (0 = el archivo entero; 1 = sólo entre Start y End)
       OffLength:0  RecordStream:0  Ukey:
       FileDir:/mnt/sd/2026-12-08/001/dav/01/01.46.45-01.47.25[M][0@0][0][-10800].dav

3. El video llega por la conexión de video en tramas 0xBB: el cuerpo es el DHAV tal cual. La última viene
   vacía con 0x12 en el byte 15 de la cabecera. Lo manda a ritmo de reproducción (40 s tardan 40 s).
4. Para cortar: `ParameterName:Dahua.Device.Network.PlayBack.Stop` con `channel` y `ConnectionID`.

Capacidades que anuncia la cámara (trama 0xB4 tipo 0x1a): `Dahua.Device.Record.General`, `SearchRecord:V3`,
`PlayBackSpeedControl:SpeedUp` (no probado: quizá deje bajar más rápido), `DynamicMultiConnecting:FileDir`.
