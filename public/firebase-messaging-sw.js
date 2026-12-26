importScripts("https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDK9o82Qk2obQlrHXjGqMtbmnpgZbCPUD0",
  authDomain: "rutas-turushmalca-huamachuco.firebaseapp.com",
  projectId: "rutas-turushmalca-huamachuco",
  storageBucket: "rutas-turushmalca-huamachuco.firebasestorage.app",
  messagingSenderId: "141483992470",
  appId: "1:141483992470:web:acb8fe7dcfb645a698e9b7",
  measurementId: "G-3FY0P64RQJ"
});
const messaging = firebase.messaging();

// Mostrar explícitamente los avisos cuando la web está cerrada o en segundo plano.
messaging.onBackgroundMessage((payload) => {
  const data = payload.data || {};
  // Las alertas de prueba llevan payload de notificación web para que Chrome las muestre directamente.
  if (data.noticeType === "alarmTest" || payload.notification?.title === "¡ALERTA DE PRUEBA · TRANSPORTES NIQUIN!") return;
  const notification = payload.notification || {};
  const title = data.title || notification.title || "Transportes Niquin";
  const body = data.body || notification.body || "Tienes una actualización sobre tu viaje.";
  const icon = new URL("niquin-icon.svg", self.registration.scope).toString();

  self.registration.showNotification(title, {
    body,
    icon,
    badge: icon,
    tag: data.noticeType === "alarmTest"
      ? "niquin-alerta-prueba"
      : "niquin-viaje-" + (data.date || Date.now()) + "-" + (data.stop || data.origin || Date.now()),
    renotify: true,
    requireInteraction: true,
    silent: false,
    timestamp: Date.now(),
    vibrate: [0, 900, 300, 900, 300, 1200],
    data: { url: self.location.origin + self.registration.scope }
  });
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url || self.registration.scope;
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    for (const client of windows) {
      if ("focus" in client) return client.focus();
    }
    return clients.openWindow(target);
  }));
});
