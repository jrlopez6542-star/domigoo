# DOMIGOO AUTONOMOUS-BUILD-001 | copia privada de integración

Base preservada: snapshot 83d76aa047355dc727e16edbfe4ae6bc74aba284 (R2 Lenovo) + INFRA-LOCAL-003-R2. No es Vercel, no es producción y no requiere credenciales para las pruebas. No hacer operaciones remotas con este paquete.

## Operación del laboratorio
- Windows: Docker Desktop en modo Linux. Desde este directorio ejecutar `infra/lenovo/windows/Operar-Local003.ps1 -Accion Verificar`, después `-Accion Iniciar` únicamente para el proyecto sintético. Probar con `-Accion Probar`. Detener con `-Accion Detener`, no eliminar volúmenes.
- Linux: Docker Engine y Compose v2 compatible con !reset/!override. Usar `docker compose -p domigoo-local003 -f infra/lenovo/compose.lab.yaml -f infra/lenovo/edge/compose.edge-lab.yaml config` con COMPOSE_DISABLE_ENV_FILE=1, revisar redes internas y único puerto 127.0.0.1:18443. Luego usar los mismos argumentos con `up -d --build --wait`, con el laboratorio sintético. No usar los ejemplos Neon para estas pruebas. `stop` conserva los volúmenes. No se probó reinicio de Windows desatendido ni un VPS.
- El módulo `infra/lenovo/edge/native` valida una lista de métodos y rutas móviles contra un servicio sintético. No está importado en la configuración de Vercel ni en los sitios Caddy vigentes; no lo habilitar sin revisar la topología, sesión, IP que recibe la API y TLS.
- Respaldo y restauración: `infra/portable/PORTABILIDAD.md` y `Respaldo-Portable.ps1`. La demostración fue realizada en dos PostGIS desechables sin red y con datos ficticios. El script rechaza un respaldo alterado. No se hizo respaldo ni migración de Neon.

## Distribución
- `infra/distribution/build.mjs` verifica el manifiesto, el APK real con Build Tools Android y genera la página. `assemble.mjs` prepara el directorio exacto de página + manifiesto + archivo; el comando no sube nada. `compose.download-lab.yaml` solo sirve en 127.0.0.1:18104, con DOMIGOO_DOWNLOAD_DIR apuntando al directorio **site** de la salida verificada. Los recursos estables no se publican desde esta copia.
- `apps/movil/src/updates/update-core.ts`: flujo de validación e instalación detrás de interfaces. Pendiente integrar adaptadores Android reales, pantalla, política de mínimos y respaldo operacional de una actualización defectuosa. Nunca instalar sin la acción explícita del usuario.
- No asumir que la firma privada de laboratorio sirve para actualizar instalaciones del identificador estable. Mantener el identificador estable y su firma histórica requiere confirmar el keystore antes de la distribución.

## FCM
- Backend HTTP v1, apagado por defecto. Los tests usan OAuth, FCM y claves efímeras simuladas. Nunca introducir proyectos, tokens ni archivos de cuenta en el ZIP, APK o Git.
- `infra/lenovo/compose.fcm.opt-in.yaml` solo después de autorización real, y únicamente sobre el perfil previsto de Neon; el guard sigue bloqueando entorno equivocado, doble trabajador y proveedor no comprobado. No se ejecutó este perfil.
- Operaciones y domiciliarios pueden consultar los componentes implementados. En el APK, el centro de cuenta consulta sus propias notificaciones; el registro FCM real en Android, canales reales, recepción en segundo plano y casos de todos los roles siguen pendientes. Pedidos de invitado sin titular autenticado mantienen su enlace, sin vincular una cuenta por teléfono.

## UI y límites
- Futuro Urbano se mantiene como marca elegida: referencias originales, Montserrat e Inter, tema claro/oscuro, sin WebView. Las capturas archivadas de 360/390/412/768 corresponden a la web local, **no a la APK**. Clientes y restaurantes todavía aprovechan sus flujos web; no se declaran pantallas de todos los flujos como nativas.
- Sin cambios en el modelo económico, producción, documentos jurídicos vigentes ni cuentas externas. Sin exposición pública, dominios, firewall o compras.
