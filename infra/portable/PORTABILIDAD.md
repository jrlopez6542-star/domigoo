# DOMIGOO portable · P1/P6 (laboratorio)

**Alcance:** Windows/WSL2 y Docker Desktop Linux local. La copia y restauración son exclusivamente para datos sintéticos. No se inspeccionan, migran ni usan bases de Neon, Vercel ni producción. El procedimiento no es una autorización de exposición pública.

## Montaje portable y límites

- Aplicación, panel, API y programador son contenedores separados. Reutilizar el artefacto aprobado R2 o el perfil LOCAL-003 con Caddy interno; verificar archivo y SHA antes de extraer en una carpeta nueva. No copiar .env, tokens, credenciales, clave privada de Caddy ni el volumen de otro proyecto.
- Fijar Docker al contexto local desktop-linux y verificar la configuración. El perfil LOCAL-003 solo publica https://localhost:18443 en loopback, su PostGIS es interno y el programador es único. Las etiquetas de los contenedores identifican el proyecto. Mantener los límites existentes y no ejecutar R2 y LOCAL-003 a la vez durante una prueba de carga: duplican contenedores y bases.
- Los volúmenes no son un respaldo portable por sí solos. Preservar el SQL lógico, el manifiesto y la misma versión del código/archivo aprobado. En este plan PostGIS 17/3.5 está fijado por digest; los documentos de laboratorio pertenecen por defecto al almacenamiento en Postgres. Si en otro perfil se autorizó almacenamiento de archivos externo, la copia SQL no lo incluye.
- La primera compilación requiere acceso a imágenes/dependencias públicas. Si una mudanza futura debe ser sin acceso a Internet, preparar previamente imágenes Linux amd64 mediante docker image save bajo autorización y verificar su SHA-256, firmas/procedencia y etiquetas; cargar únicamente por docker image load en un motor local controlado. Esta entrega no exporta las imágenes ni conecta una máquina adicional.

## Ejecutar una prueba sin tocar el laboratorio activo

Abrir PowerShell 7 en la carpeta que contiene Respaldo-Portable.ps1. Requiere Docker Desktop Linux disponible y la imagen PostGIS del laboratorio ya almacenada localmente. No descarga imágenes. Reserva capacidad para dos contenedores PostGIS de hasta 768 MiB cada uno durante la prueba; evita ejecutarla a la vez que un pico de actividad.

```powershell
.\Respaldo-Portable.ps1 -Accion Prueba
```

Esta prueba crea dos instancias propias, sin red Docker y sin puertos publicados. Genera texto inventado, una geometría de ejemplo y un binario de 3 bytes. Crea la copia pg_dump en formato custom, se comprueba que pg_restore puede leerla, se calcula SHA-256 y se restaura a una base nueva. Se verifican texto, geometría, binario y versión PostGIS. El script elimina solo contenedores con la marca privada de esa ejecución; no elimina volúmenes de otras aplicaciones. La copia sintética y su manifiesto permanecen en la carpeta de salida para inspección.

## Respaldar un laboratorio sintético identificado

Antes de respaldar, comprobar que nunca se cargaron datos de usuarios reales en ese laboratorio. Se validan imagen, etiquetas, redes internas y configuración conocida; esas comprobaciones no certifican el contenido de las tablas.

```powershell
.\Respaldo-Portable.ps1 -Accion Respaldo -Proyecto domigoo-local003
# Para el R2 preexistente, usar -Proyecto domigoo-lab cuando corresponda.
```

La lectura genera un snapshot lógico de Postgres con un tiempo máximo de espera de bloqueo de 5 s. Una copia incompleta .partial no se considera recuperable. Si la operación falla, no vuelve a intentar automáticamente ni cambia el origen. No compartir públicamente una copia aunque su entorno sea de laboratorio. Mantener juntos base.dump y manifest.json y hacer una segunda copia solo a un destino aprobado y cifrado; conservar la huella SHA-256 fuera de la unidad original si es posible. La huella detecta corrupción accidental, no sustituye autenticidad o custodia.

```powershell
.\Respaldo-Portable.ps1 -Accion RestaurarPrueba -Paquete 'C:\ruta\a\la\carpeta-de-la-copia'
```

La restauración **no modifica** ningún laboratorio activo. Siempre abre un contenedor PostGIS distinto sin red y una base nueva; comprueba huella, formato, versión PostGIS y, para un respaldo del laboratorio, existencia del registro de migraciones. Una prueba con datos históricos no demuestra que todas las funcionalidades estén listas: comprobar adicionalmente los flujos desde web, GPS y PIN de la versión restaurada solo con datos ficticios antes de cualquier promoción. La aplicación real no se cambia de origen con este script.

## Operación y reversión

1. Mantener un registro local de versión de código, fecha UTC de la última copia y resultado de restauración. Como objetivo inicial, copia diaria durante pruebas activas y siempre antes de cambios de versión (RPO de hasta un día si se cumple); el RTO real debe medirse con el tamaño de datos esperado. El tiempo en la prueba pequeña no es una garantía.
2. Si falla el Lenovo: verificar alimentación, espacio, estado del Docker local y del programador sin manipular otros proyectos. Usar el comando de estado de LOCAL-003 y no reiniciar globalmente Docker salvo autorización. Si faltan archivos, recuperar el ZIP aprobado en otra carpeta y validar primero la copia PostGIS en el contenedor desechable.
3. Para cambiar de host o base de escritura en el futuro: detener explícitamente el escritor/programador anterior, conservar el origen y su copia, validar restauración y sesión, comparar migraciones/versiones y activar uno solo después de autorización. El bloqueo del programador no sincroniza distintos orígenes. No conectar de vuelta una base vieja mientras exista otro escritor.
4. Reversión después de un cambio autorizado: cerrar el nuevo escritor, preservar su snapshot y restaurar el servicio previo solo si es compatible con el estado de datos. Cuando hubo escrituras en ambos orígenes, no aceptar divergencia ni descartar pedidos por defecto: resolver reconciliación y permiso antes de reabrir. Esta entrega no realiza ningún cambio de red, proveedor o producción.
