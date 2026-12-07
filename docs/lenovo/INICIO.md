# DOMIGOO en el Lenovo · Empezar aquí

Este ZIP es una **copia privada lista para preparar el laboratorio**, con código necesario para construir las imágenes. Extráelo en una carpeta nueva, por ejemplo `C:\DOMIGOO-Pruebas`. **No lo extraigas encima de tu repositorio habitual**. No necesitas clonar/pushear nada para probarlo. Los ejemplos no contienen credenciales reales. Conserva el ZIP como copia de este entregable y no lo subas a GitHub.

## 1. Instalar y verificar

En Windows 11 Pro abre PowerShell dentro de la carpeta extraída `DOMIGOO-Lenovo`. Si WSL aún no está disponible, sigue la [instalación oficial de WSL](https://learn.microsoft.com/es-es/windows/wsl/install); reinicia al terminar si Windows lo pide. Si hace falta, revisa `wsl --status` y `wsl --version` antes de continuar. No cambies de distribución, virtualización o política de red sin haber guardado tu trabajo.

```powershell
cd .\infra\lenovo
.\Herramientas-Lenovo.ps1
```

Si Docker Desktop falta y tú quieres instalarlo, usa `.\Herramientas-Lenovo.ps1 -InstalarDockerDesktop` o el [instalador oficial de Docker](https://docs.docker.com/desktop/setup/install/windows-install/). No elijas una suscripción. Abre Docker Desktop y confirma que el motor utiliza WSL2 y contenedores Linux. Lee sus avisos y verifica [si tu empresa califica para el uso gratuito](https://docs.docker.com/subscription-billing/desktop-license/). La configuración opcional `.wslconfig.example` deja 6 GB RAM, 4 procesadores lógicos y 2 GB de swap a WSL. Combina con tu configuración existente; no sobrescribas ni reinicies WSL mientras otros procesos trabajan.

Si PowerShell bloquea los scripts descargados, verifica primero que son los tres archivos de este ZIP y lee su contenido. Si el bloqueo es la marca de descarga, desbloquea **solo** los tres archivos (no cambies la política global): `Unblock-File -Path .\Herramientas-Lenovo.ps1,.\Domigoo-Lab.ps1,.\InicioAutomatico-Lenovo.ps1`. No eludas una política administrada del equipo.

## 2. Iniciar, probar, detener

```powershell
.\Domigoo-Lab.ps1 -Accion Verificar
.\Domigoo-Lab.ps1 -Accion Iniciar
.\Domigoo-Lab.ps1 -Accion Probar
.\Domigoo-Lab.ps1 -Accion Estado
```

La primera compilación descarga las imágenes públicas y dependencias y puede tardar. No ejecutarla a la vez que un juego o compilaciones de agentes. En ejecución, la red Docker es interna; las tres interfaces publican exclusivamente en `127.0.0.1`. **No abras puertos ni cambies esas direcciones.**

- Web y «Pedir comida» sin iniciar sesión: <http://127.0.0.1:18102/cliente/pedir>
- Panel: <http://127.0.0.1:18103/>
- API: <http://127.0.0.1:18101/health> y <http://127.0.0.1:18101/ready>
- PostGIS y mantenimiento: no tienen puerto publicado.

```powershell
.\Domigoo-Lab.ps1 -Accion Detener
# Para volver a iniciar sin recompilar, después de una instalación correcta:
.\Domigoo-Lab.ps1 -Accion Iniciar -SinCompilar
```

`Detener` conserva el volumen de laboratorio. La base se migra solo dentro del laboratorio. No rellenes formularios con datos de un cliente o comercio real. La prueba aislada crea sus propias muestras sintéticas; no abre el registro real ni activa textos definitivos. Si una pantalla no presenta un documento activo en el laboratorio vacío, es una separación deliberada, no una aprobación legal.

## 3. Inicio tras reinicios de Windows

Primero haz un arranque manual correcto. Después, si te conviene:

```powershell
.\InicioAutomatico-Lenovo.ps1 -Accion Registrar
.\InicioAutomatico-Lenovo.ps1 -Accion Consultar
# Para que deje de arrancar en tu próximo inicio de sesión:
.\InicioAutomatico-Lenovo.ps1 -Accion Quitar
```

La tarea arranca **solo el laboratorio**, sin compilar y tras iniciar sesión. `Detener` no elimina la tarea registrada. Usa `Quitar` si quieres que siga parado tras reiniciar. Bloquear la sesión no equivale a cerrarla. No se promete operación antes de iniciar sesión; la prueba de reinicio y recuperación en esta máquina sigue siendo necesaria.

## 4. Pruebas Docker y de carga

Desde la raíz extraída y con Docker Desktop activo, los scripts de carga usan Node.js (22 o superior para los scripts; las imágenes ejecutan la versión del proyecto):

```powershell
node .\infra\lenovo\load\public-load.mjs 30 30
node .\infra\lenovo\load\public-load.mjs 100 30
node .\infra\lenovo\load\public-load.mjs 300 30
node .\infra\lenovo\load\functional-container.mjs 30 --build
```

La ráfaga de solo lectura usa las páginas anónimas de loopback; no envía docenas de pedidos a un servicio externo, no usa credenciales, no sigue redirecciones y reporta p95, tasa de éxito y muestras descartadas. Los tres tamaños representan perfiles estimados de hora pico, no usuarios reales ni el volumen de todo un día. Contrastar con la prueba funcional separada, que levanta una base propia efímera y no conecta ni al PostGIS del laboratorio persistente ni a Neon. Para evitar interferencia, repetir el escenario funcional con 100 y 300 sin `--build` tras la primera construcción. Revisar `infra/lenovo/load/README.md` para los límites y criterios.

**Smoke original de Cloud Run:** al terminar las pruebas anteriores detén el laboratorio para liberar puertos. Abre una distribución WSL2 que ya tenga integración Docker y `curl`; ve a la raíz de la copia y ejecuta:

```bash
bash infra/cloud-run/smoke-docker.sh
```

El script verifica un Docker local, crea una red y un PostGIS propios y al terminar retira solo los contenedores que creó. Comprueba API, web, panel, directorio y protección legal. No ejecutes esta prueba en un contexto Docker remoto. No activa Google Cloud. No sustituye la medición de hora pico ni la prueba de cortes en Lenovo.

## 5. Qué no hacer todavía

No uses `compose.neon.yaml` como prueba, no completes credenciales reales, no publiques Cloudflare Tunnel, no ejecutes el archivo histórico `docker-compose.yml` de la raíz como si fuese el laboratorio de esta misión, no apliques migraciones remotas y no cambies tu entorno Vercel. Para evaluar el eventual modo conectado, el Compose Neon queda separado y requiere confirmaciones explícitas y una rama no productiva; no lo lanza ninguno de los scripts de Windows. Revisa **GUIA-OPERACION.md** para Cloudflare, datos, recuperación y comparación de costos.
