/*
 * Prueba mínima del registro ISUP (EHome) de Hikvision — 7/12/2026.
 *
 * Carga la librería de registro del SDK de ISUP (libHCISUPCMS.so), escucha en un puerto y escribe
 * un renglón JSON por cada cosa que pasa: un equipo que se presenta, que autentica, que entra, que
 * se va. Cuando uno entra, le pide por el túnel su ficha (GET /ISAPI/System/deviceInfo): si eso
 * contesta, todo el driver Hikvision que ya existe puede hablarle sin llegar al equipo por red.
 *
 * No toca la base ni nada de OmniAccess: es para saber si esto anda antes de construir el servicio.
 * Las librerías son las de Hikvision tal como las redistribuye el paquete público
 * QuickNV.HikvisionISUPSDK.Native (ver LEEME.md: sin licencia clara — sólo laboratorio).
 *
 *   HIK_ISUP_DIRECCION (IP pública del centro) · HIK_ISUP_PUERTO (7660) · HIK_ISUP_CLAVE (la «clave ISUP» que se carga en el equipo) · HIK_ISUP_LIBS (carpeta de las .so)
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <poll.h>
#include <sys/resource.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <time.h>
#include <pthread.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>
#include <signal.h>

typedef int BOOL; typedef unsigned int DWORD; typedef unsigned short WORD; typedef unsigned char BYTE;

typedef struct { char szIP[128]; WORD wPort; BYTE byRes[2]; } IPADDR;
typedef struct {
    DWORD dwSize; DWORD dwNetUnitType; BYTE byDeviceID[256]; BYTE byFirmwareVersion[24]; IPADDR struDevAdd;
    DWORD dwDevType; DWORD dwManufacture; BYTE byPassWord[32]; BYTE sDeviceSerial[12];
    BYTE byReliableTransmission, byWebSocketTransmission, bySupportRedirect; BYTE byDevProtocolVersion[6]; BYTE bySessionKey[16]; BYTE byRes[27];
} REG_INFO;
typedef struct { REG_INFO struRegInfo; IPADDR struRegAddr; BYTE sDevName[32]; BYTE byRes[224]; } REG_INFO_V12;
typedef struct { IPADDR struAdd; BYTE byServerName[32], byUserName[32], byPassWord[32], byRes[64]; } LISTA_NEGRA;
typedef struct {
    DWORD dwSize, dwKeepAliveSec, dwTimeOutCount; IPADDR struTCPAlarmSever, struUDPAlarmSever; DWORD dwAlarmServerType;
    IPADDR struNTPSever; DWORD dwNTPInterval; IPADDR struPictureSever; DWORD dwPicServerType; LISTA_NEGRA struBlackListServer;
    IPADDR struRedirectSever; BYTE byClouldAccessKey[64], byClouldSecretKey[64]; BYTE byClouldHttps; BYTE byRes[383];
} SERVER_INFO_V50;
typedef BOOL (*REGISTER_CB)(int lUserID, DWORD dwDataType, void *pOutBuffer, DWORD dwOutLen, void *pInBuffer, DWORD dwInLen, void *pUser);
typedef struct { IPADDR struAddress; REGISTER_CB fnCB; void *pUserData; BYTE byRes[32]; } LISTEN_PARAM;
typedef struct { BYTE sDeviceID[256]; BYTE sSessionKey[16]; } SESSIONKEY;
typedef struct { DWORD dwSize; BYTE byAccessSecurity; BYTE byRes[127]; } ACCESS_SECURITY;
typedef struct { void *pRequestUrl; DWORD dwRequestUrlLen; void *pCondBuffer; DWORD dwCondSize; void *pInBuffer; DWORD dwInSize; void *pOutBuffer; DWORD dwOutSize; DWORD dwReturnedXMLLen; BYTE byRes[32]; } PTXML;

BOOL NET_ECMS_Init(void); BOOL NET_ECMS_Fini(void); DWORD NET_ECMS_GetLastError(void); DWORD NET_ECMS_GetBuildVersion(void);
BOOL NET_ECMS_SetSDKInitCfg(int tipo, void *p); BOOL NET_ECMS_SetSDKLocalCfg(int tipo, void *p);
BOOL NET_ECMS_SetLogToFile(DWORD nivel, const char *dir, BOOL autoDel);
int NET_ECMS_StartListen(LISTEN_PARAM *p); BOOL NET_ECMS_StopListen(int h);
BOOL NET_ECMS_SetDeviceSessionKey(SESSIONKEY *p); BOOL NET_ECMS_ISAPIPassThrough(int lUserID, PTXML *p);

/* ── Alarmas (libHCISUPAlarm.so). Las estructuras no vienen en el paquete: son las de la cabecera HCEHomeAlarm.h del SDK. ── */
typedef struct { DWORD dwAlarmType; void *pAlarmInfo; DWORD dwAlarmInfoLen; void *pXmlBuf; DWORD dwXmlBufLen; char sSerialNumber[12]; void *pHttpUrl; DWORD dwHttpUrlLen; BYTE byRes[12]; } ALARM_MSG;
typedef BOOL (*ALARM_CB)(int iHandle, ALARM_MSG *pMsg, void *pUser);
typedef struct { IPADDR struAddress; ALARM_CB fnMsgCb; void *pUserData; BYTE byProtocolType; BYTE byUseCmsPort; BYTE byUseThreadPool; BYTE byRes1; DWORD dwKeepAliveSec; DWORD dwTimeOutCount; BYTE byRes[20]; } ALARM_LISTEN;
typedef struct { DWORD dwSize; BYTE byEnable; BYTE byRes1[3]; IPADDR struAddress; BYTE byRes2[32]; } AMS_ADDRESS;
typedef struct { char *pAlarmData; DWORD dwAlarmDataLen; BYTE byDataType; BYTE byPicturesNumber; BYTE byRes[2]; void *pPicPackData; BYTE byRes2[32]; } ALARM_ISAPI;
BOOL NET_EALARM_Init(void); DWORD NET_EALARM_GetLastError(void); int NET_EALARM_StartListen(ALARM_LISTEN *p); BOOL NET_EALARM_SetDeviceSessionKey(void *p);
BOOL NET_EALARM_SetSDKInitCfg(int tipo, void *p);
static int ALARMA_PUERTO = 0, TIPO_ALARMA = 1, APARTE = 0; /* APARTE: las alarmas por su propio puerto público (HIK_ISUP_ALARMAS_APARTE=1) */ /* el puerto local de alarmas; los equipos mandan por el mismo puerto del registro */

/* ── Video (libHCISUPStream.so): el centro le pide al equipo que empuje un canal a un puerto, y por ahí llega en MPEG-PS.
      Estructuras de la cabecera HCISUPStream.h / HCISUPCMS.h del SDK, escritas de memoria y comprobadas contra el equipo. ── */
typedef struct { BYTE szDeviceID[256]; int iSessionID; DWORD dwChannelNo; BYTE byStreamType; BYTE byRes1[3]; char sDeviceSerial[12]; BYTE byRes[112]; } ENLACE_MSG;
typedef BOOL (*ENLACE_CB)(int lLinkHandle, ENLACE_MSG *m, void *u);
typedef struct { IPADDR struIPAdress; ENLACE_CB fnNewLinkCB; void *pUser; BYTE byLinkMode; BYTE byLinkEncrypt; BYTE byRes[126]; } ESCUCHA_VIVO;
typedef struct { BYTE byDataType; BYTE byRes1[3]; void *pRecvdata; DWORD dwDataLen; BYTE byRes2[128]; } VIVO_MSG;
typedef void (*VIVO_CB)(int iHandle, VIVO_MSG *m, void *u);
typedef struct { VIVO_CB fnPreviewDataCB; void *pUserData; BYTE byRes[128]; } VIVO_PARAM;
typedef struct { int iChannel; DWORD dwStreamType; DWORD dwLinkMode; IPADDR struStreamSever; BYTE byDelayPreview; BYTE byEncrypt; BYTE byRes[30]; } VIVO_PEDIDO;
typedef struct { int lSessionID; BYTE byRes[128]; } VIVO_SALIDA;
typedef struct { DWORD dwSize; int lSessionID; BYTE byRes[128]; } EMPUJE_PEDIDO;
typedef struct { DWORD dwSize; BYTE byRes[128]; } EMPUJE_SALIDA;
BOOL NET_ESTREAM_Init(void); DWORD NET_ESTREAM_GetLastError(void); BOOL NET_ESTREAM_SetSDKInitCfg(int tipo, void *p); BOOL NET_ESTREAM_SetLogToFile(DWORD nivel, const char *dir, BOOL autoDel);
int NET_ESTREAM_StartListenPreview(ESCUCHA_VIVO *p); BOOL NET_ESTREAM_SetPreviewDataCB(int h, VIVO_PARAM *p); BOOL NET_ESTREAM_StopPreview(int h);
BOOL NET_ECMS_StartGetRealStreamV11(int lUserID, VIVO_PEDIDO *in, VIVO_SALIDA *out); BOOL NET_ECMS_StartPushRealStream(int lUserID, EMPUJE_PEDIDO *in, EMPUJE_SALIDA *out); BOOL NET_ECMS_StopGetRealStream(int lUserID, int lSessionID);
/* ── Grabación: igual que el vivo, pero por su propia escucha (otro puerto). El equipo empuja lo grabado entre dos horas. ── */
typedef struct { WORD wYear; BYTE byMonth, byDay, byHour, byMinute, bySecond, byRes1; WORD wMSecond; BYTE byRes2[2]; } HORA_E;
typedef struct { DWORD dwSize; DWORD dwChannel; BYTE byPlayBackMode; BYTE byStreamPackage; BYTE byRes[2]; union { BYTE byLen[512]; struct { HORA_E ini, fin; BYTE byLocalOrUTC; BYTE byDuplicateSegment; } t; } u; IPADDR struStreamSever; } REP_PEDIDO;
typedef struct { int lSessionID; int lHandle; BYTE byRes[124]; } REP_SALIDA;
typedef struct { DWORD dwSize; int lSessionID; BYTE byKeyMD5[32]; BYTE byRes[96]; } REP_EMPUJE;
typedef struct { DWORD dwSize; int lHandle; BYTE byRes[124]; } REP_EMPUJE_S;
typedef struct { DWORD dwType; BYTE *pData; DWORD dwDataLen; BYTE byRes[128]; } REP_MSG;
typedef BOOL (*REP_CB)(int h, REP_MSG *m, void *u);
typedef struct { REP_CB fn; void *pUserData; BYTE byStreamFormat; BYTE byRes[127]; } REP_PARAM;
typedef BOOL (*REP_ENLACE_CB)(int h, ENLACE_MSG *m, void *u);
typedef struct { IPADDR struIPAdress; REP_ENLACE_CB fnNewLinkCB; void *pUser; BYTE byLinkMode; BYTE byLinkEncrypt; BYTE byRes[126]; } ESCUCHA_REP;
int NET_ESTREAM_StartListenPlayBack(ESCUCHA_REP *p); BOOL NET_ESTREAM_SetPlayBackDataCB(int h, REP_PARAM *p); BOOL NET_ESTREAM_StopPlayBack(int h);
BOOL NET_ECMS_StartPlayBack(int lUserID, REP_PEDIDO *in, REP_SALIDA *out); BOOL NET_ECMS_StartPushPlayBack(int lUserID, REP_EMPUJE *in, REP_EMPUJE_S *out); BOOL NET_ECMS_StopPlayBack(int lUserID, int lSessionID);
#define BASE_REP 1000000000   /* los pedidos de grabación se le anuncian a hik-registro.js con este corrimiento: no se cruzan con los del vivo */
static int GRABACION_PUERTO = 0;
static int VIDEO_PUERTO = 0, INGESTA = 0; /* el puerto público del video, y el puerto local de hik-registro.js adonde se le pasa lo que llega */

static char CLAVE[33] = "";
static char DIRECCION[128] = "127.0.0.1"; static int PUERTO = 7660; /* la dirección PÚBLICA del centro, para la redirección */
static pthread_mutex_t M = PTHREAD_MUTEX_INITIALIZER;

/* Un texto del equipo, limpio para ir dentro de un JSON. */
static const char *limpio(const BYTE *s, int n, char *out) { int j = 0; for (int i = 0; i < n && s[i]; i++) { BYTE c = s[i]; if (c >= 32 && c < 127 && c != '"' && c != '\\') out[j++] = (char)c; } out[j] = 0; return out; }
static void decir(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
#include <stdarg.h>
static void decir(const char *fmt, ...) {
    char t[32]; time_t a = time(NULL); struct tm g; gmtime_r(&a, &g); strftime(t, sizeof t, "%Y-%m-%dT%H:%M:%SZ", &g);
    pthread_mutex_lock(&M); printf("{\"t\":\"%s\",", t); va_list ap; va_start(ap, fmt); vprintf(fmt, ap); va_end(ap); printf("}\n"); fflush(stdout); pthread_mutex_unlock(&M);
}

/* Una alarma: se anota qué tipo es, cuánto trae y el principio de su texto (para aprender el formato). */
static BOOL alAlarma(int h, ALARM_MSG *m, void *u) {
    (void)h; (void)u; if (!m) return 1;
    char serie[16], txt[8000] = "", url[300] = ""; const char *src = NULL; DWORD n = 0; int fotos = -1, tipoDato = -1;
    if (m->dwAlarmType == 13 && m->pAlarmInfo && m->dwAlarmInfoLen >= sizeof(ALARM_ISAPI)) { ALARM_ISAPI *i = (ALARM_ISAPI *)m->pAlarmInfo; src = i->pAlarmData; n = i->dwAlarmDataLen; fotos = i->byPicturesNumber; tipoDato = i->byDataType; }
    else if (m->pXmlBuf && m->dwXmlBufLen) { src = (const char *)m->pXmlBuf; n = m->dwXmlBufLen; }
    if (src) { int j = 0; for (DWORD k = 0; k < n && j < 7900; k++) { BYTE c = (BYTE)src[k]; if (c == '"') { txt[j++] = '\\'; txt[j++] = '"'; } else if (c == '\\') { txt[j++] = '/'; } else if (c >= 32 && c < 127) txt[j++] = (char)c; else if (c == '\n' || c == '\r' || c == '\t') txt[j++] = ' '; } txt[j] = 0; }
    if (m->pHttpUrl && m->dwHttpUrlLen) limpio((const BYTE *)m->pHttpUrl, m->dwHttpUrlLen < 290 ? (int)m->dwHttpUrlLen : 290, url);
    /* Si la alarma trae fotos adentro, se anota el principio del paquete en crudo: la forma exacta no viene en el paquete público y hay que medirla. */
    if (fotos > 0 && m->dwAlarmType == 13) { ALARM_ISAPI *i = (ALARM_ISAPI *)m->pAlarmInfo; if (i->pPicPackData) { char hx[700]; const BYTE *q = (const BYTE *)i->pPicPackData; for (int k = 0; k < 340; k++) sprintf(hx + 2 * k, "%02x", q[k]); decir("\"que\":\"alarma-fotos\",\"n\":%d,\"crudo\":\"%s\"", fotos, hx); } }
    decir("\"que\":\"alarma\",\"tipo\":%u,\"serie\":\"%s\",\"info\":%u,\"xml\":%u,\"fotos\":%d,\"dato\":%d,\"url\":\"%s\",\"texto\":\"%s\"", m->dwAlarmType, limpio((const BYTE *)m->sSerialNumber, 12, serie), m->dwAlarmInfoLen, m->dwXmlBufLen, fotos, tipoDato, url, txt);
    return 1;
}

/* ── Pedidos por la entrada estándar (los manda hik-registro.js): «id sesion METODO /url [cuerpo en base64]» por renglón.
      Contesta un renglón {"que":"respuesta","id":…,"ok":…,"n":bytes,"b64":"…"}. La respuesta puede ser binaria (una foto). ── */
static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static char *aB64(const BYTE *d, size_t n) {
    char *o = malloc(4 * ((n + 2) / 3) + 1), *q = o; if (!o) return NULL;
    for (size_t i = 0; i < n; i += 3) { DWORD v = (DWORD)d[i] << 16 | (i + 1 < n ? (DWORD)d[i + 1] << 8 : 0) | (i + 2 < n ? d[i + 2] : 0);
        *q++ = B64[v >> 18]; *q++ = B64[(v >> 12) & 63]; *q++ = i + 1 < n ? B64[(v >> 6) & 63] : '='; *q++ = i + 2 < n ? B64[v & 63] : '='; }
    *q = 0; return o;
}
static size_t deB64(const char *s, BYTE *o) {
    size_t n = 0; DWORD v = 0; int bits = 0;
    for (; *s; s++) { const char *p = strchr(B64, *s); if (!p || *s == 0) continue; v = v << 6 | (DWORD)(p - B64); bits += 6; if (bits >= 8) { bits -= 8; o[n++] = (BYTE)(v >> bits); } }
    return n;
}
/* Lo que llega de un canal se pasa tal cual (MPEG-PS) a hik-registro.js por una conexión local; el primer renglón dice de qué pedido es. */
/*
 * 8/12: cada vivo dejaba abiertos para siempre su conexión local y el enlace del SDK (con su hilo). Si quien miraba
 * se iba y el equipo dejaba de mandar, nadie se enteraba: a las tres horas de pared de cámaras el programa llegó a
 * su tope de 1024 archivos abiertos y ya no pudo pasar ningún video («no hay a quien pasarle el video»). Ahora los
 * pases quedan en una lista y un hilo los repasa: al que se le fue quien miraba se le cierra todo. El enlace se
 * suelta desde ese hilo, nunca desde adentro de su propio aviso (el SDK se cae).
 */
typedef struct PASE { int fd; int enlace; volatile int muerto; int soltado; int rep; struct PASE *sig; } PASE;
static PASE *pases = NULL; static pthread_mutex_t candadoPases = PTHREAD_MUTEX_INITIALIZER;
static void *repasarPases(void *arg) {
    (void)arg;
    for (;;) {
        sleep(2);
        pthread_mutex_lock(&candadoPases);
        PASE **pp = &pases; int vivos = 0;
        while (*pp) {
            PASE *q = *pp;
            if (!q->soltado) {
                int ido = q->muerto;
                if (!ido) { struct pollfd f = { q->fd, POLLRDHUP, 0 }; if (poll(&f, 1, 0) > 0 && (f.revents & (POLLRDHUP | POLLHUP | POLLERR | POLLNVAL))) ido = 1; }
                if (ido) { q->muerto = 1; pthread_mutex_unlock(&candadoPases); if (q->rep) NET_ESTREAM_StopPlayBack(q->enlace); else NET_ESTREAM_StopPreview(q->enlace); pthread_mutex_lock(&candadoPases); close(q->fd); q->fd = -1; q->soltado = (int)time(NULL); }
                else vivos++;
                pp = &q->sig;
            } else if ((int)time(NULL) - q->soltado > 30) { *pp = q->sig; free(q); }   /* medio minuto después, cuando ya no puede quedar un aviso en curso */
            else pp = &q->sig;
        }
        pthread_mutex_unlock(&candadoPases);
        (void)vivos;
    }
    return NULL;
}
static void alVideo(int h, VIVO_MSG *m, void *u) {
    PASE *q = (PASE *)u; (void)h; if (!q || q->muerto || q->fd < 0 || !m || m->byDataType != 2 || !m->pRecvdata || !m->dwDataLen) return; /* 1 es la cabecera propia de Hikvision: no va */
    const BYTE *p = m->pRecvdata; size_t n = m->dwDataLen;
    while (n) {
        ssize_t k = send(q->fd, p, n, MSG_NOSIGNAL);
        if (k <= 0) { q->muerto = 1; return; }   /* ya nadie mira: lo cierra el hilo que repasa */
        p += k; n -= (size_t)k;
    }
}
static BOOL alEnlace(int h, ENLACE_MSG *m, void *u) {
    (void)u; int fd = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in a; memset(&a, 0, sizeof a); a.sin_family = AF_INET; a.sin_port = htons((unsigned short)INGESTA); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (fd < 0 || connect(fd, (struct sockaddr *)&a, sizeof a) < 0) { decir("\"que\":\"video\",\"ok\":false,\"motivo\":\"no hay a quien pasarle el video\""); if (fd >= 0) close(fd); return 0; }
    int uno = 1; setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &uno, sizeof uno);
    struct timeval tv = { 4, 0 }; setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv); /* si quien mira se traba, no se traba el SDK */
    char l[64]; int n = snprintf(l, sizeof l, "V %d\n", m->iSessionID); send(fd, l, (size_t)n, MSG_NOSIGNAL);
    PASE *q = calloc(1, sizeof *q); q->fd = fd; q->enlace = h;
    VIVO_PARAM p; memset(&p, 0, sizeof p); p.fnPreviewDataCB = alVideo; p.pUserData = q;
    BOOL ok = NET_ESTREAM_SetPreviewDataCB(h, &p);
    if (!ok) { decir("\"que\":\"video\",\"ok\":false,\"enlace\":%d,\"pedido\":%d,\"error\":%u", h, m->iSessionID, NET_ESTREAM_GetLastError()); close(fd); free(q); return ok; }
    pthread_mutex_lock(&candadoPases); q->sig = pases; pases = q; pthread_mutex_unlock(&candadoPases);
    return ok;
}
/* La grabación que llega: tipo 1 es la cabecera propia de Hikvision (no va), 2 el video, 3 el final. */
static BOOL alGrabado(int h, REP_MSG *m, void *u) {
    PASE *q = (PASE *)u; (void)h; if (!q || q->muerto || q->fd < 0 || !m) return 1;
    if (m->dwType == 3) { q->muerto = 1; return 1; }
    if (m->dwType != 2 || !m->pData || !m->dwDataLen) return 1;
    const BYTE *p = m->pData; size_t n = m->dwDataLen;
    while (n) { ssize_t k = send(q->fd, p, n, MSG_NOSIGNAL); if (k <= 0) { q->muerto = 1; return 1; } p += k; n -= (size_t)k; }
    return 1;
}
static BOOL alEnlaceGrabado(int h, ENLACE_MSG *m, void *u) {
    (void)u; int fd = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in a; memset(&a, 0, sizeof a); a.sin_family = AF_INET; a.sin_port = htons((unsigned short)INGESTA); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (fd < 0 || connect(fd, (struct sockaddr *)&a, sizeof a) < 0) { decir("\"que\":\"video\",\"ok\":false,\"motivo\":\"no hay a quien pasarle la grabacion\""); if (fd >= 0) close(fd); return 0; }
    int uno = 1; setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &uno, sizeof uno);
    struct timeval tv = { 20, 0 }; setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv); /* la grabación llega más rápido de lo que se mira: se espera a quien la lee */
    char l[64]; int n = snprintf(l, sizeof l, "V %d\n", BASE_REP + m->iSessionID); send(fd, l, (size_t)n, MSG_NOSIGNAL);
    PASE *q = calloc(1, sizeof *q); q->fd = fd; q->enlace = h; q->rep = 1;
    REP_PARAM p; memset(&p, 0, sizeof p); p.fn = alGrabado; p.pUserData = q;
    BOOL ok = NET_ESTREAM_SetPlayBackDataCB(h, &p);
    if (!ok) { decir("\"que\":\"video\",\"ok\":false,\"enlace\":%d,\"pedido\":%d,\"error\":%u,\"paso\":\"grabacion\"", h, m->iSessionID, NET_ESTREAM_GetLastError()); close(fd); free(q); return ok; }
    pthread_mutex_lock(&candadoPases); q->sig = pases; pases = q; pthread_mutex_unlock(&candadoPases);
    return ok;
}

#define TOPE_RESPUESTA (6 * 1024 * 1024)
static void *atender(void *arg) {
    char *linea = (char *)arg; long id = 0; int sesion = -1; char metodo[12] = "", *url = malloc(2048), *cuerpo64 = malloc(strlen(linea) + 1); url[0] = cuerpo64[0] = 0;
    int campos = sscanf(linea, "%ld %d %11s %2040s %s", &id, &sesion, metodo, url, cuerpo64);
    if (campos < 4) { decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":false,\"error\":0,\"motivo\":\"pedido mal formado\"", id); goto fin; }
    if (!strcmp(metodo, "VIVO")) {   /* «VIVO canal/flujo»: el equipo empuja ese canal al puerto de video; contesta el número de pedido */
        int canal = 1, flujo = 1; sscanf(url, "%d/%d", &canal, &flujo);
        VIVO_PEDIDO in; VIVO_SALIDA out; memset(&in, 0, sizeof in); memset(&out, 0, sizeof out);
        in.iChannel = canal; in.dwStreamType = (DWORD)flujo; in.dwLinkMode = 0; strncpy(in.struStreamSever.szIP, DIRECCION, 127); in.struStreamSever.wPort = (WORD)VIDEO_PUERTO;
        if (!VIDEO_PUERTO || !NET_ECMS_StartGetRealStreamV11(sesion, &in, &out)) { decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":false,\"error\":%u,\"paso\":\"pedir\"", id, NET_ECMS_GetLastError()); goto fin; }
        EMPUJE_PEDIDO pi; EMPUJE_SALIDA po; memset(&pi, 0, sizeof pi); memset(&po, 0, sizeof po); pi.dwSize = sizeof pi; pi.lSessionID = out.lSessionID; po.dwSize = sizeof po;
        if (!NET_ECMS_StartPushRealStream(sesion, &pi, &po)) { decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":false,\"error\":%u,\"paso\":\"empujar\"", id, NET_ECMS_GetLastError()); NET_ECMS_StopGetRealStream(sesion, out.lSessionID); goto fin; }
        decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":true,\"n\":%d,\"b64\":\"\"", id, out.lSessionID); goto fin;
    }
    if (!strcmp(metodo, "GRABA")) {   /* «GRABA canal/AAAAMMDDhhmmss/AAAAMMDDhhmmss» (hora DEL EQUIPO: marcado como UTC no manda nada, 8/12): el equipo empuja lo grabado entre esas horas; contesta el número de pedido */
        int canal = 1; char a[20] = "", z[20] = ""; sscanf(url, "%d/%14[0-9]/%14[0-9]", &canal, a, z);
        REP_PEDIDO in; REP_SALIDA out; memset(&in, 0, sizeof in); memset(&out, 0, sizeof out);
        in.dwSize = sizeof in; in.dwChannel = (DWORD)canal; in.byPlayBackMode = 1; in.byStreamPackage = 0;
        int y, mo, d, h, mi, se;
        if (sscanf(a, "%4d%2d%2d%2d%2d%2d", &y, &mo, &d, &h, &mi, &se) == 6) { in.u.t.ini.wYear = (WORD)y; in.u.t.ini.byMonth = (BYTE)mo; in.u.t.ini.byDay = (BYTE)d; in.u.t.ini.byHour = (BYTE)h; in.u.t.ini.byMinute = (BYTE)mi; in.u.t.ini.bySecond = (BYTE)se; }
        if (sscanf(z, "%4d%2d%2d%2d%2d%2d", &y, &mo, &d, &h, &mi, &se) == 6) { in.u.t.fin.wYear = (WORD)y; in.u.t.fin.byMonth = (BYTE)mo; in.u.t.fin.byDay = (BYTE)d; in.u.t.fin.byHour = (BYTE)h; in.u.t.fin.byMinute = (BYTE)mi; in.u.t.fin.bySecond = (BYTE)se; }
        in.u.t.byLocalOrUTC = 0;
        strncpy(in.struStreamSever.szIP, DIRECCION, 127); in.struStreamSever.wPort = (WORD)GRABACION_PUERTO;
        if (!GRABACION_PUERTO || !NET_ECMS_StartPlayBack(sesion, &in, &out)) { decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":false,\"error\":%u,\"paso\":\"pedir grabacion\"", id, NET_ECMS_GetLastError()); goto fin; }
        REP_EMPUJE pi; REP_EMPUJE_S po; memset(&pi, 0, sizeof pi); memset(&po, 0, sizeof po); pi.dwSize = sizeof pi; pi.lSessionID = out.lSessionID; po.dwSize = sizeof po;
        if (!NET_ECMS_StartPushPlayBack(sesion, &pi, &po)) { decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":false,\"error\":%u,\"paso\":\"empujar grabacion\"", id, NET_ECMS_GetLastError()); NET_ECMS_StopPlayBack(sesion, out.lSessionID); goto fin; }
        decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":true,\"n\":%d,\"b64\":\"\"", id, BASE_REP + out.lSessionID); goto fin;
    }
    if (!strcmp(metodo, "PARARG")) { BOOL ok = NET_ECMS_StopPlayBack(sesion, atoi(url) - BASE_REP); decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":%s,\"n\":0,\"b64\":\"\"", id, ok ? "true" : "false"); goto fin; }
    if (!strcmp(metodo, "PARAR")) { BOOL ok = NET_ECMS_StopGetRealStream(sesion, atoi(url)); decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":%s,\"n\":0,\"b64\":\"\"", id, ok ? "true" : "false"); goto fin; }
    {
        char pedido[2100]; snprintf(pedido, sizeof pedido, "%s %s", metodo, url);
        BYTE *out = calloc(1, TOPE_RESPUESTA), *in = NULL; size_t nIn = 0;
        if (campos == 5 && cuerpo64[0]) { in = malloc(strlen(cuerpo64)); nIn = deB64(cuerpo64, in); }
        PTXML p; memset(&p, 0, sizeof p); p.pRequestUrl = pedido; p.dwRequestUrlLen = (DWORD)strlen(pedido); p.pInBuffer = in; p.dwInSize = (DWORD)nIn; p.pOutBuffer = out; p.dwOutSize = TOPE_RESPUESTA - 1;
        if (!out || !NET_ECMS_ISAPIPassThrough(sesion, &p)) decir("\"que\":\"respuesta\",\"id\":%ld,\"ok\":false,\"error\":%u", id, out ? NET_ECMS_GetLastError() : 0);
        else {
            size_t n = p.dwReturnedXMLLen; if (!n || n >= TOPE_RESPUESTA) { n = TOPE_RESPUESTA - 1; while (n > 0 && !out[n - 1]) n--; } /* el SDK no siempre dice cuánto devolvió */
            char *b = aB64(out, n);
            pthread_mutex_lock(&M); printf("{\"que\":\"respuesta\",\"id\":%ld,\"ok\":true,\"n\":%zu,\"b64\":\"", id, n); if (b) fputs(b, stdout); printf("\"}\n"); fflush(stdout); pthread_mutex_unlock(&M);
            free(b);
        }
        free(out); free(in);
    }
fin: free(url); free(cuerpo64); free(linea); return NULL;
}
static void *leerPedidos(void *arg) {
    (void)arg; char *linea = NULL; size_t cap = 0; ssize_t n;
    while ((n = getline(&linea, &cap, stdin)) > 0) {
        if (n < 4) continue;
        if (linea[n - 1] == '\n') linea[n - 1] = 0;
        pthread_t h; char *copia = strdup(linea); if (copia && !pthread_create(&h, NULL, atender, copia)) pthread_detach(h); else free(copia);
    }
    if (getenv("HIK_ISUP_CON_PEDIDOS")) _exit(0); /* se cerró la entrada: el servicio que lo lanzó ya no está */
    return NULL;
}

/* Depuración: apenas entra, pide por el túnel las direcciones de HIK_ISUP_VER (separadas por |) y anota lo que contestan. */
static void *verAlEntrar(void *arg) {
    int id = (int)(long)arg; const char *lista = getenv("HIK_ISUP_VER"); if (!lista) return NULL;
    char copia[600]; strncpy(copia, lista, sizeof copia - 1); copia[sizeof copia - 1] = 0; usleep(120000);
    for (char *u = strtok(copia, "|"); u; u = strtok(NULL, "|")) {
        char url[300]; snprintf(url, sizeof url, "GET %s", u); static __thread char out[32768]; memset(out, 0, sizeof out);
        PTXML p; memset(&p, 0, sizeof p); p.pRequestUrl = url; p.dwRequestUrlLen = (DWORD)strlen(url); p.pOutBuffer = out; p.dwOutSize = sizeof out - 1;
        if (!NET_ECMS_ISAPIPassThrough(id, &p)) { decir("\"que\":\"ver\",\"url\":\"%s\",\"ok\":false,\"error\":%u", u, NET_ECMS_GetLastError()); continue; }
        char t[2600]; int j = 0; for (int k = 0; out[k] && j < 2500; k++) { BYTE c = (BYTE)out[k]; if (c == '"') { t[j++] = '\''; } else if (c == '\\') t[j++] = '/'; else if (c >= 32 && c < 127) t[j++] = (char)c; } t[j] = 0;
        decir("\"que\":\"ver\",\"url\":\"%s\",\"ok\":true,\"texto\":\"%s\"", u, t);
    }
    return NULL;
}

/* Entró: a los 3 s se le pide su ficha por el túnel ISAPI. */
static void *pedirFicha(void *arg) {
    int id = (int)(long)arg; sleep(3);
    char url[] = "GET /ISAPI/System/deviceInfo"; static __thread char out[16384]; memset(out, 0, sizeof out);
    PTXML p; memset(&p, 0, sizeof p); p.pRequestUrl = url; p.dwRequestUrlLen = (DWORD)strlen(url); p.pOutBuffer = out; p.dwOutSize = sizeof out - 1;
    if (!NET_ECMS_ISAPIPassThrough(id, &p)) { decir("\"que\":\"tunel\",\"sesion\":%d,\"ok\":false,\"error\":%u", id, NET_ECMS_GetLastError()); return NULL; }
    char modelo[80] = "", serie[80] = "", fw[80] = ""; const char *q;
    if ((q = strstr(out, "<model>"))) sscanf(q + 7, "%79[^<]", modelo);
    if ((q = strstr(out, "<serialNumber>"))) sscanf(q + 14, "%79[^<]", serie);
    if ((q = strstr(out, "<firmwareVersion>"))) sscanf(q + 17, "%79[^<]", fw);
    char a[90], b[90], c[90];
    decir("\"que\":\"tunel\",\"sesion\":%d,\"ok\":true,\"bytes\":%u,\"modelo\":\"%s\",\"serie\":\"%s\",\"firmware\":\"%s\"", id, p.dwReturnedXMLLen, limpio((BYTE *)modelo, 79, a), limpio((BYTE *)serie, 79, b), limpio((BYTE *)fw, 79, c));
    return NULL;
}

static BOOL alRegistrar(int id, DWORD tipo, void *pOut, DWORD nOut, void *pIn, DWORD nIn, void *u) {
    (void)u;
    static const char *N[] = { "entra", "sale", "cambio-de-direccion", "autentica", "clave-de-sesion", "pide-redireccion", "pide-clave-de-sesion", "se-vuelve-a-registrar" };
    REG_INFO_V12 *r = (tipo == 0 || tipo == 2 || tipo == 3 || tipo == 4) ? (REG_INFO_V12 *)pOut : NULL;
    char a[260], b[130], c[30], d[40], e[20];
    if (r) decir("\"que\":\"%s\",\"sesion\":%d,\"id\":\"%s\",\"desde\":\"%s:%u\",\"firmware\":\"%s\",\"nombre\":\"%s\",\"protocolo\":\"%s\",\"tipo\":%u",
        tipo < 8 ? N[tipo] : "?", id, limpio(r->struRegInfo.byDeviceID, 256, a), limpio((BYTE *)r->struRegAddr.szIP, 128, b), r->struRegAddr.wPort,
        limpio(r->struRegInfo.byFirmwareVersion, 24, c), limpio(r->sDevName, 32, d), limpio(r->struRegInfo.byDevProtocolVersion, 6, e), r->struRegInfo.dwDevType);
    else decir("\"que\":\"%s\",\"sesion\":%d,\"n\":%u,\"sale\":%u,\"entra\":%u", tipo < 8 ? N[tipo] : "?", id, tipo, nOut, nIn);

    /* Entra (0) o se vuelve a registrar estando en línea (7): en los dos casos el SDK espera los datos del centro.
       Con ISUP 5 el SDK los ESCRIBE en el equipo (PUT /ISAPI/Event/notification/httpHosts): si la dirección de alarmas va vacía,
       el equipo queda con un destino vacío, reinicia su conexión y no termina nunca de registrarse (7/12: se caía cada 2 s). */
    if ((tipo == 0 || tipo == 7) && pIn && nIn >= sizeof(SERVER_INFO_V50)) {
        SERVER_INFO_V50 *s = (SERVER_INFO_V50 *)pIn; s->dwKeepAliveSec = 15; s->dwTimeOutCount = 6; s->dwNTPInterval = 3600;
        int pa = (APARTE && ALARMA_PUERTO) ? ALARMA_PUERTO : PUERTO;
        strncpy(s->struTCPAlarmSever.szIP, DIRECCION, 127); s->struTCPAlarmSever.wPort = (WORD)pa;
        strncpy(s->struUDPAlarmSever.szIP, DIRECCION, 127); s->struUDPAlarmSever.wPort = (WORD)pa; s->dwAlarmServerType = (DWORD)TIPO_ALARMA;
    }
    if (tipo == 0) {
        if (!getenv("HIK_ISUP_CON_PEDIDOS")) { pthread_t h; if (!pthread_create(&h, NULL, pedirFicha, (void *)(long)id)) pthread_detach(h); }
        if (getenv("HIK_ISUP_VER")) { pthread_t v; if (!pthread_create(&v, NULL, verAlEntrar, (void *)(long)id)) pthread_detach(v); }
    } else if (tipo == 3) {     /* ISUP 5.0: el equipo se identifica; se le contesta con la clave que debe tener */
        if (pIn && nIn >= 32) { memset(pIn, 0, 32); memcpy(pIn, CLAVE, strlen(CLAVE)); }
    } else if (tipo == 5) {     /* ISUP 5.0: pregunta a qué servidor seguir conectado (redirección). Se le dice: a este mismo. */
        if (pIn && nIn > 0) {
            char j[512]; int n = snprintf(j, sizeof j, "{\"Type\":\"DAS\",\"DasInfo\":{\"Address\":\"%s\",\"Domain\":\"test.ys7.com\",\"ServerID\":\"das_%s_%d\",\"Port\":%d,\"UdpPort\":%d}}", DIRECCION, DIRECCION, PUERTO, PUERTO, PUERTO);
            if (n > 0 && (DWORD)n < nIn) memcpy(pIn, j, (size_t)n + 1);
        }
    } else if (tipo == 4 && r) { /* ISUP 5.0: la clave de sesión, para descifrar lo que siga */
        SESSIONKEY k; memset(&k, 0, sizeof k); memcpy(k.sDeviceID, r->struRegInfo.byDeviceID, 256); memcpy(k.sSessionKey, r->struRegInfo.bySessionKey, 16);
        NET_ECMS_SetDeviceSessionKey(&k);
        if (getenv("HIK_ISUP_DEPURAR")) { char hx[33]; for (int i = 0; i < 16; i++) sprintf(hx + 2 * i, "%02x", k.sSessionKey[i]); decir("\"que\":\"depurar-clave\",\"k\":\"%s\"", hx); } /* sólo para descifrar una captura en laboratorio */
        if (ALARMA_PUERTO) NET_EALARM_SetDeviceSessionKey(&k);
    }
    /* 7 = el equipo pregunta si tiene que registrarse de nuevo. Lo que se contesta se elige por entorno, para medirlo. */
    if (tipo == 7) return getenv("HIK_ISUP_REREG") ? atoi(getenv("HIK_ISUP_REREG")) : 1;
    return 1;
}

int main(void) {
    { struct rlimit r; if (!getrlimit(RLIMIT_NOFILE, &r)) { r.rlim_cur = r.rlim_max < 65536 ? r.rlim_max : 65536; setrlimit(RLIMIT_NOFILE, &r); } }   /* el tope de fábrica (1024) es poco para una pared de cámaras */
    setvbuf(stdout, NULL, _IOLBF, 0);
    int puerto = atoi(getenv("HIK_ISUP_PUERTO") ? getenv("HIK_ISUP_PUERTO") : "7660");
    const char *libs = getenv("HIK_ISUP_LIBS") ? getenv("HIK_ISUP_LIBS") : ".";
    if (getenv("HIK_ISUP_CLAVE")) strncpy(CLAVE, getenv("HIK_ISUP_CLAVE"), 32);
    if (getenv("HIK_ISUP_DIRECCION")) strncpy(DIRECCION, getenv("HIK_ISUP_DIRECCION"), 127);
    PUERTO = puerto;
    char ruta[512];
    snprintf(ruta, sizeof ruta, "%s/libcrypto.so", libs); NET_ECMS_SetSDKInitCfg(0, ruta);
    snprintf(ruta, sizeof ruta, "%s/libssl.so", libs); NET_ECMS_SetSDKInitCfg(1, ruta);
    if (!NET_ECMS_Init()) { decir("\"que\":\"arranque\",\"ok\":false,\"error\":%u", NET_ECMS_GetLastError()); return 1; }
    if (getenv("HIK_ISUP_LOG")) NET_ECMS_SetLogToFile(3, getenv("HIK_ISUP_LOG"), 1); /* el registro propio del SDK, para diagnosticar */
    DWORD v = NET_ECMS_GetBuildVersion();
    ACCESS_SECURITY s; memset(&s, 0, sizeof s); s.dwSize = sizeof s; s.byAccessSecurity = 0; /* 0: admite cualquier versión del protocolo */
    NET_ECMS_SetSDKLocalCfg(0, &s);
    /* Alarmas por el puerto del registro: el módulo de alarmas escucha en un puerto local y el de registro le pasa lo que llega. */
    if (getenv("HIK_ISUP_ALARMAS")) {
        int pa = atoi(getenv("HIK_ISUP_ALARMAS")); if (getenv("HIK_ISUP_TIPO_ALARMA")) TIPO_ALARMA = atoi(getenv("HIK_ISUP_TIPO_ALARMA"));
        snprintf(ruta, sizeof ruta, "%s/libcrypto.so", libs); NET_EALARM_SetSDKInitCfg(0, ruta);
        snprintf(ruta, sizeof ruta, "%s/libssl.so", libs); NET_EALARM_SetSDKInitCfg(1, ruta);
        if (!NET_EALARM_Init()) decir("\"que\":\"alarmas\",\"ok\":false,\"paso\":\"init\",\"error\":%u", NET_EALARM_GetLastError());
        else {
            AMS_ADDRESS am; memset(&am, 0, sizeof am); am.dwSize = sizeof am; am.byEnable = 1; strcpy(am.struAddress.szIP, "127.0.0.1"); am.struAddress.wPort = (WORD)pa;
            APARTE = getenv("HIK_ISUP_ALARMAS_APARTE") != NULL; BOOL okAms = APARTE ? 1 : NET_ECMS_SetSDKLocalCfg(1, &am);
            ALARM_LISTEN al; memset(&al, 0, sizeof al); strcpy(al.struAddress.szIP, APARTE ? "0.0.0.0" : "127.0.0.1"); al.struAddress.wPort = (WORD)pa; al.fnMsgCb = alAlarma; al.byProtocolType = (BYTE)(TIPO_ALARMA == 2 ? 2 : 0); al.byUseCmsPort = (BYTE)(APARTE ? 0 : 1); al.byUseThreadPool = 0;
            int ha = NET_EALARM_StartListen(&al);
            if (ha < 0) decir("\"que\":\"alarmas\",\"ok\":false,\"paso\":\"escucha\",\"error\":%u,\"ams\":%d", NET_EALARM_GetLastError(), okAms);
            else { ALARMA_PUERTO = pa; decir("\"que\":\"alarmas\",\"ok\":true,\"puertoLocal\":%d,\"ams\":%d,\"tipo\":%d", pa, okAms, TIPO_ALARMA); }
        }
    }
    /* Video: el equipo empuja el canal que se le pide a este puerto (hay que publicarlo en el router, TCP). */
    if (getenv("HIK_ISUP_VIDEO") && getenv("HIK_ISUP_INGESTA")) {
        signal(SIGPIPE, SIG_IGN); INGESTA = atoi(getenv("HIK_ISUP_INGESTA")); int pv = atoi(getenv("HIK_ISUP_VIDEO"));
        snprintf(ruta, sizeof ruta, "%s/libcrypto.so", libs); NET_ESTREAM_SetSDKInitCfg(0, ruta);
        snprintf(ruta, sizeof ruta, "%s/libssl.so", libs); NET_ESTREAM_SetSDKInitCfg(1, ruta);
        if (!NET_ESTREAM_Init()) decir("\"que\":\"escucha-video\",\"ok\":false,\"paso\":\"init\",\"error\":%u", NET_ESTREAM_GetLastError());
        else {
            if (getenv("HIK_ISUP_LOG")) NET_ESTREAM_SetLogToFile(3, getenv("HIK_ISUP_LOG"), 1);
            ESCUCHA_VIVO ev; memset(&ev, 0, sizeof ev); strcpy(ev.struIPAdress.szIP, "0.0.0.0"); ev.struIPAdress.wPort = (WORD)pv; ev.fnNewLinkCB = alEnlace; ev.byLinkMode = 0;
            int hv = NET_ESTREAM_StartListenPreview(&ev);
            if (hv < 0) decir("\"que\":\"escucha-video\",\"ok\":false,\"paso\":\"escucha\",\"error\":%u", NET_ESTREAM_GetLastError());
            else { VIDEO_PUERTO = pv; decir("\"que\":\"escucha-video\",\"ok\":true,\"puerto\":%d", pv); }
            int pg = getenv("HIK_ISUP_GRABACION") ? atoi(getenv("HIK_ISUP_GRABACION")) : 0;
            if (pg > 0) {
                ESCUCHA_REP eg; memset(&eg, 0, sizeof eg); strcpy(eg.struIPAdress.szIP, "0.0.0.0"); eg.struIPAdress.wPort = (WORD)pg; eg.fnNewLinkCB = alEnlaceGrabado; eg.byLinkMode = 0;
                int hg = NET_ESTREAM_StartListenPlayBack(&eg);
                if (hg < 0) decir("\"que\":\"escucha-grabacion\",\"ok\":false,\"error\":%u", NET_ESTREAM_GetLastError());
                else { GRABACION_PUERTO = pg; decir("\"que\":\"escucha-grabacion\",\"ok\":true,\"puerto\":%d", pg); }
            }
        }
    }
    LISTEN_PARAM p; memset(&p, 0, sizeof p); strcpy(p.struAddress.szIP, "0.0.0.0"); p.struAddress.wPort = (WORD)puerto; p.fnCB = alRegistrar;
    int h = NET_ECMS_StartListen(&p);
    if (h < 0) { decir("\"que\":\"escucha\",\"ok\":false,\"puerto\":%d,\"error\":%u", puerto, NET_ECMS_GetLastError()); NET_ECMS_Fini(); return 1; }
    decir("\"que\":\"escucha\",\"ok\":true,\"puerto\":%d,\"sdk\":\"%u.%u.%u.%u\",\"conClave\":%s", puerto, (v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255, CLAVE[0] ? "true" : "false");
    { pthread_t h; if (!pthread_create(&h, NULL, leerPedidos, NULL)) pthread_detach(h); }
    { pthread_t h; if (!pthread_create(&h, NULL, repasarPases, NULL)) pthread_detach(h); }
    for (;;) pause();
}
