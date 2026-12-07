# Rutas Turushmalca – Huamachuco

Sistema de reservas de pasajes para web y Android, con Firebase Authentication y Cloud Firestore.

## Alcance del proyecto
- Aplicación web adaptable e instalable (PWA) y Android mediante Capacitor.
- Firebase Authentication: Google y correo electrónico/contraseña.
- Cloud Firestore para tarifas, salidas, reservas y asientos.
- 14 asientos reservables por salida; el asiento del conductor no se ofrece.
- Ocho tarifas independientes: cuatro trayectos de ida y cuatro de retorno.
- Panel administrativo privado y boleto digital previstos.

## Configurar Firebase
1. Crea el proyecto Firebase y una aplicación web.
2. Activa Authentication > Google y Correo electrónico/Contraseña.
3. Crea Cloud Firestore en modo producción.
4. Copia la configuración web en un archivo local `.env` usando los nombres de `.env.example`.
5. En Firebase Console abre Firestore Database > Rules y publica el contenido de `firestore.rules`.
6. **Antes de permitir operaciones administrativas**, reemplaza `REEMPLAZAR_CON_UID_ADMIN` en las reglas por el UID real de tu usuario administrador, obtenido en Authentication > Users.

La configuración web de Firebase (incluida apiKey) identifica el proyecto, pero no sustituye las reglas de seguridad. Nunca publiques contraseñas, claves privadas ni credenciales de Admin SDK.

## Desarrollo
```bash
npm install
npm run dev
npm run build
```

## Android
```bash
npm run android:add
npm run android:sync
npm run android:open
```

## Estado actual
La conexión base de Firebase (inicialización de App, Authentication y Firestore) y una plantilla inicial de reglas estrictas están preparadas. La interfaz de reservas, el inicio de sesión, la gestión de tarifas, la retención de asientos, la sincronización y los boletos todavía deben conectarse e integrarse con Firestore y probarse antes de aceptar reservas reales o pagos. No se debe considerar activa la reserva en línea todavía.
