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
| `GET /v1/tracking/:token/eta` | Enlace público | Durante PICKED_UP/AT_DROPOFF: `state`, `etaMinutesApprox` (bloques de 5 min) y `route` = `{ geometry: [[lon,lat]…], destination: [lon,lat] }` con **todas las coordenadas a 4 decimales** (~11 m). Fuera de ese tramo `NOT_STARTED` sin ruta; enlace vencido o revocado: 404 |

Origen de la ruta: último ping `ACTIVE_SERVICE` del pedido de los últimos 15 min y posterior al consentimiento de geolocalización vigente (misma regla del seguimiento público). Sin ubicación, sin servidor o sin ruta por vías (`NoRoute`, punto a más de 500 m de una vía, error o tiempo agotado) la respuesta es `UNAVAILABLE` y la interfaz muestra «Ruta no disponible». No existe ningún respaldo en línea recta.

## Decisión: ruta completa en el seguimiento público (7/12/2026)

El propietario decidió mostrar en el enlace público la ruta por calles hasta la puerta («Muestra la ruta completa en el seguimiento público»). Sustituye a la regla anterior («nunca destino ni coordenadas»).

- La API redondea la geometría y el destino a 4 decimales, quita los puntos repetidos tras el redondeo y solo responde con ruta mientras el pedido va hacia la entrega.
- La web (`PublicTrackingEta` → `LiveCourierMap`) dibuja la línea y el marcador «Punto de entrega» sobre el mapa del seguimiento. Si la ruta falta o no es válida, la página vuelve al comportamiento anterior: ubicación aproximada y tiempo.
- El enlace público revela el destino a quien lo tenga. Está reflejado en `docs/legal/adenda-ubicacion-rutas-0.2.md`.
- Pruebas que documentan la decisión: `routing.service.spec.ts` («público (decisión 07/12/2026)…», sin ruta fuera del tramo, máximo 4 decimales) y `flows-012.e2e-spec.ts` (contrato con ruta y sin ruta tras la entrega).

## Pruebas

- Unitarias con OSRM simulado: `apps/api/src/routing/*.spec.ts`.
- E2E con PostGIS y OSRM simulado: `apps/api/test/flows-012.e2e-spec.ts` (domiciliario, restaurante, tercero 404, sin sesión 401, ETA pública).
- Integración real: `OSRM_URL=http://127.0.0.1:5001 OSRM_BICYCLE_URL=http://127.0.0.1:5002 pnpm --filter @domigoo/api exec jest src/routing/osrm.integration.spec.ts` (se omite sin `OSRM_URL`).

## Marcadores distintos en el seguimiento público (7/12/2026)

Corrección pedida por el propietario: el domiciliario y el punto de entrega se veían iguales (dos puntos oscuros).

- **Domiciliario:** círculo índigo (`#29243e`) con aro blanco. Etiqueta accesible: «Ubicación aproximada del domiciliario».
- **Punto de entrega:** pin en forma de gota turquesa (`#0f766e`) con aro blanco y la punta sobre el punto. Etiqueta accesible: «Punto de entrega».
- Bajo el mapa hay una leyenda con texto para ambos. Se distinguen por forma y color, no solo por color.
- Contraste: ambos colores superan 3:1 sobre el fondo claro del mapa, y el aro blanco supera 3:1 sobre un fondo oscuro (prueba `apps/web/src/lib/maps/map-markers.spec.ts`). La web pública no tiene tema oscuro propio; el mapa usa teselas claras.
- Los demás mapas conservan el marcador anterior (`kind` por defecto).
