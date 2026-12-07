# Configuración de Supabase para Rutas Turushmalca

## 1. Crear proyecto
Crea un proyecto nuevo e independiente en Supabase para Rutas Turushmalca – Huamachuco.

## 2. Crear las tablas
En el proyecto, abre **SQL Editor > New query**, copia todo el contenido de `supabase/schema.sql` del repositorio y ejecuta el script.

El script crea:
- Los ocho recorridos (cuatro de ida y cuatro de retorno).
- Las ocho tarifas, inicialmente en S/ 0.00.
- Salidas con 14 asientos reservables.
- Reservas con bloqueo temporal de 10 minutos.
- Índice único para impedir dos reservas activas del mismo asiento.
- Políticas RLS para que solo el administrador gestione tarifas, salidas y pasajeros.

## 3. Crear la cuenta administradora
En **Authentication > Users**, crea el usuario administrador con tu correo y una contraseña segura.
Copia el UUID de ese usuario y ejecuta en SQL Editor:

```sql
insert into public.admin_users(user_id)
values ('PEGA-AQUI-EL-UUID-DEL-ADMIN');
```

No compartas tu contraseña con nadie.

## 4. Obtener las claves públicas
Abre **Project Settings > API** (o **Data API**) y copia:
- Project URL
- Publishable key (o anon/public key heredada)

Colócalas localmente en un archivo `.env` en la raíz del proyecto:

```env
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=TU_CLAVE_PUBLICA
```

La misma configuración se utiliza para la web y para compilar Android. La clave `service_role` / secret key nunca debe ponerse en la aplicación ni enviarse por chat.

## 5. Publicar salidas
Las tarifas se pueden modificar por recorrido. Para que el pasajero pueda reservar, el administrador también debe publicar una salida con fecha y hora en la tabla `departures`, vinculada al recorrido correspondiente.
