# Enlace único de seguimiento

La web ya tiene la ruta pública `/tracking/<token>`. Debe consultar el mismo entorno que generó el pedido. No redirigir esa ruta obligatoriamente a la APK ni pedir inicio de sesión. Sin APK, navegador; con una APK asociada, seguimiento nativo. Si el usuario desactiva abrir enlaces compatibles en Android, se conserva la web.

## Configuración aún no habilitada

- Mantener `DOMIGOO_ENABLE_ANDROID_APP_LINKS` desactivada en builds de laboratorio y USB. El código React Native valida protocolo, host, ruta y token, y nunca sustituye el origen de la API por el del enlace recibido.
- Cuando esté autorizado el host público HTTPS definitivo, compilar con `DOMIGOO_ENABLE_ANDROID_APP_LINKS=true` y `EXPO_PUBLIC_WEB_URL` igual a ese origen, no una URL con prefijo de ruta. El alias del manifiesto lo agrega el plugin `plugins/with-tracking-app-links.js` en `expo prebuild`; sin la variable no se declara ningún dominio.
- Revisar identidad de la APK y certificado con `apksigner verify --print-certs`. Generar la asociación exacta con `node scripts/assetlinks-tracking.mjs <paquete> <sha256-certificado>`. No asociar una clave de laboratorio. Tras autorización, alojar el JSON en `/.well-known/assetlinks.json` de ese host HTTPS, sin redirecciones.
- Antes de liberar: confirmar verificación de dominio y abrir el mismo enlace en Android con app cerrada, con app abierta en un rol existente, y sin app. Probar token inválido o vencido, otro host, enlace compartido y operación fuera de línea. No enviar PIN ni coordenadas en el enlace. No usar el enlace de un pedido real en pruebas.

Referencia: https://developer.android.com/training/app-links/about
