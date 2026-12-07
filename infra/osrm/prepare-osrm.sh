#!/usr/bin/env bash
# Prepara los datos de OSRM (MLD) para Tocancipá a partir de OpenStreetMap (Geofabrik, ODbL).
# Reproducible y sin credenciales: descarga el extracto de Colombia, verifica MD5, recorta el
# área de Tocancipá y alrededores, y procesa un perfil por carpeta (extract/partition/customize).
#
# Uso:
#   infra/osrm/prepare-osrm.sh [DIRECTORIO_SALIDA] [PERFILES]
#   DIRECTORIO_SALIDA  por defecto infra/osrm/data (ignorado por Git)
#   PERFILES           por defecto "car bicycle" (moto usa car; eléctrico y bicicleta usan bicycle)
# Variables opcionales:
#   GEOFABRIK_DATE=AAMMDD  fija la fecha del extracto (si no, se resuelve el último publicado)
#   OSRM_IMAGE             imagen de OSRM (por defecto ghcr.io/project-osrm/osrm-backend:v5.27.1)
#   OSRM_BBOX              recorte lon_min,lat_min,lon_max,lat_max (por defecto Tocancipá ampliado)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/data}"
profiles="${2:-car bicycle}"
image="${OSRM_IMAGE:-ghcr.io/project-osrm/osrm-backend:v5.27.1}"
bbox="${OSRM_BBOX:--74.060,4.860,-73.800,5.100}"
base="https://download.geofabrik.de/south-america/colombia"

if [[ ! "$bbox" =~ ^-?[0-9.]+,-?[0-9.]+,-?[0-9.]+,-?[0-9.]+$ ]]; then
  echo "OSRM_BBOX inválido: $bbox" >&2
  exit 2
fi
for p in $profiles; do
  [[ "$p" == car || "$p" == bicycle || "$p" == foot ]] || { echo "Perfil no soportado: $p" >&2; exit 2; }
done
command -v docker >/dev/null || { echo "Hace falta Docker" >&2; exit 2; }

# Git Bash en Windows: sin esto MSYS reescribe /data y /opt/... y los montajes -v quedan mal.
if [[ "${OSTYPE:-}" == msys* || "${OSTYPE:-}" == cygwin* ]]; then
  export MSYS_NO_PATHCONV=1
fi
host_path() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

mkdir -p "$out/source"
cd "$out/source"

date="${GEOFABRIK_DATE:-}"
if [[ -z "$date" ]]; then
  # colombia-latest redirige a colombia-AAMMDD.osm.pbf; se toma la fecha y se descarga por HTTPS.
  location="$(curl -fsSI "$base/colombia-latest.osm.pbf" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}' | tail -1)"
  date="$(sed -nE 's#.*colombia-([0-9]{6})\.osm\.pbf$#\1#p' <<<"$location")"
  [[ -n "$date" ]] || { echo "No se pudo resolver la fecha del extracto; defina GEOFABRIK_DATE" >&2; exit 1; }
fi
[[ "$date" =~ ^[0-9]{6}$ ]] || { echo "GEOFABRIK_DATE inválido: $date" >&2; exit 2; }

pbf="colombia-$date.osm.pbf"
if [[ ! -s "$pbf" ]]; then
  curl -fsS -o "$pbf.part" "$base/$pbf"
  mv "$pbf.part" "$pbf"
fi
curl -fsS -o "$pbf.md5" "$base/$pbf.md5"
md5sum -c "$pbf.md5"

clip="tocancipa-$date.osm.pbf"
if command -v osmium >/dev/null; then
  osmium extract --overwrite --strategy complete_ways -b "$bbox" -o "$clip" "$pbf"
else
  docker run --rm -v "$(host_path "$PWD"):/data" -w /data debian:bookworm-slim sh -c \
    "apt-get update -qq && apt-get install -y -qq osmium-tool >/dev/null && \
     osmium extract --overwrite --strategy complete_ways -b '$bbox' -o '$clip' '$pbf'"
fi

for profile in $profiles; do
  dir="$out/$profile"
  rm -rf "$dir.tmp"
  mkdir -p "$dir.tmp"
  cp "$clip" "$dir.tmp/tocancipa.osm.pbf"
  docker run --rm --user "$(id -u):$(id -g)" -v "$(host_path "$dir.tmp"):/data" "$image" osrm-extract -p "/opt/$profile.lua" /data/tocancipa.osm.pbf
  docker run --rm --user "$(id -u):$(id -g)" -v "$(host_path "$dir.tmp"):/data" "$image" osrm-partition /data/tocancipa.osrm
  docker run --rm --user "$(id -u):$(id -g)" -v "$(host_path "$dir.tmp"):/data" "$image" osrm-customize /data/tocancipa.osrm
  rm -f "$dir.tmp/tocancipa.osm.pbf"
  # Lectura para el usuario sin privilegios del servicio (1000:1000). En Docker Desktop para Windows
  # algunos archivos quedan solo para su dueño y osrm-routed falla con "Permission denied".
  docker run --rm -v "$(host_path "$dir.tmp"):/data" "$image" chmod -R a+rX /data
  printf 'fuente=%s\nfecha=%s\nbbox=%s\nimagen=%s\nperfil=%s\n' "$base/$pbf" "$date" "$bbox" "$image" "$profile" \
    > "$dir.tmp/ORIGEN.txt"
  rm -rf "$dir"
  mv "$dir.tmp" "$dir"
  echo "Listo: $dir/tocancipa.osrm ($profile)"
done
echo "Datos © colaboradores de OpenStreetMap, licencia ODbL."
