#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || "$1" != https://build.protomaps.com/*.pmtiles || "$2" != /* || "$2" != *.pmtiles ]]; then
  printf 'Uso: %s https://build.protomaps.com/AAAAmmdd.pmtiles /ruta/absoluta/tocancipa.pmtiles\n' "$0" >&2
  exit 2
fi

source_url="$1"
output="$2"
if [[ -e "$output" ]]; then
  printf 'No se sobrescribe un archivo existente: %s\n' "$output" >&2
  exit 2
fi

mkdir -p "$(dirname "$output")"
pmtiles extract "$source_url" "$output" --bbox=-73.994,4.912,-73.871,5.036 --maxzoom=16
pmtiles verify "$output"
du -h "$output"
