# Distribución DOMIGOO: generador local P2/P4

Módulo nuevo autónomo, sin escritura en apps/movil, API, repositorio remoto, CDN ni páginas públicas. El generador Node solamente verifica artefactos locales y crea una página estática, sin telemetría y sin descargas automáticas.

## Contratos y verificación

1. La entrada es un sobre JSON con `payload` y `signature` (base64url sin relleno). Se firma el **buffer UTF-8 exacto** de JSON.stringify del manifiesto con Ed25519 (Node crypto.sign(null, buffer, privateKey)). Este módulo solo recibe la clave pública de manifiesto; las claves privadas de manifiesto y APK son distintas y no se almacenan cerca del portal.
2. Manifiesto v1, campos exactos: `schemaVersion:1`, `packageName:com.domigoo.movil`, `channel:laboratorio|estable`, `versionName` numérico mayor.menor.parche con sufijo opcional simple, `versionCode` entero, `issuedAt` y `expiresAt` UTC en formato ISO con milisegundos, y `apk:{url,bytes,sha256,signerSha256}`. SHA-256 en minúscula sin separadores. El manifiesto dura máximo 90 días.
3. Configuración de confianza **externa al manifiesto**, archivo JSON con los campos exactos `packageName,channel,apkOrigin,signerSha256,minimumVersionCode`. Usa el certificado de firma Android esperado de ese canal y una versión mínima mantenida independientemente para bloquear reversión. Origen HTTPS exacto, sin rutas ni puertos especiales. Recurso con URL inmutable `/apk/<channel>/<versionCode>/<sha256>.apk`; se rechazan redirecciones indirectas en el contrato de almacenamiento, no se descarga nada por este programa.
4. Antes de escribir: firma Ed25519 y vigencia, huella y tamaño de los bytes, apksigner con firma Android v2/v3 y exactamente un firmante esperado, y aapt para package/versionCode/versionName. Comprueba nuevamente los bytes después del SDK. El directorio de salida no puede existir.
5. La firma de manifiesto no reemplaza la firma Android. La instalación/actualización física no fue ejecutada. La publicación requiere comprobar además que el almacenamiento sirva exactamente el archivo verificado en la URL aprobada, sin mutación ni redirección, con `application/vnd.android.package-archive`, respaldar el versionCode mínimo monotónico, y aplicar políticas de caché distintas para binario inmutable y página reemplazable. La página estática mantiene el enlace si pasó su fecha: el servidor/pipeline de publicación debe retirar automáticamente la página al vencimiento y ofrecer una URL oficial vigente. Configurar headers de seguridad en el host y no tratar noindex como autorización (laboratorio debe quedar privado). Sin credenciales, sin publicación, sin gasto.

```text
node --test infra/distribution/build.test.mjs
node infra/distribution/build.mjs manifest.json manifest-public.pem trust.json approved.apk new-directory /path/to/android/sdk/build-tools/34.0.0
```

La prueba unitaria crea claves Ed25519 nuevas al vuelo y usa bytes **no APK** y una atestación SDK simulada; la ruta predeterminada de CLI llama al SDK real y no permite omitirlo.
