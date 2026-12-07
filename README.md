# Rutas Turushmalca – Huamachuco

Aplicación para pasajeros y administración de tarifas, preparada para web/PWA y Android con Capacitor. La conexión de datos y autenticación utiliza **Firebase**. Supabase ya no forma parte del proyecto.

## Funciones disponibles
- Pantalla de bienvenida y selección de las ocho rutas (ida y retorno).
- Selección visual de 14 asientos.
- Consulta y sincronización de tarifas desde Cloud Firestore.
- Acceso privado del administrador mediante Firebase Authentication.
- El panel permite modificar las ocho tarifas; solo el UID autorizado puede escribirlas.

## Configuración de Firebase
La configuración web está en `src/lib/firebase.ts`. La clave web de Firebase identifica la aplicación; la protección real depende de Authentication y las reglas de Firestore.

En Firebase Console:
1. Activa los métodos de acceso Correo electrónico/Contraseña y Google si deseas usar ambos.
2. Crea Cloud Firestore.
3. Publica las reglas del archivo `firestore.rules`.
4. Verifica que el usuario administrador tenga el UID autorizado que aparece en las reglas y en `src/App.tsx`.

No compartas contraseñas ni claves privadas. No cambies el UID del administrador sin actualizar ambos lugares.

## Desarrollo web
```bash
npm install
npm run dev
npm run build
```

## Android
```bash
npm install
npm run android:add
npm run android:sync
npm run android:open
```

## Estado funcional actual
La pantalla de bienvenida, navegación de rutas, selección visual de asientos, inicio de sesión administrativo y gestión/sincronización de tarifas están implementados. **La reserva todavía es una demostración:** no crea reservas reales, no bloquea asientos, no emite boletos QR ni procesa pagos. Esas funciones requieren completar el flujo seguro de reservas y salidas antes de ofrecer la aplicación al público.

La APK de prueba se genera con GitHub Actions desde la rama `main`.
