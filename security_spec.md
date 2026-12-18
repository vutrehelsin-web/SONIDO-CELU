# Especificación de Seguridad — Firestore Rules (SonidoHDMI)

## Invariantes de Datos
1. Todo perfil en `/users/{userId}` contiene PII (`email`) y solo puede ser leído/escrito por su propietario (`request.auth.uid == userId`) o el administrador verificado.
2. Toda sala en `/audioRooms/{roomId}` exige un `ownerId` idéntico al `request.auth.uid` al crearse, inmutable en actualizaciones.
3. Todo registro en `/audioRooms/{roomId}/states/{stateId}` y `/audioRooms/{roomId}/devices/{deviceId}` requiere que la sala padre exista y pertenezca al usuario autenticado (Master Gate via `get()`).
4. Ninguna consulta `list` delega el filtrado al cliente: todas evalúan `resource.data.ownerId == request.auth.uid` (o `isAdmin()`).
5. Ningún documento acepta campos sombra (`hasOnly`) ni timestamps falsificados (`request.time`).

## Payloads de Prueba ("Dirty Dozen")
1. **Unauthenticated read of `/users/u1`** → debe denegar.
2. **Cross-user read of `/users/u2` by `u1`** → debe denegar.
3. **Unverified admin email spoof (`email_verified: false`)** → debe denegar.
4. **Create `/audioRooms/r1` with spoofed `ownerId: "other"`** → debe denegar.
5. **Create `/audioRooms/r1` with shadow field `isAdmin: true`** → debe denegar.
6. **Create `/audioRooms/r1` with invalid ID (1500 chars)** → debe denegar.
7. **Create `/audioRooms/r1` with client-forged `createdAt`** → debe denegar.
8. **Update `/audioRooms/r1` mutating `ownerId`** → debe denegar.
9. **Update `/audioRooms/r1` with `bufferMs: 99999` (value poisoning)** → debe denegar.
10. **Create `/audioRooms/missing/states/s1` (orphaned subcollection)** → debe denegar.
11. **List `/audioRooms` without owner constraint** → debe denegar.
12. **Create `/audioRooms/r1/devices/d1` with `connectionState: "hacked"`** → debe denegar.
