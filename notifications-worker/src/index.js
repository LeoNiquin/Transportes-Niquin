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

function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  // Unifica 9XXXXXXXX y 51 9XXXXXXXX como el mismo número peruano.
  return digits.length === 11 && digits.startsWith("51") ? digits.slice(2) : digits;
}

function arrayStringObjects(value) {
  return (value?.arrayValue?.values || []).map(item => {
    const fields = item?.mapValue?.fields || {};
    return { date: stringField(fields.date), origin: stringField(fields.origin), destination: stringField(fields.destination) };
  }).filter(item => item.date && item.origin && item.destination);
}

async function listCollectionDocuments(base, collectionName, headers) {
  const documents = [];
  let pageToken = "";
  for (let page = 0; page < 20; page++) {
    const url = new URL(base + "/" + collectionName);
    url.searchParams.set("pageSize", "1000");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await fetch(url.toString(), { headers });
    const data = await response.json();
    if (!response.ok) throw new Error("No se pudieron consultar los dispositivos de " + collectionName + ".");
    documents.push(...(data.documents || []));
    if (!data.nextPageToken) return documents;
    pageToken = data.nextPageToken;
  }
  throw new Error("La lista de dispositivos es demasiado grande; no se pudo completar la consulta.");
}

async function stableDeviceId(identity) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function isUnregisteredToken(result) {
  const details = result?.error?.details || [];
  const fcmError = details.find(item =>
    String(item?.["@type"] || "").includes("google.firebase.fcm.v1.FcmError")
  );
  const code = String(fcmError?.errorCode || "").toUpperCase();
  const status = String(result?.error?.status || "").toUpperCase();
  const message = String(result?.error?.message || "").toLowerCase();
  return code === "UNREGISTERED" ||
    status === "NOT_FOUND" ||
    message.includes("registration-token-not-registered") ||
    message.includes("requested entity was not found");
}

async function deleteDeviceDocument(base, collectionName, documentName, headers) {
  const id = String(documentName || "").split("/").pop();
  if (!id) return false;
  const response = await fetch(
    base + "/" + collectionName + "/" + encodeURIComponent(id),
    { method: "DELETE", headers }
  );
  return response.ok || response.status === 404;
}


async function diagnoseAdminPush(env) {
  const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const projectId = env.FIREBASE_PROJECT_ID;
  if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error("Falta configurar el proyecto o la cuenta de servicio.");
  }
  const accessToken = await getGoogleAccessToken(serviceAccount);
  const base = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents";
  const headers = { Authorization: "Bearer " + accessToken };
  const documents = await listCollectionDocuments(base, "adminDevices", headers);
  const adminUid = env.ADMIN_UID || "sY8g9JizbjT6H4sikzUNAAl1QlD3";
  const adminDocs = documents.filter(item => stringField(item.fields?.uid) === adminUid);
  const tokenDocs = adminDocs.filter(item => stringField(item.fields?.token).length >= 40);
  const tokens = [...new Set(tokenDocs.map(item => stringField(item.fields?.token)))];
  const checks = [];
  for (let i = 0; i < Math.min(tokens.length, 10); i++) {
    const response = await fetch("https://fcm.googleapis.com/v1/projects/" + projectId + "/messages:send", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        validate_only: true,
        message: { token: tokens[i], data: { diagnostic: "true" }, android: { priority: "HIGH" } }
      })
    });
    const result = await response.json().catch(() => ({}));
    const details = result?.error?.details || [];
    const fcmError = details.find(item => String(item?.["@type"] || "").includes("google.firebase.fcm.v1.FcmError"));
    checks.push({
      device: i + 1,
      acceptedByFcm: response.ok,
      httpStatus: response.status,
      errorCode: fcmError?.errorCode || result?.error?.status || null,
      error: response.ok ? null : String(result?.error?.message || "FCM rechazó el token").slice(0, 240)
    });
  }
  return {
    ok: true,
    diagnostic: "admin-push",
    projectId,
    firestore: {
      adminDeviceDocuments: adminDocs.length,
      documentsWithValidToken: tokenDocs.length,
      uniqueTokens: tokens.length
    },
    fcm: {
      checked: checks.length,
      accepted: checks.filter(item => item.acceptedByFcm).length,
      rejected: checks.filter(item => !item.acceptedByFcm).length,
      checks
    },
    note: "La validación no envía una notificación al celular y nunca muestra los tokens."
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method === "GET") {
      const url = new URL(request.url);
      if (url.searchParams.get("diagnostic") === "push") {
        try {
          const result = await diagnoseAdminPush(env);
          return new Response(JSON.stringify(result), { status: 200, headers: corsHeaders });
        } catch (error) {
          return new Response(JSON.stringify({ ok: false, diagnostic: "admin-push", error: error?.message || "Error de diagnóstico" }), { status: 500, headers: corsHeaders });
        }
      }
      return new Response(JSON.stringify({ error: "Método no permitido" }), { status: 405, headers: corsHeaders });
    }
    if (request.method !== "POST") return new Response(JSON.stringify({ error: "Método no permitido" }), { status: 405, headers: corsHeaders });

    try {
      const body = await request.json();


      const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      const projectId = env.FIREBASE_PROJECT_ID;
      if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) throw new Error("Falta configurar el proyecto o la cuenta de servicio.");
      const accessToken = await getGoogleAccessToken(serviceAccount);
      const base = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents";
      const authHeaders = { Authorization: "Bearer " + accessToken };
      const apiKey = env.FIREBASE_API_KEY || "AIzaSyDK9o82Qk2obQlrHXjGqMtbmnpgZbCPUD0";

      if (body.action === "registerPassenger") {
        const token = typeof body.token === "string" ? body.token.trim() : "";
        const installationId = typeof body.installationId === "string" ? body.installationId.trim() : "";
        const phone = normalizePhone(body.phone);
        const origin = typeof body.origin === "string" ? body.origin : "";
        const destination = typeof body.destination === "string" ? body.destination : "";
        const date = typeof body.date === "string" ? body.date : "";
        const platform = body.platform === "android" ? "android" : "web";
        const validStops = ["Turushmalca","Llanten","Mullate","San Juan","Huamachuco"];
        if (token.length < 40 || token.length > 4096 || !/^[A-Za-z0-9_-]{16,128}$/.test(installationId) || phone.length < 9 || phone.length > 15 || !validStops.includes(origin) || !validStops.includes(destination) || origin === destination || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return new Response(JSON.stringify({ error: "Datos de registro de avisos no válidos." }), { status: 400, headers: corsHeaders });
        }
        // Un documento por celular y plataforma: varias reservas se guardan como suscripciones del mismo dispositivo.
        const existingDocuments = await listCollectionDocuments(base, "passengerDevices", authHeaders);
        // Identidad estable por celular y plataforma: reservar varias veces no crea documentos nuevos.
        // También recupera registros antiguos cuyo token haya cambiado, siempre que sea el mismo celular/plataforma.
        const matching = existingDocuments.filter(doc => {
          const fields = doc.fields || {};
          const storedPhone = normalizePhone(stringField(fields.phone));
          const storedPlatform = stringField(fields.platform) || "web";
          return stringField(fields.token) === token ||
            stringField(fields.installationId) === installationId;
        });
        const subscriptions = [];
        for (const doc of matching) {
          const fields = doc.fields || {};
          subscriptions.push(...arrayStringObjects(fields.subscriptions));
          const legacy = { date: stringField(fields.date), origin: stringField(fields.origin), destination: stringField(fields.destination) };
          if (legacy.date && legacy.origin && legacy.destination) subscriptions.push(legacy);
        }
        subscriptions.push({ date, origin, destination });
        const uniqueSubscriptions = [...new Map(subscriptions.map(item => [item.date + "|" + item.origin + "|" + item.destination, item])).values()];
        const deviceId = await stableDeviceId(platform + "|" + installationId);
        const canonicalName = base + "/passengerDevices/" + deviceId;
        const deviceFields = {
          token: { stringValue: token }, installationId: { stringValue: installationId }, phone: { stringValue: phone },
          origin: { stringValue: origin }, destination: { stringValue: destination },
          date: { stringValue: date }, platform: { stringValue: platform },
          updatedAt: { timestampValue: new Date().toISOString() },
          subscriptions: { arrayValue: { values: uniqueSubscriptions.map(item => ({ mapValue: { fields: {
            date: { stringValue: item.date }, origin: { stringValue: item.origin }, destination: { stringValue: item.destination },
          } } })) } }
        };
        const save = await fetch(canonicalName + "?updateMask.fieldPaths=token&updateMask.fieldPaths=installationId&updateMask.fieldPaths=phone&updateMask.fieldPaths=origin&updateMask.fieldPaths=destination&updateMask.fieldPaths=date&updateMask.fieldPaths=platform&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=subscriptions", {
          method: "PATCH", headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ fields: deviceFields })
        });
        if (!save.ok) throw new Error("No se pudo actualizar el dispositivo para avisos.");
        let cleaned = 0;
        for (const doc of matching) {
          if (doc.name !== canonicalName) {
            const removed = await deleteDeviceDocument(base, "passengerDevices", doc.name, authHeaders);
            if (removed) cleaned++;
          }
        }
        return new Response(JSON.stringify({ success: true, cleaned, subscriptions: uniqueSubscriptions.length, deviceCount: 1 }), { status: 200, headers: corsHeaders });
      }

      if (body.action === "sendStopNotice") {
        const idToken = typeof body.adminIdToken === "string" ? body.adminIdToken : "";
        if (!idToken) return new Response(JSON.stringify({ error: "Se requiere sesión de administrador." }), { status: 401, headers: corsHeaders });
        const identityResponse = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(apiKey), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken })
        });
        const identity = await identityResponse.json();
        const adminUid = identity.users?.[0]?.localId;
        if (!identityResponse.ok || adminUid !== (env.ADMIN_UID || "sY8g9JizbjT6H4sikzUNAAl1QlD3")) {
          return new Response(JSON.stringify({ error: "No autorizado para enviar avisos de viaje." }), { status: 403, headers: corsHeaders });
        }
        const stop = typeof body.stop === "string" ? body.stop : "";
        const date = typeof body.date === "string" ? body.date : "";
        const direction = body.direction === "ida" ? "ida" : "";
        // Este servicio de avisos queda dedicado exclusivamente al recorrido de ida.
        const orderedStops = ["Turushmalca","Llanten","Mullate","San Juan","Huamachuco"];
        const noticeStops = ["Turushmalca","Llanten","Mullate","San Juan"];
        if (direction !== "ida" || !noticeStops.includes(stop) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return new Response(JSON.stringify({ error: "Este servicio solo admite avisos de ida en los cuatro puntos autorizados." }), { status: 400, headers: corsHeaders });
        }
        const passengerDocuments = await listCollectionDocuments(base, "passengerDevices", authHeaders);
        const stopIndex = orderedStops.indexOf(stop);
        let sent = 0, skipped = 0, cleaned = 0;
        const errors = [];
        // Un dispositivo por número y plataforma. Si quedaron registros antiguos con tokens distintos,
        // se conservan sus viajes y se usa el token actualizado más recientemente para enviar un solo aviso.
        const uniqueDevices = new Map();
        for (const storedDevice of passengerDocuments) {
          const storedFields = storedDevice.fields || {};
          const storedToken = stringField(storedFields.token);
          if (!storedToken) continue;
          const platform = stringField(storedFields.platform) || "web";
          const phone = normalizePhone(stringField(storedFields.phone));
          const installationId = stringField(storedFields.installationId);
          const deviceKey = installationId
            ? platform + "|installation|" + installationId
            : phone ? platform + "|legacy-phone|" + phone : platform + "|token|" + storedToken;
          const storedSubscriptions = arrayStringObjects(storedFields.subscriptions);
          const legacy = { date: stringField(storedFields.date), origin: stringField(storedFields.origin), destination: stringField(storedFields.destination) };
          if (legacy.date && legacy.origin && legacy.destination) storedSubscriptions.push(legacy);
          const updatedAtMs = Date.parse(storedFields.updatedAt?.timestampValue || "") || 0;
          const current = uniqueDevices.get(deviceKey) || {
            name: storedDevice.name, token: storedToken, platform, phone, subscriptions: [], updatedAtMs
          };
          current.subscriptions.push(...storedSubscriptions);
          if (updatedAtMs >= current.updatedAtMs) {
            current.name = storedDevice.name;
            current.token = storedToken;
            current.updatedAtMs = updatedAtMs;
          }
          uniqueDevices.set(deviceKey, current);
        }
        for (const device of uniqueDevices.values()) {
          const token = device.token;
          const platform = device.platform;
          const subscriptions = [...new Map(device.subscriptions.map(item => [item.date + "|" + item.origin + "|" + item.destination, item])).values()];
          const stopMessage = stop === "Turushmalca"
            ? "¡La combi está saliendo de Turushmalca!"
            : "¡La combi está llegando a " + stop + "!";
          const hasMatchingTrip = subscriptions.some(subscription => {
            if (subscription.date !== date) return false;
            const deviceDirection = subscription.origin === "Huamachuco" ? "vuelta" : "ida";
            if (deviceDirection !== direction) return false;
            if (stop === "Turushmalca") return true;
            const routeStops = ["Turushmalca","Llanten","Mullate","San Juan","Huamachuco"];
            const fromIndex = routeStops.indexOf(subscription.origin);
            const toIndex = routeStops.indexOf(subscription.destination);
            return fromIndex >= 0 && toIndex >= 0 && stopIndex >= Math.min(fromIndex,toIndex) && stopIndex <= Math.max(fromIndex,toIndex);
          });
          if (!token || !hasMatchingTrip) { skipped++; continue; }
          const message = {
            message: {
              token,
              data: { title: "Transportes Niquin", body: stopMessage, stop, date, direction, noticeType: "stop" },
              android: { priority: "HIGH", ttl: "3600s" },
              ...(platform === "android" ? {} : { webpush: { headers: { TTL: "3600", Urgency: "high" }, notification: { title: "Transportes Niquin", body: stopMessage, tag: "niquin-viaje-" + date + "-" + stop } } })
            }
          };
          const pushResponse = await fetch("https://fcm.googleapis.com/v1/projects/" + projectId + "/messages:send", {
            method: "POST", headers: { ...authHeaders, "Content-Type": "application/json" }, body: JSON.stringify(message)
          });
          const pushResult = await pushResponse.json();
          if (pushResponse.ok) sent++;
          else if (isUnregisteredToken(pushResult)) {
            const removed = await deleteDeviceDocument(base, "passengerDevices", device.name, authHeaders);
            if (removed) cleaned++;
            skipped++;
          } else {
            errors.push(pushResult.error?.message || "FCM rechazó un dispositivo");
            skipped++;
          }
        }
        return new Response(JSON.stringify({ success: true, sent, skipped, cleaned, errors }), { status: 200, headers: corsHeaders });
      }

      // Búsqueda exacta por nombre completo o celular completo.
      if (body.action === "lookupReservations") {
        const passenger = typeof body.passenger === "string" ? body.passenger.trim().replace(/\s+/g, " ") : "";
        const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
        const byPhone = phone.length >= 6 && phone.length <= 15;
        const byName = passenger.length >= 5 && passenger.split(" ").length >= 2 && passenger.length <= 120;
        if ((!byPhone && !byName) || (byPhone && passenger)) return new Response(JSON.stringify({ error: "Escribe el nombre completo o el número completo de celular." }), { status: 400, headers: corsHeaders });
        const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
        const projectId = env.FIREBASE_PROJECT_ID;
        if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) throw new Error("Falta configurar el proyecto o la cuenta de servicio.");
        const accessToken = await getGoogleAccessToken(serviceAccount);
        const base = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents";
        const field = byPhone ? "phone" : "passenger";
        const value = byPhone ? phone : passenger;
        const queryResponse = await fetch(base + ":runQuery", {
          method: "POST", headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
          body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "reservations" }],
            where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: { stringValue: value } } }, limit: 50 } })
        });
        const queryData = await queryResponse.json();
        if (!queryResponse.ok) throw new Error("No se pudo consultar las reservas.");
        const reservations = (queryData || []).filter(item => item.document && stringField(item.document.fields?.status) !== "cancelled").map(item => {
          const fields = item.document.fields || {};
          const name = stringField(fields.passenger);
          const storedPhone = stringField(fields.phone).replace(/\D/g, "");
          if (byPhone && storedPhone !== phone) return null;
          if (!byPhone && name !== passenger) return null;
          return { id: item.document.name.split("/").pop(), passenger: name, origin: stringField(fields.origin), destination: stringField(fields.destination), route: stringField(fields.route), date: stringField(fields.date), seat: Number(fields.seat?.integerValue || fields.seat?.doubleValue || 0) };
        }).filter(Boolean).sort((a,b) => (a.date || "").localeCompare(b.date || "") || a.seat - b.seat);
        return new Response(JSON.stringify({ reservations }), { status: 200, headers: corsHeaders });
      }

      const ids = [...new Set(Array.isArray(body.reservationIds) ? body.reservationIds : [])]
        .filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{10,80}$/.test(id))
        .slice(0, 15);
      if (!ids.length) return new Response(JSON.stringify({ error: "No hay reservas válidas" }), { status: 400, headers: corsHeaders });

      const headers = authHeaders;
      // Leer todos los registros y aceptar exclusivamente los dispositivos de la cuenta administradora.
      const deviceDocuments = await listCollectionDocuments(base, "adminDevices", headers);
      const adminUid = env.ADMIN_UID || "sY8g9JizbjT6H4sikzUNAAl1QlD3";
      const adminDevices = deviceDocuments.filter(device =>
        stringField(device.fields?.uid) === adminUid &&
        stringField(device.fields?.token).length >= 40
      );
      const deviceData = { documents: adminDevices };
      // Cada instalación tiene su propio documento; se deduplican solo tokens idénticos.
      const tokens = [...new Set(adminDevices
        .map(device => stringField(device.fields?.token))
        .filter(Boolean))];
      if (!tokens.length) return new Response(JSON.stringify({
        sent: 0, deviceCount: 0,
        message: "La APK todavía no ha registrado dispositivos administradores válidos."
      }), { status: 200, headers: corsHeaders });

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
        if (!createdAt || createdAt > Date.now() + 60 * 1000) continue;

        const passenger = stringField(reservation.fields?.passenger) || "Pasajero";
        const seat = reservation.fields?.seat?.integerValue || "";
        const route = stringField(reservation.fields?.route);
        const date = stringField(reservation.fields?.date);
        const messageBody = "Nueva reserva: " + passenger + (seat ? " · Asiento " + seat : "") + (route ? " · " + route : "") + (date ? " · " + date : "");

        let reservationSent = 0;
        let attempted = 0;
        for (const token of tokens) {
          attempted++;
          const fcmResponse = await fetch("https://fcm.googleapis.com/v1/projects/" + projectId + "/messages:send", {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({
              message: {
                token,
                // La notificación visible la presenta Android aunque la APK esté en segundo plano.
                // El canal nativo usa el MP3 niquin_claxon.mp3 instalado en res/raw.
                notification: {
                  title: "TRANSPORTES NIQUIN",
                  body: "¡NUEVA RESERVA! " + passenger + (seat ? " · Asiento " + seat : "") + (route ? " · " + route : "") + ". Ingresa a la aplicación para revisarla."
                },
                data: { title: "TRANSPORTES NIQUIN", body: messageBody, passenger, seat: String(seat), route, date, noticeType: "reservation" },
                android: {
                  priority: "HIGH",
                  ttl: "86400s",
                  notification: {
                    channel_id: "niquin-admin-reservas-v14",
                    sound: "niquin_claxon"
                  }
                }
              }
            })
          });
          const fcmResult = await fcmResponse.json().catch(() => ({}));
          if (fcmResponse.ok) {
            sent++;
            reservationSent++;
          } else if (isUnregisteredToken(fcmResult)) {
            // Retirar tokens vencidos y dejar constancia: no contar el intento como entrega.
            for (const device of (deviceData.documents || [])) {
              if (stringField(device.fields?.token) === token) {
                await deleteDeviceDocument(base, "adminDevices", device.name, headers);
              }
            }
            errors.push({ reservationId: id, code: "UNREGISTERED", error: "Firebase rechazó un token vencido o no registrado." });
          } else {
            errors.push({
              reservationId: id,
              code: fcmResult.error?.status || "FCM_ERROR",
              error: fcmResult.error?.message || "FCM rechazó el mensaje"
            });
          }
        }

        // Solo marcar como notificada si FCM aceptó al menos un envío para esta reserva.
        if (reservationSent > 0) {
          const patch = await fetch(docUrl + "?updateMask.fieldPaths=notificationSentAt", {
            method: "PATCH",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { notificationSentAt: { timestampValue: new Date().toISOString() } } })
          });
          if (!patch.ok) errors.push({ reservationId: id, error: "FCM aceptó el aviso, pero no se pudo marcar como notificado." });
        } else {
          errors.push({
            reservationId: id,
            code: "NO_DELIVERY",
            error: "No se entregó a ningún dispositivo: " + attempted + " token(s) intentados."
          });
        }
      }

      return new Response(JSON.stringify({ sent, deviceCount: tokens.length, errors }), { status: 200, headers: corsHeaders });
    } catch (error) {
      return new Response(JSON.stringify({ error: error?.message || "Error interno" }), { status: 500, headers: corsHeaders });
    }
  }
};
