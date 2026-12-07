set -eu
caddy adapt --config /candidate/Test.Caddyfile --adapter caddyfile >/tmp/adapted.json
caddy run --config /tmp/adapted.json >/tmp/caddy-test.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in 1 2 3 4 5; do wget -q -O /dev/null http://127.0.0.1:18880/v1/auth/me && break; sleep 1; done
test "$(wget -q -O - http://127.0.0.1:18880/v1/auth/me)" = synthetic-backend
test "$(wget -q -O - --post-data='{}' http://127.0.0.1:18880/v1/auth/login)" = synthetic-backend
test "$(wget -q -O - --post-data='{}' http://127.0.0.1:18880/v1/orders/test-order/delivery-pin)" = synthetic-backend
for p in v1/admin v1/maintenance/tick admin health ready v1/auth/login v1/offers/demo/accept v1/orders/test-order/delivery-pin v1/auth/me/extra; do
 result="$(wget -S -O /dev/null "http://127.0.0.1:18880/$p" 2>&1 || true)"
 echo "$result" | grep -q '404'
done
printf '%s\n' '3 rutas permitidas; 9 rutas privadas/metodos incorrectos rechazados; verificado con upstream sintetico y Docker sin red.'
