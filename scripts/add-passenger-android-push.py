#!/usr/bin/env python3
from pathlib import Path
import re

app = Path("android/app")
root_gradle = Path("android/build.gradle")
app_gradle = app / "build.gradle"
if not root_gradle.exists() or not app_gradle.exists():
    raise SystemExit("No se encontraron los archivos Gradle Android")

root_text = root_gradle.read_text(encoding="utf-8")
if "com.google.gms:google-services" not in root_text:
    if "dependencies {" not in root_text:
        raise SystemExit("No se encontró dependencies en android/build.gradle")
    root_text = root_text.replace("dependencies {", "dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'", 1)
    root_gradle.write_text(root_text, encoding="utf-8")

app_text = app_gradle.read_text(encoding="utf-8")
if "com.google.gms.google-services" not in app_text:
    app_text += "\napply plugin: 'com.google.gms.google-services'\n"
if "com.google.firebase:firebase-messaging" not in app_text:
    app_text = app_text.replace("dependencies {", "dependencies {\n    implementation 'com.google.firebase:firebase-messaging:24.1.2'", 1)
app_gradle.write_text(app_text, encoding="utf-8")

manifest = app / "src/main/AndroidManifest.xml"
manifest_text = manifest.read_text(encoding="utf-8")
if "xmlns:tools=" not in manifest_text:
    manifest_text = re.sub(
        r"<manifest\b",
        '<manifest xmlns:tools="http://schemas.android.com/tools"',
        manifest_text,
        count=1
    )

# Capacitor ya declara su propio servicio FCM. Se retira mediante el manifest
# merger y se reemplaza por un único servicio que conserva los callbacks
# originales del plugin y añade el aviso nativo con claxon.
plugin_service = "com.capacitorjs.plugins.pushnotifications.MessagingService"
remove_marker = 'android:name="' + plugin_service + '"'
if remove_marker not in manifest_text:
    removal = f'''
        <service
            android:name="{plugin_service}"
            tools:node="remove" />
'''
    manifest_text = manifest_text.replace("</application>", removal + "    </application>")

service_name = "pe.niquin.transportesniquin.pasajeros.PassengerRouteMessagingService"
if f'android:name="{service_name}"' not in manifest_text:
    service = f'''
        <service
            android:name="{service_name}"
            android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
'''
    manifest_text = manifest_text.replace("</application>", service + "    </application>")

for permission in [
    '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
    '    <uses-permission android:name="android.permission.VIBRATE" />'
]:
    permission_name = permission.split('"')[1]
    if permission_name not in manifest_text:
        close = manifest_text.find(">", manifest_text.find("<manifest")) + 1
        manifest_text = manifest_text[:close] + "\n" + permission + manifest_text[close:]

manifest.write_text(manifest_text, encoding="utf-8")

java_dir = app / "src/main/java/pe/niquin/transportesniquin/pasajeros"
java_dir.mkdir(parents=True, exist_ok=True)
source = r'''package pe.niquin.transportesniquin.pasajeros;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public class PassengerRouteMessagingService extends FirebaseMessagingService {
    private static final String CHANNEL_ID = "niquin-alerta-urgente-v1";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        super.onMessageReceived(message);

        // Mantiene intacta la entrega de TODOS los mensajes al plugin Capacitor.
        // Así siguen funcionando sus eventos y el resto de notificaciones.
        PushNotificationsPlugin.sendRemoteMessage(message);

        Map<String, String> data = message.getData();
        if (data == null) return;
        String noticeType = data.get("noticeType");
        if (!"stop".equals(noticeType) && !"departureAlarm".equals(noticeType) && !"alarmTest".equals(noticeType)) return;

        String body;
        if ("stop".equals(noticeType)) {
            String stop = clean(data.get("stop"), "tu destino");
            body = clean(data.get("body"), "La combi está llegando a " + stop + ".");
        } else if ("alarmTest".equals(noticeType)) {
            body = "Esta es una prueba de alerta urgente de Transportes Niquin.";
        } else {
            String origin = clean(data.get("origin"), "tu punto de salida");
            String destination = clean(data.get("destination"), "tu destino");
            body = clean(data.get("body"), "Atención: hoy la combi sale desde " + origin + " hacia " + destination + ". Prepárate para tu viaje.");
        }
        showNotice(body, data);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        // Conserva el registro/renovación de tokens que hacía el servicio original.
        PushNotificationsPlugin.onNewToken(token);
    }

    private String clean(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value.trim();
    }

    private void showNotice(String body, Map<String, String> data) {
        NotificationManager manager =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        Uri horn = Uri.parse("android.resource://" + getPackageName() + "/raw/niquin_claxon");

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Avisos de viaje - Transportes Niquin",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Alertas de viaje con claxon y vibración");
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[] { 0, 650, 250, 650, 250, 900 });
                AudioAttributes attributes = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                channel.setSound(horn, attributes);
                manager.createNotificationChannel(channel);
            }
        }

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch == null) launch = new Intent();
        launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        for (Map.Entry<String, String> item : data.entrySet()) {
            launch.putExtra(item.getKey(), item.getValue());
        }

        PendingIntent pending = PendingIntent.getActivity(
            this,
            (int) (System.currentTimeMillis() & 0x7fffffff),
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT |
                (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("Transportes Niquin")
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .setVibrate(new long[] { 0, 650, 250, 650, 250, 900 });

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setSound(horn);
            builder.setVibrate(new long[] { 0, 650, 250, 650, 250, 900 });
        }

        manager.notify((int) (System.currentTimeMillis() & 0x7fffffff), builder.build());
    }
}
'''
(java_dir / "PassengerRouteMessagingService.java").write_text(source, encoding="utf-8")

raw = app / "src/main/res/raw"
raw.mkdir(parents=True, exist_ok=True)
audio = Path("public/niquin-claxon.mp3")
if not audio.exists() or audio.stat().st_size < 1024:
    raise SystemExit("No se encontró un archivo de claxon válido en public/niquin-claxon.mp3")
(raw / "niquin_claxon.mp3").write_bytes(audio.read_bytes())

print("Servicio FCM único integrado: claxon nativo + entrega y renovación de tokens de Capacitor.")
