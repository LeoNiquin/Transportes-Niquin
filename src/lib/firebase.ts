import { initializeApp, getApp, getApps } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

// Configuración web pública copiada de la aplicación Rutas Turushmalca Web.
const firebaseConfig = {
  apiKey: "AIzaSyDK9o82Qk2obQlrHXjGqMtbmnpgZbCPUD0",
  authDomain: "rutas-turushmalca-huamachuco.firebaseapp.com",
  projectId: "rutas-turushmalca-huamachuco",
  storageBucket: "rutas-turushmalca-huamachuco.firebasestorage.app",
  messagingSenderId: "141483992470",
  appId: "1:141483992470:web:acb8fe7dcfb645a698e9b7",
  measurementId: "G-3FY0P64RQJ",
};

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
