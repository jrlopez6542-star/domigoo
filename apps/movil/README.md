# DOMIGOO Domiciliarios (Expo, Android)

- `EXPO_PUBLIC_API_URL`: origen HTTPS de la API móvil, sin rutas, credenciales ni barras finales. En
  desarrollo puede usarse HTTP; si falta, se usa `http://127.0.0.1:3001` (solo desarrollo). En un
  teléfono el servidor de desarrollo debe ser alcanzable desde ese dispositivo. Las variables
  `EXPO_PUBLIC_*` quedan visibles en el código compilado: no se admiten secretos en estas variables,
  incluidos los de protección de despliegues. Una API Preview que exija sesión de Vercel no es un
  origen para distribución del cliente nativo.
- `EXPO_PUBLIC_WEB_URL`: origen de la web pública, HTTPS fuera de desarrollo. Si falta fuera de
  desarrollo, las acciones que necesitan la web indican que todavía no están disponibles; la app
  sigue funcionando. En desarrollo el valor por defecto es `http://localhost:3000`.
- Las dos variables se fijan al compilar y Expo exige el acceso estático `process.env.EXPO_PUBLIC_...`.
  El almacenamiento seguro guarda el token aislado por origen de API y la preferencia de sonido;
  nunca guarda contraseñas, teléfonos, PIN ni imágenes.

## Disponibilidad y privacidad

Con la app visible, el cliente consulta ofertas por turnos cada 10 s y, si hay permiso y consentimiento,
intenta compartir posición cada 30 s en un turno o pedido activo. No hay push ni ubicación en
segundo plano ni con la pantalla bloqueada. Si se pierde el permiso o la autorización, la app deja
de enviar posición. Después de reabrir, se retoma el pedido activo; se activa un turno nuevo
explícitamente, porque la API no expone una consulta del estado de turno.

La API consulta si el consentimiento de GPS está activo pero no entrega su ID de revocación. Si la
autorización se otorgó durante la sesión de la app, el cliente puede solicitar al servidor
revocarla por ID. Si no se dispone del ID, **Dejar de compartir en este teléfono** detiene los
envíos de la app, pero no se presenta falsamente como revocación de la cuenta. El bloqueo local
no equivale a retirar un permiso del sistema o a revocar en otros equipos.

## Documentos

Se aceptan fotos de cámara y galería. Se convierten a JPEG, con el lado mayor hasta 1600 px
y calidad 0.7; el archivo final se valida a máximo 10 MB y se elimina de la caché al terminar.
No se incluye selector de PDF. La API expone el estado general del perfil pero no devuelve el
inventario/vehículo actual ni motivos detallados del caso al domiciliario. La UI por eso muestra
solo los archivos confirmados por el servidor durante la sesión y no presupone que falten en la
cuenta. Restaurar el avance de documentos entre sesiones y mostrar los motivos exactos del caso
requieren endpoints de lectura autorizados.

El tono se regenera con `python3 apps/movil/scripts/generate-offer-tone.py`; no usa recursos externos.
