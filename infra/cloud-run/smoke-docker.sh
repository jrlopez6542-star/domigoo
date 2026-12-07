#!/usr/bin/env bash
# Solo Docker local. Construye tres imágenes más el target de migraciones; no usa nube ni .env.
set -euo pipefail
cd "$(dirname "$0")/../.."

command -v docker >/dev/null || { echo "Docker no está instalado" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl no está instalado" >&2; exit 1; }
case "${DOCKER_HOST:-}" in
  ""|unix://*) ;;
  *) echo "Se requiere un Docker local" >&2; exit 1 ;;
esac
case "$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}')" in
  unix://*|npipe://*) ;;
  *) echo "Se requiere un contexto Docker local" >&2; exit 1 ;;
esac

docker info >/dev/null || { echo "Docker local no responde" >&2; exit 1; }

project="domigoo-smoke-$$"
port_api=${DOMIGOO_SMOKE_API_PORT:-18101}
port_web=${DOMIGOO_SMOKE_WEB_PORT:-18102}
port_admin=${DOMIGOO_SMOKE_ADMIN_PORT:-18103}
[[ "$port_api" =~ ^[1-9][0-9]{3,4}$ && "$port_web" =~ ^[1-9][0-9]{3,4}$ && "$port_admin" =~ ^[1-9][0-9]{3,4}$ ]]

db_url="postgresql://domigoo_test:local-synthetic-only@${project}-db:5432/domigoo_smoke"
cleanup() {
  docker rm -f "$project-api" "$project-web" "$project-admin" "$project-db" >/dev/null 2>&1 || true
  docker network rm "$project" >/dev/null 2>&1 || true
}
trap cleanup EXIT

for target in api api-migrate web admin; do
  docker buildx build --platform linux/amd64 --load -f infra/cloud-run/Dockerfile \
    --target "$target" -t "domigoo-cloud-run:$target-local" .
done
docker network create --internal "$project" >/dev/null
docker run --platform linux/amd64 -d --name "$project-db" --network "$project" \
  -e POSTGRES_USER=domigoo_test -e POSTGRES_PASSWORD=local-synthetic-only -e POSTGRES_DB=domigoo_smoke \
  --tmpfs /var/lib/postgresql/data:rw,size=768m postgis/postgis:17-3.5@sha256:01a6a70e41e6c4467c8f55f6063555ed72db2d6662cd0d571040d42eadaeb6f6 >/dev/null
db_ready=0
for i in $(seq 1 60); do
  if docker exec "$project-db" pg_isready -h 127.0.0.1 -U domigoo_test -d domigoo_smoke >/dev/null 2>&1; then db_ready=1; break; fi
  sleep 1
done
[[ "$db_ready" = 1 ]]
docker run --rm --network "$project" -e DATABASE_URL="$db_url" \
  domigoo-cloud-run:api-migrate-local pnpm --filter @domigoo/api exec prisma migrate deploy

docker run -d --name "$project-api" --network "$project" -p "127.0.0.1:$port_api:8080" \
  -e DATABASE_URL="$db_url" -e PIN_PEPPER=synthetic-pin-only \
  -e APP_ENCRYPTION_KEY=synthetic-encryption-only -e PROXY_SHARED_SECRET=synthetic-proxy-only \
  -e STORAGE_DRIVER=pg -e RESEND_ENABLED=false -e DOMIGOO_EXTERNAL_CLOCKS=1 \
  domigoo-cloud-run:api-local >/dev/null
docker run -d --name "$project-web" --network "$project" -p "127.0.0.1:$port_web:8080" \
  -e API_BASE_URL="http://$project-api:8080" -e ADMIN_APP_URL="http://127.0.0.1:$port_admin" \
  -e PROXY_SHARED_SECRET=synthetic-proxy-only domigoo-cloud-run:web-local >/dev/null
docker run -d --name "$project-admin" --network "$project" -p "127.0.0.1:$port_admin:8080" \
  -e API_BASE_URL="http://$project-api:8080" -e PROXY_SHARED_SECRET=synthetic-proxy-only \
  domigoo-cloud-run:admin-local >/dev/null

for endpoint in "http://127.0.0.1:$port_api/health" "http://127.0.0.1:$port_api/ready" \
                "http://127.0.0.1:$port_web/cliente/pedir" "http://127.0.0.1:$port_admin/"; do
  curl --retry 25 --retry-all-errors --retry-delay 1 --max-time 5 -fsS -o /dev/null "$endpoint"
  printf 'OK %s\n' "$endpoint"
done
curl -fsS "http://127.0.0.1:$port_web/api/proxy/public/restaurants" | grep -q '"items":'
[[ "$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port_admin/api/legal/catalog")" = "401" ]]
web_html="$(curl -fsS "http://127.0.0.1:$port_web/cliente/pedir")"
asset="$(grep -oE '/_next/static/[^"]+\.css' <<<"$web_html" | sed -n '1p')"
[[ "$web_html" == *"http://127.0.0.1:$port_admin"* ]]
[[ -n "$asset" ]]
curl -fsS "http://127.0.0.1:$port_web$asset" -o /dev/null
echo "OK directorio sin sesión, activo estático, enlace al panel local, proxy web y catálogo protegido"
