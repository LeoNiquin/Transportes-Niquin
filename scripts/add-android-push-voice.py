# Admin APK native push background delivery and voice configuration.
#!/usr/bin/env python3
from pathlib import Path
import re

app = Path("android/app")

# Capacitor's Firebase JavaScript SDK does not include the native FCM service.
# Add the Android Firebase Messaging SDK and Google Services Gradle plugin
# to the generated project so the custom MessagingService can compile/run.
root_gradle = Path("android/build.gradle")
app_gradle = app / "build.gradle"
if not root_gradle.exists() or not app_gradle.exists():
    raise SystemExit("No se encontraron los archivos Gradle Android esperados")

root_text = root_gradle.read_text(encoding="utf-8")
if "com.google.gms:google-services" not in root_text:
    if "dependencies {" in root_text:
        root_text = root_text.replace(
            "dependencies {",
            "dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'",
            1,
        )
    else:
        raise SystemExit("No se encontró dependencies en android/build.gradle")
    root_gradle.write_text(root_text, encoding="utf-8")

app_text = app_gradle.read_text(encoding="utf-8")
if "com.google.gms.google-services" not in app_text:
    app_text += "\napply plugin: 'com.google.gms.google-services'\n"
if "com.google.firebase:firebase-messaging" not in app_text:
    if "dependencies {" not in app_text:
        raise SystemExit("No se encontró dependencies en android/app/build.gradle")
    app_text = app_text.replace(
        "dependencies {",
        "dependencies {\n    implementation 'com.google.firebase:firebase-messaging:24.1.2'",
        1,
    )
app_gradle.write_text(app_text, encoding="utf-8")
manifest = app / "src/main/AndroidManifest.xml"
if not manifest.exists():
    raise SystemExit("No se encontró AndroidManifest.xml")

text = manifest.read_text(encoding="utf-8")
# Keep exactly one FCM entry point. The custom service subclasses Capacitor's
# service and calls super, so foreground JS listeners continue receiving pushes.
if "xmlns:tools=" not in text:
    text = re.sub(r"(<manifest\b[^>]*)(>)", r'\1 xmlns:tools="http://schemas.android.com/tools"\2', text, count=1)
service_name = "pe.niquin.rutasturushmalca.ReservationVoiceMessagingService"
if service_name not in text:
    service = """
        <service
            android:name="com.capacitorjs.plugins.pushnotifications.MessagingService"
            tools:node="remove" />
        <service
            android:name="pe.niquin.rutasturushmalca.ReservationVoiceMessagingService"
            android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
"""
    text = text.replace("</application>", service + "    </application>")
if "android.permission.WAKE_LOCK" not in text:
    text = re.sub(r"(<manifest[^>]*>)", r'\1\n    <uses-permission android:name="android.permission.WAKE_LOCK" />', text, count=1)
if "android.permission.POST_NOTIFICATIONS" not in text:
    text = re.sub(r"(<manifest[^>]*>)", r'\1\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />', text, count=1)
if "android.permission.WAKE_LOCK" not in text:
    text = re.sub(r"(<manifest[^>]*>)", r'\1\n    <uses-permission android:name="android.permission.WAKE_LOCK" />', text, count=1)
# Create the Android notification channel before FCM can deliver a background notification.
app_tag = re.search(r"<application\b[^>]*>", text)
if not app_tag:
    raise SystemExit("No se encontró la etiqueta application en AndroidManifest.xml")
if "android:name=" not in app_tag.group(0):
    replacement = app_tag.group(0).replace("<application", '<application android:name="pe.niquin.rutasturushmalca.NiquinApplication"', 1)
    text = text[:app_tag.start()] + replacement + text[app_tag.end():]
manifest.write_text(text, encoding="utf-8")

java_dir = app / "src/main/java/pe/niquin/rutasturushmalca"
java_dir.mkdir(parents=True, exist_ok=True)
application_source = r'''package pe.niquin.rutasturushmalca;
import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
public class NiquinApplication extends Application {
    public static final String RESERVATION_CHANNEL_ID = "niquin-admin-reservas-v14";
    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;
            NotificationChannel channel = new NotificationChannel(RESERVATION_CHANNEL_ID, "Reservas de Transportes Niquin", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Avisos de nuevas reservas con el claxon original de Transportes Niquin");
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[] { 0, 700, 250, 700, 250, 900 });
            Uri horn = Uri.parse("android.resource://" + getPackageName() + "/raw/niquin_claxon");
            AudioAttributes attributes = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
            channel.setSound(horn, attributes);
            manager.createNotificationChannel(channel);
        }
    }
}
'''
(java_dir / "NiquinApplication.java").write_text(application_source, encoding="utf-8")
source = r'''package pe.niquin.rutasturushmalca;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import androidx.core.app.NotificationCompat;

import androidx.annotation.NonNull;

import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

public class ReservationVoiceMessagingService extends FirebaseMessagingService {
    private static final String CHANNEL_ID = "niquin-admin-reservas-v14";
    private static final String CHANNEL_NAME = "Reservas de Transportes Niquin";

    @Override
    public void onMessageReceived(RemoteMessage message) {
        // Mantener el ciclo base de Firebase antes de procesar el aviso personalizado.
        super.onMessageReceived(message);
        Map<String, String> data = message.getData();
        if (data != null && !data.isEmpty() && "reservation".equals(data.get("noticeType"))) {
            String passenger = clean(data.get("passenger"), "Pasajero");
            String seat = clean(data.get("seat"), "");
            String route = clean(data.get("route"), "");
            String date = clean(data.get("date"), "");
            String title = clean(data.get("title"), "Transportes Niquin");
            String announcement = buildAnnouncement(passenger, seat, route, date);
            String body = clean(data.get("body"), announcement);
            try {
                showNotification(title, body, data, message.getMessageId());
            } catch (RuntimeException error) {
                android.util.Log.e("NiquinPush", "No se pudo mostrar la notificación nativa", error);
            }
            // Igual que en el servicio probado de avisos de viaje: iniciar la voz
            // dentro de onMessageReceived, sin dejarla para después del ciclo del servicio.
            speak(announcement);
        }
        // Reenvía el mensaje al plugin Capacitor para conservar sus eventos JS.
        try {
            PushNotificationsPlugin.sendRemoteMessage(message);
        } catch (RuntimeException error) {
            android.util.Log.e("NiquinPush", "Falló el reenvío al plugin Capacitor", error);
        }
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        // Mantiene la renovación del token FCM en Capacitor, como en avisos de viaje.
        PushNotificationsPlugin.onNewToken(token);
    }

    private String clean(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value.trim();
    }

    private String buildAnnouncement(String passenger, String seat, String route, String date) {
        String origin = "";
        String destination = "";
        if (!route.isEmpty()) {
            String[] stops = route.split("\\s*→\\s*", 2);
            if (stops.length == 2) {
                origin = stops[0].trim();
                destination = stops[1].trim();
            }
        }
        StringBuilder text = new StringBuilder("Buenos días. Transportes Niquin informa que tienes una nueva reserva. El pasajero ")
            .append(passenger).append(" ha reservado el asiento ").append(seat.isEmpty() ? "sin número" : seat);
        if (!origin.isEmpty() && !destination.isEmpty()) {
            text.append(", con destino de ").append(origin).append(" hacia ").append(destination);
        } else if (!route.isEmpty()) {
            text.append(", para la ruta ").append(route);
        }
        text.append(". Por favor, confirma el abordaje.");
        return text.toString();
    }

    private void showNotification(String title, String body, Map<String, String> data, String messageId) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Claxon de combi y vibración para avisos de Transportes Niquin");
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[] { 0, 700, 250, 700, 250, 900 });
            Uri horn = Uri.parse("android.resource://" + getPackageName() + "/raw/niquin_claxon");
            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            channel.setSound(horn, audioAttributes);
            manager.createNotificationChannel(channel);
        }

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch == null) launch = new Intent();
        launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        for (Map.Entry<String, String> entry : data.entrySet()) {
            launch.putExtra(entry.getKey(), entry.getValue());
        }
        PendingIntent pending = PendingIntent.getActivity(
            this, (int) System.currentTimeMillis(), launch,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build();
        int notificationId = messageId == null ? (int) (System.currentTimeMillis() & 0x7fffffff) : (messageId.hashCode() & 0x7fffffff);
        manager.notify(notificationId, notification);
    }

    private void speak(String announcement) {
        final AtomicBoolean finished = new AtomicBoolean(false);
        final TextToSpeech[] engine = new TextToSpeech[1];
        final PowerManager.WakeLock wakeLock = ((PowerManager) getSystemService(Context.POWER_SERVICE))
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":niquin-reservation-voice");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(30000L);
        final Runnable release = () -> {
            if (wakeLock.isHeld()) wakeLock.release();
        };
        engine[0] = new TextToSpeech(getApplicationContext(), status -> {
            if (status != TextToSpeech.SUCCESS || engine[0] == null) {
                if (engine[0] != null) engine[0].shutdown();
                release.run();
                return;
            }
            int language = engine[0].setLanguage(new Locale("es", "PE"));
            if (language == TextToSpeech.LANG_MISSING_DATA || language == TextToSpeech.LANG_NOT_SUPPORTED) {
                engine[0].setLanguage(new Locale("es", "ES"));
            }
            // Preferir una voz española femenina cuando el motor TTS del teléfono
            // publique esa información en el nombre de la voz. Si no existe,
            // conservar la voz española predeterminada del sistema.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    java.util.Set<android.speech.tts.Voice> availableVoices = engine[0].getVoices();
                    if (availableVoices != null) {
                        for (android.speech.tts.Voice candidate : availableVoices) {
                            Locale voiceLocale = candidate.getLocale();
                            String voiceName = candidate.getName() == null ? "" : candidate.getName().toLowerCase(Locale.ROOT);
                            boolean spanish = voiceLocale != null && "es".equalsIgnoreCase(voiceLocale.getLanguage());
                            boolean feminine = voiceName.contains("female") || voiceName.contains("femin")
                                || voiceName.contains("woman") || voiceName.contains("mujer")
                                || voiceName.contains("helena") || voiceName.contains("monica")
                                || voiceName.contains("mónica") || voiceName.contains("paulina")
                                || voiceName.contains("lucia") || voiceName.contains("lucía")
                                || voiceName.contains("laura") || voiceName.contains("sabina")
                                || voiceName.contains("sofia") || voiceName.contains("sofía");
                            if (spanish && feminine) {
                                engine[0].setVoice(candidate);
                                break;
                            }
                        }
                    }
                } catch (RuntimeException voiceError) {
                    android.util.Log.w("NiquinPush", "Se usará la voz española predeterminada", voiceError);
                }
            }
            engine[0].setSpeechRate(0.94f);
            engine[0].setOnUtteranceProgressListener(new UtteranceProgressListener() {
                private void close() {
                    if (finished.compareAndSet(false, true)) {
                        if (engine[0] != null) engine[0].shutdown();
                        release.run();
                    }
                }
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { close(); }
                @Override public void onError(String id) { close(); }
                @Override public void onError(String id, int errorCode) { close(); }
            });
            Bundle params = new Bundle();
            int result = engine[0].speak(announcement, TextToSpeech.QUEUE_FLUSH, params, "niquin-reservation-" + System.currentTimeMillis());
            if (result == TextToSpeech.ERROR) {
                engine[0].shutdown();
                release.run();
            }
        });
    }
}
'''
(java_dir / "ReservationVoiceMessagingService.java").write_text(source, encoding="utf-8")
print("Servicio nativo de voz instalado en el proyecto Android generado.")
