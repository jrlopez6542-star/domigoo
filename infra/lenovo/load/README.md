# Carga y regresión Lenovo · DOMIGOO

Estos comandos **solo son para el laboratorio**. No apuntan a producción, Preview externa ni Neon. No uses tus cuentas, enlaces o credenciales reales. Ejecuta desde la raíz del repositorio en PowerShell, con Node 26 y Docker Desktop en contenedores Linux:

```powershell
.\infra\lenovo\Domigoo-Lab.ps1 -Accion Iniciar
node --test infra/lenovo/load/load.test.mjs
foreach ($escenario in 30, 100, 300) {
  node infra/lenovo/load/public-load.mjs $escenario 30
  if ($LASTEXITCODE -ne 0) { throw "Falló carga web del perfil $escenario" }
}
```

- **Web anónima:** seis rutas HTML, sin login ni redirecciones, y una única consulta JSON de directorio por perfil para respetar el límite por IP. Valida salida de DOMIGOO, código HTTP y p50/p95, máximo, bytes, errores y muestras omitidas. La carga no descarga todos los assets ni ejecuta JS en navegador; tampoco simula usuarios autenticados. Requiere Compose local `domigoo-lab`, red interna y PostGIS sin publicar; inspecciona solo etiquetas, pertenencia y puertos, no variables de contenedor. Solo permite `http://127.0.0.1` y no sigue respuestas 3xx. Ventana entre 15–120 s; máximo 4 peticiones en vuelo. Si el generador no alcanza el ritmo no acumula ráfagas, registra omisiones. Criterios iniciales: 100% de respuestas válidas, p95 ≤1.200 ms y ≤5% de omisiones.
- **Ruta autenticada sintética:** comando separado de la base del laboratorio de uso diario. Genera red Docker interna dedicada y PostGIS con datos en memoria, sin publicar puertos ni montar archivos personales. Al terminar retira sus contenedores/red y no altera ni borra el volumen `lab-data`. La primera vez (o tras cambiar el código) usa `--build`: descarga solo dependencias e imágenes públicas y no se publica ninguna imagen.

```powershell
node infra/lenovo/load/functional-container.mjs 30 --build
if ($LASTEXITCODE -ne 0) { throw "Falló el perfil 30" }
foreach ($escenario in 100, 300) {
  node infra/lenovo/load/functional-container.mjs $escenario
  if ($LASTEXITCODE -ne 0) { throw "Falló el perfil $escenario" }
}
```

Usa el fixture M40 existente en una **copia desechable dentro del contenedor**. En cada perfil comprueba registros sintéticos, autorizaciones, creación/publicación de pedido, oferta aceptada, PIN de recogida y de entrega, coordenadas ficticias, protección de datos de seguimiento y estado final. Durante el trayecto ejecuta 8/16/32 lecturas reales acotadas de ofertas, pedidos, sesión y enlace de seguimiento en lotes de cuatro y mide p95 ≤1.500 ms. No inunda GPS artificialmente: el fixture ejerce sus escrituras, consentimiento y ventana de agregación reales. No ejecuta 30, 100 ni 300 pedidos en serie ni utiliza ese número de personas simultáneas. Los PIN, tokens y datos ficticios no se guardan en el informe.

## Proyección y lectura de resultados

Base de planificación: `infra/cloud-run/capacity-model.mjs`. Multiplica por tres la media del periodo operativo de cada escenario para representar un pico, no una medición empírica. Las cifras agregan saltos web→API más llamadas directas; **no** son visitantes ni solicitudes reales generadas durante estas pruebas.

| Pedidos/día | Restaurantes | Domiciliarios | Operación | GPS pico/s | Seguimiento pico/s | Ofertas pico/s | Total HTTP pico/s | Sonda anónima/s | GET autenticadas/ligadas al fixture |
| ----------: | -----------: | ------------: | --------: | ---------: | -----------------: | -------------: | ----------------: | --------------: | ----------------------------------: |
|          30 |           10 |            15 |       8 h |      0,563 |              0,281 |          1,181 |             3,971 |            1,00 |                                   8 |
|         100 |           25 |            30 |      10 h |      1,200 |              0,750 |          2,520 |             9,154 |            1,00 |                                  16 |
|         300 |           50 |            60 |      12 h |      3,000 |              1,875 |          6,300 |            22,762 |            2,21 |                                  32 |

La sonda amplifica solo las páginas anónimas, con mínimo de muestras, en vez de sustituir peticiones autenticadas por GET ficticios. Después de pasar ambos pasos, repite con las ventanas de 30 s y 120 s en el Lenovo, en corriente y con la configuración WSL del proyecto. En otra consola, toma varias muestras de `docker --context desktop-linux stats --no-stream` para registrar CPU, RAM y E/S de los contenedores de este laboratorio, y observa reinicios, suspensión del PC y saturación de disco. Una sonda corta no prueba operación 24/7, ni la red local evalúa latencia desde internet.

La variable `APP_NAME=DOMIGOO Laboratorio Lenovo` es el marcador visible de sesión local; no cambia producción. La prueba de directorio no inicia envíos de WhatsApp o correos ni registra personas. Si la base del laboratorio está vacía, que el directorio devuelva una lista vacía es normal.

### Evidencia ejecutada (2026-12-04)

Equipo de trabajo Linux, Node 26, Next 15.5.29, NestJS y PostgreSQL 17.12/PostGIS 3.5, ambos servidores HTTP y PostGIS en TCP loopback; datos sintéticos. Ventanas anónimas de 15 s, medidas en modo nativo, no mediante Compose. Se reutilizó el build web local de esa candidata. Consulta JSON independiente: HTTP 200, una por perfil. Los p95 son de la muestra correspondiente, no de una prueba sostenida.

| Perfil | HTTP HTML OK / generadas |   p95 web | GET del fixture OK | p95 fixture | Flujo M40 |
| -----: | -----------------------: | --------: | -----------------: | ----------: | --------- |
|     30 |                  15 / 15 | 133,81 ms |              8 / 8 |    28,57 ms | Aprobado  |
|    100 |                  15 / 15 |  35,25 ms |            16 / 16 |    25,34 ms | Aprobado  |
|    300 |                  34 / 34 |  31,66 ms |            32 / 32 |    27,84 ms | Aprobado  |

Sin errores, 429 ni omisiones observadas. La suite de seguridad/prueba del instrumento pasó seis casos. El ensayo del portátil con Docker Desktop real, las restricciones de recursos del contenedor y las pruebas prolongadas siguen pendientes; no convertir estas cifras del entorno Linux en garantía de capacidad ni de disponibilidad del Lenovo. No se escribió en Neon ni se usaron usuarios reales.
