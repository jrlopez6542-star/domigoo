# Rutas por calles y ETA (OSRM autoalojado)

## Datos

`infra/osrm/prepare-osrm.sh` descarga por HTTPS el extracto de Colombia de Geofabrik (verifica MD5), recorta Tocancipá y alrededores (`-74.060,4.860,-73.800,5.100`) con `osmium` y procesa con OSRM v5.27.1 (algoritmo MLD) dos perfiles: `car` (motos) y `bicycle` (bicicletas y vehículos eléctricos permitidos por la ORDEN 061). Resultado en `infra/osrm/data/{car,bicycle}` (fuera de Git, ~16 MB cada uno). En la máquina de trabajo tardó menos de un minuto tras la descarga (335 MB). Datos © colaboradores de OpenStreetMap, ODbL.

## Servicios

- Desarrollo: `docker compose --profile routing up -d` publica `127.0.0.1:5001` (car) y `127.0.0.1:5002` (bicycle). API: `OSRM_URL=http://127.0.0.1:5001 OSRM_BICYCLE_URL=http://127.0.0.1:5002`.
- Laboratorio (`infra/lenovo/compose.lab.yaml`): `osrm-car` y `osrm-bicycle` en la red interna `lab`, solo lectura, sin privilegios, 256 MB; la API ya trae `OSRM_URL`/`OSRM_BICYCLE_URL`.
- Vercel no puede ejecutar OSRM: en Preview/Production las rutas quedan desactivadas hasta decidir dónde alojarlo (decisión del propietario).

## API

| Endpoint | Quién | Respuesta |
| --- | --- | --- |
| `GET /v1/orders/:id/route` | Domiciliario asignado | `state`, `leg` (PICKUP/DROPOFF), `distanceMeters`, `durationSeconds`, `etaMinutes`, `geometry` [[lon,lat]…] |
| `GET /v1/orders/:id/route` | Restaurante del pedido | Solo `state`, `leg`, `etaMinutes` (sin geometría ni posición) |
| `GET /v1/tracking/:token/eta` | Enlace público | Solo `state` y `etaMinutesApprox` (bloques de 5 min) durante PICKED_UP/AT_DROPOFF. Nunca destino ni coordenadas |

Origen de la ruta: último ping `ACTIVE_SERVICE` del pedido de los últimos 15 min y posterior al consentimiento de geolocalización vigente (misma regla del seguimiento público). Sin ubicación, sin servidor o sin ruta por vías (`NoRoute`, punto a más de 500 m de una vía, error o tiempo agotado) la respuesta es `UNAVAILABLE` y la interfaz muestra «Ruta no disponible». No existe ningún respaldo en línea recta.

## Pruebas

- Unitarias con OSRM simulado: `apps/api/src/routing/*.spec.ts`.
- E2E con PostGIS y OSRM simulado: `apps/api/test/flows-012.e2e-spec.ts` (domiciliario, restaurante, tercero 404, sin sesión 401, ETA pública).
- Integración real: `OSRM_URL=http://127.0.0.1:5001 OSRM_BICYCLE_URL=http://127.0.0.1:5002 pnpm --filter @domigoo/api exec jest src/routing/osrm.integration.spec.ts` (se omite sin `OSRM_URL`).
