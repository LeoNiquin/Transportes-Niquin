# Notificaciones de Transportes Niquin (Cloudflare Workers)

Este servicio gratuito recibe el aviso después de que la web guarda una reserva y lo entrega a la APK de administración mediante Firebase Cloud Messaging (FCM).

## 1. Crear el Worker
1. Crea una cuenta gratuita en Cloudflare.
2. Entra a Workers & Pages y crea un Worker llamado `transportes-niquin-notifications`.
3. Puedes desplegar estos archivos con Wrangler desde una computadora, o pegar `src/index.js` en el editor del Worker.
4. En Settings > Variables and Secrets, agrega estos secretos/variables:
   - `FIREBASE_PROJECT_ID`: `rutas-turushmalca-huamachuco`
   - `FIREBASE_SERVICE_ACCOUNT_JSON`: contenido completo del JSON de una cuenta de servicio de Firebase/Google Cloud con acceso de lectura/escritura a Firestore y permiso para enviar mensajes FCM.
5. Habilita Firebase Cloud Messaging API en Google Cloud para el proyecto.
6. Despliega el Worker y copia su URL pública.

**Seguridad:** nunca subas el JSON de la cuenta de servicio a GitHub ni lo pegues en la web. Guárdalo únicamente como Secret en Cloudflare.

## 2. Conectar la web
En GitHub, abre Settings > Secrets and variables > Actions > Variables y crea:
- Nombre: `VITE_NOTIFICATION_WORKER_URL`
- Valor: URL pública del Worker, por ejemplo `https://transportes-niquin-notifications.<tu-subdominio>.workers.dev`

Después vuelve a ejecutar el workflow **Publicar vista web**.

## 3. Registrar el celular administrador
Instala la APK más reciente, inicia sesión como administrador, acepta el permiso de notificaciones y mantén conexión a internet. El token se guardará en Firestore en `adminDevices`.

## 4. Publicar reglas Firestore
Si todavía no publicaste las reglas del archivo `firestore.rules`, publícalas desde Firebase Console > Firestore Database > Rules. Esto permite que la APK guarde su token privado de administrador.

## Límites
El plan gratuito de Cloudflare Workers incluye 100.000 solicitudes al día. El aviso se envía al terminar el guardado de la reserva, sin esperar a una tarea programada. La entrega depende de conexión, permisos y ajustes de notificación de Android.

## 5. Avisos nativos para la APK de pasajeros

La misma URL del Worker atiende a la web/PWA y a la nueva APK Android de pasajeros. El registro `registerPassenger` acepta `platform: "web"` o `platform: "android"`; los registros antiguos sin plataforma se siguen tratando como web.

Después de actualizar el código de `src/index.js` en el Worker existente y desplegarlo, la APK nativa registra su token FCM en `passengerDevices`. Los avisos de llegada se envían como mensajes de datos Android de prioridad alta para que el servicio nativo reproduzca el claxon `niquin-claxon.mp3`, anuncie el texto en español y active la vibración. No se crea un segundo Worker ni se reemplazan los tokens web o de administración.
