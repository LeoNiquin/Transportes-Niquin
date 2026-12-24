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

messaging.onBackgroundMessage((payload) => {
  const data = payload.data || {};
  const title = data.title || "Transportes Niquin";
  const options = {
    body: data.body || "Tienes una actualización sobre tu viaje.",
    icon: new URL("niquin-icon.svg", self.registration.scope).toString(),
    badge: new URL("niquin-icon.svg", self.registration.scope).toString(),
    tag: "niquin-viaje-" + (data.date || "") + "-" + (data.stop || "aviso"),
    data: { url: self.location.origin + self.registration.scope }
  };
  self.registration.showNotification(title, options);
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
