#!/usr/bin/env bash
# Genera tocancipa.pmtiles (esquema Protomaps basemap, el que usa apps/web/src/lib/maps/tocancipa-style.ts)
# directamente desde un extracto de OpenStreetMap, sin depender de build.protomaps.com.
#
# Uso:
#   scripts/maps/build-tocancipa-pmtiles-osm.sh [SALIDA] [EXTRACTO_OSM]
#   SALIDA        por defecto infra/maps/data/tocancipa.pmtiles (ignorado por Git; no se sobrescribe)
#   EXTRACTO_OSM  .osm.pbf ya recortado (p. ej. infra/osrm/data/source/tocancipa-AAMMDD.osm.pbf).
#                 Si falta, se usa el de infra/osrm/prepare-osrm.sh o se recorta el de Colombia.
# Variables:
#   BASEMAPS_COMMIT  commit fijo de github.com/protomaps/basemaps (perfil de teselas)
#   MAP_BBOX         lon_min,lat_min,lon_max,lat_max (por defecto el de la web: TOCANCIPA_BOUNDS)
#   MAP_MAXZOOM      zoom máximo (por defecto 15; la web sobreamplía)
#
# Requiere Docker. Descarga, solo la primera vez, dependencias de Maven y las capas auxiliares de
# Planetiler (Natural Earth y polígonos de agua de OSM). No sube nada: publicar en Vercel Blob exige
# autorización expresa (ver docs/mapas.md).
# Datos © colaboradores de OpenStreetMap (ODbL); perfil © Protomaps (BSD-3).
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
out="${1:-$root/infra/maps/data/tocancipa.pmtiles}"
input="${2:-}"
commit="${BASEMAPS_COMMIT:-42ffaaa4a85a41bfcb23e43cc0f5b492a5eca123}"
bbox="${MAP_BBOX:--73.994,4.912,-73.871,5.036}"
maxzoom="${MAP_MAXZOOM:-15}"
image="domigoo/protomaps-basemaps:${commit:0:12}"

[[ "$out" == *.pmtiles ]] || { echo "La salida debe terminar en .pmtiles" >&2; exit 2; }
[[ -e "$out" ]] && { echo "No se sobrescribe un archivo existente: $out" >&2; exit 2; }
[[ "$bbox" =~ ^-?[0-9.]+,-?[0-9.]+,-?[0-9.]+,-?[0-9.]+$ ]] || { echo "MAP_BBOX inválido" >&2; exit 2; }
[[ "$maxzoom" =~ ^1[0-6]$ ]] || { echo "MAP_MAXZOOM debe estar entre 10 y 16" >&2; exit 2; }
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "BASEMAPS_COMMIT debe ser un SHA completo" >&2; exit 2; }
command -v docker >/dev/null || { echo "Hace falta Docker" >&2; exit 2; }

if [[ -z "$input" ]]; then
  input="$(ls -1t "$root"/infra/osrm/data/source/tocancipa-*.osm.pbf 2>/dev/null | head -1 || true)"
fi
if [[ -z "$input" ]]; then
  echo "Sin extracto recortado: ejecutando infra/osrm/prepare-osrm.sh solo para obtenerlo…" >&2
  "$root/infra/osrm/prepare-osrm.sh" "$root/infra/osrm/data" "car" >&2
  input="$(ls -1t "$root"/infra/osrm/data/source/tocancipa-*.osm.pbf | head -1)"
fi
[[ -s "$input" ]] || { echo "No existe el extracto: $input" >&2; exit 2; }

if ! docker image inspect "$image" >/dev/null 2>&1; then
  docker build -t "$image" "https://github.com/protomaps/basemaps.git#${commit}:tiles"
fi

work="$(dirname "$out")/.work"
mkdir -p "$work"
cp "$input" "$work/area.osm.pbf"
docker run --rm --user "$(id -u):$(id -g)" -v "$work:/tiles/data" "$image" \
  --osm_path=data/area.osm.pbf --output=data/tocancipa.pmtiles \
  --bounds="$bbox" --maxzoom="$maxzoom" --download --tmpdir=data/tmp --force
mv "$work/tocancipa.pmtiles" "$out"
rm -rf "$work/area.osm.pbf" "$work/tmp"
(cd "$(dirname "$out")" && sha256sum "$(basename "$out")") | tee "$out.sha256"
echo "Descargas de planetiler (agua, Natural Earth, ~2,4 GB) quedan en $work/sources como caché; se pueden borrar."
printf 'fuente=%s\nbbox=%s\nmaxzoom=%s\nbasemaps=%s\n' "$(basename "$input")" "$bbox" "$maxzoom" "$commit" > "$out.origen.txt"
du -h "$out"
echo "Listo. No se subió a ningún servicio. Atribución: © OpenStreetMap contributors · Protomaps."
