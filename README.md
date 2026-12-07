# Rutas Turushmalca – Huamachuco

Sistema de reservas de pasajes para web y Android, con inventario de asientos compartido.

## Alcance
- Web adaptable e instalable (PWA) y Android mediante Capacitor.
- Backend Supabase para autenticación administrativa, datos y sincronización.
- 14 asientos reservables por salida; el asiento del conductor no se ofrece.
- Ocho tarifas: cuatro trayectos de ida y cuatro de retorno.
- Ida y retorno con salidas independientes.
- Retención temporal de asientos durante 8 minutos.
- Control de asientos por tramos: impide que el mismo asiento se asigne a dos pasajeros cuyos recorridos se solapan.

## Configurar Supabase
1. Crea un proyecto Supabase independiente para Transportes Niquin.
2. En el SQL Editor ejecuta el archivo `supabase/migrations/001_initial_schema.sql`.
3. En Project Settings > API copia Project URL y la clave pública (anon/publishable).
4. Crea un archivo local `.env` a partir de `.env.example` y pega esos dos valores.
5. En Authentication crea el usuario administrador. Luego crea/actualiza su perfil con rol `admin` usando el UUID de ese usuario.
6. Desde el panel se ingresarán las ocho tarifas y los horarios de salida.

**Nunca uses la service_role/secret key en el navegador, APK, GitHub ni en el archivo .env del frontend.** Solo se utiliza la clave pública junto con RLS y funciones seguras.

## Desarrollo
```bash
npm install
npm run dev
```

## Android
```bash
npm run android:add
npm run android:sync
npm run android:open
```

La migración crea la estructura de datos y las funciones seguras para retener y confirmar asientos. La interfaz de reservas y el panel administrativo aún deben conectarse a estas funciones y probarse contra el proyecto Supabase antes de aceptar reservas reales o pagos.
