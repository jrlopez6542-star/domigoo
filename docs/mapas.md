# Mapa de Tocancipá (PMTiles en Vercel Blob)

Estado al 7 de diciembre de 2026: **código y documentación listos; no se ha creado ningún almacén Blob ni subido ningún archivo.** Crear el almacén, subir el archivo y definir la variable en Vercel requiere autorización expresa del propietario.

## Cómo funciona

- La web usa MapLibre con un estilo propio (`apps/web/src/lib/maps/tocancipa-style.ts`) sobre el esquema de capas de **Protomaps basemap** (`roads`, `water`, `landuse`, …).
- El navegador pide rangos de bytes a `/api/mapa/tocancipa.pmtiles` (misma web). Esa ruta (`apps/web/src/app/api/mapa/tocancipa.pmtiles/route.ts`) reenvía cada rango, de máximo 1 MiB, al archivo definido en `NEXT_PUBLIC_MAP_TILES_URL`, que debe ser un `.pmtiles` HTTPS de Vercel Blob sin consulta.
- Sin la variable, o si el archivo falla, la web muestra «Mapa no disponible» y conserva el pin por coordenadas. Nunca se dibuja una ruta inventada.

## `NEXT_PUBLIC_MAP_TILES_URL`

| | |
| --- | --- |
| Finalidad | Ubicar el archivo `tocancipa.pmtiles` que sirve las teselas del mapa |
| Ámbito | `apps/web`; se incrusta al compilar (prefijo `NEXT_PUBLIC_`). Production y Preview pueden apuntar al mismo archivo público |
| Formato | `https://<id>.public.blob.vercel-storage.com/mapas/tocancipa-AAAAMMDD.pmtiles` (sin `?`, `#` ni credenciales). Conviene versionar el nombre para no depender de cachés |
| Secreto | No. El archivo solo contiene datos públicos de OpenStreetMap |

## Generar el archivo (reproducible)

Desde un extracto de OpenStreetMap (recomendado, no depende de terceros):

```bash
infra/osrm/prepare-osrm.sh                  # descarga Colombia de Geofabrik y recorta Tocancipá (si no existe)
scripts/maps/build-tocancipa-pmtiles-osm.sh # infra/maps/data/tocancipa.pmtiles + .sha256 + .origen.txt
```

El script compila el perfil de Protomaps desde un commit fijo de `github.com/protomaps/basemaps`, recorta a `TOCANCIPA_BOUNDS` (`-73.994,4.912,-73.871,5.036`) hasta zoom 15 y no sube nada. Alternativa rápida, si se acepta depender de un mapa planetario ya construido: `scripts/maps/build-tocancipa-pmtiles.sh https://build.protomaps.com/AAAAmmdd.pmtiles /ruta/tocancipa.pmtiles` (requiere el CLI `pmtiles`).

## Publicar (solo con autorización)

1. Crear un almacén Blob público en el proyecto web (decisión del propietario).
2. Subir el archivo con nombre versionado.
3. Definir `NEXT_PUBLIC_MAP_TILES_URL` en Preview, verificar el mapa a 390 y 360 px, y después en Production.

Atribución obligatoria visible: «© OpenStreetMap contributors · Protomaps» (ya está en el mapa).
