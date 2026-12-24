const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8"
};

function base64url(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemToBytes(pem) {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(body);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

async function getGoogleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + claims;
  const key = await crypto.subtle.importKey(
    "pkcs8", pemToBytes(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + "." + base64url(signature);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw new Error("No se pudo obtener el token de Google: " + JSON.stringify(result));
  return result.access_token;
}

function stringField(value) {
  return value?.stringValue || "";
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method !== "POST") return new Response(JSON.stringify({ error: "Método no permitido" }), { status: 405, headers: corsHeaders });

    try {
      const body = await request.json();

      // Consulta privada del pasajero: código de reserva + teléfono registrado.
      // El Worker usa la cuenta de servicio; Firestore nunca expone la colección públicamente.
      if (body.action === "lookupReservation") {
        const reservationId = typeof body.reservationId === "string" ? body.reservationId.trim() : "";
        const phone = typeof body.phone === "string" ? body.phone.replace(/\\D/g, "") : "";
        if (!/^[A-Za-z0-9_-]{15,40}$/.test(reservationId) || phone.length < 6 || phone.length > 15) {
          return new Response(JSON.stringify({ error: "Ingresa un código y teléfono válidos." }), { status: 400, headers: corsHeaders });
        }
        const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
        const projectId = env.FIREBASE_PROJECT_ID;
        if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) {
          throw new Error("Falta configurar el proyecto o la cuenta de servicio.");
        }
        const accessToken = await getGoogleAccessToken(serviceAccount);
        const base = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents";
        const response = await fetch(base + "/reservations/" + encodeURIComponent(reservationId), {
          headers: { Authorization: "Bearer " + accessToken }
        });
        if (response.status === 404) {
          return new Response(JSON.stringify({ error: "No encontramos una reserva con esos datos. Revisa tu código y teléfono." }), { status: 404, headers: corsHeaders });
        }
        const document = await response.json();
        if (!response.ok) throw new Error("No se pudo consultar la reserva.");
        const fields = document.fields || {};
        const storedPhone = stringField(fields.phone).replace(/\\D/g, "");
        if (!storedPhone || storedPhone !== phone || stringField(fields.status) === "cancelled") {
          return new Response(JSON.stringify({ error: "No encontramos una reserva con esos datos. Revisa tu código y teléfono." }), { status: 404, headers: corsHeaders });
        }
        return new Response(JSON.stringify({
          reservation: {
            id: reservationId,
            passenger: stringField(fields.passenger),
            origin: stringField(fields.origin),
            destination: stringField(fields.destination),
            route: stringField(fields.route),
            date: stringField(fields.date),
            seat: Number(fields.seat?.integerValue || fields.seat?.doubleValue || 0),
            status: stringField(fields.status),
            boardingStatus: stringField(fields.boardingStatus)
          }
        }), { status: 200, headers: corsHeaders });
      }

      const ids = [...new Set(Array.isArray(body.reservationIds) ? body.reservationIds : [])]
        .filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{10,80}$/.test(id))
        .slice(0, 10);
      if (!ids.length) return new Response(JSON.stringify({ error: "No hay reservas válidas" }), { status: 400, headers: corsHeaders });

      const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      const projectId = env.FIREBASE_PROJECT_ID;
      if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) {
        throw new Error("Falta configurar el proyecto o la cuenta de servicio.");
      }

      const accessToken = await getGoogleAccessToken(serviceAccount);
      const base = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents";
      const headers = { Authorization: "Bearer " + accessToken };
      const deviceResponse = await fetch(base + "/adminDevices?pageSize=100", { headers });
      const deviceData = await deviceResponse.json();
      if (!deviceResponse.ok) throw new Error("No se pudieron consultar los dispositivos: " + JSON.stringify(deviceData));
      const tokens = (deviceData.documents || [])
        .map(doc => stringField(doc.fields?.token))
        .filter(Boolean);
      if (!tokens.length) return new Response(JSON.stringify({ sent: 0, message: "La APK todavía no ha registrado un dispositivo administrador." }), { status: 200, headers: corsHeaders });

      let sent = 0;
      const errors = [];
      for (const id of ids) {
        const docUrl = base + "/reservations/" + encodeURIComponent(id);
        const reservationResponse = await fetch(docUrl, { headers });
        if (reservationResponse.status === 404) continue;
        const reservation = await reservationResponse.json();
        if (!reservationResponse.ok) throw new Error("No se pudo verificar la reserva " + id);
        if (reservation.fields?.notificationSentAt) continue;

        const createdAt = Date.parse(reservation.fields?.createdAt?.timestampValue || "");
        if (!createdAt || Date.now() - createdAt > 10 * 60 * 1000 || createdAt > Date.now() + 60 * 1000) continue;

        const passenger = stringField(reservation.fields?.passenger) || "Pasajero";
        const seat = reservation.fields?.seat?.integerValue || "";
        const route = stringField(reservation.fields?.route);
        const date = stringField(reservation.fields?.date);
        const messageBody = "Nueva reserva: " + passenger + (seat ? " · Asiento " + seat : "") + (route ? " · " + route : "") + (date ? " · " + date : "");

        for (const token of tokens) {
          const fcmResponse = await fetch("https://fcm.googleapis.com/v1/projects/" + projectId + "/messages:send", {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: "Transportes Niquin", body: messageBody },
                android: { priority: "high", notification: { channel_id: "reservas", sound: "default" } }
              }
            })
          });
          const fcmResult = await fcmResponse.json();
          if (fcmResponse.ok) sent++;
          else errors.push({ reservationId: id, error: fcmResult.error?.message || "FCM rechazó el mensaje" });
        }

        if (errors.every(item => item.reservationId !== id)) {
          const patch = await fetch(docUrl + "?updateMask.fieldPaths=notificationSentAt", {
            method: "PATCH",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { notificationSentAt: { timestampValue: new Date().toISOString() } } })
          });
          if (!patch.ok) errors.push({ reservationId: id, error: "Se envió el aviso, pero no se pudo marcar como notificado." });
        }
      }

      return new Response(JSON.stringify({ sent, errors }), { status: 200, headers: corsHeaders });
    } catch (error) {
      return new Response(JSON.stringify({ error: error?.message || "Error interno" }), { status: 500, headers: corsHeaders });
    }
  }
};
