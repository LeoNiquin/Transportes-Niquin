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

// Firebase muestra automáticamente los mensajes con notification en segundo plano.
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
