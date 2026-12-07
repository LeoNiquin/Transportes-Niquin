# Rutas Turushmalca – Huamachuco

Sistema de reservas de pasajes para web y Android, con inventario de asientos compartido.

## Alcance inicial
- Aplicación web adaptable e instalable (PWA).
- Aplicación Android mediante Capacitor, reutilizando la misma interfaz.
- Backend Supabase para autenticación administrativa, datos y sincronización en tiempo real.
- 14 asientos reservables por salida; el asiento del conductor no se ofrece.
- Viajes de ida y vuelta independientes.
- Bloqueo temporal y confirmación segura de asientos para evitar duplicados.

## Desarrollo
1. Instalar Node.js LTS.
2. Ejecutar `npm install`.
3. Copiar `.env.example` a `.env` y configurar Supabase.
4. Ejecutar `npm run dev`.

La integración de pagos se habilitará después de definir los medios y el flujo de confirmación. No se deben almacenar claves privadas en el frontend.
